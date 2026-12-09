/**
 * 契约测试：依据 docs/api.md（v1，唯一约定）编写，不 import 任何业务实现。
 * 约定字段、类型、错误码在此处硬编码，代表"文档要求的样子"；
 * 被测对象是通过 HTTP 暴露的接口。文档变了我才改这里，代码变了这里不改。
 * 用法：node tools/contract-test.js        正常模式
 *       node tools/contract-test.js red    故意把 characters 改错，演示红灯
 */
const BASE = 'http://127.0.0.1:3000';

// —— 来自 docs/api.md 的约定 ——
const CONTRACT = {
  successStatuses: ['running', 'success', 'failed'],
  engineValues: ['model', 'local'],
  novel: {
    title_guess: 'string', theme: 'array', plot_summary: 'string', engine: 'string',
  },
  character: {
    name: 'string', category: 'string', identity: 'string', personality: 'array', dialogue_count: 'number',
  },
  scene: { name: 'string', location: 'string', description: 'string' },
  errorCodes: ['EMPTY_INPUT', 'INVALID_PARAM', 'INSUFFICIENT', 'BAD_JSON', 'TIMEOUT', 'AUTH', 'NETWORK', 'INTERRUPTED', 'NO_JOB'],
};

let charsField = 'characters';              // 约定字段名；red 模式改错
const isType = (v, t) => t === 'array' ? Array.isArray(v) : typeof v === t && v !== '';
let pass = 0, fail = 0;
function check(cond, label, detail) {
  if (cond) { pass++; console.log('  [PASS] ' + label); }
  else { fail++; console.log('  [FAIL] ' + label + (detail ? ' → ' + detail : '')); }
}
function checkShape(obj, shape, prefix) {
  for (const [k, t] of Object.entries(shape)) {
    check(isType(obj && obj[k], t), `${prefix}.${k} 类型=${t}`, `实际=${JSON.stringify(obj && obj[k])}`);
  }
}

async function call(p, body) {
  const r = await fetch(BASE + p, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null; try { json = await r.json(); } catch (_) { }
  return { code: r.status, json };
}
async function poll(id) {
  for (let i = 0; i < 200; i++) {
    const { json } = await call('/api/job/' + id);
    if (json && json.status !== 'running' && json.status !== 'queued') return json;
    await new Promise((r) => setTimeout(r, 300));
  }
  return { status: 'timeout' };
}

(async () => {
  if (process.argv[2] === 'red') charsField = 'charactars';   // 故意拼写错误
  console.log(`=== 契约测试（依据 docs/api.md；characters 字段=${charsField}）===`);

  console.log('\n[1] 成功产物字段齐全、类型正确');
  const text = require('fs').readFileSync(require('path').join(__dirname, '..', 'novel.txt'), 'utf8');
  const s = await call('/api/stage/1', { text, engine: 'local' });
  check(s.code === 202 && !!s.json.jobId, 'POST /api/stage/1 → 202 + jobId', JSON.stringify(s.json));
  const job = await poll(s.json.jobId);
  check(job.status === 'success', 'status 为 success', job.status);
  check(CONTRACT.engineValues.includes(job.engine), `engine ∈ ${JSON.stringify(CONTRACT.engineValues)}`, job.engine);
  checkShape(job.output && job.output.novel, CONTRACT.novel, 'output.novel');
  const cs = job.output && job.output[charsField];
  check(Array.isArray(cs) && cs.length >= 2, `${charsField} 是数组且 ≥2 条`, `实际 ${Array.isArray(cs) ? cs.length : typeof cs} 条`);
  if (Array.isArray(cs) && cs[0]) checkShape(cs[0], CONTRACT.character, `${charsField}[0]`);
  const sc = job.output && job.output.scenes;
  check(Array.isArray(sc) && sc.length >= 1, 'scenes 是数组且 ≥1 条', `实际 ${Array.isArray(sc) ? sc.length : typeof sc} 条`);
  if (Array.isArray(sc) && sc[0]) checkShape(sc[0], CONTRACT.scene, 'scenes[0]');

  console.log('\n[2] 失败种类在约定之内');
  const e = await call('/api/stage/1', { text: '   ' });
  check(e.code === 400 && CONTRACT.errorCodes.includes(e.json.error && e.json.error.code),
    '空输入 400 且错误码在约定集合内', `${e.code} ${JSON.stringify(e.json.error)}`);
  const bad = await call('/api/stage/1', { text: '测试文本甲乙', engine: 'evil' });
  check(bad.code === 400 && bad.json.error.code === 'INVALID_PARAM',
    '非法 engine 400 INVALID_PARAM（约定内）', `${bad.code} ${JSON.stringify(bad.json.error)}`);

  console.log(`\n结果：PASS ${pass}，FAIL ${fail}`);
  process.exit(fail ? 1 : 0);
})();
