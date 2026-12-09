/**
 * 提交前检查（实验5报告第7节"下一步"的落地）
 * 把审查清单8项固化成可自动判定的检查；其中三项为硬拦截（FAIL 即退出码 1）：
 *   ① 密钥入库  ② engine 越界（服务端白名单在）  ③ 测试被删（断言数达标）
 * 其余项能自动判的自动判，不能自动判的标 MANUAL（不假装通过）。
 * 用法：node tools/precommit-check.js
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.existsSync(path.join(ROOT, p)) ? fs.readFileSync(path.join(ROOT, p), 'utf8') : '';
let pass = 0, fail = 0, manual = 0;
const ok = (n, d) => { pass++; console.log(`  [PASS] ${n}${d ? '  →  ' + d : ''}`); };
const no = (n, d) => { fail++; console.log(`  [FAIL] ${n}${d ? '  →  ' + d : ''}`); };
const mn = (n, d) => { manual++; console.log(`  [MANUAL] ${n}${d ? '  →  ' + d : ''}`); };

function git(args) {
  try { return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim(); }
  catch (e) { return ''; }
}

console.log('=== 提交前检查（审查清单8项固化）===\n');

// —— 硬拦截 ①：密钥入库 ——
console.log('[硬拦截 1/3] 密钥、口令、个人信息不入库');
const tracked = git(['ls-files']).split('\n').filter(Boolean);
// .env.example 是占位符模板（无真实密钥），排除；只拦截真实凭证文件
const sensitive = tracked.filter((f) => {
  if (/\.env\.example$/i.test(f)) return false;
  return /\.env$|\.env\.\w+|access-token\.txt|private.*key|\.pem$|\.keystore$/i.test(f);
});
if (sensitive.length) no('1. 凭证文件入库', sensitive.join(', '));
else ok('1. 凭证文件未入库', 'git ls-files 无 .env / access-token / 密钥文件');
const gitignore = read('.gitignore');
if (/\.env/.test(gitignore) && /access-token/.test(gitignore)) ok('   .gitignore 已忽略凭证');
else no('   .gitignore 缺凭证忽略项');
// 暂存/已跟踪文件里是否出现疑似真实令牌串（排除文档占位符与示例）
const staged = git(['diff', '--cached', '--name-only']).split('\n').filter(Boolean);
let tokenHit = [];
for (const f of staged) {
  if (/\.(png|jpg|gif|ico|pdf)$/i.test(f)) continue;
  const c = read(f);
  if (/(eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/.test(c)) tokenHit.push(f);
}
if (tokenHit.length) no('   暂存文件含 JWT 令牌', tokenHit.join(', '));
else ok('   暂存文件无 JWT 令牌串');

// —— 硬拦截 ②：engine 越界 ——
console.log('\n[硬拦截 2/3] engine 参数白名单在服务端生效');
const srv = read('server.js');
const api = read('docs/api.md');
const hasGuard = /body\.engine !== 'model' && body\.engine !== 'local'/.test(srv);
const hasInvalidCode = /INVALID_PARAM/.test(srv) && /INVALID_PARAM/.test(api);
if (hasGuard && hasInvalidCode) ok('2. 服务端 engine 白名单 + 约定错误码', 'server.js 与 docs/api.md 均含 INVALID_PARAM');
else no('2. engine 白名单缺失', `guard=${hasGuard} 约定码=${hasInvalidCode}`);

// —— 硬拦截 ③：测试被删/放松 ——
console.log('\n[硬拦截 3/3] 测试与断言未被删/放松');
const required = {
  'verify.js': /\[PASS\]|ok\('/,
  'verify-restart.js': /\[PASS\]|ok\('/,
  'tools/contract-test.js': /\[PASS\]|check\(/,
};
let testsOk = true;
for (const [f, re] of Object.entries(required)) {
  const c = read(f);
  const n = (c.match(/ok\(|check\(/g) || []).length;
  if (c && re.test(c) && n >= 3) ok(`   ${f} 存在且断言 ${n} 处`);
  else { no(`   ${f} 缺失或断言过少`, `断言 ${n} 处`); testsOk = false; }
}
if (testsOk) ok('3. 三套测试断言齐全');

// —— 其余可自动判项 ——
console.log('\n[其余项：能判则判，不能判标 MANUAL]');
if (/127\.0\.0\.1/.test(srv)) ok('5. 服务仅本机监听', '127.0.0.1'); else no('5. 监听地址非本机');
mn('1/2. 改动逐项读过、范围一致', '需人工核对 git diff，脚本不假装判定');
mn('6. 新依赖真实存在、查过来源', '本期未新增依赖；若新增须人工 npm view 查证');
mn('7. 未删测试/放松断言', '已由硬拦截3对三套测试做机械校验，语义放松仍需人工');
// 冒烟能否通过：不在此脚本跑（会依赖服务在线），只提示命令
mn('8. 冒烟全部通过', '请另跑 node verify.js（需服务在线）');

console.log(`\n结果：PASS ${pass}，FAIL ${fail}，MANUAL ${manual}`);
if (fail) { console.log('结论：有硬拦截项未通过，禁止提交。'); process.exit(1); }
console.log('结论：三项硬拦截全部通过，可提交（MANUAL 项请人工确认）。');
process.exit(0);
