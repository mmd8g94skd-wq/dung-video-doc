'use strict';
{
const $ = i => document.getElementById(i), FPS = 30, FONT = '"Be Vietnam Pro",system-ui,sans-serif';
const S = { gap: '0.45', bg: 'orig', tone: 'red', cap: 'pop', capy: .7, music: 'none', vmus: .12, sfx: true, res: '1080', gloss: '' }, KEY = 'daodien-1';
try { Object.assign(S, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch {}
if (S.music === 'file') S.music = 'none'; if (S.bg === 'img') S.bg = 'orig';
const GROUPS = { gap: [['0.3', '0,3 giây'], ['0.45', '0,45 giây'], ['0.8', '0,8 giây']],
  bg: [['orig', 'Cảnh thật'], ['blur', 'Làm mờ'], ['red', 'Đỏ rượu'], ['ink', 'Lưới tối'], ['light', 'Giấy sáng']],
  tone: [['red', 'Đỏ'], ['yel', 'Vàng'], ['blue', 'Xanh'], ['white', 'Trắng']], cap: [['pop', 'Viền đậm'], ['box', 'Khung nền'], ['off', 'Tắt']],
  music: [['none', 'Không'], ['chill', 'Thư giãn'], ['soi', 'Sôi động'], ['kich', 'Kịch tính']], res: [['1080', '1080 × 1920'], ['720', '720 × 1280']] };
const TONE = { red: ['#e5371b', '#fff'], yel: ['#ffe03a', '#1d0d14'], blue: ['#1557e0', '#fff'], white: ['#fff', '#1d0d14'] };
const NAMES = { head: 'Chữ lớn', behind: 'Chữ sau lưng', logo: 'Logo', zoom: 'Phóng khung' };
let srcs = [], words = [], segs = [], ow = [], caps = [], evs = [], logos = [], step = 1, fixing = false, extra = {}, approved = false, busy = false, exporting = false, fkey = '', qa = [], bgImg = null, musFile = null, capShift = 0;
let mix = null, mixV = 0; const T = () => segs.reduce((a, s) => a + s.out - s.in, 0), srcOf = s => srcs.find(x => x.id === s.src);
const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
let mt; function say(t, ms = 5000) { $('msg').textContent = t; $('msg').hidden = !t; clearTimeout(mt); if (ms) mt = setTimeout(() => $('msg').hidden = true, ms); }
const fmt = t => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0'), vn = (x, d = 1) => x.toFixed(d).replace('.', ',');
const work = (t, p) => { $('work').hidden = false; $('wt').textContent = t; if (p == null) $('wp').removeAttribute('value'); else $('wp').value = p; };

/* ---------- Bộ nghe tiếng Việt chạy trong worker ---------- */
let asr = null, aid = 0; const wait = new Map();
function ask(m, onp, tr) {
  if (!asr) { asr = new Worker('asr-worker.js?v=4'); asr.onmessage = ({ data: d }) => { const w = wait.get(d.id); if (!w) return; if (d.type === 'load') return w.onp?.(d.p); wait.delete(d.id); d.type === 'error' ? w.no(new Error(d.msg)) : w.ok(d); }; asr.onerror = e => { for (const w of wait.values()) w.no(new Error(e.message || 'worker')); wait.clear(); }; }
  return new Promise((ok, no) => { const id = ++aid; wait.set(id, { ok, no, onp }); asr.postMessage({ ...m, id }, tr || []); });
}
const loadAsr = () => ask({ type: 'load', base: window.ASR_BASE }, p => work(p < 1 ? `Đang tải bộ nghe tiếng Việt, ${Math.round(p * 100)}%` : 'Đang khởi động bộ nghe', p < 1 ? p : null));
const dropAsr = () => { asr?.terminate(); asr = null; wait.clear(); };

/* ---------- MediaPipe: tách người và dò mặt ---------- */
let vis = null, segm = null, face = null, mts = 0;
async function vision() { if (!vis) { const m = await import('./lib/vision_bundle.mjs'); vis = { m, f: { wasmLoaderPath: new URL('lib/vision_wasm_internal.js', location.href).href, wasmBinaryPath: new URL('lib/vision_wasm_internal.wasm', location.href).href } }; } return vis; }
async function task(C, path, o) { const { m, f } = await vision(); for (const delegate of ['GPU', 'CPU']) try { const x = await m[C].createFromOptions(f, { baseOptions: { modelAssetPath: path, delegate }, ...o }), c = mk(128, 128); c.getContext('2d').fillRect(0, 0, 128, 128); C === 'FaceDetector' ? x.detect(c) : x.segmentForVideo(c, mts = Math.max(mts + 1, Math.round(performance.now())), () => {}); return x; } catch (e) { console.warn(delegate, e); if (delegate === 'CPU') throw e; } }
const getSeg = async () => segm ||= await task('ImageSegmenter', 'lib/selfie.tflite', { runningMode: 'VIDEO', outputConfidenceMasks: true, outputCategoryMask: false });
const getFace = async () => face ||= await task('FaceDetector', 'lib/face.tflite', { runningMode: 'IMAGE', minDetectionConfidence: .5 });

// Mặt nạ người: làm mượt theo thời gian rồi bám viền bằng guided filter
const M = { in: null, out: null, prev: null, seg: null, t: 0 };
function box(src, w, h, r, out) {
  const tmp = box.t?.length === src.length ? box.t : box.t = new Float32Array(src.length);
  for (let y = 0; y < h; y++) { let s = 0, o = y * w; for (let x = 0; x < r; x++) s += src[o + x]; for (let x = 0; x < w; x++) { if (x + r < w) s += src[o + x + r]; if (x - r - 1 >= 0) s -= src[o + x - r - 1]; tmp[o + x] = s / (Math.min(w - 1, x + r) - Math.max(0, x - r) + 1); } }
  const col = new Float32Array(w); for (let y = 0; y < r; y++) for (let x = 0; x < w; x++) col[x] += tmp[y * w + x];
  for (let y = 0; y < h; y++) { const n = Math.min(h - 1, y + r) - Math.max(0, y - r) + 1; for (let x = 0; x < w; x++) { if (y + r < h) col[x] += tmp[(y + r) * w + x]; if (y - r - 1 >= 0) col[x] -= tmp[(y - r - 1) * w + x]; out[y * w + x] = col[x] / n; } }
  return out;
}
function matte(img, sgi, t) { try { return matte0(img, sgi, t); } catch (e) { console.warn(e); noSeg = true; return null; } }
function matte0(img, sgi, t) {
  const k = 512 / Math.max(img.width, img.height), w = Math.round(img.width * k), h = Math.round(img.height * k), n = w * h;
  if (!M.in || M.in.width !== w || M.in.height !== h) { M.in = mk(w, h); M.out = mk(w, h); M.prev = null; M.x = M.in.getContext('2d', { willReadFrequently: true }); M.ox = M.out.getContext('2d'); M.b = Array.from({ length: 8 }, () => new Float32Array(n)); M.id = M.ox.createImageData(w, h); }
  M.x.drawImage(img, 0, 0, w, h); mts = Math.max(mts + 1, Math.round(performance.now())); let m = null;
  segm.segmentForVideo(M.in, mts, r => { const c = r.confidenceMasks[r.confidenceMasks.length - 1]; m = Float32Array.from(c.getAsFloat32Array()); });
  if (!m || m.length !== n) return null;
  if (M.prev && M.seg === sgi && Math.abs(t - M.t) < .2) for (let i = 0; i < n; i++) m[i] = m[i] * .65 + M.prev[i] * .35;
  M.prev = m; M.seg = sgi; M.t = t;
  const px = M.x.getImageData(0, 0, w, h).data, [I, a, b, mi, mp, q1, q2, tm] = M.b, r = 6;
  for (let i = 0; i < n; i++) I[i] = (px[i * 4] * .3 + px[i * 4 + 1] * .59 + px[i * 4 + 2] * .11) / 255;
  box(I, w, h, r, mi); box(m, w, h, r, mp);
  for (let i = 0; i < n; i++) tm[i] = I[i] * m[i]; box(tm, w, h, r, q1); for (let i = 0; i < n; i++) tm[i] = I[i] * I[i]; box(tm, w, h, r, q2);
  for (let i = 0; i < n; i++) { a[i] = (q1[i] - mi[i] * mp[i]) / (q2[i] - mi[i] * mi[i] + .0008); b[i] = mp[i] - a[i] * mi[i]; }
  box(a, w, h, r, q1); box(b, w, h, r, q2); const d = M.id.data;
  for (let i = 0; i < n; i++) { const v = clamp((q1[i] * I[i] + q2[i] - .28) / .5, 0, 1); d[i * 4 + 3] = v * v * (3 - 2 * v) * 255; }
  M.ox.putImageData(M.id, 0, 0); return M.out;
}

/* ---------- Bước 1: nghe và tìm chỗ cắt ---------- */
async function openVideo(f, id, on) {
  const input = new MB.Input({ source: new MB.BlobSource(f), formats: MB.ALL_FORMATS }), track = await input.getPrimaryVideoTrack();
  if (!track) throw new Error('novideo'); if (!await track.canDecode()) throw new Error('codec');
  const s = { id, name: f.name, track, dur: await track.computeDuration(), faces: [] };
  stage = 'đọc tiếng'; s.audio = await readAudio(input, f, p => on('Đang đọc tiếng', p)); if (!s.audio) throw new Error('noaudio'); s.dur = Math.min(s.dur, s.audio.duration + .3);
  // Chỉ giải mã khung hình chính (mỗi giây một khung) nên video dài vẫn nhanh
  stage = 'dò khuôn mặt'; let fd = await getFace().catch(e => (console.warn(e), null)); let ts = []; const st = Math.max(.5, s.dur / 240), ps = new MB.EncodedPacketSink(track);
  for (let t = .05; t < s.dur; t += st) { const k = await ps.getKeyPacket(t, { metadataOnly: true }).catch(() => null), v = k ? k.timestamp : t; if (v > (ts[ts.length - 1] ?? -1) + .01) ts.push(v); }
  if (ts.length < s.dur / 6) { ts = []; for (let t = .05; t < s.dur; t += st) ts.push(t); }
  let i = 0; for await (const w of new MB.CanvasSink(track, { width: 360, poolSize: 2 }).canvasesAtTimestamps(ts)) {
    const t = ts[i++]; if (!w) continue; const c = w.canvas; s.ar = c.width / c.height;
    if (fd) try { const d = fd.detect(c).detections.map(x => x.boundingBox).sort((a, b) => b.width - a.width)[0]; if (d) s.faces.push({ t, x: (d.originX + d.width / 2) / c.width, y: (d.originY + d.height / 2) / c.height, h: d.height / c.height }); } catch (e) { console.warn(e); fd = null; }
    if (i % 4 === 0) { on('Đang dò khuôn mặt', i / ts.length); await new Promise(r => setTimeout(r)); }
  }
  if (!s.ar) throw new Error('codec');
  // Làm mượt đường đi của mặt để khung không giật
  s.faces = s.faces.map((p, k, a) => { const n = a.slice(Math.max(0, k - 2), k + 3), m = q => n.map(z => z[q]).sort((x, y) => x - y)[n.length >> 1]; return { t: p.t, x: m('x'), y: m('y'), h: m('h') }; });
  return s;
}
function faceAt(s, t) { const f = s.faces; if (!f.length) return { x: .5, y: .36, h: .2, none: 1 }; let i = f.findIndex(p => p.t >= t); if (i < 0) return f[f.length - 1]; if (!i) return f[0]; const a = f[i - 1], b = f[i], k = (t - a.t) / (b.t - a.t), L = q => a[q] + (b[q] - a[q]) * k; return { x: L('x'), y: L('y'), h: L('h') }; }
async function listen(pcm, lv, src, on) { const out = [], P = pieces(pcm, lv); for (let i = 0; i < P.length; i++) { const [a, b] = P[i], c = pcm.slice(a * 16000 | 0, b * 16000 | 0), r = await ask({ type: 'words', pcm: c, t0: a }, null, [c.buffer]); for (const w of r.words) out.push({ ...w, src }); on?.((i + 1) / P.length); } return out; }
let raw = [], stage = '';
async function start(list) {
  if (busy) return; if (!MB || !('VideoDecoder' in window)) return say('Cần iOS 16.4 trở lên để xử lý video trong Safari.', 0);
  busy = true; stop(); $('intro').hidden = true; $('err').hidden = true; $('review').hidden = true; approved = false; extra = {}; srcs = []; raw = []; evs = []; segs = []; nav(1); let lock = null;
  try { lock = await navigator.wakeLock?.request('screen'); } catch {}
  try {
    fkey = 'dd:' + list.map(f => f.name + f.size).join('|');
    for (let i = 0; i < list.length; i++) { const h = list.length > 1 ? ` ${i + 1}/${list.length}` : ''; stage = 'mở video'; work('Đang mở video' + h); srcs.push(await openVideo(list[i], i + 1, (t, p) => work(t + h + ', ' + Math.round(p * 100) + '%', p))); }
    face?.close?.(); face = null; stage = 'đổi tần số tiếng';
    let saved = null; try { saved = JSON.parse(localStorage.getItem(fkey)); } catch {}
    for (const s of srcs) { s.pcm = await to16k(s.audio); s.lv = levels(s.pcm); }
    if (saved?.raw?.length) raw = saved.raw;
    else {
      stage = 'tải bộ nghe tiếng Việt'; await loadAsr(); stage = 'nghe từng từ';
      for (const s of srcs) { if (s.lv.silent) continue; const w = await listen(s.pcm, s.lv, s.id, p => work(`Đang nghe từng từ, ${Math.round(p * 100)}%`, p)); raw.push(...refine(w, s.lv)); }
    }
    if (!raw.length) throw new Error('nospeech');
    if (saved?.words?.length) words = saved.words; else analyze();
    keep(); $('work').hidden = true; $('review').hidden = false; $('tag').hidden = true; build(); drawSens();
  } catch (e) {
    console.error(e); $('work').hidden = true; $('intro').hidden = false; dropAsr();
    fail(e, list); say(e.message === 'codec' ? 'Không đọc được hình của video này. Thử quay lại ở Cài đặt > Camera > Định dạng > Tương thích nhất.' : e.message === 'noaudio' || e.message === 'nospeech' ? 'Không nghe thấy lời nói trong video này.' : stage.startsWith('tải bộ nghe') ? 'Chưa mở được bộ nghe tiếng Việt. Kiểm tra mạng rồi chọn lại video.' : 'Có lỗi khi đọc video. Xem chi tiết ngay dưới nút Chọn video thô.', 8000);
  }
  busy = false; lock?.release?.().catch(() => {}); foot();
}
const keep = () => { try { for (const k of Object.keys(localStorage)) if (k.startsWith('dd:') && k !== fkey) localStorage.removeItem(k); localStorage.setItem(fkey, JSON.stringify({ raw, words, evs: approved ? evs : null })); } catch {} };
// Ghi lại đúng bước hỏng để gửi đi sửa
function fail(e, list) { const d = (list || []).map(f => `${(f.type || f.name.split('.').pop())} ${(f.size / 1e6).toFixed(0)} MB`).join(', '), ios = navigator.userAgent.match(/(?:OS|Version)[ /]([\d_.]+)/)?.[1] || ''; $('err').hidden = false; $('errt').textContent = `Hỏng ở bước: ${stage}. ${e?.name || ''} ${e?.message || e}. File: ${d}. ${srcs[0] ? vn(srcs[0].dur) + ' giây. ' : ''}iOS ${ios.replace(/_/g, '.')}. AudioDecoder: ${'AudioDecoder' in window ? 'có' : 'không'}. Bản 4.`; }
function analyze() { words = applyGloss(raw.map(w => ({ ...w })), parseGloss(S.gloss, logos)); markCuts(words); }
function build() {
  segs = cutList(words, srcs, +S.gap, extra); ow = outWords(words, segs); caps = captions(ow); mix = null; mixV++;
  const t = T(), all = srcs.reduce((a, s) => a + s.dur, 0), n = words.filter(w => w.cut).length;
  $('cutsum').textContent = `Từ ${vn(all)} giây còn ${vn(t)} giây. Bỏ ${n} từ và ${Math.max(0, segs.length - 1)} điểm cắt.`;
  $('seek').max = Math.max(.1, t); $('play').disabled = !segs.length; P.pos = clamp(P.pos, 0, Math.max(0, t - .05)); still();
}
function drawSens() {
  const el = $('sens'); el.textContent = '';
  for (const s of sentences(words)) {
    const d = document.createElement('div'), r = document.createElement('div'), m = document.createElement('small'), g = document.createElement('div'), pl = document.createElement('button'), tg = document.createElement('button'), off = s.every(i => words[i].cut), why = [...new Set(s.filter(i => words[i].cut && words[i].why).map(i => words[i].why))].join(', ');
    d.className = 'sen' + (off ? ' off' : ''); r.className = 'row'; g.className = 'row'; m.textContent = fmt(words[s[0]].a) + (why ? ' · ' + why : ''); pl.textContent = 'Nghe'; tg.textContent = off ? 'Giữ lại' : 'Bỏ câu';
    pl.onclick = () => hear(words[s[0]].src, words[s[0]].a - .1, words[s[s.length - 1]].b + .15);
    tg.onclick = () => { for (const i of s) { words[i].cut = !off; words[i].why = off ? '' : 'Bạn bỏ'; } touch(); };
    g.append(pl, tg); r.append(m, g); d.append(r);
    if (fixing) { const t = document.createElement('input'); t.type = 'text'; t.value = s.map(i => words[i].w).join(' '); t.setAttribute('aria-label', 'Sửa câu'); t.onchange = () => retype(s, t.value); d.append(t); }
    else { const p = document.createElement('p'); p.className = 'ws'; for (const i of s) { const w = document.createElement('span'); w.textContent = words[i].w; w.dataset.i = i; if (words[i].cut) w.className = 'x'; p.append(w, ' '); } d.append(p); }
    el.append(d);
  }
}
$('sens').onclick = e => { const i = e.target.dataset?.i; if (i == null) return; const w = words[i]; w.cut = !w.cut; w.why = w.cut ? 'Bạn bỏ' : ''; touch(); };
function touch() { approved = false; extra = {}; const y = scrollY; build(); drawSens(); scrollTo(0, y); keep(); foot(); }
// Sửa chữ: cùng số từ thì giữ nguyên mốc, khác số từ thì chia lại theo độ dài chữ
function retype(s, text) {
  const n = text.trim().split(/\s+/).filter(Boolean), old = s.map(i => words[i]); if (!n.length) return;
  let neu; if (n.length === old.length) neu = old.map((w, k) => ({ ...w, w: n[k], name: w.w === n[k] ? w.name : undefined }));
  else { const a = old[0].a, b = old[old.length - 1].b, sum = n.reduce((x, w) => x + w.length + 1, 0); let u = 0; neu = n.map(w => { const p = a + (b - a) * u / sum; u += w.length + 1; return { w, a: p, b: a + (b - a) * u / sum - .01, src: old[0].src, cut: false, why: '' }; }); }
  words.splice(s[0], s.length, ...applyGloss(neu, parseGloss(S.gloss, logos))); touch();
}
// Cắt xong thì ghép tiếng, nghe lại lần nữa và nới mối cắt nào làm mất chữ
async function approve() {
  if (busy) return; busy = true; stop(); $('review').hidden = true; qa = []; foot(); scrollTo(0, 0);
  try {
    let score = null, widened = 0;
    try {
      await loadAsr();
      for (let round = 0; round < 2; round++) {
        const pcm = joined(), got = (await listen(pcm, levels(pcm), 0, p => work(round ? 'Đang nghe lại mối cắt vừa nới' : 'Đang nghe lại bản đã cắt', p))).map(w => ({ w: plain(w.w), a: w.a }));
        const want = segs.flatMap(s => { const o = []; for (let i = s.first; i <= s.last; i++) if (!words[i].name) o.push({ w: plain(words[i].w), s, i }); return o; });
        score = want.length ? lcs(want.map(x => x.w), got.map(x => x.w)) / want.length : 1;
        const bad = segs.filter(s => [s.first, s.last].some(i => { if (words[i].name) return false; const t = s.start + words[i].a - s.in; return !got.some(g => g.w === plain(words[i].w) && Math.abs(g.a - t) < .7); }));
        if (round || !bad.length) break; for (const s of bad) extra[s.first] = .1; widened = bad.length; build();
      }
    } catch (e) { console.warn(e); score = null; }
    if (score != null) qa.push([score > .85, `Nghe lại sau khi cắt: khớp ${Math.round(score * 100)}% số từ` + (widened ? `, đã nới ${widened} đoạn có đầu câu khó nghe` : '')]);
    dropAsr(); for (const s of srcs) s.pcm = null;
    approved = true; let old = null; try { old = JSON.parse(localStorage.getItem(fkey))?.evs; } catch {}
    evs = old?.length ? old : direct(ow, segs, T(), logos.filter(l => l.svg || l.img).map(l => l.name)); placeCaps(); keep(); drawEvs(); nav(2);
  } catch (e) { console.error(e); say('Có lỗi khi cắt: ' + e.message); }
  $('work').hidden = true; $('review').hidden = false; busy = false; foot(); still();
}
function joined() { const o = new Float32Array(Math.ceil(T() * 16000)); for (const s of segs) { const src = srcOf(s); src.pcm ||= null; const p = src.pcm; if (!p) throw new Error('pcm'); const a = Math.round(s.in * 16000), n = Math.round((s.out - s.in) * 16000), at = Math.round(s.start * 16000); for (let i = 0; i < n && at + i < o.length; i++) o[at + i] = (p[a + i] || 0) * Math.min(1, i / 480, (n - i) / 480); } return o; }

/* ---------- Bước 2: kịch bản hình ---------- */
const imgs = new Map();
async function logoImg(l) { if (!l) return null; if (l.img) return l.img; if (imgs.has(l.name)) return imgs.get(l.name); const im = new Image(); imgs.set(l.name, im); im.onload = () => still(); im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(l.svg); await im.decode().catch(() => {}); return im; }
const usable = () => logos.filter(l => l.svg || l.img);
function plansum() {
  const t = [0, ...evs.map(e => e.t), ...segs.map(s => s.start), T()].sort((a, b) => a - b); let g = 0; for (let i = 1; i < t.length; i++) g = Math.max(g, t[i] - t[i - 1]);
  $('plansum').textContent = `${evs.length} sự kiện, trung bình ${vn(T() / Math.max(1, evs.length + segs.length - 1))} giây một thay đổi, khoảng tĩnh dài nhất ${vn(g)} giây.`; return g;
}
function drawEvs() {
  plansum(); const el = $('evs'); el.textContent = '';
  evs.forEach((e, k) => {
    const d = document.createElement('div'), t = document.createElement('input'), m = document.createElement('div'), s = document.createElement('select'), x = document.createElement('button'); let v; d.className = 'ev'; m.className = 'two';
    t.type = 'number'; t.step = .1; t.min = 0; t.value = e.t; t.setAttribute('aria-label', 'Giây'); t.onchange = () => { e.t = clamp(+t.value || 0, 0, Math.max(0, T() - .1)); evs.sort((a, b) => a.t - b.t); redo(e.t); };
    s.innerHTML = Object.entries(NAMES).map(([a, b]) => `<option value="${a}">${b}</option>`).join(''); s.value = e.type; s.setAttribute('aria-label', 'Loại'); s.onchange = () => { e.type = s.value; e.params = { head: { text: 'Chữ mới', dur: 2.3 }, behind: { text: 'Chữ', dur: 1.9 }, logo: { name: usable()[0].name, dur: 2 }, zoom: { to: 1.2, mode: 'punch' } }[e.type]; redo(e.t); };
    if (e.type === 'logo') { v = document.createElement('select'); for (const l of usable()) v.append(new Option(l.name, l.name)); v.value = e.params.name; v.onchange = () => { e.params.name = v.value; redo(e.t, 1); }; }
    else if (e.type === 'zoom') { v = document.createElement('select'); for (const [a, b] of [['1|punch', 'Về khung gốc'], ['1.2|punch', 'Phóng nhanh'], ['1.35|punch', 'Phóng sát mặt'], ['1.2|slow', 'Đẩy chậm']]) v.append(new Option(b, a)); v.value = [e.params.to >= 1.3 ? '1.35' : e.params.to > 1.02 ? '1.2' : '1', e.params.to >= 1.3 || e.params.to <= 1.02 ? 'punch' : e.params.mode].join('|'); v.onchange = () => { const [a, b] = v.value.split('|'); e.params = { to: +a, mode: b }; redo(e.t, 1); }; }
    else { v = document.createElement('input'); v.type = 'text'; v.maxLength = 60; v.value = e.params.text; v.oninput = () => { e.params.text = v.value; P.pos = Math.min(e.t + .5, T() - .05); keep(); still(); }; }
    v.setAttribute('aria-label', 'Nội dung'); v.onfocus = () => { stop(); P.pos = Math.min(e.t + .5, T() - .05); still(); };
    x.className = 'x'; x.textContent = '×'; x.setAttribute('aria-label', 'Xoá sự kiện'); x.onclick = () => { evs.splice(k, 1); redo(); }; m.append(s, v); d.append(t, m, x); el.append(d);
  });
}
function redo(t, light) { stop(); if (t != null) P.pos = Math.min(t + .5, T() - .05); mix = null; mixV++; placeCaps(); keep(); if (light) plansum(); else drawEvs(); still(); }

/* ---------- Vẽ khung hình ---------- */
function geo(iw, ih, W, H, fc, z) { const g = geo0(iw, ih, W, H, fc, z); if (!noSeg && S.bg !== 'orig' && S.bg !== 'blur' && !fc.none) g.y += Math.max(0, H * .27 - (g.y + (fc.y - fc.h * .75) * g.h)); return g; } // thay nền thì hạ người xuống để chừa chỗ cho chữ
function geo0(iw, ih, W, H, fc, z) {
  const f0 = Math.max(W / iw, H / ih), f = f0 * z, w = iw * f, h = ih * f, y0 = clamp(H * .4 - fc.y * ih * f0, H - ih * f0, 0) + fc.y * ih * f0;
  return { x: clamp(W / 2 - fc.x * w, W - w, 0), y: clamp(y0 - fc.y * h, H - h, 0), w, h, f };
}
function zoomAt(t) { let z = 1; const Z = evs.filter(e => e.type === 'zoom'); for (let i = 0; i < Z.length && Z[i].t <= t; i++) { const e = Z[i], n = Z[i + 1], end = Math.min(t, n ? n.t : 1e9), d = e.params.mode === 'slow' ? Math.min(3, (n ? n.t : T()) - e.t) : .14, k = clamp((end - e.t) / Math.max(.05, d), 0, 1); z += (e.params.to - z) * (e.params.mode === 'slow' ? k : 1 - (1 - k) ** 3); } return z; }
const at = (type, t) => evs.find(e => e.type === type && t >= e.t && t < e.t + e.params.dur);
let noSeg = false; const needMask = t => !noSeg && (S.bg !== 'orig' || !!at('behind', t));
const spring = u => u >= 1 ? 1 : 1 - Math.exp(-7 * u) * Math.cos(9 * u);
const tiny = mk(27, 48), tx = tiny.getContext('2d'); let cut = null;
function rr(x, a, b, w, h, r) { x.beginPath(); x.roundRect ? x.roundRect(a, b, w, h, r) : x.rect(a, b, w, h); x.fill(); }
function lines(x, ws, max) { const L = [[]]; let w = 0; const sp = x.measureText(' ').width; for (const o of ws) { const q = x.measureText(o.s).width; if (w && w + sp + q > max) { L.push([]); w = 0; } L[L.length - 1].push({ ...o, x: w ? w + sp : 0, q }); w += (w ? sp : 0) + q; } return L.map(l => ({ l, w: l[l.length - 1].x + l[l.length - 1].q })); }
function backdrop(x, W, H, img, g, t) {
  if (S.bg === 'orig') return x.drawImage(img, g.x, g.y, g.w, g.h);
  if (S.bg === 'blur') { const y0 = Math.min(0, g.y); tx.drawImage(img, g.x * 27 / W, y0 * 48 / H, g.w * 27 / W, Math.max(g.h, H - y0) * 48 / H); x.imageSmoothingQuality = 'high'; x.drawImage(tiny, -W * .05, -H * .05, W * 1.1, H * 1.1); x.fillStyle = '#0004'; x.fillRect(0, 0, W, H); return; }
  if (S.bg === 'img' && bgImg) { const f = Math.max(W / bgImg.width, H / bgImg.height) * 1.04; return x.drawImage(bgImg, W / 2 - bgImg.width * f / 2 + Math.sin(t * .4) * W * .01, H / 2 - bgImg.height * f / 2, bgImg.width * f, bgImg.height * f); }
  const [a, b, l] = { red: ['#7d1a3a', '#2f0817', '#ffffff12'], ink: ['#23262e', '#0c0d11', '#ffffff14'], light: ['#fbf4ea', '#e9d9c6', '#5a2a1a18'] }[S.bg] || ['#333', '#111', '#fff1'], q = x.createRadialGradient(W / 2, H * .35, 0, W / 2, H * .35, H * .75); q.addColorStop(0, a); q.addColorStop(1, b); x.fillStyle = q; x.fillRect(0, 0, W, H);
  x.strokeStyle = l; x.lineWidth = W * .002; const s = W / 9, o = t * W * .02 % s; x.beginPath(); for (let i = -1; i < 18; i++) { x.moveTo(0, i * s + o); x.lineTo(W, i * s + o); x.moveTo(i * s + o, 0); x.lineTo(i * s + o, H); } x.stroke();
}
function paint(x, W, H, img, sg, t, mask) {
  const src = srcOf(sg), fc = faceAt(src, sg.in + t - sg.start), g = geo(img.width, img.height, W, H, fc, zoomAt(t)), ft = g.y + (fc.y - fc.h * .75) * g.h, fb = g.y + (fc.y + fc.h * .6) * g.h;
  x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.textBaseline = 'middle'; x.lineJoin = 'round';
  if (mask) {
    if (!cut || cut.width !== W || cut.height !== H) cut = mk(W, H); const y = cut.getContext('2d'); y.globalCompositeOperation = 'copy'; y.imageSmoothingQuality = 'high'; y.drawImage(mask, g.x, g.y, g.w, g.h); y.globalCompositeOperation = 'source-in'; y.drawImage(img, g.x, g.y, g.w, g.h);
    backdrop(x, W, H, img, g, t); behind(x, W, H, t, ft); x.drawImage(cut, 0, 0);
  } else x.drawImage(img, g.x, g.y, g.w, g.h);
  overlay(x, W, H, t, ft, fb);
}
function behind(x, W, H, t, ft) {
  const e = at('behind', t); if (!e) return; const u = t - e.t, k = spring(u / .45), o = Math.min(1, (e.params.dur - u) / .15), ws = e.params.text.toLocaleUpperCase('vi').split(/\s+/), L = ws.length > 2 ? [ws.slice(0, -1).join(' '), ws[ws.length - 1]] : ws; x.save(); x.textAlign = 'center'; x.fillStyle = S.bg === 'light' ? '#1d0d14' : S.tone === 'white' ? '#fff' : TONE[S.tone][0]; if (S.bg === 'red' && S.tone === 'red') x.fillStyle = '#fff'; x.globalAlpha = clamp(k * 1.5, 0, 1) * o; let y = clamp(ft + H * .02, H * .16, H * .42);
  const sz = L.map(s => { x.font = `900 100px ${FONT}`; return Math.min(H * .17, 100 * W * .94 / x.measureText(s).width); }); y = Math.max(y, H * .05 + sz[0] * .5 + (L.length > 1 ? (sz[0] + sz[1]) * .56 : 0)); for (let i = L.length - 1; i >= 0; i--) { x.font = `900 ${sz[i]}px ${FONT}`; x.fillText(L[i], W / 2, y + (1 - k) * H * .05); if (i) y -= (sz[i] + sz[i - 1]) * .56; } x.restore();
}
function overlay(x, W, H, t, ft, fb) {
  const [bg, fg] = TONE[S.tone], e = at('head', t); let hb = H * .12;
  if (e && e.params.text.trim()) {
    const u = t - e.t, z = Math.round(W * .092), lh = z * 1.36, o = Math.min(1, (e.params.dur - u) / .15); x.font = `900 ${z}px ${FONT}`; const L = lines(x, e.params.text.trim().split(/\s+/).map((s, i) => ({ s, i })), W * .8);
    let y0 = H * .125; if (ft < y0 + L.length * lh - H * .01 && fb < H * .56) y0 = Math.min(fb + lh * .3, H * (S.capy + capShift) - lh * (L.length + 1.1));
    L.forEach((l, r) => { const k = spring((u - r * .07) / .4), a = (W - l.w) / 2, y = y0 + r * lh + lh / 2; if (k <= 0) return; x.save(); x.globalAlpha = o * clamp(k * 2, 0, 1); x.translate(W / 2, y); x.scale(.8 + .2 * k, .8 + .2 * k); x.translate(-W / 2, -y); x.fillStyle = bg; rr(x, a - z * .32, y - lh / 2, l.w + z * .64, lh + 1, z * .18); x.fillStyle = fg; for (const q of l.l) x.fillText(q.s, a + q.x, y + z * .03); x.restore(); }); hb = y0 + L.length * lh;
  }
  const g = at('logo', t);
  if (g) { const l = logos.find(q => q.name === g.params.name), im = l && (l.img || imgs.get(l.name)); if (l && !im) logoImg(l); if (im && (im.width || im.naturalWidth)) { const u = t - g.t, k = spring(u / .45), o = Math.min(1, (g.params.dur - u) / .15), s = W * .23, cx = W * .81, cy = clamp(Math.max(hb < H * .5 ? hb + s * .75 : 0, H * .2), H * .16, H * .5) + Math.sin(u * 3) * W * .006; x.save(); x.globalAlpha = o * clamp(k * 2, 0, 1); x.translate(cx, cy); x.scale(.5 + .5 * k, .5 + .5 * k); x.rotate((1 - k) * .3); x.shadowColor = '#0007'; x.shadowBlur = W * .03; x.shadowOffsetY = W * .01; x.fillStyle = '#fff'; rr(x, -s / 2, -s / 2, s, s, s * .22); x.shadowColor = 'transparent'; const iw = im.naturalWidth || im.width, ih = im.naturalHeight || im.height, f = s * .66 / Math.max(iw, ih); x.drawImage(im, -iw * f / 2, -ih * f / 2, iw * f, ih * f); x.restore(); } }
  if (S.cap !== 'off') { const c = caps.find(c => t >= c.a && t < c.b); if (c) {
    const pop = S.cap === 'pop', z = Math.round(W * (pop ? .082 : .066)), lh = z * 1.36; x.font = `900 ${z}px ${FONT}`; const L = lines(x, c.w.map((o, i) => ({ s: pop ? o.w.toLocaleUpperCase('vi') : o.w, on: (t >= o.a - .04 || !i) && !(c.w[i + 1] && t >= c.w[i + 1].a - .04) })), W * .82), y0 = H * (S.capy + capShift) - (L.length - 1) * lh / 2, k = .9 + .1 * clamp((t - c.a) / .08, 0, 1);
    x.save(); x.translate(W / 2, y0); x.scale(k, k); x.translate(-W / 2, -y0); if (!pop) { const w = Math.max(...L.map(l => l.w)); x.fillStyle = '#000000cc'; rr(x, (W - w) / 2 - z * .5, y0 - lh * .68, w + z, lh * (L.length + .36), z * .32); }
    L.forEach((l, r) => l.l.forEach(o => { const a = (W - l.w) / 2 + o.x, y = y0 + r * lh; if (pop) { x.strokeStyle = '#000'; x.lineWidth = z * .26; x.strokeText(o.s, a, y); } x.fillStyle = o.on ? '#ffe03a' : '#fff'; x.fillText(o.s, a, y); })); x.restore(); } }
}
// Phụ đề không được đè lên mặt: thử vị trí đã chọn, nếu vướng thì hạ dần
function placeCaps() { capShift = 0; const W = 540, H = 960, pts = []; for (let t = .1; t < T(); t += .5) { const s = segs[segAt(t)], src = srcOf(s), f = faceAt(src, s.in + t - s.start); if (f.none) continue; const g = geo(src.ar * 1000, 1000, W, H, f, zoomAt(t)); pts.push([(g.y + (f.y - f.h * .5) * g.h) / H, (g.y + (f.y + f.h * .55) * g.h) / H]); } const hit = y => pts.filter(([a, b]) => y + .045 > a && y - .045 < b).length; while (S.capy + capShift < .82 && hit(S.capy + capShift) > pts.length * .02) capShift += .02; return { hits: hit(S.capy + capShift), n: pts.length }; }

/* ---------- Âm thanh cuối ---------- */
async function getMix() {
  if (mix) return mix; const v = mixV, D = Math.max(.1, T()), c = new OfflineAudioContext(1, Math.ceil(D * SR), SR), hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 75; hp.connect(c.destination);
  for (const s of segs) { const n = c.createBufferSource(), g = c.createGain(), L = s.out - s.in, f = Math.min(.03, L / 3); n.buffer = srcOf(s).audio; g.gain.setValueAtTime(0, s.start); g.gain.linearRampToValueAtTime(1, s.start + f); g.gain.setValueAtTime(1, s.start + L - f); g.gain.linearRampToValueAtTime(0, s.start + L); n.connect(g); g.connect(hp); n.start(s.start, s.in, L); }
  let voice = await c.startRendering(); normalize(voice, -16);
  const d = new OfflineAudioContext(2, voice.length, SR), n = d.createBufferSource(); n.buffer = voice; n.connect(d.destination); n.start();
  const m = S.music === 'none' ? null : S.music === 'file' ? musFile : (await synth(S.music)).buf;
  if (m && S.vmus) { const q = d.createBufferSource(), g = d.createGain(), f = d.createGain(); q.buffer = m; q.loop = true; g.gain.value = S.vmus * 1.6; for (const s of segs) { g.gain.setTargetAtTime(S.vmus, Math.max(0, s.start), .06); g.gain.setTargetAtTime(S.vmus * 1.6, s.start + s.out - s.in, .2); } f.gain.setValueAtTime(1, Math.max(0, D - 1)); f.gain.linearRampToValueAtTime(0, D); q.connect(g); g.connect(f); f.connect(d.destination); q.start(); }
  if (S.sfx) { const b = await sfxBank(); let last = -1; for (const e of evs) { if (e.type === 'zoom' && (e.params.mode === 'slow' || e.params.to <= 1.02)) continue; if (e.t - last < .5 && last >= 0) continue; last = e.t; const q = d.createBufferSource(), g = d.createGain(); q.buffer = e.type === 'zoom' || e.type === 'behind' ? b.zoom : b.pop; g.gain.value = .22; q.connect(g); g.connect(d.destination); q.start(Math.max(0, e.t - (q.buffer === b.zoom ? .08 : 0))); } }
  const r = await d.startRendering(); r.lufs = normalize(r, -14); if (v !== mixV) return getMix(); return mix = r;
}

/* ---------- Xem trước ---------- */
const cv = $('c'), cx = cv.getContext('2d'), P = { pos: 0, on: false }; let ac = null, node = null, t0 = 0; const feeds = new Map();
const segAt = t => { for (let i = segs.length - 1; i > 0; i--) if (t >= segs[i].start - 1e-6) return i; return 0; };
const now = () => P.on ? clamp(P.pos + ac.currentTime - t0, 0, T()) : P.pos, raf = () => new Promise(r => requestAnimationFrame(r));
function sink(src, H, pool) { const W = H * 9 / 16, h = Math.max(H, W / src.ar) * 1.2, nat = src.track.displayHeight || 1e9; return new MB.CanvasSink(src.track, { height: Math.round(Math.min(h, nat) / 2) * 2, poolSize: pool }); }
function feed(s, from) { const f = { img: null, dead: false }; (async () => { try { for await (const w of sink(srcOf(s), cv.height, 3).canvases(Math.max(0, from), s.out)) { while (!f.dead && f.img && w.timestamp > now() - s.start + s.in) await raf(); if (f.dead) break; f.img = w.canvas; } } catch (e) { console.warn(e); } })(); return f; }
let seen = null, lastMask = null;
function draw(img, i, t, fresh) { let m = null; if (needMask(t)) { if (segm) { if (fresh || !lastMask) lastMask = matte(img, i, t); m = lastMask; } else getSeg().then(() => still()).catch(e => { console.warn(e); noSeg = true; say('Máy này chưa tách được người khỏi nền nên giữ cảnh thật.', 8000); still(); }); } paint(cx, cv.width, cv.height, img, segs[i], t, m); }
function tick() {
  if (!P.on) return; const t = now(), D = T(); if (t >= D - .03) { stop(); P.pos = 0; still(); return; } const i = segAt(t);
  for (const k of [i, i + 1]) if (segs[k] && !feeds.has(k) && (k === i || segs[k].start - t < .7)) feeds.set(k, feed(segs[k], segs[k].in + (k === i ? t - segs[k].start : 0)));
  for (const [k, f] of feeds) if (k < i) { f.dead = true; feeds.delete(k); }
  const img = feeds.get(i).img; if (img) { draw(img, i, t, img !== seen); seen = img; } clock(t); requestAnimationFrame(tick);
}
let mark = null; function clock(t) { $('seek').value = t; $('time').textContent = fmt(t) + ' / ' + fmt(T()); if (step !== 1) return; const w = ow.find(w => t >= w.a - .04 && t < w.b + .05), e = w && $('sens').querySelector(`[data-i="${w.i}"]`); if (e !== mark) { mark?.classList.remove('now'); e?.classList.add('now'); mark = e; } }
const ICON = ['<svg viewBox="0 0 20 20"><path d="M4 2l14 8-14 8z"/></svg>', '<svg viewBox="0 0 20 20"><path d="M3 2h5v16H3zM12 2h5v16h-5z"/></svg>'];
function wake() { try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {} ac ||= new (window.AudioContext || window.webkitAudioContext)(); return ac.resume(); }
async function play() { if (!segs.length || exporting || busy) return; wake(); if (S.bg !== 'orig' || evs.some(e => e.type === 'behind')) await getSeg().catch(() => {}); const b = await getMix(); if (P.on || exporting) return; hush(); node = ac.createBufferSource(); node.buffer = b; node.connect(ac.destination); node.start(0, P.pos); t0 = ac.currentTime; P.on = true; $('play').innerHTML = ICON[1]; $('play').setAttribute('aria-label', 'Tạm dừng'); tick(); }
function stop() { hush(); if (P.on) { P.pos = now(); P.on = false; try { node.stop(); } catch {} } for (const f of feeds.values()) f.dead = true; feeds.clear(); $('play').innerHTML = ICON[0]; $('play').setAttribute('aria-label', 'Phát'); }
let ear = null; function hush() { try { ear?.stop(); } catch {} ear = null; }
function hear(id, a, b) { stop(); wake(); ear = ac.createBufferSource(); ear.buffer = srcs.find(s => s.id === id).audio; ear.connect(ac.destination); a = Math.max(0, a); ear.start(0, a, b - a); }
let sb = false, sa = false; async function still() { if (P.on || exporting) return; if (sb) { sa = true; return; } sb = true; do { sa = false; if (!segs.length) { if (!busy && !srcs.length) sample(); break; } const t = P.pos, i = segAt(t), s = segs[i]; clock(t); try { const w = await sink(srcOf(s), cv.height, 1).getCanvas(clamp(s.in + t - s.start, 0, srcOf(s).dur - .02)); if (w && !P.on && !exporting && segs[i] === s) { M.prev = null; draw(w.canvas, i, t, true); } } catch (e) { console.warn(e); } } while (sa); sb = false; }

/* ---------- Bước 4: xuất và tự kiểm tra ---------- */
// File MP4 được giữ thành nhiều mảnh Blob 4 MB (Safari để ngoài bộ nhớ của trang) thay vì một khối lớn
function pieceFile() {
  let b = new Blob([]), head = null, tail = [], tn = 0, len = 0; const pack = () => { if (tail.length) { b = new Blob([b, ...tail]); tail = []; tn = 0; } };
  const write = ({ data, position: p }) => {
    if (!head) { if (p) throw new Error('mp4 head'); head = data.slice(); len = head.length; return; }
    if (p + data.length <= head.length) return head.set(data, p);
    if (p < len) { if (p < head.length) { const k = head.length - p; head.set(data.subarray(0, k), p); data = data.subarray(k); p = head.length; } pack(); const o = p - head.length; b = new Blob([b.slice(0, o), data.slice(), b.slice(o + data.length)]); len = Math.max(len, p + data.length); return; }
    if (p > len) throw new Error('mp4 gap'); tail.push(new Blob([data.slice()])); tn += data.length; len += data.length; if (tn > 64e6) pack();
  };
  return { stream: new WritableStream({ write }), blob: () => { pack(); return new Blob([head, b], { type: 'video/mp4' }); } };
}
let result = null, abort = false; const loadScript = u => new Promise((ok, no) => { const e = document.createElement('script'); e.src = u; e.onload = ok; e.onerror = no; document.head.append(e); });
async function exportVideo() {
  if (exporting || busy || !segs.length) return; stop(); exporting = true; abort = false; let out = null, lock = null; $('ready').hidden = $('done').hidden = $('qa').hidden = true; $('exp').hidden = false; $('ep').value = 0; $('et').textContent = 'Đang trộn và chuẩn hoá âm thanh'; foot(); try { lock = await navigator.wakeLock?.request('screen'); } catch {}
  try {
    const W = +S.res, H = W * 16 / 9, D = T(), bitrate = (W === 1080 ? 1e7 : 5.5e6) * (D > 120 ? .75 : 1), chk = [...qa], pc = placeCaps(), a = await getMix();
    chk.push([Math.abs(a.lufs + 14) < 1, `Âm lượng ${vn(a.lufs)} LUFS`]); chk.push([!pc.hits, capShift ? 'Phụ đề đã hạ xuống để không che mặt' : pc.n ? pc.hits ? `Phụ đề có thể chạm mặt ở ${pc.hits} trên ${pc.n} điểm kiểm tra` : 'Phụ đề không che mặt' : 'Không tìm thấy khuôn mặt, phụ đề đặt theo vị trí bạn chọn']); const gap = plansum(); chk.push([gap <= 3.2, `Khoảng tĩnh dài nhất ${vn(gap)} giây`]);
    if (S.bg !== 'orig' || evs.some(e => e.type === 'behind')) { if (!noSeg) await getSeg().catch(e => { console.warn(e); noSeg = true; }); if (noSeg) chk.push([false, 'Không tách được người khỏi nền trên máy này, đã giữ cảnh thật']); } await Promise.all(evs.filter(e => e.type === 'logo').map(e => logoImg(logos.find(l => l.name === e.params.name)))); await document.fonts.load(`900 80px ${FONT}`, 'Aắộữ' + words.map(w => w.w).join('').slice(0, 2000));
    const vc = await MB.getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9'], { width: W, height: H, bitrate }); if (!vc) throw new Error('encoder');
    if (!await MB.canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: SR, bitrate: 160e3 })) { await loadScript('lib/aac-encoder.js'); window.MediabunnyAacEncoder.registerAacEncoder(); }
    const can = mk(W, H), x = can.getContext('2d', { alpha: false }); const disk = pieceFile(); out = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: false }), target: new MB.StreamTarget(disk.stream, { chunked: true, chunkSize: 4 * 1024 * 1024 }) }); const vs = new MB.CanvasSource(can, { codec: vc, bitrate, keyFrameInterval: 2 }), as = new MB.AudioBufferSource({ codec: 'aac', bitrate: 160e3 }); out.addVideoTrack(vs, { frameRate: FPS }); out.addAudioTrack(as); await out.start();
    const N = Math.round(D * FPS); let f = 0, p = 0; const t1 = performance.now(), sheet = [], sound = async to => { while (p < a.length && p < to * SR) { const n = Math.min(SR, a.length - p), b = new AudioBuffer({ length: n, numberOfChannels: 2, sampleRate: SR }); for (let c = 0; c < 2; c++) b.copyToChannel(a.getChannelData(c).subarray(p, p + n), c); p += n; await as.add(b); } };
    M.prev = null; let miss = 0;
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i], src = srcOf(s), end = i + 1 < segs.length ? Math.round(segs[i + 1].start * FPS) : N, ts = []; for (let k = f; k < end; k++) ts.push(clamp(s.in + k / FPS - s.start, 0, Math.max(0, src.dur - .01))); if (!ts.length) continue;
      const fr = sink(src, H, 2).canvasesAtTimestamps(ts); let img = null;
      try { for (let k = 0; k < ts.length; k++, f++) {
        if (abort) throw new Error('abort'); const w = (await fr.next()).value; if (w) img = w.canvas; if (!img) { miss++; x.fillStyle = '#000'; x.fillRect(0, 0, W, H); } else { const t = Math.max(s.start, f / FPS); paint(x, W, H, img, s, t, needMask(t) ? matte(img, i, t) : null); }
        if (k === 2 && sheet.length < 24) { const q = mk(168, 298); q.getContext('2d').drawImage(can, 0, 0, 168, 298); sheet.push(q); }
        await sound(f / FPS + 1); await vs.add(f / FPS, 1 / FPS);
        if (f % 10 === 0) { const r = f / N, el = (performance.now() - t1) / 1000; $('ep').value = r; $('et').textContent = `Đang dựng ${Math.round(r * 100)}%` + (el > 3 && r ? `, còn khoảng ${Math.max(1, Math.round(el / r - el))} giây` : ''); await new Promise(r => setTimeout(r)); }
      } } finally { await fr.return?.(); }
    }
    await sound(D + 1); vs.close(); as.close(); await out.finalize(); result = disk.blob(); chk.push([!miss, miss ? `${miss} khung hình không đọc được` : 'Không có khung hình trống']);
    const v = $('out'); if (v.src) URL.revokeObjectURL(v.src); v.src = URL.createObjectURL(result); $('dn').textContent = `${W} × ${H}, ${vn(D)} giây, ${vn(result.size / 1e6)} MB`; $('chk').textContent = ''; for (const [ok, t] of chk) { const l = document.createElement('li'); l.textContent = t; if (!ok) l.className = 'bad'; $('chk').append(l); } $('sheet').textContent = ''; $('sheet').append(...sheet); $('done').hidden = $('qa').hidden = false;
  } catch (e) { try { if (out && out.state !== 'finalized') await out.cancel(); } catch {} if (e.message !== 'abort') { console.error(e); say(e.message === 'encoder' ? 'Máy này chưa xuất được video. Cần iOS 16.4 trở lên.' : 'Xuất không thành công. Hãy thử 720p, và gửi mình dòng này: ' + (e.name || '') + ' ' + e.message, 0); } }
  $('exp').hidden = true; $('ready').hidden = false; exporting = false; lock?.release?.().catch(() => {}); foot(); still();
}
async function save() { if (!result) return; const d = new Date(), p = n => String(n).padStart(2, '0'), name = `short-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.mp4`, file = new File([result], name, { type: 'video/mp4' }); try { if (navigator.canShare?.({ files: [file] })) return await navigator.share({ files: [file] }); const a = document.createElement('a'); a.href = $('out').src; a.download = name; a.click(); } catch (e) { if (e.name !== 'AbortError') say('Chưa lưu được. Bấm Lưu video lần nữa.'); } }
const JSONS = { transcript: () => raw, cut_list: () => segs.map(s => ({ src: srcOf(s).name, in: +s.in.toFixed(3), out: +s.out.toFixed(3), text: words.slice(s.first, s.last + 1).map(w => w.w).join(' ') })), edit_plan: () => evs };
const copy = async (t, ok) => { try { await navigator.clipboard.writeText(t); say(ok); } catch { say('Safari chưa cho sao chép. Bấm lại lần nữa.'); } };

/* ---------- Giao diện ---------- */
function nav(n) { if (n > 1 && !approved) return say('Hãy duyệt bản cắt ở bước 1 trước.'); step = n; for (let i = 1; i < 5; i++) $('s' + i).hidden = i !== n; [...$('nav').children].forEach((b, i) => i + 1 === n ? b.setAttribute('aria-current', 'step') : b.removeAttribute('aria-current')); foot(); }
function foot() { const r = !$('review').hidden && !busy; $('foot').hidden = busy || exporting || (step === 1 ? !r : !approved); $('next').textContent = { 1: approved ? 'Sang bước đạo diễn' : 'Duyệt và cắt', 2: 'Chọn giao diện', 3: 'Sang bước xuất', 4: 'Xuất video' }[step]; }
$('nav').innerHTML = ['1. Cắt', '2. Đạo diễn', '3. Giao diện', '4. Xuất'].map(t => `<button>${t}</button>`).join(''); [...$('nav').children].forEach((b, i) => b.onclick = () => !busy && !exporting && nav(i + 1));
$('next').onclick = () => { if (step === 1) { if (!words.some(w => !w.cut)) return say('Cần giữ lại ít nhất một từ.'); return approved ? nav(2) : reload().then(approve); } if (step < 4) { nav(step + 1); $('nav').scrollIntoView(); } else exportVideo(); };
const reload = async () => { for (const s of srcs) s.pcm ||= await to16k(s.audio); };
const store = () => { try { localStorage.setItem(KEY, JSON.stringify({ ...S })); } catch {} };
function sync() { for (const g in GROUPS) for (const r of $('g-' + g).querySelectorAll('input')) r.checked = r.value === S[g]; $('capy').value = S.capy; $('vmus').value = S.vmus; $('sfx').checked = S.sfx; $('gloss').value = S.gloss; store(); }
for (const g in GROUPS) { $('g-' + g).setAttribute('role', 'radiogroup'); $('g-' + g).innerHTML = GROUPS[g].map(([v, t]) => `<label><input type="radio" name="${g}" value="${v}" id="${g}-${v}"><span>${t}</span></label>`).join(''); $('g-' + g).onchange = e => { S[g] = e.target.value; sync(); if (g === 'gap') touch(); else if (g === 'music') { stop(); mix = null; mixV++; } else still(); }; }
$('capy').oninput = e => { S.capy = +e.target.value; store(); if (segs.length) placeCaps(); still(); }; $('vmus').onchange = e => { S.vmus = +e.target.value; store(); stop(); mix = null; mixV++; }; $('sfx').onchange = e => { S.sfx = e.target.checked; store(); stop(); mix = null; mixV++; }; $('gloss').onchange = e => { S.gloss = e.target.value; store(); };
$('files').onchange = e => { const l = [...e.target.files]; e.target.value = ''; if (l.length) start(l); };
$('fix').onclick = () => { fixing = !fixing; $('fix').textContent = fixing ? 'Xong phần sửa chữ' : 'Sửa chữ nghe sai'; drawSens(); }; $('recut').onclick = () => { analyze(); touch(); say('Đã tìm lại từ bản nghe gốc.'); };
$('auto').onclick = () => { evs = direct(ow, segs, T(), usable().map(l => l.name)); redo(); }; $('addev').onclick = () => { evs.push({ t: Math.round(P.pos * 10) / 10, type: 'head', params: { text: 'Chữ mới', dur: 2.3 } }); evs.sort((a, b) => a.t - b.t); redo(P.pos); };
$('copyp').onclick = () => copy(aiPrompt(ow, T(), usable().map(l => l.name)), 'Đã sao chép. Dán vào app Claude hoặc ChatGPT.'); $('useai').onclick = () => { try { evs = parsePlan($('aiplan').value, T(), usable().map(l => l.name)); redo(); say(`Đã nhận ${evs.length} sự kiện.`); } catch (e) { say(e.message, 7000); } };
async function bitmap(f) { const u = URL.createObjectURL(f), im = new Image(); try { im.src = u; await im.decode(); const k = Math.min(1, 1920 / Math.max(im.naturalWidth, im.naturalHeight)), c = mk(Math.max(1, im.naturalWidth * k | 0), Math.max(1, im.naturalHeight * k | 0)); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); return c; } finally { URL.revokeObjectURL(u); } }
$('logof').onchange = async e => { for (const f of e.target.files) try { const name = f.name.replace(/\.\w+$/, ''), img = await bitmap(f); logos = logos.filter(l => l.name !== name); logos.unshift({ name, alias: [], img, mine: 1 }); const g = parseGloss(S.gloss, logos); words = applyGloss(words, g); } catch { say('Không đọc được ' + f.name); } e.target.value = ''; if (segs.length) build(); $('mylogos').textContent = ''; for (const l of logos.filter(l => l.mine)) { const s = document.createElement('span'); s.textContent = l.name; $('mylogos').append(s); } if (approved) { drawEvs(); say('Đã thêm. Bấm Tự đạo diễn lại để chèn vào video.'); } };
$('bgf').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; try { bgImg = await bitmap(f); S.bg = 'img'; sync(); still(); } catch { say('Không đọc được ảnh này.'); } };
$('musf').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; try { musFile = await audioFile(f); S.music = 'file'; $('musname').textContent = f.name; stop(); mix = null; mixV++; sync(); } catch { say('Không đọc được file nhạc này.'); } };
$('play').innerHTML = ICON[0]; $('play').onclick = () => P.on ? stop() : play().catch(e => { console.warn(e); say('Chưa phát được. Bấm lại lần nữa.'); }); $('seek').oninput = e => { stop(); P.pos = Math.min(+e.target.value, Math.max(0, T() - .04)); still(); };
$('errc').onclick = () => copy($('errt').textContent, 'Đã sao chép. Dán vào đoạn chat.'); $('cancel').onclick = () => abort = true; $('save').onclick = save; for (const b of document.querySelectorAll('[data-json]')) b.onclick = () => copy(JSON.stringify(JSONS[b.dataset.json](), null, 1), `Đã chép ${b.dataset.json}.json`);
document.addEventListener('visibilitychange', () => { if (document.hidden && !exporting) stop(); });
// Hình minh hoạ lúc chưa có video, vẽ bằng chính các lớp của bộ dựng
function sample() {
  const W = cv.width, H = cv.height, x = cx, bg = S.bg; S.bg = 'red'; backdrop(x, W, H, null, null, 0); evs = [{ t: 0, type: 'behind', params: { text: 'Tự động', dur: 9 } }, { t: 0, type: 'logo', params: { name: 'Claude Code', dur: 9 } }]; const tone = S.tone; S.tone = 'yel'; behind(x, W, H, 2, H * .33);
  const o = (c, a, b, r, q) => { x.fillStyle = c; x.beginPath(); x.ellipse(a, b, r, q, 0, 0, 7); x.fill(); }; o('#e8893a', 270, 900, 235, 300); o('#c96f27', 270, 645, 72, 40); x.fillStyle = '#e0a27e'; x.fillRect(228, 520, 84, 120); o('#2a1520', 270, 392, 128, 142); o('#f2b994', 270, 425, 104, 132); x.fillStyle = '#2a1520'; x.beginPath(); x.moveTo(160, 400); x.quadraticCurveTo(200, 300, 300, 318); x.quadraticCurveTo(372, 330, 380, 410); x.quadraticCurveTo(330, 350, 262, 366); x.quadraticCurveTo(190, 372, 160, 400); x.fill(); o('#2a1520', 230, 428, 9, 11); o('#2a1520', 312, 428, 9, 11); x.fillStyle = '#8c2f2f'; x.beginPath(); x.arc(270, 480, 30, .1, Math.PI - .1); x.fill();
  caps = captions([{ w: 'chỉ', a: 0, b: 1, i: 0 }, { w: 'cần', a: 1, b: 2, i: 1 }, { w: 'nói', a: 1.9, b: 3, i: 2 }]); caps[0].b = 9; const cp = S.cap; S.cap = 'pop'; overlay(x, W, H, 2, H * .28, H * .6); S.cap = cp; S.bg = bg; S.tone = tone; evs = []; caps = [];
}
fetch('lib/logos.json').then(r => r.json()).then(async l => { logos = [...logos, ...l]; await logoImg(l[0]); still(); }).catch(() => {});
sync(); nav(1); for (const w of [500, 800, 900]) document.fonts?.load(`${w} 40px ${FONT}`, 'Aắộữ').then(() => still()).catch(() => {}); still();
}
