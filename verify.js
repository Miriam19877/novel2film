/**
 * 实测脚本（对应实验3报告第 4 节）
 * 用法：
 *   node verify.js          正常模式：成功1次 + 失败2次 + 违规数据2次 + 产物落盘
 *   node verify.js local    本地引擎模式：成功路径强制 engine=local（秒级跑通，验收用）
 *   node verify.js after    重启模式：产物是否仍在 + 旧任务是否失效
 * 结果同时写入 data/verify-output.txt
 */
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const BASE = 'http://127.0.0.1:3000';
const RUNS = path.join(ROOT, 'data', 'runs');
const LAST = path.join(ROOT, 'data', 'last-job.txt');
const OUT = path.join(ROOT, 'data', 'verify-output.txt');

const lines = [];
let pass = 0;
let fail = 0;

function say(s) { lines.push(s); console.log(s); }
function ok(name, detail) { pass++; say(`[PASS] ${name}${detail ? '  →  ' + detail : ''}`); }
function no(name, detail) { fail++; say(`[FAIL] ${name}${detail ? '  →  ' + detail : ''}`); }

async function call(p, opt = {}) {
    const r = await fetch(BASE + p, {
        method: opt.method || 'GET',
        headers: opt.body ? { 'Content-Type': 'application/json' } : undefined,
        body: opt.body ? JSON.stringify(opt.body) : undefined,
    });
    let json = null;
    try { json = await r.json(); } catch (_) { }
    return { code: r.status, json };
}

async function poll(id, ms = 90000) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
        const { code, json } = await call(`/api/job/${id}`);
        if (json && json.status && json.status !== 'running' && json.status !== 'queued') return { code, json };
        await new Promise((r) => setTimeout(r, 500));
    }
    return { code: 0, json: { status: 'timeout' } };
}

function newestRun() {
    if (!fs.existsSync(RUNS)) return null;
    const dirs = fs.readdirSync(RUNS)
        .map((d) => ({ d, t: fs.statSync(path.join(RUNS, d)).mtimeMs }))
        .sort((a, b) => b.t - a.t);
    return dirs.length ? path.join(RUNS, dirs[0].d) : null;
}

(async () => {
    const mode = process.argv[2] || '';        // '' | 'local' | 'after'
    const useLocal = mode === 'local';          // 本地引擎模式：成功路径与要素不足强制 engine=local
    const POLL_MS = useLocal ? 30000 : 300000;  // 本地秒级；真实模型给足 5 分钟

    say('=========== 实验3 实测 ===========');
    say('服务：' + BASE);
    say('模式：' + (useLocal ? '本地引擎（engine=local，秒级验收）' : mode === 'after' ? '重启验证' : '默认（按凭证自动选引擎）'));
    say('时间：' + new Date().toLocaleString('zh-CN'));
    say('');

    const h = await call('/api/health').catch(() => null);
    if (!h || !h.json || !h.json.ok) {
        say('[STOP] 服务没起来。先双击 start.bat，等浏览器打开页面后再运行本脚本。');
        return finish(1);
    }
    ok('0. 服务在线', `引擎=${h.json.engine}，凭证过期=${h.json.expired}`);
    say('');

    // ---------- ① 成功 ----------
    const text = fs.readFileSync(path.join(ROOT, 'novel.txt'), 'utf8');
    say(`① 成功调用：输入《压岁钱》节选 ${text.replace(/\s/g, '').length} 字${useLocal ? '（强制本地引擎）' : ''}`);
    const body1 = { text };
    if (useLocal) body1.engine = 'local';
    const s1 = await call('/api/stage/1', { method: 'POST', body: body1 });
    say('   POST /api/stage/1 → ' + s1.code + ' ' + JSON.stringify(s1.json));
    if (s1.code === 202 && s1.json.jobId) {
        const r = await poll(s1.json.jobId, POLL_MS);
        const o = (r.json && r.json.output) || {};
        const cs = o.characters || [];
        const sc = o.scenes || [];
        if (r.json.status === 'success' && cs.length >= 2 && sc.length >= 1) {
            ok('1. 成功路径与约定一致',
                `status=success, 角色 ${cs.length}（${cs.map((c) => c.name).join('/')}），场景 ${sc.length}`);
            if (Array.isArray(o.novel && o.novel.theme)) ok('   主题字段是数组（约定的 string[]）');
            else no('   主题字段类型不符', JSON.stringify(o.novel && o.novel.theme));
            fs.writeFileSync(LAST, JSON.stringify({ jobId: s1.json.jobId, at: Date.now() }), 'utf8');
        } else {
            no('1. 成功路径', `status=${r.json.status} 角色 ${cs.length} 场景 ${sc.length} ${JSON.stringify(r.json.error || '')}`);
        }
    } else {
        no('1. 成功路径未受理', s1.code + ' ' + JSON.stringify(s1.json));
    }
    say('');

    // ---------- ② 空输入 ----------
    say('② 失败调用：空输入');
    const e1 = await call('/api/stage/1', { method: 'POST', body: { text: '   ' } });
    say('   POST /api/stage/1 {"text":"   "} → ' + e1.code + ' ' + JSON.stringify(e1.json));
    if (e1.code === 400 && e1.json.error && e1.json.error.code === 'EMPTY_INPUT') {
        ok('2. 空输入被拒绝', `400 EMPTY_INPUT「${e1.json.error.message}」`);
    } else {
        no('2. 空输入', '期望 400 EMPTY_INPUT');
    }
    say('');

    // ---------- ③ 非小说文本 ----------
    say('③ 失败调用：非小说文本 hello world');
    const body3 = { text: 'hello world' };
    if (useLocal) body3.engine = 'local';
    const s2 = await call('/api/stage/1', { method: 'POST', body: body3 });
    say('   POST /api/stage/1 {"text":"hello world"} → ' + s2.code + ' ' + JSON.stringify(s2.json));
    if (s2.code === 202 && s2.json.jobId) {
        const r = await poll(s2.json.jobId, POLL_MS);
        const e = r.json.error || {};
        if (r.json.status === 'failed' && e.code === 'INSUFFICIENT') {
            ok('3. 要素不足判失败', `failed / INSUFFICIENT「${e.message}」`);
        } else {
            no('3. 要素不足', `status=${r.json.status} ${JSON.stringify(e)}`);
        }
    } else {
        no('3. 要素不足未受理', s2.code + ' ' + JSON.stringify(s2.json));
    }
    say('');

    // ---------- ④ 违规数据 ----------
    say('④ 违规数据：缺必填字段');
    const v1 = await call('/api/stage/2', { method: 'POST', body: { profile: { characters: [], scenes: [] } } });
    say('   POST /api/stage/2 空 profile → ' + v1.code + ' ' + JSON.stringify(v1.json));
    if (v1.code === 422) ok('4. 阶段2 缺必填被拒', '422 ' + v1.json.error.code);
    else no('4. 阶段2 缺必填', '期望 422');

    const v2 = await call('/api/stage/3', { method: 'POST', body: { profile: { characters: [{ name: '甲' }] } } });
    say('   POST /api/stage/3 缺 script → ' + v2.code + ' ' + JSON.stringify(v2.json));
    if (v2.code === 422) ok('5. 阶段3 缺必填被拒', '422 ' + v2.json.error.code);
    else no('5. 阶段3 缺必填', '期望 422');
    say('');

    // ---------- ⑤ 产物落盘 ----------
    const dir = newestRun();
    if (dir) {
        const f = path.join(dir, 'stage1_profile.json');
        if (fs.existsSync(f) && fs.statSync(f).size > 0) {
            ok('6. 产物已落盘', `data/runs/${path.basename(dir)}/stage1_profile.json ${fs.statSync(f).size} 字节`);
            fs.writeFileSync(path.join(ROOT, 'data', 'last-run.txt'), dir, 'utf8');
        } else {
            no('6. 产物落盘', '文件不存在或为空');
        }
    } else {
        no('6. 产物落盘', 'data/runs 为空');
    }

    say('');
    say('下一步（验证重启后数据仍在）：');
    say('  1) 关掉服务窗口（或 Ctrl+C），等于停止程序');
    say('  2) 重新双击 start.bat');
    say('  3) 双击 verify-restart.bat');
    finish(0);
})();

function finish(code) {
    const tail = `\n结果：PASS ${pass} 项，FAIL ${fail} 项\n`;
    console.log(tail);
    lines.push(tail);
    try {
        fs.mkdirSync(path.join(ROOT, 'data'), { recursive: true });
        fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
        console.log('已保存：data/verify-output.txt');
    } catch (_) { }
    process.exit(fail ? 1 : code);
}
