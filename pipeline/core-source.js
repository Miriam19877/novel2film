/**
 * 小说 → 剧本 → 分镜 三段式流水线（支持长文本一次跑完）
 *
 *  阶段一 小说理解 + 角色档案  →  output/stage1_profile.json
 *  阶段二 剧本与对白           →  output/stage2_script.json
 *  阶段三 细致分镜             →  output/stage3_storyboard.json
 *  汇总                        →  output/result.json
 *
 * 长文本策略：
 *   1. 分段扫描（map）：按段切分后并发调用，支持断点缓存，失败自动重试
 *   2. 分级归约（reduce）：段结果按组逐级合并，避免单次提示词过长
 *   3. 分批生成：角色过多时分批写对白，对白过多时分批写分镜并携带前文保证连贯
 *
 * 用法（cmd / PowerShell 通用）：
 *   node pipeline.js novel.txt
 *   type novel.txt | node pipeline.js            :: cmd 管道输入
 *   Get-Content novel.txt -Raw | node pipeline.js   PowerShell 管道输入
 *   node pipeline.js novel.txt --model glm-5.3 --concurrency 4
 *   node pipeline.js novel.txt --fresh           # 忽略分段缓存重跑
 *   node pipeline.js --help
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { query } = require('@tencent-ai/agent-sdk');

// ==================================================================
// 配置与参数
// ==================================================================
const BASE_URL = process.env.CODEBUDDY_BASE_URL || 'https://www.workbuddy.ai/v2';
const OUT_DIR = path.join(__dirname, 'output');

// 可用模型由 tools/pick-model.js 探测后写入 model.txt
function readPickedModel() {
    try {
        const f = path.join(__dirname, '..', 'model.txt');
        if (fs.existsSync(f)) {
            const m = fs.readFileSync(f, 'utf8').trim();
            if (m) return m;
        }
    } catch { /* 忽略 */ }
    return 'fast-model';
}

// SDK 内部会 spawn("node") 启动 CLI，若当前进程 PATH 中没有 node 会报 ENOENT。
// 这里把正在运行的 node 所在目录补进 PATH，保证在 cmd / PowerShell / 双击运行时都能正常启动。
(function ensureNodeOnPath() {
    const exeDir = path.dirname(process.execPath);
    const key = process.platform === 'win32' ? 'Path' : 'PATH';
    const cur = process.env[key] || process.env.PATH || '';
    if (!cur.split(path.delimiter).includes(exeDir)) {
        const next = `${exeDir}${path.delimiter}${cur}`;
        process.env[key] = next;
        process.env.PATH = next;
    }
})();

function parseArgs(argv) {
    const flag = (name, def) => {
        const i = argv.indexOf(`--${name}`);
        return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : def;
    };
    const rest = argv.filter((a, i) => {
        if (!a.startsWith('--')) return true;
        return !['--model', '--concurrency', '--timeout', '--chunk'].includes(a) && !(argv[i - 1] || '').startsWith('--');
    });
    return {
        input: rest[0] || '',
        model: flag('model', process.env.CODEBUDDY_MODEL || readPickedModel()),
        concurrency: Number(flag('concurrency', 3)) || 3,
        timeoutMs: Number(flag('timeout', 8 * 60 * 1000)) || 480000,
        chunkSize: Number(flag('chunk', 0)) || 0,
        fresh: argv.includes('--fresh'),
        help: argv.includes('--help') || argv.includes('-h'),
    };
}
const ARGS = parseArgs(process.argv.slice(2));

const HELP = `
用法：node pipeline.js [文本文件或一段文本] [选项]

选项：
  --model <name>        模型，默认 hy3（可用 deepseek-v4.1-flash / glm-5.3 / kimi-k2.6 / hy4-preview）
  --concurrency <n>     分段扫描并发数，默认 3
  --timeout <ms>        单次 AI 调用超时毫秒，默认 480000（8 分钟）
  --chunk <n>           单段字数上限，默认按全文长度自适应
  --fresh               忽略分段的断点缓存，全部重算
  --help                显示本帮助

输入方式（三选一）：
  1. node pipeline.js novel.txt            文件（推荐长文本）
  2. node pipeline.js "一段小说文本"         命令行文本（cmd 单条命令上限约 8191 字符，长文本请转文件/管道）
  3. type novel.txt | node pipeline.js     管道输入（无长度限制）

输出：output/stage1_profile.json、stage2_script.json、stage3_storyboard.json、result.json
`;
if (ARGS.help) { console.log(HELP); process.exit(0); }

// ========== 凭证 ==========
const TOKEN_FILE = path.join(__dirname, 'access-token.txt');
function loadToken() {
    if (process.env.CODEBUDDY_AUTH_TOKEN) return process.env.CODEBUDDY_AUTH_TOKEN.trim();
    if (fs.existsSync(TOKEN_FILE)) return fs.readFileSync(TOKEN_FILE, 'utf8').trim();
    return '';
}
const token = loadToken();

// ========== 输入：文件 / 命令行 / 管道 ==========
function readStdin() {
    return new Promise(resolve => {
        if (process.stdin.isTTY) return resolve('');
        let data = '';
        process.stdin.setEncoding('utf8');
        process.stdin.on('data', c => { data += c; });
        process.stdin.on('end', () => resolve(data));
        process.stdin.on('error', () => resolve(data));
    });
}

const DEFAULT_PATH = path.join(__dirname, 'novel.txt');
async function resolveInput() {
    if (ARGS.input) {
        const asPath = path.isAbsolute(ARGS.input) ? ARGS.input : path.join(process.cwd(), ARGS.input);
        if (fs.existsSync(asPath) && fs.statSync(asPath).isFile()) {
            return { text: fs.readFileSync(asPath, 'utf8'), source: asPath };
        }
        return { text: ARGS.input, source: '命令行参数' };
    }
    const piped = (await readStdin()).trim();
    if (piped) return { text: piped, source: '管道输入' };
    if (fs.existsSync(DEFAULT_PATH)) return { text: fs.readFileSync(DEFAULT_PATH, 'utf8'), source: DEFAULT_PATH };
    return { text: '', source: '空' };
}

// ==================================================================
// 阶段契约：输入来源与输出字段约定（输出会被自动校验，不合规自动重跑）
// ==================================================================
const CATEGORY_ENUM = ['主角', '重要配角', '次要配角', '群像群体', '仅提及未出场'];

const SCHEMA_TEXT = {
    char: '{"name":"","aliases":[],"category":"","role_reason":"","gender":"","age_stage":"","identity":"","appearance":"","personality":[{"trait":"","evidence":""}],"biography":"","events":[{"scene":"","event":"","emotion":"","related":[]}],"relationships":[{"with":"","relation":""}]}',
    scene: '{"name":"","time":"","location":"","description":"","atmosphere":""}',
    novel: '{"title_guess":"","era":"","setting":"","theme":[],"tone":"","narrative_style":"","plot_summary":"","structure":[{"stage":"","content":"","time":""}],"conflicts":[{"type":"","description":""}],"symbols":[{"symbol":"","meaning":""}],"adaptation_notes":[]}',
    dialogue: '{"speaker":"","category":"","line":"","tone":"","emotion":"","subtext":"","based_on":""}',
    shot: '{"shot":1,"shot_size":"","camera":"","angle":"","duration_sec":3,"location":"","time":"","lighting_color":"","props":"","characters_in_frame":[],"action":"","expression":"","line":"","sound":"","transition":"","notes":""}',
};

const CONTRACTS = {
    // 分段扫描的中间产物
    chunk: {
        kind: 'object', required: ['characters', 'scenes'],
        fields: { characters: { itemRequired: ['name', 'category', 'personality', 'events'] }, scenes: { itemRequired: ['name'] } },
    },
    // 分级归约的中间产物：只合并去重，不得丢人
    merge: {
        kind: 'object', required: ['characters', 'scenes'],
        fields: { characters: { itemRequired: ['name', 'category'] }, scenes: { itemRequired: ['name'] } },
    },
    // 阶段1 最终产物
    stage1: {
        kind: 'object', required: ['novel', 'characters', 'scenes'],
        fields: {
            novel: { required: ['theme', 'tone', 'plot_summary', 'structure'] },
            characters: { itemRequired: ['name', 'category', 'personality', 'biography', 'events'] },
            scenes: { itemRequired: ['name', 'time', 'location', 'description'] },
        },
    },
    stage2: { kind: 'array', itemRequired: ['speaker', 'line', 'tone', 'emotion'] },
    stage3: { kind: 'array', itemRequired: ['shot', 'shot_size', 'camera', 'duration_sec', 'action', 'expression'] },
};

const STAGE_META = [
    {
        name: '阶段1 · 小说理解与角色档案',
        input: '小说原文 → 自动分段 → 并发扫描 → 分级归约',
        output: `{novel:${SCHEMA_TEXT.novel}, characters:[${SCHEMA_TEXT.char}], scenes:[${SCHEMA_TEXT.scene}]}`,
    },
    {
        name: '阶段2 · 剧本与对白（角色过多时自动分批）',
        input: '阶段1 的 characters + novel（主题/基调/结构）',
        output: `[${SCHEMA_TEXT.dialogue}]`,
    },
    {
        name: '阶段3 · 细致分镜（对白过多时自动分批，携带前文保证连贯）',
        input: '阶段2 剧本 + 阶段1 角色外貌/性格与场景',
        output: `[${SCHEMA_TEXT.shot}]`,
    },
];

// ==================================================================
// 工具函数
// ==================================================================
function chunkArray(arr, size) {
    const out = [];
    for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
    return out;
}

function splitIntoChunks(text, maxLen) {
    const paragraphs = text.split(/\n+/).map(s => s.trim()).filter(Boolean);
    const chunks = [];
    for (const p of paragraphs) {
        if (p.length <= maxLen) { chunks.push(p); continue; }
        let buf = '';
        for (const s of p.split(/(?<=[。！？；…])/)) {
            if (buf && buf.length + s.length > maxLen) { chunks.push(buf); buf = ''; }
            buf += s;
        }
        if (buf) chunks.push(buf);
    }
    return chunks.length ? chunks : [text];
}

function stripFence(text) {
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (fenced) return fenced[1].trim();
    const start = text.search(/[[{]/);
    const end = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'));
    return start >= 0 && end > start ? text.slice(start, end + 1) : text.trim();
}

function parseJson(text) {
    try { return JSON.parse(stripFence(text)); } catch { return null; }
}

const isEmpty = v => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

function validateContract(data, contract) {
    const problems = [];
    if (contract.kind === 'array') {
        if (!Array.isArray(data)) return ['输出应为 JSON 数组'];
        if (!data.length) return ['输出数组为空'];
        for (const field of contract.itemRequired || []) {
            const bad = data.filter(it => !it || typeof it !== 'object' || isEmpty(it[field]));
            if (bad.length) problems.push(`${bad.length}/${data.length} 个条目缺少字段 "${field}"`);
        }
        return problems;
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return ['输出应为 JSON 对象'];
    for (const field of contract.required || []) if (isEmpty(data[field])) problems.push(`缺少顶层字段 "${field}"`);
    for (const [field, sub] of Object.entries(contract.fields || {})) {
        const value = data[field];
        if (isEmpty(value)) continue;
        if (Array.isArray(value)) {
            for (const f of sub.itemRequired || []) {
                const bad = value.filter(it => !it || typeof it !== 'object' || isEmpty(it[f]));
                if (bad.length) problems.push(`${field} 中有 ${bad.length}/${value.length} 项缺少 "${f}"`);
            }
        } else if (typeof value === 'object') {
            for (const f of sub.required || []) if (isEmpty(value[f])) problems.push(`${field} 缺少 "${f}"`);
        }
    }
    for (const c of data.characters || []) {
        if (c && c.category && !CATEGORY_ENUM.includes(c.category)) {
            problems.push(`角色 "${c.name}" 的 category "${c.category}" 不合法，只能是：${CATEGORY_ENUM.join('/')}`);
        }
    }
    return problems;
}

// 并发 map，带完成进度与预计剩余时间
async function mapLimit(items, limit, worker, onDone) {
    const results = new Array(items.length);
    let cursor = 0, finished = 0;
    const total = items.length;
    const t0 = Date.now();
    const runners = Array.from({ length: Math.min(limit, total) }, async () => {
        while (true) {
            const i = cursor++;
            if (i >= total) break;
            results[i] = await worker(items[i], i);
            finished++;
            const elapsed = (Date.now() - t0) / 1000;
            const eta = (elapsed / finished) * (total - finished);
            onDone && onDone(i, { finished, total, elapsed, eta });
        }
    });
    await Promise.all(runners);
    return results;
}

// ==================================================================
// AI 调用：单次超时 + 契约校验 + 重试
// ==================================================================
async function callAI(prompt, tag = '') {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ARGS.timeoutMs);
    if (tag) console.log(`  → AI 调用${tag}...`);
    try {
        const response = query({
            prompt,
            options: {
                model: ARGS.model,
                maxTurns: 1,
                abortController: controller,
                env: {
                    CODEBUDDY_AUTH_TOKEN: token,
                    CODEBUDDY_BASE_URL: BASE_URL,
                    CODEBUDDY_SKIP_GIT_BASH_CHECK: '1',
                },
            },
        });
        let result = '';
        for await (const message of response) {
            if (message.type === 'assistant') {
                const block = message.message.content.find(c => c.type === 'text');
                if (block) result = block.text;
            }
        }
        return result;
    } finally {
        clearTimeout(timer);
    }
}

async function callAIWithContract(basePrompt, contract, { tag = '', maxAttempts = 3 } = {}) {
    let problems = [];
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const label = maxAttempts > 1 ? (attempt > 1 ? `${tag} 第${attempt}/${maxAttempts}次` : tag) : tag;
        const prompt = attempt === 1
            ? basePrompt
            : `${basePrompt}\n【修正要求】上一次的输出不符合约定，存在以下问题，请修正后重新输出完整JSON，且只输出JSON：\n${problems.map(p => '- ' + p).join('\n')}`;
        let raw = '';
        try {
            raw = await callAI(prompt, label);
        } catch (e) {
            problems = [`调用失败（超时或中断）：${e.message}`];
            console.log(`  ⚠️ ${label} 调用失败：${e.message}`);
            continue;
        }
        const data = parseJson(raw);
        if (!data) { problems = ['输出不是合法JSON（可能带代码块围栏、解释文字或被截断）']; continue; }
        problems = validateContract(data, contract);
        if (!problems.length) return data;
    }
    throw new Error(`${tag || '该步骤'} 连续 ${maxAttempts} 次不符合契约：${problems.join('；')}`);
}

// ==================================================================
// 阶段1：小说理解 + 角色档案 + 场景表
// ==================================================================
const CHUNK_SCHEMA_HINT = `{"characters":[${SCHEMA_TEXT.char}],"scenes":[${SCHEMA_TEXT.scene}]}`;

function chunkPrompt(chunk, i, total) {
    return `下面是小说文本的第 ${i + 1}/${total} 段。请逐字读完本段，穷举其中出现的每一个人物角色和每一个具体场景，并为每个人物建立细致的档案。
要求：
1. 不得省略、不得概括合并。只出场一次的角色（如厨子、李嫂、仆人等）也要列出。
2. 角色名称使用文本中的原始称呼（如"小妹""三妹""厨子"），不要自行改名；其他称呼写入 aliases。
3. category 只能取：${CATEGORY_ENUM.join(' / ')}。判定依据：出场篇幅、有无对白、是否推动情节。
4. personality 写 2-4 条具体性格特征，每条必须附原文依据 evidence，禁止只写"善良""活泼"这类空泛词。
5. biography 写身份、年龄阶段、家庭位置、来历处境；文本未交代处可依据时代背景合理推断，推断处标注"（推测）"。
6. events 记录本段该角色发生的事，每条含 scene / event / emotion / related。
7. 场景具体到地点或时空节点（如"厨房""十二月十五的家里""大年夜火堆旁"）。
只返回纯JSON，不要任何解释、不要使用代码块。
格式：${CHUNK_SCHEMA_HINT}
文本段落：${chunk}`;
}

async function scanChunks(chunks, cacheDir) {
    const fallbacks = [];
    let reused = 0;

    const results = await mapLimit(chunks, ARGS.concurrency, async (chunk, i) => {
        const cacheFile = path.join(cacheDir, `chunk-${i}.json`);
        if (!ARGS.fresh && fs.existsSync(cacheFile)) {
            try {
                const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
                if (cached && !validateContract(cached, CONTRACTS.chunk).length) { reused++; return cached; }
            } catch { /* 缓存损坏则重算 */ }
        }
        let parsed = null, raw = '';
        for (let attempt = 1; attempt <= 2 && !parsed; attempt++) {
            const label = attempt === 1 ? `第${i + 1}/${chunks.length}段` : `第${i + 1}/${chunks.length}段 重试`;
            try { raw = await callAI(chunkPrompt(chunk, i, chunks.length), label); } catch (e) { console.log(`  ⚠️ ${label} 调用失败：${e.message}`); continue; }
            parsed = parseJson(raw);
            if (parsed && validateContract(parsed, CONTRACTS.chunk).length) parsed = null;
        }
        if (parsed) {
            fs.writeFileSync(cacheFile, JSON.stringify(parsed), 'utf8');
            return parsed;
        }
        console.log(`  ⚠️ 第 ${i + 1} 段两次均未产出合规JSON，原文交给归并步骤补漏`);
        fallbacks.push(`【第 ${i + 1} 段原始输出】\n${raw}`);
        return null;
    }, (i, p) => {
        console.log(`  ✓ 进度 ${p.finished}/${p.total}（已用 ${Math.round(p.elapsed)}s，预计剩余 ${Math.round(p.eta)}s）`);
    });

    return { partials: results.filter(Boolean), fallbacks, reused };
}

function mergeRaw(list) {
    const uniqBy = (arr, key) => {
        const m = new Map();
        for (const it of arr || []) if (it && it[key]) m.set(it[key], it);
        return [...m.values()];
    };
    const charIndex = new Map();
    const scenes = [];
    const seenScene = new Set();
    for (const p of list) {
        for (const c of p.characters || []) {
            if (!c || !c.name) continue;
            const cur = charIndex.get(c.name);
            if (!cur) { charIndex.set(c.name, { ...c }); continue; }
            cur.aliases = [...new Set([...(cur.aliases || []), ...(c.aliases || [])])];
            cur.personality = uniqBy([...(cur.personality || []), ...(c.personality || [])], 'trait');
            cur.relationships = uniqBy([...(cur.relationships || []), ...(c.relationships || [])], 'with');
            cur.events = [...(cur.events || []), ...(c.events || [])];
            for (const f of ['appearance', 'biography', 'identity', 'age_stage', 'gender']) {
                if ((c[f] || '').length > (cur[f] || '').length) cur[f] = c[f];
            }
        }
        for (const s of p.scenes || []) {
            if (s && s.name && !seenScene.has(s.name)) { seenScene.add(s.name); scenes.push(s); }
        }
    }
    return { characters: [...charIndex.values()], scenes };
}

const MERGE_SCHEMA_HINT = `{"characters":[${SCHEMA_TEXT.char}],"scenes":[${SCHEMA_TEXT.scene}]}`;

// 分级归约：一次只合并一组，逐级向上，保证单次提示词不会过长
async function hierarchicalReduce(items, GROUP_SIZE = 8) {
    if (items.length <= GROUP_SIZE) return items;
    const groups = chunkArray(items, GROUP_SIZE);
    console.log(`  · 归约第 ${groups.length} 组 → 1 组（每组 ${GROUP_SIZE} 个分段结果）`);
    const reduced = [];
    for (let i = 0; i < groups.length; i++) {
        const local = mergeRaw(groups[i]);
        const prompt = `下面是同一篇小说若干连续片段的抽取结果。请做去重合并：
1. 同一实体的不同称呼合并为一条，其余称呼写入 aliases，保留最准确的名称。
2. 逐角色保留 personality / events / relationships 的全部条目，不得丢弃任何角色或事件。
3. 场景按名称去重，合并描述。
只返回纯JSON，不要任何解释、不要使用代码块。
格式：${MERGE_SCHEMA_HINT}
待合并数据：${JSON.stringify(local)}`;
        const merged = await callAIWithContract(prompt, CONTRACTS.merge, { tag: `归约${i + 1}/${groups.length}` });
        reduced.push(merged);
    }
    return await hierarchicalReduce(reduced, GROUP_SIZE);
}

async function understandNovel(text, chunksSource, profileLite) {
    const DIRECT_LIMIT = 8000;
    if (text.length <= DIRECT_LIMIT) {
        const prompt = `请通读下面的小说全文，输出对这篇小说的理解，供后续改编为剧本与分镜使用。只返回纯JSON，不要任何解释、不要使用代码块。
字段要求：
- title_guess：标题推断（文本未给出则标注"（推测）"）
- era：时代背景（含推测标注）
- setting：空间环境设定
- theme：主题思想数组，2-4 条
- tone：整体基调（如 温馨怀旧 / 冷峻荒诞）
- narrative_style：叙事风格与视角
- plot_summary：情节梗概（长文不超过 300 字）
- structure：叙事结构数组，按文本顺序分幕，每幕 {stage, content, time}
- conflicts：矛盾冲突数组，每条 {type, description}（type 取 人物内心 / 人与人 / 人与环境）
- symbols：意象符号数组，每条 {symbol, meaning}
- adaptation_notes：影视化改编建议（视角、节奏、视听风格），3-5 条
格式：${SCHEMA_TEXT.novel}
小说全文：${text}`;
        return await callAIWithContract(prompt, { kind: 'object', required: ['novel'], fields: { novel: { required: ['theme', 'tone', 'plot_summary', 'structure'] } } }, { tag: '小说理解' })
            .then(r => r.novel)
            .catch(() => null);
    }

    // 全文过长：先分级压缩情节脉络，再据此做整体理解
    const groups = chunkArray(chunksSource, 10);
    const digests = [];
    for (let i = 0; i < groups.length; i++) {
        const prompt = `下面是长篇小说的一批连续段落。请用 300 字以内概括这段情节脉络：发生了什么、涉及哪些人物、在何处何时发生、情绪走向。只返回纯JSON。
格式：{"summary":"","persons":[],"places":[]}
段落内容：${groups[i].join('\n')}`;
        try {
            const d = parseJson(await callAI(prompt, `情节压缩${i + 1}/${groups.length}`));
            if (d) digests.push(d);
        } catch { /* 单组失败不阻断 */ }
    }
    const prompt = `下面是一部长篇的分段情节脉络。请据此输出对整篇小说的理解，供改编为剧本与分镜使用。只返回纯JSON，不要任何解释。
字段要求：title_guess / era / setting / theme（2-5 条）/ tone / narrative_style / plot_summary（不超过 300 字）/ structure（按文本顺序分幕，每幕 {stage, content, time}）/ conflicts（每条 {type, description}，type 取 人物内心 / 人与人 / 人与环境）/ symbols（每条 {symbol, meaning}）/ adaptation_notes（3-5 条）。
格式：${SCHEMA_TEXT.novel}
【分段情节脉络】${JSON.stringify(digests)}
【角色概览】${JSON.stringify((profileLite.characters || []).map(c => ({ name: c.name, category: c.category, events: (c.events || []).length })))}
【场景概览】${JSON.stringify((profileLite.scenes || []).map(s => s.name))}`;
    const wrap = await callAIWithContract(
        prompt,
        { kind: 'object', required: ['theme', 'tone', 'plot_summary', 'structure'] },
        { tag: '小说理解（长文）' }
    );
    return wrap;
}

async function stage1(ctx) {
    const { inputText, inputSource, cacheDir } = ctx;
    const chunkSize = ARGS.chunkSize || (inputText.length > 20000 ? 800 : 500);
    const chunks = splitIntoChunks(inputText, chunkSize);
    console.log(`\n【阶段1】小说理解与角色档案 ｜ 输入：${inputSource}（${inputText.length} 字）`);
    console.log(`  · 切分 ${chunks.length} 段（每段上限 ${chunkSize} 字）｜并发 ${ARGS.concurrency} ｜单次超时 ${Math.round(ARGS.timeoutMs / 1000)}s`);

    const scanned = await scanChunks(chunks, cacheDir);
    const partials = scanned.partials.filter(Boolean);
    if (scanned.reused) console.log(`  · 复用断点缓存 ${scanned.reused} 段`);
    if (!partials.length) throw new Error('全部分段均未产出合规结果，请检查网络、模型名或降低并发后重试');

    const reduced = await hierarchicalReduce(partials);
    const merged = mergeRaw(reduced.length ? reduced : partials);
    console.log(`  · 归并前：${merged.characters.length} 个角色 / ${merged.scenes.length} 个场景`);

    console.log('  → AI 调用（小说理解）...');
    const novel = await understandNovel(inputText, chunks, merged) || { plot_summary: '（未能生成小说理解，已跳过）', theme: [], structure: [] };

    const prompt = `你是文学改编顾问。下面是同一篇小说的"分段抽取结果"和"小说理解"。请输出全篇统一的最终档案。
处理要求：
1. 同一实体的不同称呼合并为一条（如"三妹"与"二姊"），保留最准确的称呼，其余写入 aliases。
2. 把"孩子们""大人们"这类群体概括拆成文本中实际出现的具体人物；确无具体称呼的保留群体条目，category 标为"群像群体"。
3. 每个角色判定 category，取值只能是：${CATEGORY_ENUM.join(' / ')}；并用 role_reason 一句话说明理由（依据出场篇幅、有无对白、是否推动情节）。
4. personality：每角色 3-5 条性格特征，每条附原文依据 evidence，覆盖性情、待人方式、欲望与弱点。
5. biography：写清身份、年龄阶段、家庭位置、来历处境与人物弧光，未交代处可推断并标注"（推测）"。
6. events：按文本时间顺序排列该角色经历的全部事件，每条含 scene / event / emotion / related。
7. scenes：整理场景表，每条含 name / time / location / description / atmosphere。
8. novel：原样保留下面给出的小说理解，不要改写。
9. 输出必须包含全部角色，一个都不能丢。
只返回纯JSON，不要任何解释、不要使用代码块。
格式：{"novel":${SCHEMA_TEXT.novel},"characters":[${SCHEMA_TEXT.char}],"scenes":[${SCHEMA_TEXT.scene}]}
【小说理解】${JSON.stringify(novel)}
【归并结果】${JSON.stringify(merged)}${scanned.fallbacks.length ? `\n【未解析的原始输出，请从中补漏】\n${scanned.fallbacks.join('\n')}` : ''}`;

    const result = await callAIWithContract(prompt, CONTRACTS.stage1, { tag: '阶段1归并' });
    if (Array.isArray(result.novel?.theme) && !result.novel.theme.length && novel.theme) result.novel = novel;
    return result;
}

// ==================================================================
// 阶段2：剧本与对白（输入 = 阶段1；角色过多时自动分批）
// ==================================================================
async function stage2(profile, SpeakerBatch = 8) {
    const total = profile.characters.length;
    const batches = chunkArray(profile.characters, SpeakerBatch);
    console.log(`\n【阶段2】剧本与对白 ｜ 输入：阶段1 的 ${total} 个角色 + novel ｜ 分 ${batches.length} 批生成`);

    const base = {
        novel: {
            theme: profile.novel.theme, tone: profile.novel.tone,
            plot_summary: profile.novel.plot_summary, structure: profile.novel.structure,
        },
        scenes: profile.scenes.map(s => ({ name: s.name, time: s.time, location: s.location, description: s.description })),
    };
    const all = [];
    for (let i = 0; i < batches.length; i++) {
        const payload = {
            ...base,
            characters: batches[i].map(c => ({
                name: c.name, aliases: c.aliases, category: c.category, age_stage: c.age_stage,
                identity: c.identity, personality: c.personality, biography: c.biography, events: c.events,
            })),
        };
        const prompt = `你是编剧。下面是小说的"理解"与"本批角色档案"（全剧共 ${total} 个角色，本批是第 ${i + 1}/${batches.length} 批）。请为本批每个角色各写一段对白，每人恰好一段，不得漏人、不得新增角色。
写作要求：
1. 对白必须体现该角色的 category、personality 中的具体性格特征、biography 中的身份处境，并呼应其 events 中真实发生的事。
2. 口吻贴合年龄与身份（稚童的奶音与撒娇、少女的温婉、仆人的市井与分镜、长辈的慈和）。
3. 可含少量括号内的动作/神态提示，便于后续分镜；不要写成旁白。
4. line 控制在 1-3 句；其余字段说明语气、情绪、潜台词与依据。
5. 整体基调须贴合 novel.tone。
只返回纯JSON数组，不要任何解释、不要使用代码块。
格式：[${SCHEMA_TEXT.dialogue}]
输入数据：${JSON.stringify(payload)}`;
        const part = await callAIWithContract(prompt, CONTRACTS.stage2, { tag: `阶段2 ${i + 1}/${batches.length}` });
        all.push(...part);
    }
    // 按 speaker 去重，保持首次出现顺序
    const seen = new Set();
    const script = [];
    for (const item of all) {
        if (!item || !item.speaker || seen.has(item.speaker)) continue;
        seen.add(item.speaker);
        script.push(item);
    }
    const missing = profile.characters.map(c => c.name).filter(n => !seen.has(n));
    if (missing.length) console.log(`  ⚠️ 以下角色未生成对白：${missing.join('、')}`);
    return script;
}

// ==================================================================
// 阶段3：细致分镜（输入 = 阶段2 + 阶段1；对白过多时自动分批并保持连贯）
// ==================================================================
async function stage3(script, profile, LineBatch = 6) {
    const batches = chunkArray(script, LineBatch);
    console.log(`\n【阶段3】细致分镜 ｜ 输入：阶段2 的 ${script.length} 段对白 + 阶段1 角色与场景 ｜ 分 ${batches.length} 批生成`);

    const base = {
        tone: profile.novel.tone,
        adaptation_notes: profile.novel.adaptation_notes,
        characters: profile.characters.map(c => ({
            name: c.name, category: c.category, appearance: c.appearance, age_stage: c.age_stage, personality: c.personality,
        })),
        scenes: profile.scenes.map(s => ({ name: s.name, time: s.time, location: s.location, atmosphere: s.atmosphere })),
    };

    const board = [];
    let cursor = 0;
    let prevTail = '';
    for (let i = 0; i < batches.length; i++) {
        const isFirst = i === 0;
        const isLast = i === batches.length - 1;
        const prompt = `你是分镜导演。请根据下面的"剧本对白（本批第 ${i + 1}/${batches.length} 批）"与"角色档案/场景"，输出本批的分镜表。
分镜规则：
1. 每句对白至少对应 1 个镜头；需要表现对话双方反应时，可拆为正打、反打或反应特写，本批镜头数不超过 ${LineBatch * 2} 个。
2. ${isFirst ? '本批为全片开头，请用 1 个建立镜头交代整体环境。' : `本批承接上一批，镜头序号从 ${cursor + 1} 开始；请与前文保持视线匹配与动作衔接，前文末尾为：${prevTail}`}
3. ${isLast ? '本批为全片结尾，请在最后加 1 个收束镜头（大远景或空镜）收尾，并给该镜 transition 填"黑场"。' : '本批不要收尾，留出余韵供下一批衔接。'}
4. 字段必须具体可执行，禁止"唯美""感人"这类空泛词；动作细化到肢体、眼神、走位；写明机位、镜头运动与时长。
5. 视听风格贴合 tone 与 adaptation_notes。
只返回纯JSON数组，不要任何解释、不要使用代码块。
格式：[${SCHEMA_TEXT.shot}]
输入数据：${JSON.stringify({ ...base, previous_context: prevTail, script: batches[i] })}`;

        const part = await callAIWithContract(prompt, CONTRACTS.stage3, { tag: `阶段3 ${i + 1}/${batches.length}` });
        for (const s of part) {
            s.shot = ++cursor;
            board.push(s);
        }
        const tail = part[part.length - 1];
        prevTail = tail ? `第${tail.shot || cursor}镜 ${tail.location || ''} ${tail.shot_size || ''} 画面：${(tail.action || '').slice(0, 40)}　转场：${tail.transition || ''}` : '';
    }
    return board;
}

// ==================================================================
// 主流程：一次运行跑完整条流水线
// ==================================================================
function saveJson(name, data) {
    const file = path.join(OUT_DIR, name);
    fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
    return file;
}

async function runPipeline() {
    if (ARGS.help) return;
    if (!token) {
        console.error('❌ 未找到凭证，请先运行：node login.js');
        process.exitCode = 1;
        return;
    }
    const { text, source } = await resolveInput();
    if (!text || !text.trim()) {
        console.error('❌ 没有收到输入文本。用法：node pipeline.js novel.txt ｜ type novel.txt | node pipeline.js');
        process.exitCode = 1;
        return;
    }

    fs.mkdirSync(OUT_DIR, { recursive: true });
    const hash = crypto.createHash('md5').update(`${ARGS.model}|${ARGS.chunkSize}|${text}`).digest('hex').slice(0, 12);
    const cacheDir = path.join(OUT_DIR, '.cache', hash);
    fs.mkdirSync(cacheDir, { recursive: true });

    console.log('===== 流水线契约 =====');
    STAGE_META.forEach(s => {
        console.log(`\n${s.name}`);
        console.log(`  输入：${s.input}`);
        console.log(`  输出：${s.output}`);
    });
    console.log(`\n模型：${ARGS.model} ｜ 输入：${source}（${text.length} 字）｜ 输出目录：${OUT_DIR}`);

    const started = Date.now();
    try {
        const profile = await stage1({ inputText: text, inputSource: source, cacheDir });
        const f1 = saveJson('stage1_profile.json', profile);
        console.log(`✅ 阶段1 完成：${profile.characters.length} 个角色 / ${profile.scenes.length} 个场景 → ${f1}`);

        const script = await stage2(profile);
        const f2 = saveJson('stage2_script.json', script);
        console.log(`✅ 阶段2 完成：${script.length} 段对白 → ${f2}`);

        const storyboard = await stage3(script, profile);
        const f3 = saveJson('stage3_storyboard.json', storyboard);
        const totalSec = storyboard.reduce((s, x) => s + (Number(x.duration_sec) || 0), 0);
        console.log(`✅ 阶段3 完成：${storyboard.length} 个镜头 / 约 ${totalSec} 秒 → ${f3}`);

        const resultFile = saveJson('result.json', {
            meta: {
                source, text_length: text.length, model: ARGS.model,
                generated_at: new Date().toISOString(),
                elapsed_sec: Math.round((Date.now() - started) / 1000),
            },
            novel: profile.novel, characters: profile.characters, scenes: profile.scenes, script, storyboard,
        });

        console.log('\n===== 汇总 =====');
        const byCat = {};
        for (const c of profile.characters) byCat[c.category] = (byCat[c.category] || 0) + 1;
        console.log('角色分类：', Object.entries(byCat).map(([k, v]) => `${k}×${v}`).join('  '));
        console.log('角色名单：', profile.characters.map(c => c.name).join('、'));
        console.log('场景：', profile.scenes.map(s => s.name).join('、'));
        console.log(`总分镜时长：约 ${totalSec} 秒`);
        console.log(`\n🎉 整条流水线跑通（耗时 ${Math.round((Date.now() - started) / 1000)} 秒）→ ${resultFile}`);
    } catch (error) {
        console.error('\n❌ 流水线运行出错：', error.message);
        console.error('   分段结果已缓存，修复后重跑会自动跳过已完成的段落（加 --fresh 可全部重算）');
        process.exitCode = 1;
    }
}

runPipeline();
