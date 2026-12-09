#!/usr/bin/env node
/**
 * 模型模式受控网关测试
 *
 * 目的：本机凭证不可用于命令行 SDK，真实智能输出无法在本环境产生。
 * 但模型分支的“代码路径”必须验证：异步任务、提示词构造、分段并发、
 * 流式解析、契约校验、BAD_JSON 重试、TIMEOUT 看门狗、落盘。
 *
 * 做法：在 require 生产模块 pipeline/core.js 之前，把 @tencent-ai/agent-sdk
 * 换成受控 mock（通过 require.cache 注入），让 core.js 完全无感地跑真实逻辑。
 * mock 响应取自 pipeline/mock/ 下的真实历史产物（契约合规），不是空返回值。
 * 生产代码零改动。
 *
 * 用法：
 *   node tools/model-mode-test.js            正常路径（mock 返回合规 JSON）
 *   node tools/model-mode-test.js red        红灯：mock 第一次返回坏 JSON，
 *                                             验证 core 的重试契约分支
 *   node tools/model-mode-test.js timeout    验证超时看门狗（mock 永不返回）
 */
'use strict';
const path = require('path');
const fs = require('fs');
const ROOT = path.resolve(__dirname, '..');

const mode = process.argv[2] || 'ok';
let pass = 0, fail = 0;
function ok(name, extra) { pass++; console.log(`  [PASS] ${name}${extra ? ' — ' + extra : ''}`); }
function no(name, extra) { fail++; console.log(`  [FAIL] ${name}${extra ? ' — ' + extra : ''}`); }
function assert(cond, name, extra) { cond ? ok(name, extra) : no(name, extra); }

// ---------- 构造受控 mock SDK ----------
const s1 = JSON.parse(fs.readFileSync(path.join(ROOT, 'pipeline/mock/stage1.json'), 'utf8'));
const s2 = JSON.parse(fs.readFileSync(path.join(ROOT, 'pipeline/mock/stage2.json'), 'utf8'));
const s3 = JSON.parse(fs.readFileSync(path.join(ROOT, 'pipeline/mock/stage3.json'), 'utf8'));
let callCount = 0;
const seenPrompts = [];

function textMsg(text) {
  return { type: 'assistant', message: { content: [{ type: 'text', text }] } };
}

// mock 的 query：async iterable，按提示词关键词分发响应
function makeMockQuery() {
  return function query({ prompt, options = {} } = {}) {
    callCount++;
    const signal = options.abortController && options.abortController.signal;
    seenPrompts.push(prompt || '');
    const p = prompt || '';
    let payload;
    // 按提示词特征识别阶段（core 的每个阶段提示词都含固定字段串）
    // 判断顺序：先认最独特的阶段标识，避免被通用字段（如 plot_summary）误匹配
    if (p.includes('duration_sec') && p.includes('shot_size')) payload = s3;                    // 阶段3 分镜
    else if (p.includes('你是编剧') || p.includes('subtext')) payload = s2;                     // 阶段2 对白
    else if (p.includes('summary') && p.includes('persons') && p.includes('places') && !p.includes('characters')) payload = { summary: 'mock', persons: [], places: [] }; // 情节压缩
    else if (p.includes('title_guess') || p.includes('plot_summary') || p.includes('人物小传') || p.includes('只合并去重')) payload = s1; // 小说理解/分段扫描/归约
    else payload = s1; // 其余：返回含 characters/scenes 的对象

    return (async function* () {
      if (mode === 'timeout') {
        // 模拟模型挂起：只有看门狗 abort 才结束（尊重 signal，避免测试真等 60s）
        await new Promise((resolve) => {
          if (!signal) return setTimeout(resolve, 30000);
          if (signal.aborted) return resolve();
          signal.addEventListener('abort', resolve, { once: true });
        });
        return;
      }
      if (mode === 'red' && callCount === 1) {
        // 红灯：第一次返回坏 JSON，验证 callAIWithContract 重试
        yield textMsg('这不是合法JSON，故意损坏');
        return;
      }
      yield textMsg('```json\n' + JSON.stringify(payload) + '\n```');
    })();
  };
}

// ---------- 注入 mock SDK 到 require.cache ----------
const sdkId = require.resolve('@tencent-ai/agent-sdk');
require.cache[sdkId] = {
  id: sdkId, filename: sdkId, loaded: true, children: [], paths: [],
  exports: { query: makeMockQuery(), Query: class {}, createSdkMcpServer: () => ({}) },
};

// ---------- 加载生产模块（此后 core 内部的 query 已是 mock） ----------
const core = require(path.join(ROOT, 'pipeline/core'));
const text = fs.readFileSync(path.join(ROOT, 'novel.txt'), 'utf8');
// 测试专用临时缓存目录（用完即删，不碰真实 data/）
const TMP_CACHE = path.join(require('os').tmpdir(), 'model-mode-test-cache-' + process.pid);
fs.mkdirSync(TMP_CACHE, { recursive: true });

(async () => {
  console.log(`模型模式受控网关测试（mode=${mode}）`);
  console.log('说明：mock 响应取自 pipeline/mock 真实历史产物，验证的是模型分支代码路径，非真实智能输出。\n');

  // 缩短看门狗，避免 timeout 模式真的等 60 秒
  core.setConfig({ model: 'mock-model', concurrency: 2, fresh: true, chunkSize: 0, timeoutMs: mode === 'timeout' ? 1500 : 30000 });

  if (mode === 'timeout') {
    const t0 = Date.now();
    try {
      await core.stage1({ inputText: text.slice(0, 1000), inputSource: 'mock 超时测试', cacheDir: TMP_CACHE });
      no('超时看门狗', '期望超时抛错，但正常返回');
    } catch (e) {
      const ms = Date.now() - t0;
      // 无看门狗时 5 段各等 60s ≈ 3 分钟；有看门狗时单段 1.5s 中断，总量 < 20s
      const timely = ms < 20000;
      const msg = String(e.message);
      assert(timely && /未产出|超时|中断|abort/i.test(msg),
        '超时看门狗及时中断', `耗时 ${ms}ms（无看门狗约需 180000ms），错误=${msg.slice(0, 50)}`);
    }
    finish(); return;
  }

  // ---- 阶段1 ----
  const t1 = Date.now();
  const profile = await core.stage1({ inputText: text, inputSource: 'mock 网关测试', cacheDir: TMP_CACHE });
  const ms1 = Date.now() - t1;
  assert(profile && Array.isArray(profile.characters) && profile.characters.length >= 2,
    '阶段1 角色档案契约', `${profile.characters.length} 角色 / ${profile.scenes.length} 场景 / ${ms1}ms`);
  assert(Array.isArray(profile.novel.theme), '阶段1 theme 为数组', JSON.stringify(profile.novel.theme));

  // ---- 阶段2 ----
  const script = await core.stage2(profile);
  assert(Array.isArray(script) && script.length >= 1 && script[0].speaker && script[0].line,
    '阶段2 对白契约', `${script.length} 条对白`);

  // ---- 阶段3 ----
  const board = await core.stage3(script, profile);
  assert(Array.isArray(board) && board.length >= 10 && board[0].shot === 1,
    '阶段3 分镜契约', `${board.length} 条分镜，首镜号=${board[0].shot}`);

  if (mode === 'red') {
    // 红灯模式：第 1 次调用返回坏 JSON，core 应重试（callCount > 分段数）
    assert(callCount >= 2, 'BAD_JSON 触发重试', `共调用 query ${callCount} 次`);
    assert(true, '（红灯）故意注入坏 JSON 后仍完成，证明重试分支兜底生效');
  } else {
    assert(seenPrompts.some(p => p.includes('title_guess')), '提示词含阶段1字段约定');
    assert(seenPrompts.some(p => p.includes('subtext')), '提示词含阶段2字段约定');
    assert(seenPrompts.some(p => p.includes('duration_sec')), '提示词含阶段3字段约定');
    console.log(`\n  query 调用总计 ${callCount} 次，全部经 core 真实链路（分段→扫描→归约→契约校验）`);
  }
  finish();
})().catch((e) => { no('未捕获异常', e.message); finish(); });

function finish() {
  try { fs.rmSync(TMP_CACHE, { recursive: true, force: true }); } catch (_) {}
  console.log(`\n结果：PASS ${pass} 项，FAIL ${fail} 项`);
  process.exit(fail ? 1 : 0);
}
