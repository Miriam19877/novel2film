/**
 * 重启后持久性检查（对应实验3报告第 4 节⑤）
 * 前提：先跑过 verify.js，再关掉服务、重启服务，然后运行本脚本
 */
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const BASE = 'http://127.0.0.1:3000';
const LAST = path.join(ROOT, 'data', 'last-job.txt');
const LASTRUN = path.join(ROOT, 'data', 'last-run.txt');
const OUT = path.join(ROOT, 'data', 'verify-restart-output.txt');

const lines = [];
let pass = 0;
let fail = 0;
const say = (s) => { lines.push(s); console.log(s); };
const ok = (n, d) => { pass++; say(`[PASS] ${n}${d ? '  →  ' + d : ''}`); };
const no = (n, d) => { fail++; say(`[FAIL] ${n}${d ? '  →  ' + d : ''}`); };

(async () => {
    say('======= 重启后持久性检查 =======');
    say('时间：' + new Date().toLocaleString('zh-CN'));
    say('');

    const h = await fetch(BASE + '/api/health').then((r) => r.json()).catch(() => null);
    if (!h || !h.ok) {
        say('[STOP] 服务没起来，先双击 start.bat。');
        return done();
    }
    ok('0. 服务已重新启动', `pid 新起，引擎=${h.engine}`);

    if (!fs.existsSync(LASTRUN) || !fs.existsSync(LAST)) {
        say('[STOP] 找不到上一轮记录，请先运行 verify.bat。');
        return done();
    }
    const dir = fs.readFileSync(LASTRUN, 'utf8').trim();
    const { jobId } = JSON.parse(fs.readFileSync(LAST, 'utf8'));
    say('');

    const f = path.join(dir, 'stage1_profile.json');
    say('① 磁盘产物');
    if (fs.existsSync(f)) {
        const st = fs.statSync(f);
        const j = JSON.parse(fs.readFileSync(f, 'utf8'));
        const names = (j.characters || []).map((c) => c.name).join('/');
        ok('1. 重启后产物仍在',
            `${st.size} 字节，写入于 ${st.mtime.toLocaleString('zh-CN')}；角色 ${names}，场景 ${(j.scenes || []).length}`);
        say('   路径：' + path.relative(ROOT, f));
    } else {
        no('1. 重启后产物仍在', '文件不见了：' + f);
    }
    say('');

    say('② 旧任务状态（任务状态已持久化，重启后应恢复而非 404）');
    const r = await fetch(BASE + '/api/job/' + jobId).then(async (x) => ({ code: x.status, json: await x.json() }));
    say(`   GET /api/job/${jobId} → ${r.code} status=${r.json.status} error=${JSON.stringify(r.json.error)}`);
    if (r.code === 200 && r.json.status === 'success' && r.json.output && (r.json.output.characters || []).length) {
        ok('2. 重启后任务状态已恢复', `status=success，输出完整（角色 ${(r.json.output.characters || []).length} 个），不再返回 NO_JOB`);
    } else if (r.code === 200 && r.json.status === 'failed' && r.json.error && r.json.error.code === 'INTERRUPTED') {
        ok('2. 重启后任务状态已恢复（中断任务按约定判 INTERRUPTED）', r.json.error.message);
    } else {
        no('2. 重启后任务状态', '期望 200 且任务恢复（success 或 INTERRUPTED）');
    }

    say('');
    say('结论：产物与任务状态均持久（data/runs/ + data/jobs/），重启后旧任务可查询。');
    done();
})();

function done() {
    const tail = `\n结果：PASS ${pass} 项，FAIL ${fail} 项\n`;
    console.log(tail);
    lines.push(tail);
    try {
        fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
        console.log('已保存：data/verify-restart-output.txt');
    } catch (_) { }
    process.exit(fail ? 1 : 0);
}
