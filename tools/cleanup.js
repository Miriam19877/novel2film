/**
 * 运行数据清理（实验4遗留四 / 实验5"本期不实现"里数据清理的落地）
 * 清理 data/runs/ 与 data/jobs/ 下的旧产物，保留最近 KEEP 条。
 * 默认只预览（dry-run），加 --apply 才真正删除；被删任务的 jobId 后续查询按约定返回 404 NO_JOB。
 * 用法：
 *   node tools/cleanup.js            预览将删除哪些
 *   node tools/cleanup.js --apply     实际删除
 *   node tools/cleanup.js --keep 10 --apply
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const APPLY = process.argv.includes('--apply');
const keepIdx = process.argv.indexOf('--keep');
const KEEP = keepIdx >= 0 ? Math.max(1, Number(process.argv[keepIdx + 1]) || 20) : 20;
const DIRS = ['data/runs', 'data/jobs'];

function entries(dir) {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return [];
  return fs.readdirSync(abs)
    .map((name) => ({ name, abs: path.join(abs, name), mtime: fs.statSync(path.join(abs, name)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
}

let totalDel = 0;
console.log(`=== 运行数据清理（保留最近 ${KEEP} 条，${APPLY ? '实际删除' : '仅预览'}）===\n`);
for (const dir of DIRS) {
  const all = entries(dir);
  const toDel = all.slice(KEEP);
  console.log(`[${dir}] 共 ${all.length} 条，保留 ${Math.min(KEEP, all.length)}，删除 ${toDel.length}`);
  for (const e of toDel) {
    console.log(`  - ${e.name}`);
    if (APPLY) {
      try {
        fs.rmSync(e.abs, { recursive: true, force: true });
        totalDel++;
      } catch (err) {
        console.log(`    [ERROR] 删除失败：${err.message}`);
      }
    }
  }
}
console.log(`\n${APPLY ? `已删除 ${totalDel} 条` : '预览完成（未删除任何文件；加 --apply 才删）'}`);
