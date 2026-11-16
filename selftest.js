/* 端到端自测：模拟前端点击「一键跑通」，串行调用三阶段接口并打印进度 */
const fs = require('fs');
const BASE = 'http://127.0.0.1:3000';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function post(stage, body) {
    const res = await fetch(`${BASE}/api/stage/${stage}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(`阶段${stage} 同步失败：${JSON.stringify(data.error)}`);
    return data.jobId;
}

async function poll(jobId, label) {
    let since = 0;
    const t0 = Date.now();
    while (true) {
        const job = await fetch(`${BASE}/api/job/${jobId}?since=${since}`).then((r) => r.json());
        (job.logs || []).forEach((l) => console.log(`   ${l.m}`));
        since = job.logCount || since;
        if (job.status === 'success') { console.log(`✅ ${label} 成功（${Math.round((Date.now() - t0) / 1000)}s）`); return job.output; }
        if (job.status === 'failed') { console.log(`❌ ${label} 失败：${JSON.stringify(job.error)}`); throw new Error(job.error && job.error.message); }
        await sleep(1500);
    }
}

(async () => {
    const text = fs.readFileSync('novel.txt', 'utf8');
    console.log(`输入：${text.replace(/\s/g, '').length} 字\n`);

    console.log('【阶段1】小说理解与角色档案');
    const profile = await poll(await post(1, { text, model: 'hy3' }), '阶段1');
    console.log(`   角色 ${profile.characters.length} 人：${profile.characters.map((c) => c.name).join('、')}`);
    console.log(`   场景 ${profile.scenes.length} 处：${profile.scenes.map((s) => s.name).join('、')}\n`);

    console.log('【阶段2】剧本与对白');
    const script = await poll(await post(2, { profile }), '阶段2');
    console.log(`   对白 ${script.length} 段：${script.map((d) => d.speaker).join('、')}\n`);

    console.log('【阶段3】分镜描述');
    const board = await poll(await post(3, { script, profile }), '阶段3');
    console.log(`   分镜 ${board.length} 个，总时长 ${board.reduce((s, x) => s + (Number(x.duration_sec) || 0), 0)} 秒\n`);

    const withQuote = script.filter((d) => d.based_on).length;
    console.log(`对照表可用条数：${board.length}；对白带原文依据 ${withQuote}/${script.length}`);
    fs.writeFileSync('data/_selftest.json', JSON.stringify({ profile, script, board }, null, 2));
    console.log('\n全流程自测通过');
})().catch((e) => { console.error('自测中断：', e.message); process.exitCode = 1; });
