'use strict';
// Phần quyết định, không đụng tới giao diện: từ điển, từ đệm, câu lặp, danh sách cắt, kịch bản hình, phụ đề
const FILL = new Set(['ừm', 'ờm', 'ờ', 'ừ', 'à', 'ơ', 'um', 'uhm', 'uh', 'ưm', 'hừm', 'ậm', 'ừa', 'ầy']);
const plain = s => s.toLowerCase().replace(/[.,!?…:;"]/g, '');
function parseGloss(text, logos) {
  const out = []; for (const l of logos) for (const a of [l.name, ...(l.alias || [])]) out.push([plain(a).trim().split(/\s+/), l.name]);
  for (const l of text.split('\n')) { const [n, v = ''] = l.split('='); if (!n.trim()) continue; for (const a of [n, ...v.split(',')]) if (a.trim()) out.push([plain(a).trim().split(/\s+/), n.trim(), 1]); }
  return out.sort((a, b) => b[0].length - a[0].length || (b[2] || 0) - (a[2] || 0));
}
function applyGloss(words, g) {
  const out = [];
  for (let i = 0; i < words.length;) {
    const h = g.find(([p]) => p.every((x, k) => words[i + k] && plain(words[i + k].w) === x && words[i + k].src === words[i].src));
    if (h) { const n = h[0].length; out.push({ ...words[i], w: h[1], b: words[i + n - 1].b, name: h[1] }); i += n; } else out.push(words[i++]);
  }
  return out;
}
// Mốc của bộ nghe là lúc phát ra ký hiệu; kéo ra theo năng lượng thật để không cụt chữ
function refine(words, lv) {
  const on = i => lv.db[i] > lv.thr;
  words.forEach((w, k) => {
    const p = words[k - 1], q = words[k + 1]; let a = Math.round(w.a * 100), b = Math.round(w.b * 100);
    const lo = Math.max(p ? Math.round(p.b * 100) : 0, a - 25), hi = Math.min(q ? Math.round(q.a * 100) : lv.db.length, b + 70);
    while (a > lo && on(a - 1)) a--;
    let quiet = 0, e = b; while (b < hi && quiet < 6) { if (on(b)) { quiet = 0; e = b + 1; } else quiet++; b++; }
    w.a = a / 100; w.b = Math.max(e / 100, w.a + .06);
  });
  return words;
}
function sentences(words) {
  const out = []; let c = [];
  const flush = () => { if (c.length) out.push(c); c = []; };
  words.forEach((w, i) => { const p = words[i - 1]; if (p && (p.src !== w.src || w.a - p.b > .42)) flush(); c.push(i); });
  flush();
  const res = [], split = s => { if (s.length <= 16) return res.push(s); let b = 8, bv = -1; for (let k = 5; k < s.length - 4; k++) { const g = words[s[k]].a - words[s[k - 1]].b - Math.abs(k - s.length / 2) * .004; if (g > bv) { bv = g; b = k; } } split(s.slice(0, b)); split(s.slice(b)); };
  out.forEach(split); return res;
}
function lcs(a, b) { const d = new Uint16Array(b.length + 1); for (const x of a) { let p = 0; for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = x === b[j - 1] ? p + 1 : Math.max(d[j], d[j - 1]); p = t; } } return d[b.length]; }
// Đánh dấu chỗ nên bỏ, kèm lý do; người dùng quyết định cuối cùng
function markCuts(words) {
  for (const w of words) { w.cut = false; w.why = ''; }
  words.forEach((w, i) => { if (!FILL.has(plain(w.w))) return; const p = words[i - 1], q = words[i + 1], g1 = p && p.src === w.src ? w.a - p.b : 1, g2 = q && q.src === w.src ? q.a - w.b : 1; if (Math.max(g1, g2) > .12 || w.b - w.a > .32) { w.cut = true; w.why = 'Từ đệm'; } });
  const live = () => words.map((_, i) => i).filter(i => !words[i].cut);
  // Nói vấp: cụm 2 đến 6 từ lặp lại ngay lập tức thì giữ lần sau
  for (let n = 6; n >= 2; n--) { const L = live(); for (let i = 0; i + 2 * n <= L.length; i++) { let ok = true; for (let k = 0; k < n && ok; k++) ok = plain(words[L[i + k]].w) === plain(words[L[i + n + k]].w); if (ok) { for (let k = 0; k < n; k++) { words[L[i + k]].cut = true; words[L[i + k]].why = 'Nói vấp'; } i += n - 1; } } }
  const S = sentences(words).map(s => s.filter(i => !words[i].cut)).filter(s => s.length);
  for (let i = 0; i < S.length; i++) for (let j = i + 1; j <= i + 4 && j < S.length; j++) {
    const a = S[i].map(k => plain(words[k].w)), b = S[j].map(k => plain(words[k].w)); if (a.length < 3 || b.length < 3) continue;
    const m = lcs(a, b), sim = 2 * m / (a.length + b.length), start = a.length <= b.length && lcs(a, b.slice(0, a.length + 1)) / a.length > .8;
    if (sim > .7 || start) { for (const k of S[i]) { words[k].cut = true; words[k].why = sim > .7 ? `Lặp ${Math.round(sim * 100)}%, giữ lần sau` : 'Nói dở, giữ lần sau'; } break; }
  }
}
// Danh sách cắt: đệm 0,15 giây mỗi đầu, không lấn vào từ bị bỏ, dời mép về chỗ êm nhất
function cutList(words, srcs, gap, extra = {}) {
  const out = [];
  words.forEach((w, i) => {
    if (w.cut) return; const l = out[out.length - 1];
    if (l && l.src === w.src && l.last === i - 1 && w.a - l.b <= gap) { l.b = w.b; l.last = i; } else out.push({ src: w.src, a: w.a, b: w.b, first: i, last: i });
  });
  for (const s of out) {
    const p = words[s.first - 1], q = words[s.last + 1], src = srcs.find(x => x.id === s.src), ex = extra[s.first] || 0, pad = .15 + ex;
    const lo = p && p.src === s.src ? p.b : 0, hi = q && q.src === s.src ? q.a : src.dur;
    s.in = Math.max(0, lo, s.a - pad); s.out = Math.min(src.dur, hi, s.b + pad);
    if (src.lv && !ex) { const db = src.lv.db, i1 = Math.round(s.out * 100); let b = i1; for (let i = Math.round((s.b + .06) * 100); i < i1; i++) if (db[i] < (db[b] ?? 0) - 6) b = i; s.out = Math.max(s.b + .05, Math.min(s.out, Math.max(b / 100, s.b + .06))); }
  }
  for (let i = 1; i < out.length; i++) if (out[i].src === out[i - 1].src && out[i].in < out[i - 1].out && out[i].a >= out[i - 1].b) { const m = clamp((out[i].in + out[i - 1].out) / 2, out[i - 1].b, out[i].a); out[i - 1].out = m; out[i].in = m; }
  let t = 0; for (const s of out) { s.start = t; t += s.out - s.in; }
  return out;
}
// Từ còn giữ, đổi sang trục thời gian của bản dựng
function outWords(words, segs) { const o = []; segs.forEach((s, k) => { for (let i = s.first; i <= s.last; i++) o.push({ i, k, w: words[i].w, name: words[i].name, a: s.start + words[i].a - s.in, b: s.start + words[i].b - s.in }); }); return o; }
function outSentences(ow) { const o = []; ow.forEach((w, i) => { const p = ow[i - 1]; if (!p || w.a - p.b > .22 || w.k !== p.k || o[o.length - 1].length >= 14) o.push([]); o[o.length - 1].push(w); }); return o; }
const UNIT = 'bước cách phút giây giờ ngày tháng năm triệu nghìn tỷ đồng phần lần công điều lý lỗi mẹo người trăm k'.split(' '), NUM = 'một hai ba bốn năm sáu bảy tám chín mười trăm nghìn vài'.split(' ');
const KEY = 'miễn phí|bí quyết|sai lầm|quan trọng|chú ý|nhanh nhất|tốt nhất|đơn giản|hiệu quả|tiết kiệm|đầu tiên|cuối cùng|kết quả|tự động|không cần|đừng|tuyệt đối|bất ngờ|thật sự|nhớ là|lưu ý|đăng ký|kiếm tiền|gấp đôi'.split('|');
const DULL = new Set('thì là mà và của cho rằng nhé ạ nha các những này kia đó ở với cũng đã sẽ đang rồi mình em anh bạn tôi được có để vậy như trong bằng với từ đến'.split(' '));
function phrase(s) {
  const t = s.map(w => plain(w.w));
  for (let i = 0; i < t.length - 1; i++) if ((NUM.includes(t[i]) || /^\d+$/.test(t[i])) && UNIT.includes(t[i + 1]) && t[i] !== t[i + 1]) return { at: s[i].a, t: s.slice(i, i + 4).map(w => w.w), k: 3 };
  for (const k of KEY) { const p = k.split(' '), i = t.findIndex((_, i) => p.every((x, j) => t[i + j] === x)); if (i >= 0) { const e = i + p.length; return { at: s[i].a, t: s.slice(i, Math.min(s.length, Math.max(e, i + 3))).map(w => w.w), k: 2 }; } }
  return null;
}
const trim = a => { a = [...a]; while (a.length > 1 && DULL.has(plain(a[a.length - 1]))) a.pop(); while (a.length > 2 && DULL.has(plain(a[0]))) a.shift(); return a.join(' '); };
const cap1 = s => s.charAt(0).toLocaleUpperCase('vi') + s.slice(1);
// Đạo diễn bằng quy tắc: cứ 2 đến 3 giây có một thay đổi hình ảnh, không tốn token
function direct(ow, segs, T, logoNames) {
  const S = outSentences(ow), ev = []; if (!S.length) return ev;
  const add = (t, type, params) => ev.push({ t: Math.round(clamp(t, 0, T) * 100) / 100, type, params });
  // Câu mở đầu: ưu tiên ý có con số hoặc từ khoá trong ba câu đầu, không có thì lấy câu đầu tiên
  let hook = S[0].slice(0, 6); for (const k of [3, 2]) { const s = S.slice(0, 3).find(s => phrase(s)?.k === k); if (s) { const at = s.findIndex(w => w.a === phrase(s).at); hook = s.slice(at, at + 6); if (hook.length < 3) hook = s.slice(0, 6); break; } }
  add(0, 'head', { text: cap1(trim(hook.map(w => w.w))), dur: Math.min(2.8, T) });
  const seen = {}; let lastHead = 0, lastBig = -9;
  for (const w of ow) if (w.name && logoNames.includes(w.name) && !(w.a - seen[w.name] < 8)) { seen[w.name] = w.a; add(Math.max(0, w.a - .1), 'logo', { name: w.name, dur: 2 }); }
  S.forEach((s, i) => { if (!i) return; const p = phrase(s); if (!p || p.at - lastHead < 3.4) return;
    if (p.k === 2 && p.at - lastBig > 9) { add(p.at - .05, 'behind', { text: trim(p.t.slice(0, 3)), dur: 1.9 }); lastBig = p.at; } else add(p.at - .05, 'head', { text: cap1(trim(p.t)), dur: 2.3 });
    lastHead = p.at; });
  let z = 1, lz = 0; const zoom = t => { z = z === 1 ? 1.2 : 1; add(t, 'zoom', { to: z, mode: 'punch' }); lz = t; };
  for (const s of segs) if (s.start > .5 && s.start - lz > 1.1) zoom(s.start);
  // Lấp những khoảng hơn 2,8 giây chưa có gì thay đổi, đặt đúng đầu một từ
  for (let guard = 0; guard < 400; guard++) {
    const ts = [0, ...ev.map(e => e.t), T].sort((a, b) => a - b), k = ts.findIndex((t, i) => i && t - ts[i - 1] > 2.8); if (k < 0) break;
    const want = ts[k - 1] + Math.min(2.4, (ts[k] - ts[k - 1]) / 2), w = ow.reduce((a, b) => Math.abs(b.a - want) < Math.abs(a.a - want) ? b : a), t = Math.abs(w.a - want) < 1 ? w.a : want;
    if (ev.some(e => Math.abs(e.t - Math.round(t * 100) / 100) < .3)) { add(want, 'zoom', { to: 1.12, mode: 'slow' }); continue; }
    add(t, 'zoom', { to: 0, mode: guard % 3 === 2 ? 'slow' : 'punch' });
  }
  ev.sort((a, b) => a.t - b.t); let cur = 1; for (const e of ev) if (e.type === 'zoom') { cur = cur > 1.05 ? 1 : 1.2; e.params.to = cur; if (cur === 1) e.params.mode = 'punch'; }
  return ev;
}
function aiPrompt(ow, T, names) {
  const lines = outSentences(ow).map(s => s[0].a.toFixed(1) + ' ' + s.map(w => w.w).join(' ')).join('\n');
  return `Bạn là đạo diễn video dọc người nói. Dựa vào lời thoại (giây + câu), trả về DUY NHẤT một mảng JSON, không giải thích.
Mỗi phần tử: [giây, loại, giá trị, thời_lượng].
Loại: "head" chữ lớn phía trên, tối đa 6 từ; "behind" 1-3 từ khổng lồ nằm sau lưng người; "logo" tên công cụ; "zoom" số từ 1 tới 1.4.
Luật: cứ 2-3 giây có một thay đổi; giây 0 là "head" gây tò mò; đặt đúng lúc từ đó được nói; không chồng hai "head"; "behind" tối đa 1 lần mỗi 8 giây; không bịa điều người nói không nói.
Logo có sẵn: ${names.join(', ')}.
Video dài ${T.toFixed(1)} giây.
Lời thoại:
${lines}`;
}
function parsePlan(text, T, names) {
  const m = text.match(/\[[\s\S]*\]/); if (!m) throw new Error('Không thấy mảng JSON trong nội dung vừa dán.');
  let a; try { a = JSON.parse(m[0].replace(/[“”]/g, '"').replace(/,\s*\]/g, ']')); } catch { throw new Error('JSON bị thiếu hoặc sai dấu. Hãy chép lại toàn bộ câu trả lời.'); }
  const out = [];
  for (const e of a) {
    let t, type, v, d, p = {}; if (Array.isArray(e)) [t, type, v, d] = e; else if (e) { ({ t, type } = e); p = e.params || e; v = p.text ?? p.name ?? p.to; d = p.dur; }
    t = +t; if (!(t >= 0 && t < T) || v == null) continue; const dur = clamp(+d || 2.3, .6, 6);
    if (type === 'head' || type === 'behind') out.push({ t, type, params: { text: String(v).slice(0, 60), dur } });
    else if (type === 'zoom' && +v) out.push({ t, type, params: { to: clamp(+v, 1, 1.6), mode: p.mode === 'slow' ? 'slow' : 'punch' } });
    else if (type === 'logo') { const n = names.find(x => plain(x) === plain(String(v))); if (n) out.push({ t, type, params: { name: n, dur } }); }
  }
  if (!out.length) throw new Error('Không có sự kiện nào dùng được.');
  return out.sort((x, y) => x.t - y.t);
}
// Phụ đề: nhóm 3 từ, ngắt ở chỗ nghỉ
function captions(ow) {
  const o = [];
  ow.forEach((w, i) => { const p = ow[i - 1], l = o[o.length - 1]; if (!l || l.w.length >= 3 || w.k !== p.k || w.a - p.b > .3) o.push({ a: w.a, b: w.b, w: [w] }); else { l.w.push(w); l.b = w.b; } });
  o.forEach((c, i) => { const n = o[i + 1]; c.a = Math.max(0, c.a - .04); c.b = n ? Math.min(n.a - .04, c.b + .5) : c.b + .4; }); return o;
}
if (typeof module === 'object') { global.clamp ??= (x, a, b) => Math.min(b, Math.max(a, x)); module.exports = { parseGloss, applyGloss, markCuts, sentences, cutList, outWords, direct, parsePlan, captions, aiPrompt }; }
