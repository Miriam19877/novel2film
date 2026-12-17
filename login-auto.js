/* 刷新模型凭证：优先从桌面登录态直接提取 token（无需浏览器），失败再回退浏览器授权
 * 用法：双击 login.bat，或 node login-auto.js
 */
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const { unstable_v2_authenticate, query } = require('@tencent-ai/agent-sdk');

const TOKEN_FILE = path.join(__dirname, 'access-token.txt');
const BASE = 'https://www.workbuddy.ai/v2';
let picked = 'fast-model';
try { const mf = path.join(__dirname, 'model.txt'); if (fs.existsSync(mf)) picked = fs.readFileSync(mf, 'utf8').trim() || picked; } catch {}
const MODEL = process.env.MODEL || picked;
const TRANSPORT = path.join(__dirname, 'node_modules', '@tencent-ai', 'agent-sdk', 'lib', 'transport', 'index.js');
const { createTransport } = require(TRANSPORT);

function openBrowser(url) {
    try { exec(`start "" "${url}"`, { shell: 'cmd.exe' }, () => {}); return true; }
    catch { return false; }
}

// 从桌面登录态（initialize）直接读 token —— 已登录时几秒完成，无需浏览器
function tokenFromDesktop(environment) {
    return new Promise((resolve) => {
        let t;
        try {
            t = createTransport({ env: { CODEBUDDY_BASE_URL: BASE, CODEBUDDY_SKIP_GIT_BASH_CHECK: '1' } });
            t.start();
            t.sendControlRequest({ subtype: 'initialize', environment }).then((r) => {
                const a = (r && r.account) || {};
                resolve(a.token && a.userId ? { token: a.token, name: a.userNickname || a.userName || a.userId } : null);
            }).catch(() => resolve(null));
        } catch { resolve(null); }
        finally { /* 关闭放到 then 之后由定时器兜底，避免提前关掉连接 */ }
    }).then((r) => { try { t && t.close(); } catch {} return r; });
}

function verify(token) {
    return new Promise((resolve) => {
        let done = false;
        const finish = (r) => { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
        const timer = setTimeout(() => finish({ ok: false, reason: '90 秒内无响应' }), 90000);
        (async () => {
            try {
                const res = query({
                    prompt: '只回复两个字：可用',
                    options: {
                        model: MODEL, maxTurns: 1,
                        env: { CODEBUDDY_AUTH_TOKEN: token, CODEBUDDY_BASE_URL: BASE, CODEBUDDY_SKIP_GIT_BASH_CHECK: '1' },
                    },
                });
                let out = '';
                for await (const m of res) {
                    if (m.type === 'assistant') {
                        const b = (m.message && m.message.content || []).find((c) => c.type === 'text');
                        if (b) out += b.text;
                    }
                }
                finish({ ok: !!out.trim(), text: out.trim().slice(0, 40) });
            } catch (e) { finish({ ok: false, reason: e.message }); }
        })();
    });
}

(async () => {
    console.log('\n========== 刷新模型凭证 ==========');
    console.log('你在桌面端已登录，本脚本优先从登录态直接提取凭证，通常几秒完成，无需任何操作。\n');

    let token = '', name = '';

    // 1) 优先：桌面登录态直接取（无需浏览器）
    for (const env of ['workbuddy-desktop', 'external']) {
        console.log(`[1/2] 尝试从桌面登录态读取（${env}）...`);
        const r = await tokenFromDesktop(env);
        if (r && r.token && r.token.length > 100) {
            token = r.token; name = r.name;
            console.log(`  ✓ 已读取登录态：${name}`);
            break;
        }
        console.log('  · 该环境未读到，继续尝试');
    }

    // 2) 回退：浏览器授权
    if (!token) {
        console.log('\n[2/2] 桌面登录态未读到，改为浏览器授权（请在打开的页面里登录）。');
        try {
            const r = await unstable_v2_authenticate({
                environment: 'external',
                timeout: 300000,
                env: { CODEBUDDY_BASE_URL: BASE, CODEBUDDY_SKIP_GIT_BASH_CHECK: '1' },
                onAuthUrl: (s) => {
                    const ok = openBrowser(s.authUrl);
                    console.log(ok ? '  → 已打开登录页，请在这一个新页面里完成登录' : '  → 请手动打开：' + s.authUrl);
                    console.log('  → 本窗口不要关闭，最长等 5 分钟');
                },
            });
            token = (r && r.userinfo && r.userinfo.token) || '';
            name = (r && r.userinfo && (r.userinfo.userNickname || r.userinfo.userName)) || '';
            if (token) console.log(`  ✓ 授权成功：${name}`);
        } catch (e) {
            console.log(`  ✗ 授权失败：${e.message}`);
        }
    }

    if (!token || token.length < 100) {
        console.log('\n[FAILED] 没拿到凭证。请把本窗口截图给助手。');
        process.exit(1);
    }

    fs.writeFileSync(TOKEN_FILE, token, 'utf8');
    console.log(`\n✓ 凭证已写入 access-token.txt（长度 ${token.length}）`);

    console.log(`\n[验证] 正在用 ${MODEL} 实测模型接口（最长 90 秒）...`);
    const v = await verify(token);
    if (v.ok) console.log(`  ✓✓ 真实模型可用，返回：${v.text}`);
    else console.log(`  ⚠ 凭证已保存，但本次检测未通过（${v.reason || '无响应'}）`);

    console.log('\n========== 完成 ==========');
    console.log('回到网页刷新即可（不需要重启服务）。取消「离线演示」→ 载入示例 → 一键跑通。\n');
    process.exit(0);
})().catch((e) => { console.log('[ERROR] ' + e.message); process.exit(1); });
