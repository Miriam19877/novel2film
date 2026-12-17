/**
 * 质量门禁：一条命令跑完全部检查（AGENTS.md R4 的唯一通过标准）
 * 用法：node tools/quality-gate.js   退出码 0 = 全绿；非 0 = 有检查未过。
 * 串联顺序：harness 规则 → 审查清单固化 → 长文本分段 → 本地引擎人名识别。
 * 四项均为纯静态/纯函数检查，无需服务在线；契约测试与冒烟测试需服务在线，另跑。
 */
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const NODE = process.execPath;

const steps = [
  ['harness 规则检查', 'tools/harness-check.js'],
  ['审查清单固化检查', 'tools/precommit-check.js'],
  ['长文本分段测试', 'tools/longtext-test.js'],
  ['本地引擎人名识别', 'tools/local-name-test.js'],
];

const failed = [];
for (const [name, script] of steps) {
  console.log(`\n===== ${name}：node ${script} =====`);
  const r = spawnSync(NODE, [script], { cwd: ROOT, encoding: 'utf8' });
  if (r.stdout) process.stdout.write(r.stdout);
  if (r.stderr) process.stderr.write(r.stderr);
  if (r.error) { console.log(`  [FAIL] 无法运行 ${script}: ${r.error.message}`); failed.push(name); }
  else if (r.status !== 0) failed.push(name);
}

console.log('\n===== 质量门禁汇总 =====');
if (failed.length) {
  console.log(`结果：FAIL — 未通过：${failed.join(' / ')}`);
  console.log('禁止提交。按失败信息修改后重跑本命令；不得改门禁脚本或删检查项让它变绿。');
  process.exit(1);
}
console.log(`结果：PASS — ${steps.length} 项检查全部通过，可提交。`);
process.exit(0);
