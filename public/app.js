/* AIGC 小说影视化流水线 - 前端控制器
 * 只负责：输入校验 / 串行调度三阶段 / 展示状态与结果 / 对照表 / 导出
 * 所有模型调用与 JSON 校验都在服务端完成。
 */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const LABEL = { idle: '待运行', running: '运行中', success: '成功', failed: '失败', stale: '待更新' };
const CHAR_LIMIT = 2000;
// 总进度：输入(0) → 理解(1a) → 角色(1) → 剧本(2) → 分镜(3)
const FLOW_KEY = { 1: '1', 2: '2', 3: '3' };

const state = {
  text: '',
  model: 'fast-model',
  profile: null,
  script: null,
  board: null,
  status: { 1: 'idle', 2: 'idle', 3: 'idle' },
  rows: [],
  busy: false,
  currentStage: 1,
  mode: 'live',
  mockMarked: false,
  abort: false,
};

const cardOf = (n) => $(`.stage[data-stage="${n}"]`);
const ta = $('#text');

/* ------------------------------ 通用 UI ------------------------------ */
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function banner(kind, msg, sticky = true) {
  const el = $('#banner');
  el.className = `banner ${kind}`;
  el.textContent = msg;
  el.hidden = false;
  if (!sticky) setTimeout(() => { if (el.textContent === msg) el.hidden = true; }, 6000);
}

function hideBanner() { $('#banner').hidden = true; }

let toastTimer = null;
function toast(msg, isErr) {
  let el = $('.toast');
  if (!el) {
    el = document.createElement('div');
    el.className = 'toast';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.className = `toast show${isErr ? ' err' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = 'toast'; }, 3600);
}

// 阶段1 对应两个胶片画格：01 小说理解 + 02 角色档案，状态同步点亮
function filmOf(n) {
  return n === 1 ? $('.film[data-film="1"]') : null;
}
function setStatus(n, s) {
  state.status[n] = s;
  const card = cardOf(n);
  card.dataset.status = s;
  const badge = $(`[data-badge="${n}"]`, card);
  if (badge) { badge.className = `badge ${s}`; badge.textContent = LABEL[s]; }
  // 画格 01（小说理解）跟随阶段1 状态
  if (n === 1) {
    const f1 = filmOf(1);
    if (f1) {
      f1.dataset.status = s;
      const b1 = $('[data-badge="1a"]', f1);
      if (b1) { b1.className = `badge ${s}`; b1.textContent = LABEL[s]; }
    }
  }
  updateFlow();
  updateRerun();
  updateCardActions(n, s);
}

// 总进度条 + 右侧流程：根据各阶段状态点亮
function updateFlow() {
  const mark = (key, cls) => {
    $$(`[data-flow="${key}"]`).forEach((el) => { el.classList.remove('active', 'done'); if (cls) el.classList.add(cls); });
  };
  const firstRunning = [1, 2, 3].find((n) => state.status[n] === 'running');
  mark('0', state.text ? 'done' : '');
  // 画格01 与阶段1 同步
  mark('1a', state.status[1] === 'running' ? 'active' : state.status[1] === 'success' ? 'done' : '');
  mark('1', state.status[1] === 'running' ? 'active' : state.status[1] === 'success' ? 'done' : state.status[1] === 'failed' ? 'active' : '');
  [2, 3].forEach((n) => {
    const cls = state.status[n] === 'running' ? 'active' : state.status[n] === 'success' ? 'done' : state.status[n] === 'failed' ? 'active' : '';
    mark(String(n), cls);
  });
  // 侧栏状态文案
  const sb = $('#sideStatus');
  if (sb) {
    const order = { 1: '小说理解 / 角色档案', 2: '剧本对白', 3: '分镜描述' };
    sb.textContent = firstRunning
      ? `运行中 · ${order[firstRunning]}`
      : state.status[3] === 'success' ? '完成 · 可导出'
      : state.status[1] === 'failed' || state.status[2] === 'failed' || state.status[3] === 'failed' ? '失败 · 请重试'
      : state.text ? '就绪 · 可一键跑通' : '就绪 · 等待输入';
  }
}

// 结果卡片操作区：仅完成/失败后出现
function updateCardActions(n, s) {
  const key = n === 1 ? '1a' : String(n);
  const actions = $(`[data-actions="${key}"]`);
  if (actions) actions.hidden = !(s === 'success' || s === 'failed');
  const stop = $(`[data-stop="${n}"]`);
  if (stop) stop.hidden = s !== 'running';
  const expand = $(`[data-expand="${key}"]`);
  if (expand) {
    expand.hidden = s !== 'success';
    if (s === 'success') {
      const film = key === '1a' ? $('.film[data-film="1"]') : $(`.stage[data-stage="${key}"]`);
      const out = film && $('.out', film);
      if (out) { out.classList.add('collapsed'); expand.textContent = '展开全文 ▾'; }
    }
  }
}

function updateRerun() {
  $$('.rerun-btn[data-rerun]').forEach((btn) => {
    const n = Number(btn.dataset.rerun);
    const ready = n === 1 ? !!state.text : n === 2 ? !!state.profile : !!(state.script && state.profile);
    const s = state.status[n];
    btn.hidden = !(s === 'success' || s === 'failed');
    btn.disabled = state.busy || !ready;
  });
};

function progressInit(n) {
  const card = cardOf(n);
  const box = $('.progress', card);
  box.hidden = false;
  $('.bar i', box).style.width = '0%';
  $('.pct', box).textContent = '准备中…';
  $('.logs', box).textContent = '';
}

function progressUpdate(n, done, total) {
  const box = $('.progress', cardOf(n));
  if (!total) return;
  const pct = Math.min(100, Math.round((done / total) * 100));
  $('.bar i', box).style.width = `${pct}%`;
  $('.pct', box).textContent = `${done}/${total} · ${pct}%`;
}

function progressLog(n, msg) {
  const logs = $('.progress .logs', cardOf(n));
  if (logs) {
    logs.textContent += `${msg}\n`;
    // 默认只显示最新若干条：保留尾部，避免日志过长
    const lines = logs.textContent.split('\n');
    if (lines.length > 80) logs.textContent = lines.slice(-60).join('\n');
    logs.scrollTop = logs.scrollHeight;
  }
  // 侧栏最新日志
  const side = $('#sideLog');
  if (side) {
    side.textContent = (side.textContent === '尚无运行记录' ? '' : side.textContent) + msg + '\n';
    const ls = side.textContent.split('\n');
    if (ls.length > 40) side.textContent = ls.slice(-30).join('\n');
    side.scrollTop = side.scrollHeight;
  }
}

function progressDone(n) { $('.progress', cardOf(n)).hidden = true; }

function showErr(n, err) {
  const card = cardOf(n);
  const box = $('.errbox', card);
  box.hidden = false;
  box.className = `errbox${err.code === 'INSUFFICIENT' ? ' amber' : ''}`;
  box.innerHTML = `<span class="code">${esc(err.code || 'ERROR')}</span><span class="msg">${esc(err.message)}</span>
    <button class="btn small" data-retry="${n}">重试</button>`;
}

function clearErr(n) {
  const box = $('.errbox', cardOf(n));
  box.hidden = true;
  box.innerHTML = '';
}

function setInputDetails(n, obj) {
  const card = cardOf(n);
  const det = $('.io', card);
  if (!obj) { det.hidden = true; return; }
  det.hidden = false;
  $('.io .in', card).textContent = JSON.stringify(obj, null, 2);
}

function markMock(n) {
  const head = $(`.stage[data-stage="${n}"] .film-head`);
  if (head && !$('.mock-tag', head)) {
    const tag = document.createElement('span');
    tag.className = 'chip warn mock-tag';
    tag.textContent = '离线样本';
    head.insertBefore(tag, $(`[data-badge="${n}"]`, head));
  }
}

/* ------------------------------ 请求层 ------------------------------ */
async function postStage(stage, body) {
  const res = await fetch(`/api/stage/${stage}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error((data.error && data.error.message) || `请求失败（HTTP ${res.status}）`);
    e.code = (data.error && data.error.code) || 'HTTP_ERROR';
    throw e;
  }
  return data.jobId;
}

async function poll(jobId, stage) {
  let since = 0;
  let guard = 0;
  while (true) {
    if (state.abort) { const e = new Error('已停止'); e.code = 'INTERRUPTED'; throw e; }
    if (++guard > 1800) throw new Error('任务超时（超过 30 分钟未结束）');
    const res = await fetch(`/api/job/${jobId}?since=${since}`);
    const job = await res.json();
    if (job.error && job.error.code === 'NO_JOB') throw new Error(job.error.message);
    if (job.engine) state.engine = job.engine;
    since = job.logCount || since;
    (job.logs || []).forEach((l) => progressLog(stage, l.m));
    progressUpdate(stage, job.done, job.total);
    if (job.status === 'success') return job.output;
    if (job.status === 'failed') {
      const e = new Error((job.error && job.error.message) || '生成失败');
      e.code = (job.error && job.error.code) || 'MODEL_ERROR';
      throw e;
    }
    await sleep(900);
  }
}

/* ------------------------------ 三阶段调度 ------------------------------ */
function stageBody(n) {
  if (n === 1) return { text: state.text, model: state.model };
  if (n === 2) return { profile: state.profile, model: state.model };
  return { script: state.script, profile: state.profile, model: state.model };
}

async function execStage(n) {
  state.currentStage = n;
  clearErr(n);
  setStatus(n, 'running');
  progressInit(n);
  setInputDetails(n, n === 1 ? { text_length: state.text.length } : n === 2 ? { characters: (state.profile.characters || []).map((c) => c.name), scenes: (state.profile.scenes || []).map((s) => s.name) } : { script_lines: (state.script || []).length, characters: (state.profile.characters || []).length });

  const jobId = await postStage(n, stageBody(n));
  const out = await poll(jobId, n);

  if (n === 1) {
    state.profile = out;
    renderStage1();
    markDownstreamStale(2);
  } else if (n === 2) {
    state.script = out;
    renderStage2();
    markDownstreamStale(3);
  } else {
    state.board = out;
    renderStage3();
    renderTable();
  }
  progressDone(n);
  setStatus(n, 'success');
  return out;
}

function markDownstreamStale(from) {
  for (let i = from; i <= 3; i++) if (state.status[i] === 'success') setStatus(i, 'stale');
  renderTable();
}

function resetRun() {
  [1, 2, 3].forEach((n) => {
    clearErr(n);
    progressDone(n);
    setStatus(n, 'idle');
    $('.out', cardOf(n)).innerHTML = '';
    setInputDetails(n, null);
  });
  const f1Out = $('.film[data-film="1"] .out');
  if (f1Out) f1Out.innerHTML = '';
  state.profile = null; state.script = null; state.board = null; state.rows = [];
  renderTable();
}

/* ------------------------------ 主路径 ------------------------------ */
function looksLikeNovel(text) {
  const cn = (text.match(/[\u4e00-\u9fa5]/g) || []).length;
  return text.trim().length >= 20 && cn / text.trim().length > 0.3;
}

async function runAll() {
  if (state.busy) return;
  const text = ta.value.trim();

  // 失败路径①：空输入
  if (!text) {
    banner('red', '请先输入小说内容');
    ta.focus();
    return;
  }
  // 失败路径②：要素不足（没有中文叙事内容，抽不出角色/场景）
  if (!looksLikeNovel(text)) {
    banner('amber', '输入内容不完整，无法提取角色/场景：请粘贴一段有具体人物和情节的中文小说原文');
    setStatus(1, 'failed');
    showErr(1, { code: 'INSUFFICIENT', message: '输入内容不完整，无法提取角色/场景' });
    return;
  }

  hideBanner();
  state.text = text;
  state.busy = true;
  state.abort = false;
  state.mockMarked = false;
  updateRerun();
  setRunningUI(true);
  resetRun();
  setDeviceTime();

  try {
    if ($('#mockMode').checked) {
      state.mode = 'mock';
      await runMock();
    } else {
      state.mode = 'live';
      await execStage(1);
      await execStage(2);
      await execStage(3);
      saveResult();
    }
    const n = state.rows.length;
    let tip = n >= 10
      ? `生成成功：三阶段全部完成，对照表 ${n} 条`
      : `生成成功，但对照表只有 ${n} 条（要求不少于 10 条），可重跑阶段3 增加分镜`;
    if (state.engine === 'local') tip += '（本次由本地解析引擎完成，未调用模型）';
    banner(n >= 10 ? 'green' : 'amber', tip);
    toast(n >= 10 ? '生成成功' : `生成成功（对照表 ${n} 条）`);
    enableExports();
    scrollToResult();
  } catch (e) {
    if (e.code === 'INTERRUPTED') {
      banner('amber', '已停止本次生成');
      toast('已停止', true);
    } else {
      const stage = state.currentStage;
      setStatus(stage, 'failed');
      progressDone(stage);
      showErr(stage, { code: e.code, message: e.message });
      banner(e.code === 'INSUFFICIENT' ? 'amber' : 'red', e.message);
      toast(e.message, true);
    }
  } finally {
    state.busy = false;
    setRunningUI(false);
    updateRerun();
  }
}

// 运行状态 UI：按钮 loading / 原文锁定 / 停止按钮 / 操作区
function setRunningUI(on) {
  const btn = $('#btnRun');
  btn.disabled = on;
  btn.classList.toggle('loading', on);
  $('.run-label', btn).textContent = on ? '生成中…' : '一键跑通';
  ta.disabled = on;
  if (on) banner('blue', '生成中：原文已锁定，本次修改不会被采用。可点「停止」中断。', false);
  else {
    $$('#btnStop, [data-stop]').forEach((b) => { b.hidden = true; });
    const note = $('.banner.blue');
    if (note && note.textContent.indexOf('生成中') >= 0) hideBanner();
  }
  updateFlow();
}

function enableExports() {
  ['#btnExport', '#btnExportJson', '#btnExportMd', '#sideExportJson', '#sideExportMd'].forEach((s) => {
    const el = $(s); if (el) el.disabled = false;
  });
}

function scrollToResult() {
  const target = $('.table-panel');
  if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function rerun(n) {
  if (state.busy) return;
  if (n === 1 && !ta.value.trim()) { banner('red', '请先输入小说内容'); return; }
  if (n === 2 && !state.profile) { banner('amber', '阶段1 尚未完成，无法重跑阶段2'); return; }
  if (n === 3 && (!state.script || !state.profile)) { banner('amber', '阶段2 尚未完成，无法重跑阶段3'); return; }

  state.text = ta.value.trim() || state.text;
  state.busy = true;
  state.abort = false;
  updateRerun();
  setRunningUI(true);
  hideBanner();
  try {
    await execStage(n);
    banner('blue', `阶段${n} 已重跑完成${n < 3 ? '，下游阶段标记为「待更新」，请按顺序重跑以同步结果' : '，对照表已刷新'}`);
    if (n === 3) enableExports();
  } catch (e) {
    if (e.code === 'INTERRUPTED') { banner('amber', '已停止'); toast('已停止', true); }
    else {
      setStatus(n, 'failed');
      progressDone(n);
      showErr(n, { code: e.code, message: e.message });
      banner(e.code === 'INSUFFICIENT' ? 'amber' : 'red', e.message);
      toast(e.message, true);
    }
  } finally {
    state.busy = false;
    setRunningUI(false);
    updateRerun();
  }
}

/* ------------------------------ 离线样本 ------------------------------ */
async function runMock() {
  const data = await fetch('/api/mock').then((r) => r.json());
  const fake = {
    1: ['· 切分 2 段（离线样本，不调用模型）', '· 归并角色/场景', '· 生成小说理解'],
    2: ['→ 阶段2 1/1 批（离线样本）'],
    3: ['→ 阶段3 1/2 批（离线样本）', '→ 阶段3 2/2 批（离线样本）'],
  };
  for (const n of [1, 2, 3]) {
    state.currentStage = n;
    setStatus(n, 'running');
    progressInit(n);
    markMock(n);
    progressUpdate(n, 0, 10);
    const steps = fake[n];
    for (let i = 0; i < steps.length; i++) {
      progressLog(n, steps[i]);
      await sleep(420);
      progressUpdate(n, Math.round(((i + 1) / steps.length) * 10), 10);
    }
    if (n === 1) { state.profile = data.profile; renderStage1(); markDownstreamStale(2); }
    if (n === 2) { state.script = data.script; renderStage2(); markDownstreamStale(3); }
    if (n === 3) { state.board = data.storyboard; renderStage3(); renderTable(); }
    progressDone(n);
    setStatus(n, 'success');
  }
  banner('blue', '当前为离线样本演示：数据来自上一次真实运行产物，未调用模型接口', false);
}

/* ------------------------------ 渲染：阶段1 ------------------------------ */
function charRow(c) {
  const catCls = c.category === '主角' ? 'lead' : (c.category === '次要配角' || c.category === '仅提及未出场' || c.category === '群像群体') ? 'minor' : '';
  const traits = (c.personality || []).slice(0, 3)
    .map((p) => `<span class="trait" title="${esc(p.evidence || '')}">${esc(p.trait)}</span>`).join('');
  const alias = (c.aliases || []).length ? `<div class="alias">又称：${esc(c.aliases.join('、'))}</div>` : '';
  return `<tr>
    <td><span class="name">${esc(c.name)}</span>${alias}</td>
    <td><span class="cat ${catCls}">${esc(c.category || '—')}</span></td>
    <td>${esc(c.identity || c.biography || '—')}</td>
    <td>${traits || '—'}</td>
    <td><button class="del" title="删除该角色（用于演示单步重跑联动）" data-del="${esc(c.name)}">×</button></td>
  </tr>`;
}

function renderStage1() {
  const p = state.profile;
  const outNovel = $('.film[data-film="1"] .out');
  const outRoles = $('.out[data-part="roles"]', cardOf(1));
  if (!p) { if (outNovel) outNovel.innerHTML = ''; if (outRoles) outRoles.innerHTML = ''; return; }
  const nv = p.novel || {};
  const chars = p.characters || [];
  const scenes = p.scenes || [];

  // 画格 01：小说理解
  if (outNovel) outNovel.innerHTML = `
    <div class="novel-box">
      <div class="novel-title">
        <b>${esc(nv.title_guess || '（未给出标题）')}</b>
        <span class="tag">${esc(nv.era || '时代未定')}</span>
        <span class="tag">基调：${esc(nv.tone || '—')}</span>
        <span class="tag">${esc(nv.narrative_style || '')}</span>
      </div>
      <dl class="kv">
        <dt>主题</dt><dd><div class="tags">${(nv.theme || []).map((t) => `<span>${esc(t)}</span>`).join('') || '—'}</div></dd>
        <dt>梗概</dt><dd>${esc(nv.plot_summary || '—')}</dd>
        <dt>结构</dt><dd>${(nv.structure || []).map((s) => `${esc(s.stage || '')}：${esc((s.content || '').slice(0, 60))}`).join(' ／ ') || '—'}</dd>
      </dl>
    </div>`;

  // 画格 02：角色档案 + 场景表
  if (outRoles) outRoles.innerHTML = `
    <div class="sec-title">角色档案 <em>共 ${chars.length} 人（来自原文抽取，可点 × 删除后重跑阶段2）</em></div>
    <table><thead><tr><th>角色</th><th>类别</th><th>身份</th><th>性格特征</th><th></th></tr></thead>
      <tbody>${chars.map(charRow).join('')}</tbody></table>

    <div class="sec-title">场景表 <em>共 ${scenes.length} 处</em></div>
    <div class="scene-grid">
      ${scenes.map((s) => `<div class="scene-card">
        <b>${esc(s.name)}</b>
        <div class="loc">${esc([s.time, s.location].filter(Boolean).join(' · '))}</div>
        <p>${esc((s.description || '').slice(0, 90))}</p>
      </div>`).join('')}
    </div>`;
}

/* ------------------------------ 渲染：阶段2 ------------------------------ */
function renderStage2() {
  const sc = state.script;
  const out = $('.out', cardOf(2));
  if (!sc) { out.innerHTML = ''; return; }
  const speakers = new Set(sc.map((d) => d.speaker));
  out.innerHTML = `
    <div class="sec-title">分场剧本与对白 <em>${sc.length} 段对白 · ${speakers.size} 个说话人</em></div>
    <table><thead><tr><th style="width:44px">#</th><th>说话人</th><th>台词</th><th>语气 / 情绪</th><th>原文依据</th></tr></thead>
      <tbody>${sc.map((d, i) => `<tr class="dlg">
        <td class="mono">${i + 1}</td>
        <td><b>${esc(d.speaker)}</b><div class="alias">${esc(d.category || '')}</div></td>
        <td class="line">${esc(d.line)}${d.subtext ? `<div class="alias">潜台词：${esc(d.subtext)}</div>` : ''}</td>
        <td class="mono">${esc([d.tone, d.emotion].filter(Boolean).join(' / '))}</td>
        <td class="based">${esc(d.based_on || '—')}</td>
      </tr>`).join('')}</tbody></table>`;
}

/* ------------------------------ 渲染：阶段3 ------------------------------ */
function renderStage3() {
  const b = state.board;
  const out = $('.out', cardOf(3));
  if (!b) { out.innerHTML = ''; return; }
  const total = b.reduce((s, x) => s + (Number(x.duration_sec) || 0), 0);
  out.innerHTML = `
    <div class="sec-title">分镜表 <em>${b.length} 个镜头 · 总时长约 ${total} 秒</em></div>
    <div class="shot-grid">
      ${b.map((s) => `<div class="shot">
        <div class="shot-head">
          <span class="shot-no">第${esc(s.shot)}镜</span>
          <span class="shot-size">${esc(s.shot_size)}</span>
          <span class="shot-size">${esc(s.camera || '')}</span>
          <span class="shot-time">${esc(s.duration_sec || '')}s</span>
        </div>
        <p class="act">${esc(s.action || '')}</p>
        ${s.expression ? `<p class="meta-line">神态：${esc(s.expression)}</p>` : ''}
        ${s.line ? `<p class="sl">台词：${esc(s.line)}</p>` : ''}
        <p class="meta-line">${esc([s.location, s.time, s.lighting_color].filter(Boolean).join(' · '))}${s.transition ? ` ｜ 转场：${esc(s.transition)}` : ''}</p>
      </div>`).join('')}
    </div>`;
}

/* ------------------------------ 对照表 ------------------------------ */
const norm = (s) => String(s || '').replace(/[\s“”"'’‘，。！？、；：…—（）()]/g, '');

function buildRows() {
  const script = state.script || [];
  const board = state.board || [];
  if (!script.length || !board.length) return [];
  const used = new Set();
  const matcher = Match.create(state.text);
  let cursor = 0;

  return board.map((shot, i) => {
    let dlg = null;
    const line = (shot.line || '').trim();
    if (line) {
      const hit = script.findIndex((d, j) => !used.has(j) && norm(d.line) === norm(line));
      if (hit >= 0) { dlg = script[hit]; used.add(hit); cursor = hit + 1; }
    }
    if (!dlg) {
      const idx = board.length > 1
        ? Math.min(script.length - 1, Math.round((i * (script.length - 1)) / (board.length - 1)))
        : Math.min(cursor, script.length - 1);
      dlg = script[idx];
    }
    // 「原文片段」必须回溯到用户输入的原著句子，而不是模型的归纳描述
    const q = dlg ? matcher.quoteFor(dlg) : { quote: null, matched: false, score: 0 };
    return {
      shot,
      dlg,
      quote: q.quote,
      matched: q.matched,
      score: q.score || 0,
      based_on: (dlg && dlg.based_on) || '',
    };
  });
}

function renderTable() {
  const tbody = $('#crossTable tbody');
  const stat = $('#tableStat');
  const panel = $('.table-panel');

  const stale = state.status[2] !== 'success' || state.status[3] !== 'success';
  panel.classList.toggle('greyed', stale && !!state.board);

  if (!state.board || !state.script) {
    state.rows = [];
    tbody.innerHTML = `<tr class="empty-row"><td colspan="3">点击「一键跑通」后在此生成对照表（要求不少于 10 条）</td></tr>`;
    stat.textContent = '尚未生成';
    $('#tableWarn').hidden = true;
    return;
  }

  const rows = buildRows();
  state.rows = rows;
  const LOW_CONF = 0.4;   // 相似度低于此值视为"原文无直接依据"（实测：真实对白 ≥0.68，编造台词 ≤0.33）
  tbody.innerHTML = rows.map(({ shot, dlg, quote, matched, score, based_on }) => {
    const lowTag = matched && score < LOW_CONF
      ? `<span class="quote-low">原文无直接依据（相似度 ${score.toFixed(2)}）</span>`
      : '';
    const qCell = matched
      ? `「${esc(quote)}」${lowTag}`
      : `<span class="quote">（无直接原句，情节依据：${esc(based_on || '—')}）</span>`;
    const line = dlg ? `<b>${esc(dlg.speaker)}</b>：${esc(dlg.line)}` : esc(shot.line || '—');
    const desc = `<span class="shot-tag">第${esc(shot.shot)}镜</span>${esc(shot.shot_size)} · ${esc(shot.camera || '')}　${esc(shot.action || '')}`;
    return `<tr><td>${qCell}</td><td>${line}</td><td>${desc}</td></tr>`;
  }).join('');

  const traced = rows.filter((r) => r.matched).length;
  const low = rows.filter((r) => r.matched && r.score < LOW_CONF).length;
  stat.textContent = `共 ${rows.length} 条 ｜ 原文可回溯 ${traced} 条${low ? `（其中低相似度 ${low} 条）` : ''}${rows.length < 10 ? ' ｜ 不足 10 条' : ''}`;
  const warn = $('#tableWarn');
  if (rows.length < 10) {
    warn.hidden = false;
    warn.className = 'banner amber soft';
    warn.textContent = `对照表只有 ${rows.length} 条，少于要求的 10 条。请重跑阶段3 生成更多分镜，或换一段更长的原文。`;
  } else {
    warn.hidden = true;
  }
}

/* ------------------------------ 导出 ------------------------------ */
function bundle() {
  return {
    meta: {
      title: 'AIGC 小说影视化流水线产物',
      model: state.model,
      mode: state.mode,
      generated_at: new Date().toISOString(),
      text_length: state.text.length,
      source: state.mode === 'mock' ? '离线样本（上次真实运行产物）' : '网页输入',
    },
    novel: state.profile && state.profile.novel,
    characters: state.profile && state.profile.characters,
    scenes: state.profile && state.profile.scenes,
    script: state.script,
    storyboard: state.board,
  };
}

function download(name, text, mime) {
  const blob = new Blob([text], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

function exportJson() {
  if (!state.profile) return;
  download('pipeline-result.json', JSON.stringify(bundle(), null, 2), 'application/json');
  toast('已导出 JSON');
}

function exportMd() {
  if (!state.profile) return;
  const p = state.profile;
  const nv = p.novel || {};
  const L = [];
  L.push(`# ${nv.title_guess || '小说影视化产物'}`, '');
  L.push(`> 由「AIGC 小说影视化流水线」生成 ｜ 模型 ${state.model} ｜ ${new Date().toLocaleString('zh-CN')}`);
  L.push(`> ${state.mode === 'mock' ? '数据来源：离线样本（上次真实运行产物）' : '数据来源：本次实时调用模型生成'}`);
  L.push('', '## 一、小说理解', '');
  L.push(`- 时代：${nv.era || '—'}`, `- 基调：${nv.tone || '—'}`, `- 主题：${(nv.theme || []).join('、')}`, `- 梗概：${nv.plot_summary || '—'}`, '');
  L.push('## 二、角色档案', '', '| 角色 | 类别 | 身份 | 性格 |', '| --- | --- | --- | --- |');
  (p.characters || []).forEach((c) => L.push(`| ${c.name} | ${c.category || ''} | ${(c.identity || '').replace(/\|/g, '/')} | ${(c.personality || []).map((x) => x.trait).join('、')} |`));
  L.push('', '## 三、场景表', '', '| 场景 | 时间 | 地点 |', '| --- | --- | --- |');
  (p.scenes || []).forEach((s) => L.push(`| ${s.name} | ${s.time || ''} | ${s.location || ''} |`));
  L.push('', '## 四、剧本与对白', '');
  (state.script || []).forEach((d, i) => L.push(`${i + 1}. **${d.speaker}**：${d.line}　（${[d.tone, d.emotion].filter(Boolean).join('/')}）`));
  L.push('', '## 五、分镜表', '', '| 镜号 | 景别 | 机位 | 画面 | 台词 |', '| --- | --- | --- | --- | --- |');
  (state.board || []).forEach((s) => L.push(`| ${s.shot} | ${s.shot_size} | ${s.camera || ''} | ${(s.action || '').replace(/\|/g, '/')} | ${s.line || ''} |`));
  L.push('', '## 六、对照表（原文 → 剧本 → 分镜）', '', '| 原文片段 | 剧本对白 | 分镜描述 |', '| --- | --- | --- |');
  state.rows.forEach(({ shot, dlg, quote, matched, score, based_on }) => {
    const low = matched && score < 0.4 ? '〔低相似度，原文无直接依据〕' : '';
    const q = matched ? quote + low : `（无直接原句，情节依据：${based_on || '—'}）`;
    const l = dlg ? `${dlg.speaker}：${dlg.line}` : shot.line || '';
    const d = `第${shot.shot}镜 ${shot.shot_size} ${shot.camera || ''} ${(shot.action || '').replace(/\|/g, '/')}`;
    L.push(`| ${q.replace(/\|/g, '/')} | ${l.replace(/\|/g, '/')} | ${d} |`);
  });
  download('pipeline-result.md', L.join('\n'), 'text/markdown;charset=utf-8');
  toast('已导出 Markdown');
}

function saveResult() {
  fetch('/api/save-result', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(bundle()),
  }).catch(() => {});
}

/* ------------------------------ 其它交互 ------------------------------ */
function setDeviceTime() {
  $('#runStamp').textContent = `本次运行：${new Date().toLocaleString('zh-CN')}`;
}

// 字数统计 + 上限校验
function updateCount() {
  const n = ta.value.replace(/\s/g, '').length;
  $('#count').textContent = n;
  $('#counterWrap').classList.toggle('over', n > CHAR_LIMIT);
  state.text = ta.value.trim();
  const st = $('#validateState');
  const tip = $('#validateTip');
  if (!ta.value.trim()) {
    st.textContent = '等待输入'; st.className = 'validate-state';
    tip.hidden = true;
  } else if (n > CHAR_LIMIT) {
    st.textContent = `超出 ${n - CHAR_LIMIT} 字`; st.className = 'validate-state warn';
    tip.hidden = false; tip.textContent = `当前 ${n} 字，超过建议上限 ${CHAR_LIMIT} 字；长文会自动分段扫描，但可能更慢。`;
  } else if (!looksLikeNovel(ta.value)) {
    st.textContent = '内容不足'; st.className = 'validate-state warn';
    tip.hidden = false; tip.textContent = '请粘贴含人物与情节的中文小说原文（至少 20 字）。';
  } else {
    st.textContent = '内容可用'; st.className = 'validate-state ok';
    tip.hidden = true;
  }
  updateRerun();
}

// 复制某阶段结果（纯文本）
function copyStage(key) {
  let text = '';
  if (key === '1a' || key === '1') text = JSON.stringify(state.profile || {}, null, 2);
  else if (key === '2') text = JSON.stringify(state.script || [], null, 2);
  else if (key === '3') text = JSON.stringify(state.board || [], null, 2);
  if (!text || text === '{}' || text === '[]') { toast('暂无可复制内容', true); return; }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => toast('已复制')).catch(() => toast('复制失败', true));
  } else {
    const ta2 = document.createElement('textarea');
    ta2.value = text; document.body.appendChild(ta2); ta2.select();
    try { document.execCommand('copy'); toast('已复制'); } catch { toast('复制失败', true); }
    document.body.removeChild(ta2);
  }
}

// 查看：滚动到对应画格
function viewStage(key) {
  const el = key === '1a' ? $('.film[data-film="1"]') : $(`.stage[data-stage="${key}"]`);
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

// 新建：清空输入与所有结果
function newProject() {
  if (state.busy) { toast('生成中不可新建', true); return; }
  ta.value = ''; ta.disabled = false; updateCount();
  resetRun();
  ['#btnExport', '#btnExportJson', '#btnExportMd', '#sideExportJson', '#sideExportMd'].forEach((s) => { const el = $(s); if (el) el.disabled = true; });
  $('#sideLog').textContent = '尚无运行记录';
  $('#runStamp').textContent = '';
  hideBanner();
  toast('已新建');
  ta.focus();
}

// 保存产物（留痕 + toast）
function saveProject() {
  if (!state.profile) { toast('暂无产物可保存', true); return; }
  saveResult();
  toast('已保存到 data/runs/');
}

// 导出下拉开关
function toggleExportMenu(force) {
  const menu = $('#exportMenu');
  const btn = $('#btnExport');
  const show = force === undefined ? menu.hidden : force;
  menu.hidden = !show;
  btn.setAttribute('aria-expanded', String(show));
}

async function loadSample(quiet) {
  try {
    const d = await fetch('/api/sample').then((r) => r.json());
    if (!d.text) return banner('amber', '示例文本文件 novel.txt 不存在');
    ta.value = d.text;
    ta.dispatchEvent(new Event('input'));
    if (!quiet) banner('blue', '已载入示例文本《家庭的故事·压岁钱》节选，可直接点「一键跑通」', false);
  } catch { banner('red', '载入示例失败'); }
}

/* 首屏演示：用离线样本数据填充四个胶片画格并全部点亮，便于展示成品界面。
   用户一旦编辑原文或点「一键跑通」，正常流程会 resetRun 覆盖这些演示数据。 */
async function loadDemo() {
  try {
    const [mock, sample] = await Promise.all([
      fetch('/api/mock').then((r) => r.json()),
      fetch('/api/sample').then((r) => r.json()),
    ]);
    if (sample.text) { ta.value = sample.text; ta.dispatchEvent(new Event('input')); }
    state.mode = 'mock';
    state.profile = mock.profile;
    state.script = mock.script;
    state.board = mock.storyboard;
    renderStage1();
    renderStage2();
    renderStage3();
    renderTable();
    [1, 2, 3].forEach((n) => { setStatus(n, 'success'); });
    enableExports();
    setDeviceTime();
  } catch {
    // 演示数据加载失败不影响后续手动跑通
  }
}

async function init() {
  try {
    const h = await fetch('/api/health').then((r) => r.json());
    state.model = h.model || 'fast-model';
    const sel = $('#model');
    if (sel) {
      if (!Array.from(sel.options).some((o) => o.value === state.model)) {
        const opt = document.createElement('option');
        opt.value = state.model; opt.textContent = state.model + '（当前）';
        sel.appendChild(opt);
      }
      sel.value = state.model;
    }
    // 凭证状态以横幅提示为准，不再在顶栏展示状态徽标
    if (!h.hasToken) {
      banner('amber', '未检测到模型凭证，已自动使用「本地解析引擎」：直接从原文抽取角色/对白/分镜，不调用模型。粘贴任意小说文本都能跑通三阶段。想做真实生成需先登录。');
    } else if (h.expired) {
      banner('amber', `模型凭证已于 ${h.expiresText} 过期，已自动切到「本地解析引擎」（不调用模型，结果由原文规则抽取）。粘贴任意文本都能跑通；要真实生成请重新登录。`);
    }
  } catch {
    // 服务未连接时由后续接口请求给出具体错误提示
  }

  ta.addEventListener('input', () => {
    updateCount();
    if ($('#banner').classList.contains('red') || $('#banner').classList.contains('amber')) hideBanner();
  });

  $('#file').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    const text = await f.text();
    ta.value = text;
    ta.dispatchEvent(new Event('input'));
    banner('blue', `已导入 ${f.name}（${text.replace(/\s/g, '').length} 字）`, false);
  });

  if ($('#btnSample')) $('#btnSample').addEventListener('click', () => loadSample());

  // 参数化自动流程：这些场景不加载首屏演示数据
  const qs = new URLSearchParams(location.search);
  const st = qs.get('selftest');
  let autoFlow = false;
  // ?demo=1：载入示例文本 + 离线样本并自动跑一遍，方便答辩时直接展示成品界面
  if (qs.get('demo') === '1') {
    autoFlow = true;
    $('#mockMode').checked = true;
    await loadSample(true);
    runAll();
  }
  // ?run=local：不走离线样本，用本地解析引擎真实跑一遍（演示"任意文本都能跑通"）
  if (qs.get('run') === 'local') {
    autoFlow = true;
    $('#mockMode').checked = false;
    await loadSample(true);
    runAll();
  }
  // ?selftest=empty|invalid：验收用，自动清空/填垃圾内容并点一次「一键跑通」，用于截图失败提示
  if (st === 'empty' || st === 'invalid') {
    autoFlow = true;
    $('#mockMode').checked = false;
    ta.value = st === 'empty' ? '' : 'hello world';
    ta.dispatchEvent(new Event('input'));
    setTimeout(() => $('#btnRun').click(), 500);   // 等监听器绑定完成再触发
  }

  $('#btnRun').addEventListener('click', runAll);
  $('#model').addEventListener('change', (e) => {
    state.model = e.target.value;
  });
  $('#btnExportJson').addEventListener('click', exportJson);
  $('#btnExportMd').addEventListener('click', exportMd);
  $('#sideExportJson').addEventListener('click', exportJson);
  $('#sideExportMd').addEventListener('click', exportMd);

  // 顶部导出下拉
  $('#btnExport').addEventListener('click', (e) => { e.stopPropagation(); toggleExportMenu(); });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.export-wrap')) toggleExportMenu(false);
  });

  // 新建 / 保存 / 清空 / 粘贴
  $('#btnNew').addEventListener('click', newProject);
  $('#btnSave').addEventListener('click', saveProject);
  $('#sideSave').addEventListener('click', saveProject);
  $('#btnClear').addEventListener('click', () => { ta.value = ''; updateCount(); toast('已清空'); });
  $('#btnPaste').addEventListener('click', async () => {
    try {
      const t = await navigator.clipboard.readText();
      if (!t) { toast('剪贴板为空', true); return; }
      ta.value = t; updateCount(); toast('已粘贴');
    } catch { banner('amber', '无法读取剪贴板，请用 Ctrl+V 粘贴'); }
  });

  // 模型说明问号
  $('#modelHelp').addEventListener('click', (e) => {
    e.stopPropagation();
    const pop = $('#helpPop'); pop.hidden = !pop.hidden;
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.model-switch') && !e.target.closest('#helpPop')) $('#helpPop').hidden = true;
  });

  // 停止任务：中断前端轮询
  const stopFn = () => { state.abort = true; toast('正在停止…'); };
  $('#btnStop').addEventListener('click', stopFn);
  $$('[data-stop]').forEach((b) => b.addEventListener('click', stopFn));

  // Ctrl + Enter 生成
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); if (!state.busy) runAll(); }
  });

  document.addEventListener('click', (e) => {
    const rerunBtn = e.target.closest('[data-rerun]');
    if (rerunBtn && !rerunBtn.disabled) { rerun(Number(rerunBtn.dataset.rerun)); return; }

    const retry = e.target.closest('[data-retry]');
    if (retry) {
      const n = Number(retry.dataset.retry);
      clearErr(n);
      if (n === 1) runAll(); else rerun(n);
      return;
    }

    const del = e.target.closest('[data-del]');
    if (del && state.profile) {
      const name = del.dataset.del;
      state.profile.characters = state.profile.characters.filter((c) => c.name !== name);
      renderStage1();
      markDownstreamStale(2);
      banner('blue', `已删除角色「${name}」：阶段2、阶段3 已标记为待更新，重跑阶段2 后下游才会同步`, false);
      return;
    }

    const cp = e.target.closest('[data-copy]');
    if (cp) { copyStage(cp.dataset.copy); return; }

    const vw = e.target.closest('[data-view]');
    if (vw) { viewStage(vw.dataset.view); return; }

    const ex = e.target.closest('[data-expand]');
    if (ex) {
      const key = ex.dataset.expand;
      const film = key === '1a' ? $('.film[data-film="1"]') : $(`.stage[data-stage="${key}"]`);
      const out = film && $('.out', film);
      if (out) {
        const collapsed = out.classList.toggle('collapsed');
        ex.textContent = collapsed ? '展开全文 ▾' : '收起 ▴';
      }
      return;
    }
  });

  updateRerun();
  updateCount();
  updateFlow();

  // 首屏默认：无参数化流程时用离线样本填充四个画格并点亮
  if (!autoFlow) await loadDemo();
}

init();
