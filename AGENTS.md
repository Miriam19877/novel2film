# 项目工作规则（harness）

> 本文件对人和 AI 助手**同时生效**。适用对象：VC04「AIGC 小说影视化流水线」仓库。
> 定稿 2026-12-17。违反下列规则的改动，由 `tools/harness-check.js` 以非 0 状态拦下；每条规则后括号注明把关方式。

## R1 允许改动的目录/模块（检查：harness-check「范围」）
只允许改动以下白名单路径：`server.js`、`pipeline/`、`public/`、`docs/api.md`、`tools/`、`README.md`、`AGENTS.md`、`package.json`、`*.bat`、`*.md`、`model.txt`（可用模型配置，仅模型名、无凭证）。
白名单之外的路径一律视为越界。改范围外的文件，先停下来问人。

## R2 禁止改动的地方（检查：harness-check「禁区」）
不得改动或提交：`data/`（运行产物）、`shots/`、`node_modules/`、`.git/`、凭证文件 `.env` 与 `access-token.txt`。
这些目录由检查脚本硬拦；即便人要求，也不因"顺手清理"而绕过。

## R3 密钥与依赖禁令（检查：harness-check「密钥」+ precommit-check 硬拦截1）
不得把密钥、口令、token 写入任何入库文件；凭证只放 `.env` / `access-token.txt`，二者必须在 `.gitignore`。
不得擅自新增 npm 依赖；确需新增，先 `npm view` 查证来源与版本，并在改动记录里写明。

## R4 一次改动怎样算通过（检查：quality-gate.js 一条命令）
改动完成的唯一通过标准：`node tools/quality-gate.js` 全绿（退出码 0）。该命令依次跑：范围/禁区/密钥/约定先行检查、审查清单固化检查、契约测试、长文本测试。
只跑其中一两项不算通过；门禁红灯时不得通过改门禁脚本或删检查项让它变绿。

## R5 约定先行（检查：harness-check「错误码对齐」）★来自踩过的坑
接口字段或错误码：先改 `docs/api.md`，再改实现。实现里出现的错误码必须都能在 `docs/api.md` 错误码表里找到。
来源：实验3/4 曾出现"实现有、文档没写"（`AUTH`/`NETWORK` 事后补文档）；实验5 通检又发现 `MODEL_ERROR`/`NOT_FOUND` 实现有而文档无。为此把本条从"人工通检"升级为机器硬拦。

## R6 测试不得删除或放松（检查：harness-check「测试完整」+ precommit-check 硬拦截3）
`verify.js`、`verify-restart.js`、`tools/contract-test.js` 的断言不得删除；红灯演示只能改测试期望值，演示后必须恢复。

## 靠自觉遵守、暂无机器检查的项（如实标注）
- "每处改动都逐项读过"——无脚本能判定，靠人/助手自觉，提交说明里自述。
- "新依赖查过来源"——脚本只拦"未声明新增"，来源可靠性需人工 `npm view` 核对。
- 这两项在 precommit-check 中标为 MANUAL，不假装通过。

## 规则来源
初稿由 AI 助手生成，人审核后修改三处（详见实验6报告第2节）：① 允许范围从"全部源码"收窄为显式白名单；② 约定先行从"建议"改为硬拦截；③ 禁区补入 `node_modules/` 与 `.git/`。
