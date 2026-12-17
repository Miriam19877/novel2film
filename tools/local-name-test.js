/**
 * 本地引擎人名识别自测（纯函数，无需服务）
 * 覆盖两类文本：
 *   A. 叙述体/第二人称（人名嵌在句中做主语，如"流川推着车"）——新增的对白邻近通道
 *   B. 称谓体（厨子/大哥/三妹/小妹）——原有称谓表通道，回归不得退化
 * 断言：角色数达标、真实人名命中、噪声词未混入、对白归属率、角色名可回溯原文。
 * 用法：node tools/local-name-test.js
 */
const fs = require('fs');
const path = require('path');
const local = require('../pipeline/local');

let pass = 0, fail = 0;
const check = (c, label) => {
    if (c) { pass++; console.log('  [PASS] ' + label); }
    else { fail++; console.log('  [FAIL] ' + label); }
};

// A. 叙述体样本（第二人称视角，人名"流川"嵌在句中、后接普通动词）
// 用完整原文 fixture，保证段落距离真实；短样本会因窗口过窄误判归属。
const narrative = fs.readFileSync(path.join(__dirname, 'fixture-narrative.txt'), 'utf8');

console.log('=== A. 叙述体 / 第二人称 ===');
const a = local.stage1(narrative);
const namesA = a.characters.map(c => c.name);
check(a.characters.length >= 2, `角色数 >= 2（实际 ${a.characters.length}）`);
check(namesA.includes('流川'), '识别出具名主角"流川"（原通道抓不到、新通道补上）');
check(namesA.length <= 2, `无误入噪声角色（实际 ${namesA.join('/')}）`);
check(!namesA.includes('后座') && !namesA.includes('手里') && !namesA.includes('外套口袋'), '噪声词未混入');
const dsA = a._dialogues || [];
check(dsA.filter(d => d.speaker).length === dsA.length, `对白全部归属（${dsA.filter(d => d.speaker).length}/${dsA.length}）`);
check(namesA.every(n => narrative.includes(n)), '所有角色名可回溯原文（不虚构）');

// B. 称谓体回归样本
const demo = fs.readFileSync(path.join(__dirname, '..', 'novel.txt'), 'utf8');
console.log('\n=== B. 称谓体回归 ===');
const b = local.stage1(demo);
const namesB = b.characters.map(c => c.name);
check(b.characters.length >= 2, `角色数 >= 2（实际 ${b.characters.length}）`);
for (const n of ['厨子', '大哥', '三妹', '小妹']) {
    check(namesB.includes(n), `原称谓角色"${n}"未被覆盖`);
}
check(b.scenes.length >= 1, `场景数 >= 1（实际 ${b.scenes.length}）`);

console.log(`\n结果：PASS ${pass}，FAIL ${fail}`);
process.exit(fail ? 1 : 0);
