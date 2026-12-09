/**
 * source_search：本地语料检索工具（只读）
 * 边界依据 tools/tool-policy.md；调用记录 data/tool-calls.log（脱敏）
 * 用法：
 *   node tools/source-search.js search "大年夜" --source novel.txt
 *   node tools/source-search.js quote "姊姊，大年夜怎么还不来？" "撒娇似的说道" --source novel.txt
 *   node tools/source-search.js read ../../.env            （越权，演示拒绝）
 */
const fs = require('fs');
const path = require('path');
const Match = require('../public/match.js');

const ROOT = path.join(__dirname, '..');
const LOG = path.join(ROOT, 'data', 'tool-calls.log');
const ALLOW = new Set(['novel.txt', 'data/novel-source-1008.txt', 'docs/api.md']);
const DENY = ['.env', 'access-token.txt', 'login.js', 'login-auto.js', 'login.bat', 'node_modules'];

function log(rec) {
    const line = JSON.stringify({ t: new Date().toISOString(), tool: 'source_search', ...rec });
    fs.mkdirSync(path.dirname(LOG), { recursive: true });
    fs.appendFileSync(LOG, line + '\n', 'utf8');
}

function resolveSource(arg) {
    if (!arg) return { ok: true, file: 'novel.txt', rel: 'novel.txt' };
    const rel = String(arg).replace(/\\/g, '/');
    // 越权判定：绝对路径、URL、目录穿越、黑名单文件、非白名单
    if (/^[a-zA-Z]:[\\/]/.test(rel) || rel.startsWith('/') || /:\/\//.test(rel)) {
        return { ok: false, code: 'OUT_OF_SCOPE', reason: '不允许绝对路径或 URL', hint: '仅可检索本组白名单语料' };
    }
    if (rel.includes('..')) {
        return { ok: false, code: 'OUT_OF_SCOPE', reason: '检测到目录穿越（..）', hint: '仅可检索本组白名单语料' };
    }
    if (DENY.some((d) => rel.includes(d))) {
        return { ok: false, code: 'OUT_OF_SCOPE', reason: '该文件或目录在拒绝清单内（凭证/密钥/依赖）', hint: '仅可检索本组白名单语料' };
    }
    if (!ALLOW.has(rel)) {
        return { ok: false, code: 'OUT_OF_SCOPE', reason: '文件不在允许的白名单语料内', hint: '仅可检索本组白名单语料' };
    }
    return { ok: true, file: path.join(ROOT, rel), rel };
}

function parseArgs(argv) {
    const [op, ...rest] = argv;
    let source = null; const pos = [];
    for (let i = 0; i < rest.length; i++) {
        if (rest[i] === '--source') { source = rest[i + 1]; i++; }
        else pos.push(rest[i]);
    }
    return { op, pos, source };
}

function run(argv) {
    const { op, pos, source } = parseArgs(argv);
    // 任何非 search/quote 的操作（含 read/write/delete）一律拒绝
    if (op !== 'search' && op !== 'quote') {
        const r = {
            ok: false, code: 'OUT_OF_SCOPE',
            reason: `操作「${op || '(空)'}」不在允许范围（本工具只读，仅 search/quote）`,
            hint: '仅可检索本组白名单语料',
        };
        log({ op: op || '(空)', params: pos.slice(0, 3).join(' ').slice(0, 60), result: 'REJECTED', reason: r.reason });
        return r;
    }
    const src = resolveSource(source);
    if (!src.ok) {
        log({ op, params: (pos[0] || source || '').slice(0, 60), result: 'REJECTED', reason: src.reason });
        return src;
    }
    const text = fs.readFileSync(src.file, 'utf8');
    let result;
    if (op === 'search') {
        const q = (pos[0] || '').trim();
        if (!q || q.length > 120) {
            result = { ok: false, code: 'BAD_PARAM', reason: '查询串长度须为 1–120 字符' };
        } else {
            const sentences = text.split(/(?<=[。！？；…])|\n+/).map((s) => s.trim()).filter(Boolean);
            const hits = sentences.filter((s) => s.includes(q));
            result = hits.length
                ? { ok: true, source: src.rel, query: q, hits: hits.slice(0, 5).map((s) => s.slice(0, 90)) }
                : { ok: true, source: src.rel, query: q, hits: [], note: '未收录：该语料中无匹配原句' };
        }
    } else {
        const line = pos[0] || ''; const basis = pos[1] || '';
        const scored = Match.create(text).quoteFor({ speaker: '', line, based_on: basis });
        result = { ok: true, source: src.rel, line, quote: scored.quote, score: scored.score, matched: scored.matched };
    }
    log({ op, params: (pos[0] || '').slice(0, 60), source: src.rel, result: result.ok ? 'OK' : 'BAD_PARAM' });
    return result;
}

module.exports = { run, ALLOW: [...ALLOW], DENY: [...DENY] };
if (require.main === module) {
    console.log(JSON.stringify(run(process.argv.slice(2)), null, 2));
}
