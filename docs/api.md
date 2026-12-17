# 核心接口约定（主路径最关键一步）

主路径：**粘贴小说原文 → 阶段1 抽取角色与场景**。这一步的输出是后两个阶段的唯一输入，字段一旦变动，阶段2/3 全部失效，因此单独约定。

- 实现：`server.js`（HTTP 服务） → `pipeline/core.js`（模型调用） / `pipeline/local.js`（降级解析）
- 产物落盘：`data/runs/<启动时间戳>/stage1_profile.json`
- 约定状态：版本 v1，2026-11-16 定稿；本文档为字段与错误码的唯一依据，实现变更须先改本文档。

---

## 1. 请求

```
POST /api/stage/1
Content-Type: application/json
```

| 参数 | 类型 | 必填 | 规则 |
| --- | --- | --- | --- |
| `text` | string | 是 | 小说原文。去掉首尾空白后长度 ≥ 1；建议 ≤ 2 万字，超长自动分段扫描 |
| `model` | string | 否 | 模型名，缺省 `hy3`；仅模型模式生效 |
| `engine` | string | 否 | `model` / `local`（白名单，其他值返回 `INVALID_PARAM`）；缺省按凭证状态自动选择 |

请求示例：

```json
{ "text": "家里的几个小孩子，老早就盼望着大年夜到来了……", "model": "hy3" }
```

立即返回任务号（阶段1 可能耗时数十秒，故为异步任务）：

```json
{ "jobId": "mwin7kt0fgmm", "stage": 1 }
```

## 2. 成功返回

`GET /api/job/<jobId>` 轮询，`status` 变为 `success` 时读取 `output`：

| 字段 | 类型 | 规则 |
| --- | --- | --- |
| `status` | string | `running` / `success` / `failed` |
| `engine` | string | `model`（调用模型）/ `local`（本地解析降级） |
| `output.novel.title_guess` | string | 推断书名，取不到给占位文案，不允许为空串 |
| `output.novel.theme` | string[] | 主题标签，至少 1 项（数组，不是字符串） |
| `output.novel.plot_summary` | string | 梗概，≤ 200 字 |
| `output.novel.engine` | string | 同 `engine`，便于产物自证来源 |
| `output.characters[]` | object[] | 角色列表，**≥ 2 条**，否则视为要素不足 |
| `characters[].name` | string | 角色名，同一结果内唯一 |
| `characters[].category` | string | `主要角色` / `重要配角` / `配角` |
| `characters[].identity` | string | 身份描述，不允许为空串 |
| `characters[].personality[]` | object[] | `{trait, evidence}`，至少 1 条 |
| `characters[].dialogue_count` | number | 本地模式下为对白条数，模型模式下可缺省 |
| `output.scenes[]` | object[] | 场景列表，**≥ 1 条** |
| `scenes[].name` | string | 场景名，必填 |
| `scenes[].location` | string | 地点，取不到时写“（原文未明写地点）” |
| `scenes[].description` | string | 场景描述，≤ 90 字 |

成功示例（节选）：

```json
{
  "status": "success",
  "engine": "local",
  "output": {
    "novel": { "title_guess": "（本地解析，未识别书名）", "theme": ["本地解析·主题未判定"], "engine": "local" },
    "characters": [
      { "name": "厨子", "category": "配角", "identity": "家仆·厨子",
        "personality": [{ "trait": "对白以陈述为主", "evidence": "原文中共 2 句对白，句末多为句号" }],
        "dialogue_count": 2 }
    ],
    "scenes": [
      { "name": "厨房（第 1 场）", "location": "厨房", "description": "家里的几个小孩子，老早就盼望着大年夜到来了。" }
    ]
  }
}
```

## 3. 失败返回

失败分两种：请求本身不合法（同步 4xx），或任务执行中失败（轮询拿到 `failed`）。

| 错误码 | HTTP | 触发条件 | 给使用者看的提示文字 |
| --- | --- | --- | --- |
| `EMPTY_INPUT` | 400 | `text` 为空或全为空白 | 请先输入小说内容 |
| `INVALID_PARAM` | 400 | `engine` 不在 `model`/`local` 白名单内 | 参数不合法：engine 只能是 model 或 local |
| `INSUFFICIENT` | 422 | 抽到 `characters < 2` 或 `scenes < 1` | 输入内容不完整，无法提取角色/场景（抽到角色 0 个、场景 0 个） |
| `BAD_JSON` | 500 | 模型输出无法解析，已重试 2 次 | 模型返回格式错误（已重试 2 次） |
| `TIMEOUT` | 500 | 单阶段超过 6 分钟 | 模型接口长时间无响应，请检查凭证后重试 |
| `AUTH` | 500 | 凭证缺失、过期或未授权（模型模式） | 模型接口未授权：请在项目目录运行 node login.js 重新登录，或先勾选「离线样本」演示 |
| `NETWORK` | 500 | 连不上模型网关（DNS/网络/进程缺失） | 连不上模型接口，请检查网络，或先勾选「离线样本」演示 |
| `INTERRUPTED` | 500 | 服务重启时任务尚未完成（重启后轮询原任务号时返回） | 服务已重启，该任务被中断，请重新提交 |
| `NO_JOB` | 404 | 轮询的任务号不存在或已被清理 | 任务不存在或已过期 |
| `MODEL_ERROR` | 500 | 模型返回的其他错误（未命中上述分类的兜底） | 模型生成出错，请重试或改用本地引擎 |
| `NOT_FOUND` | 404 | 请求的接口路径不存在 | 接口不存在 |

失败示例（空输入）：

```json
{ "error": { "code": "EMPTY_INPUT", "message": "请先输入小说内容" } }
```

页面表现：顶部红色提示条显示同一句 `message`，阶段1 卡片置红并出现「重试」按钮；任何失败都不会白屏、不弹 alert。

## 4. 相邻阶段契约（下游依赖）

- 阶段2 `POST /api/stage/2` 入参 `{ profile }`（即阶段1 的 `output` 原样回传），输出 `[{speaker, line, tone, emotion, based_on}]`；`based_on` 必须是原文句子或其摘录。
- 阶段3 `POST /api/stage/3` 入参 `{ script, profile }`，输出 `[{shot, shot_size, camera, action, line, source_quote}]`；`source_quote` 供对照表回溯原文。
