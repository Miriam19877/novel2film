/**
 * 长文本分段测试（实验4遗留三 / 长文本与分段的落地验证）
 * 分两部分，均不依赖模型凭证：
 *   A. 纯函数：core.splitIntoChunks 对 2 万字以上文本切分正确（不丢字、段长受控、句边界）
 *   B. 本地引擎：2.4 万字走完 stage1/2/3，产物达标（角色≥2、分镜≥10、原文可回溯）
 * 用法：node tools/longtext-test.js
 */
const fs = require('fs');
const path = require('path');
const core = require('../pipeline/core');
const local = require('../pipeline/local');

const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
const ok = (n, d) => { pass++; console.log(`  [PASS] ${n}${d ? '  →  ' + d : ''}`); };
const no = (n, d) => { fail++; console.log(`  [FAIL] ${n}${d ? '  →  ' + d : ''}`); };

// 构造 2 万字以上文本（复用主输入，加段号）
function makeLong(min) {
  const unit = fs.readFileSync(path.join(ROOT, 'novel.txt'), 'utf8');
  let t = ''; let i = 1;
  while (t.length < min) { t += `\n\n【第${i}段】\n` + unit; i++; }
  return t.slice(0, min);
}

console.log('=== 长文本分段测试 ===\n');
const text = makeLong(24000);
console.log(`输入 ${text.length} 字\n`);

console.log('[A] 分段纯函数（core.splitIntoChunks）');
const chunks = core.splitIntoChunks(text, 4000);
const rejoin = chunks.join('');
const original = text.split(/\n+/).map((s) => s.trim()).filter(Boolean).join('');
const noLoss = rejoin === original;
if (chunks.length >= 5) ok('A1. 2.4万字切成 ≥5 段', `实际 ${chunks.length} 段`);
else no('A1. 分段数不足', `实际 ${chunks.length} 段`);
if (noLoss) ok('A2. 分段后字符无丢失', `${original.length} 字完整重组`);
else no('A2. 分段丢字', `重组 ${rejoin.length} vs 原文 ${original.length}`);
const maxLen = Math.max(...chunks.map((c) => c.length));
if (maxLen <= 4000) ok('A3. 每段不超过 maxLen', `最长段 ${maxLen} 字 ≤ 4000`);
else no('A3. 段长超限', `最长 ${maxLen}`);
const groups = core.chunkArray(chunks, 5);
if (groups.length >= 1 && groups.flat().length === chunks.length) ok('A4. 分组归约不丢段', `${chunks.length} 段 → ${groups.length} 组`);
else no('A4. 分组丢段');

console.log('\n[B] 本地引擎全流程（2.4万字）');
const t0 = Date.now();
const prof = local.stage1(text);
const script = local.stage2(prof);
const board = local.stage3(script, prof);
const ms = Date.now() - t0;
if (prof.characters.length >= 2) ok('B1. 角色 ≥2', `${prof.characters.length} 个`);
else no('B1. 角色不足', `${prof.characters.length}`);
if (board.length >= 10) ok('B2. 分镜 ≥10', `${board.length} 条`);
else no('B2. 分镜不足', `${board.length}`);
const seq = board.map((b) => b.shot).join(',') === board.map((_, i) => i + 1).join(',');
if (seq) ok('B3. 镜号连续唯一'); else no('B3. 镜号不连续');
const flat = text.replace(/\s/g, '');
const hit = script.filter((d) => flat.includes((d.based_on || '').replace(/\s/g, ''))).length;
if (hit === script.length) ok('B4. 对白原文可回溯', `${hit}/${script.length}`);
else no('B4. 回溯不全', `${hit}/${script.length}`);
ok('B5. 三阶段耗时', `${ms}ms（无模型调用）`);

console.log(`\n结果：PASS ${pass}，FAIL ${fail}`);
process.exit(fail ? 1 : 0);
