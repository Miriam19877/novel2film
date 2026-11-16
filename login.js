const { unstable_v2_authenticate } = require('@tencent-ai/agent-sdk');

(async () => {
    try {
        const result = await unstable_v2_authenticate({
            environment: 'external',
            onAuthUrl: (authState) => {
                console.log('LOGIN_URL:' + authState.authUrl);
                console.log('请在浏览器中打开上面的链接完成登录...');
            },
            timeout: 300000,
        });
        console.log('LOGIN_SUCCESS:' + result.userinfo.userNickname);
    } catch (err) {
        console.error('LOGIN_FAILED:' + err.message);
        process.exitCode = 1;
    }
})();
