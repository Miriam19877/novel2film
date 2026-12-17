/**
 * harness 规则检查（AGENTS.md 的机器执行者）
 * 把 R1 范围 / R2 禁区 / R3 密钥 / R5 约定先行 / R6 测试完整 做成硬检查。
 * 违反任一项 → 非 0 退出并打印原因。用法：node tools/harness-check.js
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.existsSync(path.join(ROOT, p)) ? fs.readFileSync(path.join(ROOT, p), 'utf8') : '';
let pass = 0, fail = 0;
const ok = (n, d) => { pass++; console.log(`  [PASS] ${n}${d ? '  →  ' + d : ''}`); };
const no = (n, d) => { fail++; console.log(`  [FAIL] ${n}${d ? '  →  ' + d : ''}`); };
const git = (args) => { try { return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }); } catch { return ''; } };

const ALLOW = [
  /^server\.js$/, /^pipeline\//, /^public\//, /^docs\/api\.md$/,
  /^tools\//, /^README\.md$/, /^AGENTS\.md$/, /^package\.json$/, /^[^/]+\.bat$/, /^[^/]+\.md$/,
  // 项目根目录的既有脚本（登录/自测入口），允许改动
  /^(login|login-auto|verify|verify-restart|ping|selftest)\.js$/,
  // 可用模型配置（由 fix-model.bat 探测写入，内容仅模型名、无凭证）
  /^model\.txt$/,
];
const FORBID = [/^data\//, /^shots\//, /^node_modules\//, /^\.git\//, /(^|\/)\.env$/, /access-token\.txt$/];

console.log('=== harness 规则检查 ===\n');

// R1 范围 + R2 禁区：已跟踪改动 + 未忽略的新文件
console.log('[R1/R2] 改动范围与禁区');
const changed = new Set([
  ...git(['diff', '--name-only', 'HEAD']).split('\n'),
  ...git(['ls-files', '--others', '--exclude-standard']).split('\n'),
].map((s) => s.trim()).filter(Boolean));
const outside = [...changed].filter((f) => !ALLOW.some((re) => re.test(f)));
const forbidden = [...changed].filter((f) => FORBID.some((re) => re.test(f)));
if (outside.length) no('R1 越界改动', outside.join(', '));
else ok('R1 改动均在白名单内', `${changed.size} 个文件`);
if (forbidden.length) no('R2 禁区被改动', forbidden.join(', '));
else ok('R2 禁区未改动', 'data/ shots/ node_modules/ .git/ 凭证均未动');

// R3 密钥：跟踪/暂存文件里出现凭证文件名或 JWT 串（排除占位模板）
console.log('\n[R3] 密钥与凭证不入库');
const tracked = git(['ls-files']).split('\n').filter(Boolean);
const secretFiles = tracked.filter((f) => !/\.env\.example$/i.test(f) && /(\.env$|\.env\.\w+|access-token\.txt$|\.pem$|\.keystore$|private.*key)/i.test(f));
if (secretFiles.length) no('R3 凭证文件入库', secretFiles.join(', ')); else ok('R3 凭证文件未入库');
const staged = git(['diff', '--cached', '--name-only']).split('\n').filter(Boolean);
let jwt = [];
for (const f of staged) { if (/\.(png|jpg|gif|ico|pdf)$/i.test(f)) continue; if (/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/.test(read(f))) jwt.push(f); }
if (jwt.length) no('R3 暂存含 JWT 令牌', jwt.join(', ')); else ok('R3 暂存无 JWT 令牌串');
const gi = read('.gitignore');
if (/\.env/.test(gi) && /access-token/.test(gi)) ok('R3 .gitignore 已忽略凭证'); else no('R3 .gitignore 缺凭证忽略项');

// R5 约定先行：server.js 实际错误码 ⊆ docs/api.md 错误码表
console.log('\n[R5] 错误码约定先行');
const srv = read('server.js'), api = read('docs/api.md');
const srvCodes = new Set([...srv.matchAll(/code:\s*'([A-Z][A-Z0-9_]+)'/g)].map((m) => m[1]));
const apiCodes = new Set([...api.matchAll(/`([A-Z][A-Z0-9_]+)`\s*\|\s*\d{3}/g)].map((m) => m[1]));
const extra = [...srvCodes].filter((c) => !apiCodes.has(c));
if (extra.length) no('R5 实现有、文档无的错误码', extra.join(', '));
else ok('R5 错误码全部在约定表内', `实现 ${srvCodes.size} 个 / 约定 ${apiCodes.size} 个`);

// R6 测试完整
console.log('\n[R6] 测试断言未被删/放松');
const tests = { 'verify.js': 3, 'verify-restart.js': 3, 'tools/contract-test.js': 3 };
let tOk = true;
for (const [f, min] of Object.entries(tests)) {
  const n = (read(f).match(/ok\(|check\(/g) || []).length;
  if (n >= min) ok(`   ${f} 断言 ${n} 处`); else { no(`   ${f} 断言过少`, `${n} < ${min}`); tOk = false; }
}
if (tOk) ok('R6 三套测试断言齐全');

console.log(`\n结果：PASS ${pass}，FAIL ${fail}`);
if (fail) { console.log('结论：harness 规则被违反，禁止提交。'); process.exit(1); }
console.log('结论：harness 规则全部通过。');
process.exit(0);
