/**
 * AIGC 小说影视化流水线 - 本地 Web 服务
 *
 * 职责：
 *   1. 托管 public/ 下的 H5 页面
 *   2. 把 pipeline/core.js 的三个阶段包成异步任务接口（前端轮询拿进度）
 *   3. 统一错误码：EMPTY_INPUT / INSUFFICIENT / BAD_JSON / TIMEOUT / AUTH / MODEL_ERROR
 *   4. 每次运行产物落盘到 data/runs/<时间戳>/
 *
 * 启动：npm start  →  http://localhost:3000
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// ============================ 读取 .env（零依赖） ============================
// 凭证与端口不进代码：.env 已在 .gitignore 中
(function loadDotEnv() {
    const file = path.join(__dirname, '.env');
    if (!fs.existsSync(file)) return;
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
        const s = line.trim();
        if (!s || s.startsWith('#')) continue;
        const i = s.indexOf('=');
        if (i < 0) continue;
        const k = s.slice(0, i).trim();
        const v = s.slice(i + 1).trim().replace(/^["']|["']$/g, '');
        if (k && process.env[k] === undefined) process.env[k] = v;
    }
})();

const core = require('./pipeline/core');
const local = require('./pipeline/local');

const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const RUNS_DIR = path.join(ROOT, 'data', 'runs');
const JOBS_DIR = path.join(ROOT, 'data', 'jobs');   // 任务状态持久化目录
const CACHE_ROOT = path.join(ROOT, 'data', 'cache');
const MOCK_DIR = path.join(ROOT, 'pipeline', 'mock');
const TOKEN_FILE = path.join(ROOT, 'access-token.txt');

fs.mkdirSync(RUNS_DIR, { recursive: true });
fs.mkdirSync(CACHE_ROOT, { recursive: true });

// ============================ 凭证状态 ============================
// 网关在 token 过期时不会返回错误，而是静默挂起，所以这里主动解析 exp 提前告警
function tokenInfo() {
    const envToken = (process.env.CODEBUDDY_AUTH_TOKEN || '').trim();
    const fileToken = fs.existsSync(TOKEN_FILE) ? fs.readFileSync(TOKEN_FILE, 'utf8').trim() : '';
    const token = envToken || fileToken;
    if (!token) return { hasToken: false, expired: true, expiresText: null, source: null };
    let expiresAt = null;
    try {
        const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
        if (payload.exp) expiresAt = new Date(payload.exp * 1000);
    } catch { /* 非标准 JWT 时忽略 */ }
    const expired = expiresAt ? expiresAt.getTime() < Date.now() : false;
    return {
        hasToken: true,
        expired,
        expiresAt: expiresAt ? expiresAt.toISOString() : null,
        expiresText: expiresAt ? expiresAt.toLocaleString('zh-CN') : null,
        source: envToken ? '.env' : 'access-token.txt',
    };
}

const JOB_TIMEOUT_MS = Number(process.env.JOB_TIMEOUT_MS) || 6 * 60 * 1000;

const MIME = {    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
};

// ============================ 任务队列（串行，保证进度不串台） ============================
const jobs = new Map();

// 任务状态持久化：每次状态变化写入 data/jobs/<id>.json，重启后恢复，
// 解决"产物持久、任务状态不持久"的历史取舍。已入驻务查询不再返回 NO_JOB。
fs.mkdirSync(JOBS_DIR, { recursive: true });

function persist(job) {
    try {
        const { watchdog, ...rest } = job;               // watchdog 是定时器，不能序列化
        fs.writeFileSync(path.join(JOBS_DIR, `${job.id}.json`), JSON.stringify(rest, null, 2), 'utf8');
    } catch (e) { console.error('[persist] 写任务状态失败:', e.message); }
}

(function loadJobs() {
    let files = [];
    try { files = fs.readdirSync(JOBS_DIR).filter((f) => f.endsWith('.json')); } catch (_) { }
    for (const f of files) {
        try {
            const job = JSON.parse(fs.readFileSync(path.join(JOBS_DIR, f), 'utf8'));
            if (job.status === 'queued' || job.status === 'running') {
                // 上次进程退出时还没跑完的任务无法续跑，按约定判 INTERRUPTED
                job.status = 'failed';
                job.error = { code: 'INTERRUPTED', message: '服务已重启，该任务被中断，请重新提交' };
                job.endedAt = job.endedAt || Date.now();
                persist(job);
            }
            jobs.set(job.id, job);
        } catch (e) { console.error('[loadJobs] 跳过损坏文件', f, e.message); }
    }
    if (jobs.size) console.log(`[jobs] 已恢复 ${jobs.size} 个历史任务状态`);
})();
let chain = Promise.resolve();

function newJob(stage, input) {
    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const job = {
        id, stage, input,
        status: 'queued',          // queued | running | success | failed
        logs: [], done: 0, total: 0,
        output: null, error: null,
        createdAt: Date.now(), startedAt: 0, endedAt: 0,
    };
    jobs.set(id, job);
    persist(job);
    return job;
}

function errWithCode(code, message) {
    const e = new Error(message);
    e.code = code;
    return e;
}

function classify(e) {
    const m = String((e && e.message) || e);
    if (e && e.code) return { code: e.code, message: m };
    if (/不符合契约/.test(m)) return { code: 'BAD_JSON', message: '模型返回格式错误（已重试 2 次）' };
    if (/abort|超时|中断|timed? ?out/i.test(m)) return { code: 'TIMEOUT', message: '模型接口长时间无响应，请检查凭证后重试' };
    if (/401|403|unauthor|auth|token|登录|credential/i.test(m)) return { code: 'AUTH', message: '模型接口未授权：请在项目目录运行 node login.js 重新登录，或先勾选「离线样本」演示' };
    if (/ENOENT|spawn|ECONN|ENET|fetch failed|network/i.test(m)) return { code: 'NETWORK', message: '连不上模型接口，请检查网络，或先勾选「离线样本」演示' };
    return { code: 'MODEL_ERROR', message: m.slice(0, 400) };
}

function schedule(job, task) {
    chain = chain.then(async () => {
        job.status = 'running';
        job.startedAt = Date.now();
        persist(job);
        // 看门狗：模型接口挂起（常见于凭证过期）时，主动把任务判为超时，页面才有重试入口
        job.watchdog = setTimeout(() => {
            if (job.status !== 'running') return;
            job.status = 'failed';
            job.error = {
                code: 'TIMEOUT',
                message: '模型接口长时间无响应（凭证可能已过期）。请运行 npm run login 重新登录，或先勾选「离线样本演示」',
            };
            job.endedAt = Date.now();
            persist(job);
        }, JOB_TIMEOUT_MS);

        core.setReporter((msg) => {
            job.logs.push({ t: Date.now() - job.startedAt, m: msg });
            const scan = /切分\s*(\d+)\s*段/.exec(msg);
            if (scan) job.total = Number(scan[1]);
            const bar = /进度\s*(\d+)\/(\d+)/.exec(msg);
            if (bar) { job.done = Number(bar[1]); job.total = Number(bar[2]); }
            const batch = /阶段([23])\s*(\d+)\/(\d+)/.exec(msg);
            if (batch) { job.done = Number(batch[2]); job.total = Number(batch[3]); }
        });
        try {
            const out = await task(job);
            if (job.status === 'failed') return;   // 已被看门狗判超时，丢弃迟到结果
            job.output = out;
            job.status = 'success';
        } catch (e) {
            if (job.status === 'failed') return;
            job.error = classify(e);
            job.status = 'failed';
        } finally {
            clearTimeout(job.watchdog);
            core.setReporter(null);
            job.endedAt = job.endedAt || Date.now();
            persist(job);
        }
    });
    return job;
}

function runDirFor(job) {
    const d = path.join(RUNS_DIR, `${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}-${job.id}`);
    fs.mkdirSync(d, { recursive: true });
    return d;
}

function saveArtifact(job, name, data) {
    const dir = job.dir || (job.dir = runDirFor(job));
    fs.writeFileSync(path.join(dir, name), JSON.stringify(data, null, 2), 'utf8');
    return path.join(dir, name);
}

// ============================ 三个阶段任务 ============================
// 凭证缺失/过期时自动降级为本地解析引擎（不调用模型），保证页面永远能跑通
function pickEngine(body, profile) {
    if (body && body.engine === 'local') return 'local';
    if (profile && profile.novel && profile.novel.engine === 'local') return 'local';
    return tokenInfo().expired ? 'local' : 'model';
}

function startStage1(body) {
    const text = String(body.text || '');
    if (!text.trim()) {
        const e = errWithCode('EMPTY_INPUT', '请先输入小说内容');
        throw e;
    }
    const model = body.model || core.CFG.model;
    const fresh = !!body.fresh;
    const engine = pickEngine(body);
    core.setConfig({ model, concurrency: 3, fresh, chunkSize: 0 });
    const job = newJob(1, { text, model, fresh, chars: text.length });
    job.engine = engine;
    return schedule(job, async () => {
        const profile = engine === 'local'
            ? local.stage1(text)
            : await (async () => {
                const hash = crypto.createHash('md5').update(`${model}|${text}`).digest('hex').slice(0, 12);
                const cacheDir = path.join(CACHE_ROOT, hash);
                fs.mkdirSync(cacheDir, { recursive: true });
                return core.stage1({ inputText: text, inputSource: '网页粘贴', cacheDir });
            })();
        const chars = profile && Array.isArray(profile.characters) ? profile.characters : [];
        const scenes = profile && Array.isArray(profile.scenes) ? profile.scenes : [];
        if (chars.length < 2 || scenes.length < 1) {
            throw errWithCode('INSUFFICIENT', `输入内容不完整，无法提取角色/场景（抽到角色 ${chars.length} 个、场景 ${scenes.length} 个）`);
        }
        if (!profile.novel) profile.novel = {};
        profile.novel.engine = engine;
        saveArtifact(job, 'stage1_profile.json', profile);
        return profile;
    });
}

function startStage2(body) {
    const profile = body.profile;
    const chars = profile && Array.isArray(profile.characters) ? profile.characters : [];
    const scenes = profile && Array.isArray(profile.scenes) ? profile.scenes : [];
    if (!profile || chars.length < 1 || scenes.length < 1) {
        throw errWithCode('INSUFFICIENT', '输入内容不完整，无法提取角色/场景');
    }
    core.setConfig({ model: body.model || core.CFG.model });
    const engine = pickEngine(body, profile);
    const job = newJob(2, { characters: chars.map(c => c.name), scenes: scenes.map(s => s.name) });
    job.engine = engine;
    return schedule(job, async () => {
        const script = engine === 'local' ? local.stage2(profile) : await core.stage2(profile);
        if (!Array.isArray(script) || !script.length) throw errWithCode('BAD_JSON', '阶段2 未生成任何对白');
        saveArtifact(job, 'stage2_script.json', script);
        return script;
    });
}

function startStage3(body) {
    const script = body.script;
    const profile = body.profile;
    if (!Array.isArray(script) || !script.length) {
        throw errWithCode('INSUFFICIENT', '缺少阶段2 的剧本对白，无法生成分镜');
    }
    if (!profile || !Array.isArray(profile.characters) || !profile.characters.length) {
        throw errWithCode('INSUFFICIENT', '缺少阶段1 的角色档案，无法生成分镜');
    }
    core.setConfig({ model: body.model || core.CFG.model });
    const engine = pickEngine(body, profile);
    const job = newJob(3, { lines: script.length, characters: profile.characters.length });
    job.engine = engine;
    return schedule(job, async () => {
        const board = engine === 'local' ? local.stage3(script, profile) : await core.stage3(script, profile);
        if (!Array.isArray(board) || !board.length) throw errWithCode('BAD_JSON', '阶段3 未生成任何分镜');
        saveArtifact(job, 'stage3_storyboard.json', board);
        return board;
    });
}

// ============================ HTTP ============================
function send(res, code, obj) {
    const buf = Buffer.from(JSON.stringify(obj), 'utf8');
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': buf.length, 'Cache-Control': 'no-store' });
    res.end(buf);
}

function readBody(req) {
    return new Promise((resolve, reject) => {
        let size = 0;
        const chunks = [];
        req.on('data', (c) => {
            size += c.length;
            if (size > 4 * 1024 * 1024) { reject(errWithCode('TOO_LARGE', '文本过大（超过 4MB）')); req.destroy(); return; }
            chunks.push(c);
        });
        req.on('end', () => {
            if (!chunks.length) return resolve({});
            try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
            catch (e) { reject(errWithCode('BAD_REQUEST', '请求体不是合法 JSON')); }
        });
        req.on('error', reject);
    });
}

function serveStatic(req, res, urlPath) {
    const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    const file = path.join(PUBLIC_DIR, rel);
    if (!file.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end('forbidden'); }
    fs.readFile(file, (err, buf) => {
        if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('404'); }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
        res.end(buf);
    });
}

const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    const p = url.pathname;

    try {
        if (req.method === 'GET' && p === '/api/health') {
            const t = tokenInfo();
            return send(res, 200, {
                ok: true, model: core.CFG.model, ...t,
                engine: t.hasToken && !t.expired ? 'model' : 'local',
                dir: ROOT,
            });
        }

        if (req.method === 'GET' && p === '/api/sample') {
            const file = path.join(ROOT, 'novel.txt');
            const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
            return send(res, 200, { text });
        }

        if (req.method === 'GET' && p === '/api/mock') {
            const rd = (n) => JSON.parse(fs.readFileSync(path.join(MOCK_DIR, n), 'utf8'));
            return send(res, 200, { profile: rd('stage1.json'), script: rd('stage2.json'), storyboard: rd('stage3.json') });
        }

        if (req.method === 'POST' && /^\/api\/stage\/[123]$/.test(p)) {
            const stage = Number(p.slice(-1));
            const body = await readBody(req);
            // 约定 docs/api.md：engine 只能是 model / local，其他值 400 INVALID_PARAM
            if (body && body.engine !== undefined && body.engine !== 'model' && body.engine !== 'local') {
                return send(res, 400, { error: { code: 'INVALID_PARAM', message: '参数不合法：engine 只能是 model 或 local' } });
            }
            const job = stage === 1 ? startStage1(body) : stage === 2 ? startStage2(body) : startStage3(body);
            return send(res, 202, { jobId: job.id, stage });
        }

        if (req.method === 'GET' && p.startsWith('/api/job/')) {
            const id = p.split('/')[3];
            const job = jobs.get(id);
            if (!job) return send(res, 404, { error: { code: 'NO_JOB', message: '任务不存在或已过期' } });
            const since = Number(url.searchParams.get('since') || 0);
            return send(res, 200, {
                id: job.id, stage: job.stage, status: job.status, engine: job.engine || 'model',
                done: job.done, total: job.total,
                logs: job.logs.slice(since), logCount: job.logs.length,
                output: job.output, error: job.error,
                elapsed: (job.endedAt || Date.now()) - (job.startedAt || job.createdAt),
            });
        }

        if (req.method === 'POST' && p === '/api/save-result') {
            const body = await readBody(req);
            const dir = path.join(RUNS_DIR, `result-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`);
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify(body, null, 2), 'utf8');
            return send(res, 200, { ok: true, path: dir });
        }

        if (p.startsWith('/api/')) return send(res, 404, { error: { code: 'NOT_FOUND', message: '接口不存在' } });

        if (req.method === 'GET') return serveStatic(req, res, p);
        res.writeHead(405); res.end('method not allowed');
    } catch (e) {
        const err = classify(e);
        send(res, err.code === 'EMPTY_INPUT' ? 400 : err.code === 'INSUFFICIENT' ? 422 : 500, { error: err });
    }
});

server.listen(PORT, '127.0.0.1', () => {
    const t = tokenInfo();
    const cred = !t.hasToken ? '缺失（请运行 npm run login）' : t.expired ? `已过期（${t.expiresText}，请运行 npm run login）` : `有效至 ${t.expiresText}`;
    console.log(`\n  AIGC 小说影视化流水线\n  → http://localhost:${PORT}\n  凭证：${cred}\n`);
});
