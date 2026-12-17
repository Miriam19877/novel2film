/* 最小调用诊断：确认 CodeBuddy 网关 + token 是否可用，以及单次调用耗时 */
const fs = require('fs');
const { query } = require('./node_modules/@tencent-ai/agent-sdk');

const token = fs.readFileSync('./access-token.txt', 'utf8').trim();
let picked = 'fast-model';
try { if (fs.existsSync('./model.txt')) picked = fs.readFileSync('./model.txt', 'utf8').trim() || picked; } catch {}
const model = process.argv[2] || picked;
const t0 = Date.now();

const timer = setTimeout(() => {
    console.log(`TIMEOUT ${((Date.now() - t0) / 1000).toFixed(1)}s 无返回 → 调用挂起`);
    process.exit(2);
}, 100000);

(async () => {
    try {
        const res = query({
            prompt: '只回复两个字：可用',
            options: {
                model,
                maxTurns: 1,
                env: {
                    CODEBUDDY_AUTH_TOKEN: token,
                    CODEBUDDY_BASE_URL: 'https://www.workbuddy.ai/v2',
                    CODEBUDDY_SKIP_GIT_BASH_CHECK: '1',
                },
            },
        });
        let out = '';
        let msgs = 0;
        for await (const m of res) {
            msgs++;
            if (m.type === 'assistant') {
                const b = (m.message.content || []).find((c) => c.type === 'text');
                if (b) out = b.text;
            }
            if (m.type === 'result') out = out || JSON.stringify(m).slice(0, 200);
        }
        clearTimeout(timer);
        console.log(`OK model=${model} ${((Date.now() - t0) / 1000).toFixed(1)}s msgs=${msgs} out=${JSON.stringify(out).slice(0, 120)}`);
    } catch (e) {
        clearTimeout(timer);
        console.log(`FAIL model=${model} ${((Date.now() - t0) / 1000).toFixed(1)}s ${e.message}`);
    }
})();
