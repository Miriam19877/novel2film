/* 一键登录：自动打开浏览器授权 → 保存凭证 → 立即验证接口是否真的能调通
 * 用法：node login-auto.js   （login.bat 已指向本文件）
 */
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const { unstable_v2_authenticate, query } = require('./node_modules/@tencent-ai/agent-sdk');

const TOKEN_FILE = path.join(__dirname, 'access-token.txt');

function openBrowser(url) {
    // Windows: start 是 cmd 内置命令，必须走 cmd
    try {
        exec(`start "" "${url}"`, { shell: 'cmd.exe' }, () => {});
        return true;
    } catch {
        return false;
    }
}

function verify(token) {
    return new Promise((resolve) => {
        const timer = setTimeout(() => resolve({ ok: false, reason: '60 秒内无响应' }), 60000);
        (async () => {
            try {
                const res = query({
                    prompt: '只回复两个字：可用',
                    options: {
                        model: process.env.MODEL || 'deepseek-v4.1-flash',
                        maxTurns: 1,
                        env: { CODEBUDDY_AUTH_TOKEN: token, CODEBUDDY_BASE_URL: 'https://www.workbuddy.cn/v2', CODEBUDDY_SKIP_GIT_BASH_CHECK: '1' },
                    },
                });
                let out = '';
                for await (const m of res) {
                    if (m.type === 'assistant') {
                        const b = (m.message.content || []).find((c) => c.type === 'text');
                        if (b) out = b.text;
                    }
                }
                clearTimeout(timer);
                resolve({ ok: !!out.trim(), text: out.trim().slice(0, 40) });
            } catch (e) {
                clearTimeout(timer);
                resolve({ ok: false, reason: e.message });
            }
        })();
    });
}

(async () => {
    const envs = ['workbuddy-desktop', 'external'];
    let token = '';

    for (const env of envs) {
        console.log(`\n[尝试 ${env}] 正在申请授权，浏览器会自动打开...`);
        try {
            const r = await unstable_v2_authenticate({
                environment: env,
                timeout: 300000,
                onAuthUrl: (s) => {
                    const ok = openBrowser(s.authUrl);
                    console.log(ok ? '  → 已在浏览器打开登录页' : '  → 请手动打开下面的网址');
                    if (!ok) console.log(`  ${s.authUrl}`);
                    console.log('  → 注意：这是「扫码登录」页，不是授权页，页面上没有「授权」按钮是正常的');
                    console.log('  → 用微信扫页面上的二维码登录；登录成功即自动完成授权，本窗口会打印 ✓');
                    console.log('  → 本窗口不要关闭（关闭后这次登录就作废），最长等 5 分钟');
                },
            });
            token = (r && r.userinfo && r.userinfo.token) || '';
            if (token.length > 100) {
                console.log(`\n  ✓ 授权成功：${r.userinfo.userNickname || r.userinfo.userName}`);
                break;
            }
            console.log('  ✗ 未返回 token，换下一种方式');
        } catch (e) {
            console.log(`  ✗ ${e.message}`);
        }
    }

    if (!token) {
        console.log('\n[FAILED] 没有拿到凭证。请把本窗口截图发给助手。');
        process.exit(1);
    }

    fs.writeFileSync(TOKEN_FILE, token, 'utf8');
    console.log('  ✓ 凭证已保存到 access-token.txt');

    console.log('\n[验证] 正在测试模型接口连通性（最长 60 秒）...');
    const v = await verify(token);
    if (v.ok) console.log(`  ✓ 接口可用，模型返回：${v.text}`);
    else console.log(`  ⚠ 凭证已保存，但接口检测未通过（${v.reason || '无响应'}）；可先在网页里用「离线样本演示」`);

    console.log('\n=========================================');
    console.log(' 完成。回到网页刷新页面即可（不需要重启服务）');
    console.log(' 取消勾选「离线样本演示」→ 载入示例文本 → 一键跑通');
    console.log('=========================================\n');
})().catch((e) => {
    console.log(`[ERROR] ${e.message}`);
    process.exit(1);
});
