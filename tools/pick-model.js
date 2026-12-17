/* 自动探测当前账号在 .ai 端点上真正可用的模型，写入 model.txt（供服务端/前端读取）
 * 用法：双击「一键修复.bat」，或 node tools/pick-model.js
 * 只在本机运行：SDK 需要读取桌面凭证探测，某些受限环境会拦截 reg.exe。
 */
const fs = require('fs');
const path = require('path');
const { query } = require('../node_modules/@tencent-ai/agent-sdk');

const ROOT = path.join(__dirname, '..');
const TOKEN = fs.readFileSync(path.join(ROOT, 'access-token.txt'), 'utf8').trim();
const BASE = 'https://www.workbuddy.ai/v2';
const MODEL_FILE = path.join(ROOT, 'model.txt');

// 该账号可用模型（来自网关返回清单），按稳定性/速度优先排序
const CANDIDATES = [
    'fast-model', 'default-model', 'deepseek-v4.1-flash', 'balanced-model',
    'primary-model', 'deepseek-v4.1-flash-sg', 'glm-5.3-flash', 'glm-5.3',
    'kimi-k3.1-pro', 'gpt-5.5', 'hy4-preview', 'gpt-6-sol', 'grok-4.7',
    'gemini-3.8-flash', 'minimax-m3.1-flash', 'kimi-k3', 'glm-5.2',
];

function tryModel(model) {
    return new Promise((resolve) => {
        let done = false;
        const fin = (r) => { if (!done) { done = true; clearTimeout(t); resolve(r); } };
        const t = setTimeout(() => fin({ model, ok: false, msg: '超时25s' }), 25000);
        (async () => {
            try {
                const res = query({
                    prompt: '只回复两个字：可用',
                    options: { model, maxTurns: 1, env: { CODEBUDDY_AUTH_TOKEN: TOKEN, CODEBUDDY_BASE_URL: BASE, CODEBUDDY_SKIP_GIT_BASH_CHECK: '1' } },
                });
                let out = '';
                for await (const m of res) {
                    if (m.type === 'assistant') {
                        const b = (m.message && m.message.content || []).find((c) => c.type === 'text');
                        if (b) out += b.text;
                    }
                }
                fin({ model, ok: !!out.trim(), msg: out.trim().slice(0, 40) });
            } catch (e) { fin({ model, ok: false, msg: e.message.split('\n')[0].slice(0, 100) }); }
        })();
    });
}

(async () => {
    console.log('\n========== 自动选择可用模型 ==========');
    console.log('端点：' + BASE);
    console.log('正在逐个测试账号支持的模型，找到第一个可用的即停止（通常第 1 个就成功）...\n');
    for (const m of CANDIDATES) {
        process.stdout.write('  测试 ' + m + ' ... ');
        const r = await tryModel(m);
        console.log(r.ok ? '可用 ✓ 返回：' + r.msg : '不可用（' + r.msg + '）');
        if (r.ok) {
            fs.writeFileSync(MODEL_FILE, m, 'utf8');
            console.log('\n✓ 已选定模型：' + m);
            console.log('✓ 已写入 model.txt，服务端与网页会自动读取');
            console.log('\n========== 完成 ==========');
            console.log('回到网页刷新，取消「离线演示」→ 载入示例 → 一键跑通即可真实生成。\n');
            process.exit(0);
        }
    }
    console.log('\n[FAILED] 所有候选模型都不可用。请把本窗口截图给助手。');
    process.exit(1);
})().catch((e) => { console.log('[ERROR] ' + e.message); process.exit(1); });
