# 项目上下文：AIGC 小说影视化流水线（VC04）

> 更新日期：2026-12-09。本文件供新对话快速了解项目，只读本文件即可回答"项目做到哪一步"。
> 约定以 `docs/api.md` 为唯一依据；工具边界以 `tools/tool-policy.md` 为准。

## 目标

把用户粘贴的小说原文，依次跑成三级产物并展示对照表：
① 小说理解与角色档案（角色≥2、场景≥1）→ ② 剧本与对白 → ③ 分镜表（≥10 镜）→ 原文/对白/分镜对照表。
交付形态是一枚本地 H5 网页，浏览器访问 127.0.0.1:3000，用户不懂命令行，双击 start.bat 即可用。

## 现状

- 主路径已贯通并实测：阶段1/2/3 串行执行，产物全量落盘 `data/runs/<时间戳>-<jobId>/`，任务状态落盘 `data/jobs/` 且重启可恢复。
- 双引擎：本地规则引擎 `pipeline/local.js`（凭证失效自动降级，顶栏标"本地引擎"）；模型引擎 `pipeline/core.js`（走 CodeBuddy 网关）。
- 真实模型调用需账号授权（授权由用户本人完成，凭证只存 `.env` / `access-token.txt`，不入库）；未配置模型凭证时页面默认走本地引擎。
- 模型分支代码路径已通过 `tools/model-mode-test.js` 受控网关验证：注入 mock SDK 跑通 core 三阶段（提示词/分段/流式解析/契约/重试/看门狗），三模式绿灯（ok 7 项、red 重试 6 项、timeout 看门狗 1 项），生产代码零改动；mock 取自 pipeline/mock 真实产物，不冒充真实模型输出。
- 已有测试（七套）：verify.js（8 项主/失败路径冒烟）、verify-restart.js（重启 3 项）、tools/contract-test.js（契约测试 19 项）、tools/longtext-test.js（长文本分段 9 项）、tools/precommit-check.js（审查清单固化，三项硬拦截）、tools/source-search.js（本地检索工具）、tools/model-mode-test.js（模型分支受控网关，三模式）。
- 长文本已支持并实测：core.splitIntoChunks 把 2.4 万字切 204 段无丢字，本地引擎全流程 10ms、分镜 33 条、原文回溯 24/24（tools/longtext-test.js）。
- 提交前检查已固化：tools/precommit-check.js 自动拦截"密钥入库/engine 越界/测试被删"，配 `提交前检查.bat` 双击入口；绿灯 PASS9，凭证入暂存区则 FAIL 拦截。
- 运行数据清理已实现：tools/cleanup.js 默认预览、--apply 才删、保留最近 N 条，配 `清理运行数据.bat`；实测清理后旧任务 404 NO_JOB、保留任务恢复 success。
- 原文回溯：public/match.js 用中文二元组 Dice 相似度把对白回溯到原句；对照表对相似度 <0.4 的条目标"原文无直接依据"。
- 实验3、实验4、实验5报告已完成；本期完善依据实验5报告把其"下一步/遗留"落地。

## 约定

- 接口与字段、错误码以 `docs/api.md` v1 为唯一依据，实现变更须先改文档（约定先行）。
- 错误码集合：EMPTY_INPUT / INVALID_PARAM / INSUFFICIENT / BAD_JSON / TIMEOUT / AUTH / NETWORK / INTERRUPTED / NO_JOB。
- engine 只允许 model / local；服务只监听 127.0.0.1；密钥放 .env 与 access-token.txt，均在 .gitignore，不入库。
- 工具只读、限白名单语料（novel.txt、data/novel-source-1008.txt、docs/api.md），拒绝读取凭证和项目外路径，见 tools/tool-policy.md。

## 不做

- 不做用户账号体系、不收集联系方式；不接入来源不明的远程服务；不在报告写入密钥、仓库地址、网盘/录屏链接。
- 不把离线样本（?demo=1，固定返回值）当作真实能力，它只作断网兜底并明确标注。
- 模型分支代码路径已通过 `tools/model-mode-test.js` 受控验证（注入 mock SDK 跑通 core 三阶段，生产代码零改动），真实模型调用待配置凭证后启用。长文本分段实测与运行数据清理已在本期完成，不再列为不做。
