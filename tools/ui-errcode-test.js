/**
 * 改动二自测：错误框展示错误码（纯静态检查，无需服务）
 * 断言：app.js 的 showErr 渲染 err.code；style.css 有 .errbox .code 样式；
 *       docs/api.md 里页面用到的错误码都有提示文字（非空）。
 * 用法：node tools/ui-errcode-test.js
 */
const fs = require('fs');
const path = require('path');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
let pass = 0, fail = 0;
const check = (c, label) => { if (c) { pass++; console.log('  [PASS] ' + label); } else { fail++; console.log('  [FAIL] ' + label); } };

console.log('=== 改动二自测：错误码可视化 ===\n');
const app = read('public/app.js');
const css = read('public/style.css');
const api = read('docs/api.md');

check(/showErr\([\s\S]*?err\.code/.test(app), 'showErr 渲染 err.code');
check(/class="code"/.test(app), '错误框含 code 徽标节点');
check(/\.errbox\s+\.code/.test(css), 'style.css 定义 .errbox .code 样式');

// 页面可能出现的错误码：在 app.js 中以字符串出现的错误码
const codes = [...new Set([...app.matchAll(/'(EMPTY_INPUT|INVALID_PARAM|INSUFFICIENT|BAD_JSON|TIMEOUT|AUTH|NETWORK|INTERRUPTED|NO_JOB|MODEL_ERROR|NOT_FOUND)'/g)].map(m => m[1]))];
for (const code of codes) {
  // 约定表里该码那一行有非空提示文字（第四列非空）
  const row = api.split('\n').find(l => l.includes('`' + code + '`'));
  const hint = row ? (row.split('|').slice(-2)[0] || '').trim() : '';
  check(!!row && hint.length > 0, `约定表含 ${code} 且提示非空`);
}
console.log(`\n结果：PASS ${pass}，FAIL ${fail}`);
process.exit(fail ? 1 : 0);
