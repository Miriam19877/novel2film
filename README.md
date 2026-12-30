# AIGC 小说影视化流水线（VC04 · H5 交付）

小说原文 → ① 小说理解与角色档案 → ② 剧本与对白 → ③ 分镜描述 → ④ 原文/剧本/分镜 对照表。
三阶段之间用固定 JSON 契约衔接，前阶段输出即后阶段输入；支持单步重跑，前一步改动后下游自动标记「待更新」。

## 一、启动

双击 `start.bat`（自动找 node、启动服务并打开浏览器），或在终端：

```bash
cd novel2film
npm start            # 等价于 node server.js
# 浏览器打开 http://localhost:3000
```

**凭证（模型接口授权）**：页面上方会实时提示凭证状态。
过期时（网关的行为是静默挂起而非报错，服务端会主动解析 token 的 exp 提前告警，并把任务判为超时而不是无限等待），
双击 `login.bat` 完成授权（已登录桌面端时会直接从登录态秒取凭证，无需浏览器）。token 有效期约 1 年。

**让真实模型跑通（两步，均在本机双击）**：
1. 双击 `login.bat` → 取得凭证写入 `access-token.txt`（已登录则几秒完成）；
2. 双击 `fix-model.bat` → 自动探测当前账号可用的模型、写入 `model.txt` 并实测。
   若报「service info not found」或 401，多半是端点/模型名不匹配，重跑这两步即可；
   服务端与网页每次实时读取这两个文件，无需重启服务，刷新页面生效。

凭证未就绪时页面会自动切到「本地解析引擎」，保证演示不卡死。

快速展示成品界面：直接打开 `http://localhost:3000/?demo=1`（载入示例文本 + 离线样本自动跑一遍）。

依赖 `@tencent-ai/agent-sdk` 与 `node_modules` 已随项目一并提供，无需联网安装。
模型接口走 CodeBuddy 网关（`CODEBUDDY_BASE_URL`，默认 `https://www.workbuddy.ai/v2`），
Key 只存在于服务端 `access-token.txt` / 环境变量，前端拿不到。

## 一·补充、质量门禁与规则（实验 6）

仓库内有 `AGENTS.md`，对人和 AI 助手同时生效，规定哪里能改、哪里不能动、怎样算做完。核对方式：

```bash
npm run gate          # 等价于 node tools/quality-gate.js，一条命令跑完全部检查
```

门禁依次跑三项（均无需服务在线）：`tools/harness-check.js`（范围/禁区/密钥/错误码约定先行/测试完整）→ `tools/precommit-check.js`（审查清单固化）→ `tools/longtext-test.js`（长文本分段）。任一违反即非 0 退出并打印原因。

**把门禁装成提交前钩子**（git commit 自动跑，拦下越界改动）：

```bash
cp .git/hooks/pre-commit.sample .git/hooks/pre-commit   # 若已存在可跳过
# 用编辑器把 pre-commit 内容替换为：cd "$(git rev-parse --show-toplevel)" && node tools/quality-gate.js
# 然后赋予执行权限（Linux/Mac）：chmod +x .git/hooks/pre-commit
```

本项目已在 `.git/hooks/pre-commit` 装好钩子；克隆或重置仓库后按上面三步重装即可。若要临时跳过：`git commit --no-verify`（不推荐，绕过门禁）。

需服务在线的测试另跑：`npm start` 后再 `node verify.js`（冒烟）、`node tools/contract-test.js`（契约）。

## 二、主路径（对应报告第五节）

| 步骤 | 操作 | 预期现象 |
| --- | --- | --- |
| 1 | 打开 `http://localhost:3000` | 显示标题、输入框、「一键跑通」，三张卡片均为灰色「待运行」 |
| 2 | 点「载入示例文本」（或粘贴/导入 txt） | 输入框出现《压岁钱》节选，字数同步更新 |
| 3 | 不输入任何内容直接点「一键跑通」 | 红色提示「请先输入小说内容」，三阶段仍「待运行」，不白屏 |
| 4 | 粘贴无角色无场景的文本（如 `hello world`）再点 | 橙色提示「输入内容不完整」，阶段1 变红并出现「重试」 |
| 5 | 输入有效文本点「一键跑通」 | 阶段1 变黄「运行中」并显示分段进度，完成后变绿，展示小说理解 + 角色档案 + 场景表 |
| 6 | 无需操作 | 阶段2 自动接阶段1 的 JSON，变黄→变绿，展示分场对白（标注说话人与原文依据） |
| 7 | 无需操作 | 阶段3 自动运行，变绿后展示镜号、景别、机位、画面、台词 |
| 8 | 滚到页面底部 | 三列对照表「原文片段 → 剧本对白 → 分镜描述」，≥10 条 |
| 9 | 在角色表点 × 删掉一个角色，再点阶段2「重跑」 | 阶段2 用新角色集重新生成，阶段3 变「待更新」，重跑阶段3 后对照表刷新 |

## 三、验收自测

**成功验收**：输入有效短篇小说 → 点「一键跑通」→ 页面显示角色档案 + 剧本对白 + 分镜描述，并提示「生成成功」。

**失败验收 ①**：不输入任何内容 → 点「一键跑通」→ 红色「请先输入小说内容」，不出现成功提示、不白屏。
（前端拦截，不发请求）

**失败验收 ②**：输入无角色无场景的文本 → 橙色「输入内容不完整，无法提取角色/场景」，阶段1 变红并出现「重试」。
（前端按中文字符占比预判 + 服务端在阶段1 结果上兜底：`characters < 2 || scenes < 1` 返回 `INSUFFICIENT`）

### 实测脚本（实验3 报告第 4 节的五个步骤）

| 脚本 | 作用 | 输出 |
| --- | --- | --- |
| `verify.bat` | 一键跑：成功 1 次 + 空输入 400 + `hello world` 判失败 + 阶段2/3 缺必填 422 + 产物落盘 | `data/verify-output.txt` |
| `verify-restart.bat` | 关停服务并重开后运行：产物是否仍在、旧任务是否返回 404 | `data/verify-restart-output.txt` |

用法：双击 `start.bat` → 双击 `verify.bat` → 关掉服务窗口 → 再双击 `start.bat` → 双击 `verify-restart.bat`。
每项输出 `[PASS]` / `[FAIL]`，末尾给出通过数；两个 txt 可直接随报告提交。

### 引擎说明：模型生成 与 本地解析（降级）

页面顶部有「引擎」徽章，两种模式自动切换：

| 模式 | 触发条件 | 数据来源 | 标注 |
| --- | --- | --- | --- |
| 模型生成 | `access-token.txt` 存在且未过期 | 调用 CodeBuddy 网关三阶段模型 | 徽章「引擎 模型生成」 |
| 本地解析 | 凭证缺失或已过期时自动启用 | `pipeline/local.js` 从原文规则抽取说话人/对白/场景/动作，全部产物可回溯真实原句 | 徽章「引擎 本地解析（未调用模型）」，结果提示条注明 |

本地解析不冒充模型结果：所有「原文依据」均摘自用户输入的原文；身份/主题等模型才能判断的字段如实标注「需模型判断」。`?run=local` 可强制演示该模式，`?demo=1` 为离线样本（10 月 8 日真实模型运行产物）。

## 四、接口与错误码

```
POST /api/stage/1   { text, model? }              → 202 { jobId }
POST /api/stage/2   { profile, model? }           → 202 { jobId }
POST /api/stage/3   { script, profile, model? }   → 202 { jobId }
GET  /api/job/:id?since=N                         → { status, done, total, logs[], output, error }
GET  /api/mock                                    → 离线样本（上次真实运行产物）
GET  /api/sample                                  → 示例文本 novel.txt
GET  /api/health                                  → 模型名 / 凭证状态
```

统一返回体：成功 `{ stage, status, output }`；失败 `{ error: { code, message } }`。

| code | 触发条件 | 页面表现 |
| --- | --- | --- |
| `EMPTY_INPUT` | 空输入 | 红色提示 |
| `INSUFFICIENT` | 抽不出角色/场景，或下游缺少上游产物 | 橙色提示 |
| `BAD_JSON` | 模型输出非法 JSON，自动重试 3 次仍失败 | 红色提示 + 重试按钮 |
| `TIMEOUT` / `NETWORK` | 模型超时或不可达 | 红色提示 + 重试按钮 |
| `AUTH` | token 失效 | 红色提示，引导 `npm run login` |

## 五、JSON 契约（阶段间唯一衔接方式）

```jsonc
// 阶段1
{ "novel": { "title_guess","era","theme":[],"tone","plot_summary","structure":[] },
  "characters": [{ "name","aliases":[],"category","identity","appearance","personality":[{"trait","evidence"}],"biography","events":[] }],
  "scenes": [{ "name","time","location","description","atmosphere" }] }

// 阶段2（输入 = 阶段1 的 characters + scenes + novel）
[{ "speaker","category","line","tone","emotion","subtext","based_on" }]

// 阶段3（输入 = 阶段2 的 script + 阶段1 的 characters/scenes）
[{ "shot","shot_size","camera","angle","duration_sec","location","time","lighting_color",
   "characters_in_frame":[],"action","expression","line","sound","transition","notes" }]
```

对照表的「原文片段」列**不直接使用模型输出的 `based_on`**（那是模型的情节归纳，直接当原文展示就违反了"不冒充原著"的边界），
而是由 `public/match.js` 在用户输入的原文里做中文二元组 + Dice 相似度匹配，把每条对白回溯到真实原句（实测 9/9 全部命中）；
确实找不到对应句的镜头会明确标注"（无直接原句，情节依据：…）"，保证原文列永远来自原著本身。

## 六、目录结构

```
novel2film/
├─ server.js                 # 本地服务：静态托管 + 三阶段异步任务 + 错误码 + 产物落盘
├─ pipeline/
│  ├─ core.js                # 由原 pipeline.js 改造：三阶段逻辑原样保留，改为可被服务调用
│  ├─ core-source.js         # 原始命令行版（未改动），保留作复现证据
│  └─ mock/                  # 上一次真实运行的三阶段产物，用于离线样本演示
├─ public/                   # H5 前端（输入区 + 三阶段卡片 + 对照表 + 导出）
├─ data/
│  ├─ runs/<时间戳>/         # 每次运行的阶段产物（落盘证据）
│  └─ cache/                 # 分段扫描断点缓存，重跑秒过
├─ novel.txt                 # 示例文本《家庭的故事·压岁钱》节选
├─ access-token.txt          # 模型凭证（勿外传/勿提交）
├─ start.bat / login.bat     # 双击启动服务 / 双击刷新凭证
├─ verify.bat / verify-restart.bat   # 双击跑实验3 实测（成功/失败/违规/重启持久性）
├─ ping.js                   # 模型接口最小连通性诊断（node ping.js [模型名]）
├─ selftest.js               # 命令行端到端自测，等价于页面「一键跑通」
└─ shots/                    # 页面验收截图
```

## 七、开源组件来源

| 组件 | 版本 | 用途 |
| --- | --- | --- |
| `@tencent-ai/agent-sdk` | ^0.3.274 | 调用 CodeBuddy 网关的三阶段模型（唯一第三方 npm 依赖） |
| Node.js | 18+（实测 24.17.0） | 本地服务运行环境（`server.js` 静态托管 + 异步任务队列） |
| 原生 HTML5 + JavaScript | — | 前端界面，无前端框架 |

除上述 SDK 外无其他第三方库；页面贴纸与示例文本均为自备素材，非开源组件。

## 八、设计取舍

- **不用前端直调模型**：Key 留服务端，长文本分段、JSON 清洗与重试都在 Node 侧，前端只做展示。
- **接口拆成三个而不是一个 `/run`**：前端串行调用即可得到「逐张变黄变绿」的真实状态，单步重跑只是重调其中一个，省掉一套状态同步逻辑。
- **离线样本模式**：页面勾选后走 `pipeline/mock/` 的真实历史产物，卡片上标「离线样本」，用于额度不足或断网时仍能演示主路径，且不会把样本冒充成新生成内容。
- **长文本**：沿用 core 内的分段扫描 + 分级归约，阶段1 会显示「进度 2/5」；同一文本重跑自动复用 `data/cache/` 断点。
