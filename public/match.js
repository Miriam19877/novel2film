/* 原文匹配器：把模型生成的对白回溯到输入小说的真实句子
 * 用途：对照表的「原文片段」列必须来自用户输入的原著文本，而不是模型的归纳描述。
 * 做法：中文二元组 + Dice 相似度，在原文句子中找与「对白 + 情节依据」最匹配的一句。
 * 双端可用：浏览器挂到 window.Match，Node 侧可 require 做单测。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Match = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const norm = (s) => String(s == null ? '' : s).replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, '');

  function bigrams(s) {
    const t = norm(s);
    const set = new Set();
    for (let i = 0; i < t.length - 1; i++) set.add(t.slice(i, i + 2));
    if (t.length === 1) set.add(t);
    return set;
  }

  function splitSentences(text) {
    const raw = String(text || '').split(/(?<=[。！？；…])|\n+/);
    return raw.map((s) => s.trim()).filter((s) => norm(s).length >= 6);
  }

  function dice(a, b) {
    if (!a.size || !b.size) return 0;
    let inter = 0;
    a.forEach((x) => { if (b.has(x)) inter++; });
    return (2 * inter) / (a.size + b.size);
  }

  function trim(text, max) {
    const t = String(text).replace(/^[”’"'】）》)\s]+/, '').replace(/[“”‘’"'【（《\s]+$/, '').trim();
    return t.length <= max ? t : `${t.slice(0, max - 6)}…${t.slice(-5)}`;
  }

  function create(text) {
    const sents = splitSentences(text).map((s) => ({ text: s, bg: bigrams(s) }));
    const memo = new Map();

    function quoteFor(dlg) {
      if (!dlg) return { quote: null, matched: false };
      const key = `${dlg.speaker}|${dlg.line}|${dlg.based_on}`;
      if (memo.has(key)) return memo.get(key);

      const probe = bigrams(`${dlg.based_on || ''}${dlg.line || ''}${dlg.speaker || ''}`);
      let best = null;
      let bestScore = 0;
      let bestShared = 0;

      for (const s of sents) {
        let shared = 0;
        s.bg.forEach((x) => { if (probe.has(x)) shared++; });
        if (shared < 3) continue;
        const score = dice(s.bg, probe) + shared * 0.005;
        if (score > bestScore) { bestScore = score; best = s; bestShared = shared; }
      }

      const result = best && bestShared >= 3 && bestScore >= 0.05
        ? { quote: trim(best.text, 52), matched: true, score: Math.round(bestScore * 100) / 100 }
        : { quote: null, matched: false, score: 0, based_on: dlg.based_on || '' };

      memo.set(key, result);
      return result;
    }

    return { quoteFor, count: sents.length };
  }

  return { create, bigrams, splitSentences };
});
