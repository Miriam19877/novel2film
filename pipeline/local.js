/* 本地解析引擎（降级模式）
 * 不调用任何模型：直接从原文里抽取说话人、对白、场景、动作，产出三阶段结构。
 * 用途：模型凭证缺失/过期时，页面仍能对「你粘贴的任意文本」跑通三阶段，
 *       且每一条产物都能回溯到真实原文（不虚构情节）。
 * 局限：不做语义理解，角色身份/性格由称谓与句法规则推断，准确性低于模型。
 */
const STOP = new Set([
    '我们', '你们', '他们', '她们', '咱们', '自己', '大家', '众人', '有人', '别人',
    '这人', '那人', '一个', '什么', '怎么', '这样', '那样', '于是', '但是', '可是',
    '因为', '所以', '如果', '虽然', '然后', '这时', '此时', '后来', '起来', '出来',
    '说道', '问道', '答道', '笑道', '喊道', '叫道', '说着', '想着', '看着',
]);

// 对白邻近通道的噪声词：实测中"动作/身体/程度"类高频片段，非人名。
// 规则引擎靠词表推断，遇到新体裁可在此补充（不影响称谓表 TITLES）。
const NOISE = new Set([
    '看你', '投篮', '一下', '了一下', '得发', '发红', '得很', '很稳',
    '外套', '口袋', '头发', '眼睛', '声音', '时候', '地方', '东西',
    '后座', '手里', '名字', '没什么', '套口袋',
]);

const TITLES = [
    ['母亲', '长辈·母亲'], ['妈妈', '长辈·母亲'], ['父亲', '长辈·父亲'], ['爸爸', '长辈·父亲'],
    ['祖母', '长辈·祖母'], ['祖父', '长辈·祖父'], ['外婆', '长辈·外祖母'], ['奶奶', '长辈·祖母'],
    ['哥哥', '同辈·兄'], ['大哥', '同辈·长兄'], ['姊姊', '同辈·姐'], ['姐姐', '同辈·姐'],
    ['妹妹', '同辈·妹'], ['弟弟', '同辈·弟'], ['三妹', '同辈·妹'], ['二姊', '同辈·姐'],
    ['小妹', '家中幼女'], ['小弟', '家中幼子'], ['大哥', '同辈·长兄'],
    ['厨子', '家仆·厨子'], ['先生', '社会身份·先生'], ['太太', '社会身份·太太'],
    ['掌柜', '社会身份·掌柜'], ['老师', '社会身份·教师'], ['医生', '社会身份·医生'],
];

const PLACES = ['厨房', '院子', '堂屋', '屋里', '房里', '客厅', '卧室', '门口', '街上',
    '学校', '教室', '办公室', '车站', '田间', '田里', '铺子', '店里', '楼上', '楼下', '灶间'];

const SPEAK_VERB = '说道|说着|说|问道|问|答道|答|道|喊道|喊|叫道|叫|嚷道|嚷|骂道|笑说|笑道|叹道|低声说|轻声说|接口道';

function splitParagraphs(text) {
    return String(text).split(/\n+/).map((s) => s.trim()).filter(Boolean);
}

// 句级切分：保留标点，便于回溯原文
function splitSentences(text) {
    const out = [];
    const re = /[^。！？!?…]+[。！？!?…]*/g;
    let m;
    while ((m = re.exec(text))) {
        const s = m[0].trim();
        if (s) out.push({ text: s, start: m.index, end: m.index + m[0].length });
    }
    return out;
}

function sentenceAt(sentences, idx) {
    for (const s of sentences) if (idx >= s.start && idx < s.end) return s;
    return null;
}

function trim(s, max) {
    const t = String(s || '').replace(/\s+/g, ' ').trim();
    return t.length <= max ? t : `${t.slice(0, max - 1)}…`;
}

// 把"撒娇似的"这类残片削成干净的人名候选；削不干净就丢弃
function cleanName(raw) {
    let s = String(raw || '');
    s = s.replace(/[的地得着了便就又才也都还忙急一面]+$/, '');
    s = s.replace(/(说|道|问|答|喊|叫|嚷|骂|笑|叹|应|接口)+$/, '');
    if (s.length < 2 || s.length > 3) return '';
    if (/[的地得着了便就又才也都还是把给和与向对似般在]/.test(s)) return '';
    if (STOP.has(s)) return '';
    return s;
}

// 引号前 20 字里的说话人候选（可能多个，交给全文档词频裁决）
function nameCandidates(prefix) {
    const tail = String(prefix || '').slice(-20);
    const found = [];
    const colon = /([\u4e00-\u9fa5]{2,4})\s*[：:]\s*$/.exec(tail);
    if (colon) found.push(colon[1]);
    const re = new RegExp(`([\\u4e00-\\u9fa5]{1,4})(?:${SPEAK_VERB})`, 'g');
    let m;
    while ((m = re.exec(tail))) found.push(m[1]);
    return found.map(cleanName).filter(Boolean);
}

// 建立全文人名白名单：称谓词 + 高频二字/三字词 + 紧邻"说道"的干净候选
function buildNameIndex(text) {
    const freq = new Map();
    const re = /([\u4e00-\u9fa5]{2,3})(?=[，。、！？：；的]|说道|说|道|问|答|喊|叫|笑|嚷|骂)/g;
    let m;
    while ((m = re.exec(text))) {
        const t = cleanName(m[1]);
        if (!t) continue;
        freq.set(t, (freq.get(t) || 0) + 1);
    }
    const names = new Set();
    for (const [t, n] of freq) if (n >= 3) names.add(t);
    for (const [k] of TITLES) if (text.includes(k)) names.add(k);

    // 通道 B：对白邻近高频词。原通道只认"人名后跟标点/说话动词"，
    // 但叙述体里人名常嵌在句中做主语（"流川推着车"），抓不到。
    // 做法：一个 2-3 字词若反复出现在多段对白的前置窗口里，即视为候选说话人。
    const quotes = [];
    const qr = /[「“『]([^」”』]{1,200})[」”』]/g;
    let qm;
    while ((qm = qr.exec(text))) quotes.push(qm.index);
    const near = new Map();
    for (const pos of quotes) {
        const win = text.slice(Math.max(0, pos - 60), pos);
        const seen = new Set();
        for (let n = 2; n <= 3; n++) {
            for (let i = 0; i <= win.length - n; i++) {
                const g = win.slice(i, i + n);
                if (/^[\u4e00-\u9fa5]+$/.test(g)) seen.add(g);
            }
        }
        for (const g of seen) near.set(g, (near.get(g) || 0) + 1);
    }
    // 双门槛：全文高频(≥4) 且 对白邻近(df≥2)。实测真人名"流川"=6/9，
    // 噪声词"名字/手里/外套"频次仅 1-2，被频次门槛滤掉。
    // 通道 B 是兜底：仅当常规通道+称谓表已识别的具名不足 2 个时才启用，
    // 避免把高频普通词（如示例文本"糕团"）误加进白名单、抢走既有角色归属。
    const namedCount = names.size;
    if (namedCount < 2) {
        const globalFreq = new Map();
        const plain = String(text).replace(/\s+/g, '');
        for (let n = 2; n <= 3; n++) {
            for (let i = 0; i <= plain.length - n; i++) {
                const g = plain.slice(i, i + n);
                if (/^[\u4e00-\u9fa5]+$/.test(g)) globalFreq.set(g, (globalFreq.get(g) || 0) + 1);
            }
        }
        for (const [g, df] of near) {
            if (df < 2 || NOISE.has(g)) continue;
            if ((globalFreq.get(g) || 0) < 4) continue;
            const t = cleanName(g);
            if (!t) continue;
            names.add(t);
        }
    }

    // 叙述视角兜底：第二人称"你"高频出现时，把它作为叙述主角纳入。
    if ((text.match(/你/g) || []).length >= 5) names.add('你');

    return { names: [...names].sort((a, b) => b.length - a.length), freq };
}

function extractDialogues(text) {
    const sentences = splitSentences(text);
    const index = buildNameIndex(text);
    const raw = [];
    const re = /[「“『]([^」”』]{1,200})[」”』]/g;
    let m;
    while ((m = re.exec(text))) {
        const line = m[1].replace(/\s+/g, ' ').trim();
        if (!line) continue;
        const host = sentenceAt(sentences, m.index);
        raw.push({
            line,
            quote: m[0],
            based_on: host ? host.text : line,
            pos: m.index,
            cands: nameCandidates(text.slice(Math.max(0, m.index - 20), m.index)),
        });
    }

    // 引号前 80 字内、出现位置最靠后的已知人名即为说话人。
    // 具名优先、叙述代词"你"兜底：避免第二人称叙述里的"你"抢走具名说话人。
    const nearestName = (pos) => {
        const win = text.slice(Math.max(0, pos - 80), pos);
        const pick = (excludeYou) => {
            let best = '', bestAt = -1;
            for (const n of index.names) {
                if (excludeYou && n === '你') continue;
                const at = win.lastIndexOf(n);
                if (at > bestAt) { bestAt = at; best = n; }
            }
            return best;
        };
        return pick(true) || pick(false);
    };

    const out = [];
    let lastSpeaker = '';
    for (const r of raw) {
        const direct = r.cands.find((c) => index.names.includes(c));
        const speaker = direct || nearestName(r.pos) || lastSpeaker;
        if (speaker) lastSpeaker = speaker;
        out.push({
            speaker: speaker || '',
            line: r.line,
            quote: r.quote,
            based_on: r.based_on,
            pos: r.pos,
        });
    }
    return { dialogues: out, sentences };
}

// 紧邻对白前的那句叙述，当动作/画面用（真实原文，不编造）
function actionBefore(sentences, pos) {
    let hostIdx = -1;
    for (let i = 0; i < sentences.length; i++) {
        if (pos >= sentences[i].start && pos < sentences[i].end) { hostIdx = i; break; }
    }
    if (hostIdx <= 0) return '';
    const prev = sentences[hostIdx - 1];
    if (pos - prev.end > 160) return '';
    const t = prev.text.replace(/[「“][^」”]*[」”]/g, '').trim();
    return t.length >= 6 ? t : '';
}

function characterOf(name, count, lines) {
    const title = TITLES.find(([k]) => name.includes(k) || k.includes(name));
    const excited = lines.filter((l) => /[！!]/.test(l)).length;
    const asking = lines.filter((l) => /[？?]/.test(l)).length;
    const traits = [];
    if (excited >= 2) traits.push({ trait: '语气急切、情绪外露', evidence: `原文对白中 ${excited} 句带感叹号` });
    if (asking >= 2) traits.push({ trait: '多提问、推动对话', evidence: `原文对白中 ${asking} 句为疑问句` });
    if (!traits.length) traits.push({ trait: '对白以陈述为主', evidence: `原文中共 ${count} 句对白，句末多为句号` });
    return {
        name,
        category: count >= 4 ? '主要角色' : '配角',
        identity: title ? title[1] : `出场对白 ${count} 句（身份需模型补全）`,
        role_reason: `在原文中直接发声 ${count} 次，是对白推动者之一（由本地规则统计，非模型推断）`,
        personality: traits,
        dialogue_count: count,
    };
}

function buildScenes(paragraphs, characters) {
    const scenes = [];
    let buf = [];
    let len = 0;
    const flush = () => {
        if (!buf.length) return;
        const body = buf.join('\n');
        const first = splitSentences(body)[0];
        const place = PLACES.find((p) => body.includes(p)) || '';
        const names = characters.filter((c) => body.includes(c.name)).map((c) => c.name);
        scenes.push({
            name: place ? `${place}（第 ${scenes.length + 1} 场）` : `第 ${scenes.length + 1} 场`,
            location: place || '（原文未明写地点）',
            description: trim(first ? first.text : body, 90),
            characters: names,
            paragraphs: buf.length,
        });
        buf = [];
        len = 0;
    };
    for (const p of paragraphs) {
        buf.push(p);
        len += p.length;
        if (len >= 420) flush();
    }
    flush();
    return scenes;
}

function stage1(text) {
    const { dialogues, sentences } = extractDialogues(text);
    const paragraphs = splitParagraphs(text);

    const count = new Map();
    const linesBy = new Map();
    for (const d of dialogues) {
        if (!d.speaker) continue;
        count.set(d.speaker, (count.get(d.speaker) || 0) + 1);
        if (!linesBy.has(d.speaker)) linesBy.set(d.speaker, []);
        linesBy.get(d.speaker).push(d.line);
    }
    const characters = [...count.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([name, n]) => characterOf(name, n, linesBy.get(name) || []));

    const scenes = buildScenes(paragraphs, characters);
    const first = sentences[0];

    return {
        novel: {
            title_guess: '（本地解析，未识别书名）',
            summary: trim(first ? first.text : text, 100),
            theme: ['本地解析·主题未判定'],
            era: '（需模型判断）',
            tone: '（需模型判断）',
            plot_summary: trim(first ? first.text : text, 100),
            source_chars: text.length,
            engine: 'local',
        },
        characters,
        scenes,
        // 供阶段2/3 直接复用，避免重复解析；前端不渲染这两个字段
        _dialogues: dialogues,
        _sentences: sentences.map((s) => ({ text: s.text, start: s.start, end: s.end })),
    };
}

function stage2(profile) {
    const dialogues = (profile && profile._dialogues) || [];
    const scenes = (profile && profile.scenes) || [];
    const sceneOf = (pos) => {
        const d = (profile._dialogues || []).find((x) => x.pos === pos);
        const before = (profile._sentences || []).filter((s) => s.start <= (d ? d.pos : pos));
        const acc = before.map((s) => s.text).join('');
        const idx = Math.min(scenes.length - 1, Math.floor(acc.length / 420));
        return scenes[idx] ? scenes[idx].name : '';
    };

    return dialogues
        .filter((d) => d.speaker)
        .slice(0, 24)
        .map((d) => {
            const emotion = /[！!]/.test(d.line)
                ? /[？?]/.test(d.line) ? '急切追问' : '情绪外露'
                : /[？?]/.test(d.line) ? '疑问' : '平静';
            return {
                scene_name: sceneOf(d.pos),
                speaker: d.speaker,
                line: trim(d.line, 120),
                tone: '（本地规则未判定语气）',
                emotion,
                based_on: d.based_on,
            };
        });
}

function stage3(script, profile) {
    const sentences = (profile && profile._sentences) || [];
    const dialogues = (profile && profile._dialogues) || [];
    const sizes = ['中景', '近景', '特写', '中近景', '全景'];
    const board = [];

    // 每场开头补一个建立镜头，既符合分镜惯例，也保证镜头数达标
    const seenScene = new Set();
    let shotNo = 1;
    for (const s of script) {
        const key = s.scene_name || '';
        if (key && !seenScene.has(key)) {
            seenScene.add(key);
        board.push({
            shot: shotNo++,
            scene_name: key,
            shot_size: '全景',
            camera: '固定机位，交代环境',
            location: key,
            duration_sec: 4,
            action: `建立镜头：${key}。本场共 ${script.filter((x) => (x.scene_name || '') === key).length} 段对白。`,
            line: '',
            source_quote: '',
        });
        }
        const d = dialogues.find((x) => x.line === s.line || s.line.startsWith(x.line.slice(0, 10)));
        const action = d ? actionBefore(sentences, d.pos) : '';
        const size = dialogues.indexOf(d) % 2 === 0 ? '近景' : '中景';
        board.push({
            shot: shotNo++,
            scene_name: s.scene_name,
            shot_size: sizes[shotNo % sizes.length] || size,
            camera: '对话镜头，双人过肩',
            location: s.scene_name,
            duration_sec: 3 + (shotNo % 3),
            action: action ? `动作（原文）：${trim(action, 60)}` : '（本段无动作描写）',
            expression: s.emotion,
            line: `${s.speaker}：${s.line}`,
            source_quote: s.based_on,
        });
    }

    // 镜头数不足 10 时补"听者反应镜头"，保证对照表有足够行数可比对
    for (let i = 0; board.length < 12 && i < script.length; i++) {
        const s = script[i];
        board.push({
            shot: shotNo++,
            scene_name: s.scene_name,
            shot_size: '特写',
            camera: '反打，拍听者反应',
            location: s.scene_name,
            duration_sec: 2,
            action: `听者反应镜头：接第 ${i + 1} 段对白，拍对方听到“${trim(s.line, 18)}”时的神情。`,
            expression: s.emotion,
            line: '',
            source_quote: '',
        });
    }
    return board;
}

module.exports = { stage1, stage2, stage3, extractDialogues, splitSentences };
