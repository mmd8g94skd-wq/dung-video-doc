'use strict';
{
const MB = window.Mediabunny, $ = i => document.getElementById(i);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x)), SR = 48000, FPS = 30;
const FONT = '"Be Vietnam Pro",system-ui,sans-serif';

/* ---------- Cài đặt ---------- */
const DEMO_TITLE = 'Cuối tuần này đi đâu?';
const DEMO_SCRIPT = 'Sáng ngắm biển, chiều lên núi. Tối về phố ăn tô phở nóng. Đêm thả đèn trên sông. Lưu lại để đi ngay nhé!';
const S = { mode: 'montage', dur: '15', pace: 'mid', order: 'mix', hook: true, sil: 'mid', punch: true,
  music: 'soi', mstart: 0, vmus: .8, vorg: .25, title: DEMO_TITLE, script: DEMO_SCRIPT, cap: 'pop', capy: .7, handle: '',
  fit: 'smart', look: 'none', trans: 'zoom', pbar: false, res: '1080' };
const KEY = 'autocut-v1';
try { Object.assign(S, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch {}
if (S.music === 'file') S.music = 'soi';
const GROUPS = {
  mode: [['montage', 'Theo nhịp nhạc', 'Du lịch, đồ ăn, sản phẩm'], ['talk', 'Người nói', 'Tự bỏ khoảng lặng']],
  dur: [['15', '15 giây'], ['30', '30 giây'], ['60', '60 giây'], ['auto', 'Tự động']],
  pace: [['slow', 'Chậm'], ['mid', 'Vừa'], ['fast', 'Nhanh']],
  order: [['mix', 'Xen kẽ'], ['seq', 'Theo thứ tự chọn']],
  sil: [['low', 'Nhẹ'], ['mid', 'Vừa'], ['high', 'Mạnh']],
  music: [['soi', 'Sôi động'], ['chill', 'Thư giãn'], ['kich', 'Kịch tính'], ['none', 'Không nhạc']],
  cap: [['pop', 'Nổi bật'], ['box', 'Khung nền'], ['plain', 'Đơn giản'], ['off', 'Tắt']],
  fit: [['smart', 'Cắt theo chủ thể'], ['blur', 'Giữ nguyên, nền mờ']],
  look: [['none', 'Gốc'], ['vivid', 'Tươi'], ['warm', 'Ấm'], ['cool', 'Lạnh'], ['cine', 'Điện ảnh'], ['bw', 'Đen trắng']],
  trans: [['zoom', 'Phóng'], ['flash', 'Chớp'], ['slide', 'Trượt'], ['cut', 'Cắt thẳng']],
  res: [['1080', '1080 × 1920'], ['720', '720 × 1280']] };

let sources = [], segs = [], taps = [], musicFile = null, voice = null, hist = [], sel = -1, seed = 0, busy = 0, exporting = false;
let mix = null, mixVer = 0, uid = 1;

let msgT;
function say(t, ms = 4500) { $('msg').textContent = t; $('msg').hidden = false; clearTimeout(msgT); if (ms) msgT = setTimeout(() => $('msg').hidden = true, ms); }
const fmt = t => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
const total = () => segs.reduce((a, s) => a + s.out - s.in, 0);
function layout() { let t = 0; for (const s of segs) { s.start = t; t += s.out - s.in; } }
const srcOf = s => sources.find(x => x.id === s.src);
const segAt = t => { for (let i = segs.length - 1; i >= 0; i--) if (t >= segs[i].start - 1e-6) return i; return 0; };
function mk(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

/* ---------- Đọc và phân tích nguồn ---------- */
const decCtx = () => new OfflineAudioContext(1, 1, SR);
function toMono(b) {
  const o = new Float32Array(b.length), n = b.numberOfChannels;
  for (let c = 0; c < n; c++) { const d = b.getChannelData(c); for (let i = 0; i < o.length; i++) o[i] += d[i] / n; }
  return o;
}
function monoBuf(data, rate) { const b = new AudioBuffer({ length: Math.max(1, data.length), numberOfChannels: 1, sampleRate: rate }); b.copyToChannel(data, 0); return b; }

async function readAudio(input, file) {
  const tracks = await input.getAudioTracks();
  if (!tracks.length) return null;
  for (const tr of tracks) {
    if (!await tr.canDecode().catch(() => false)) continue;
    const dur = await tr.computeDuration();
    let out = null, rate = 0;
    for await (const { buffer, timestamp } of new MB.AudioBufferSink(tr).buffers()) {
      if (!out) { rate = buffer.sampleRate; out = new Float32Array(Math.ceil((dur + .1) * rate)); }
      let m = toMono(buffer), at = Math.round(timestamp * rate);
      if (at < 0) { m = m.subarray(-at); at = 0; }
      if (at < out.length) out.set(m.subarray(0, out.length - at), at);
    }
    if (out) return monoBuf(out, rate);
  }
  // iOS trước bản 26 chưa có AudioDecoder: dùng bộ giải mã của Web Audio
  if (file.size > 400e6) throw new Error('audio-too-big');
  const b = await decCtx().decodeAudioData(await file.arrayBuffer());
  return monoBuf(toMono(b), b.sampleRate);
}

// Khoảng có tiếng nói: ngưỡng tự thích nghi theo nền ồn của từng clip
function speech(buf, level = 'mid') {
  const d = buf.getChannelData(0), hop = Math.round(buf.sampleRate * .02), n = Math.floor(d.length / hop), db = new Float32Array(n);
  for (let i = 0; i < n; i++) { let e = 0; for (let j = i * hop, z = j + hop; j < z; j++) e += d[j] * d[j]; db[i] = 10 * Math.log10(e / hop + 1e-9); }
  const so = Float32Array.from(db).sort(), lo = so[Math.floor(n * .1)] || -90, hi = so[Math.floor(n * .92)] || -90;
  if (hi < -60) return { list: [], gain: 1 };
  const gain = clamp(10 ** ((-17 - hi) / 20), .5, 4);
  if (hi - lo < 8) return { list: [[0, buf.duration]], gain };
  const [k, gap] = { low: [.25, .7], mid: [.35, .4], high: [.45, .25] }[level], thr = Math.max(lo + (hi - lo) * k, hi - 32);
  const list = [];
  for (let i = 0; i < n; i++) if (db[i] > thr) {
    const a = i * .02, l = list[list.length - 1];
    if (l && a - l[1] < gap) l[1] = a + .02; else list.push([a, a + .02]);
  }
  const res = [];
  for (const [a, b] of list) {
    if (b - a < .12) continue;
    const A = Math.max(0, a - .1), B = Math.min(buf.duration, b + .16), l = res[res.length - 1];
    if (l && A <= l[1]) l[1] = B; else res.push([A, B]);
  }
  return { list: res, gain };
}

// Chấm điểm khung hình nhỏ: chuyển động, độ nét, phơi sáng, vị trí chủ thể
const ana = mk(64, 64), anx = ana.getContext('2d', { willReadFrequently: true });
function measure(img, w, h, prev) {
  const W = 64, H = clamp(Math.round(64 * h / w), 24, 114);
  if (ana.height !== H) ana.height = H;
  anx.drawImage(img, 0, 0, W, H);
  const p = anx.getImageData(0, 0, W, H).data, Y = new Float32Array(W * H);
  let mot = 0, sh = 0, lum = 0, sx = 0, sw = 0;
  for (let i = 0; i < Y.length; i++) { const r = p[i * 4], g = p[i * 4 + 1], b = p[i * 4 + 2]; Y[i] = .3 * r + .59 * g + .11 * b; lum += Y[i]; }
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x, r = p[i * 4], g = p[i * 4 + 1], b = p[i * 4 + 2];
    const gr = Math.abs(Y[i + 1] - Y[i - 1]) + Math.abs(Y[i + W] - Y[i - W]), df = prev && prev.length === Y.length ? Math.abs(Y[i] - prev[i]) : 0;
    const skin = r > 95 && g > 40 && b > 20 && r > g + 15 && g > b && r - b < 130;
    const v = (gr * .4 + df * 2 + (skin ? 30 : 0)) * (1 - .5 * Math.abs(x / W - .5));
    sh += gr; mot += df; sx += v * x; sw += v;
  }
  const n = Y.length; lum /= n;
  return { Y, mot: mot / n, sharp: sh / n, exp: 1 - Math.abs(lum - 120) / 135, cx: sw ? sx / sw / W : .5 };
}
function thumb(img, w, h) { const c = mk(96, 96), k = Math.max(96 / w, 96 / h); c.getContext('2d').drawImage(img, 48 - w * k / 2, 48 - h * k / 2, w * k, h * k); return c; }

async function addVideo(file) {
  const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
  const track = await input.getPrimaryVideoTrack();
  if (!track) throw new Error('no-video');
  if (!await track.canDecode()) throw new Error('codec');
  const s = { id: uid++, kind: 'video', name: file.name, track, dur: await track.computeDuration(), samples: [], audio: null };
  const step = Math.max(.4, s.dur / 90), ts = [];
  for (let t = Math.min(.1, s.dur / 2); t < s.dur; t += step) ts.push(t);
  let prev = null, i = 0;
  for await (const f of new MB.CanvasSink(track, { width: 192, poolSize: 2 }).canvasesAtTimestamps(ts)) {
    const t = ts[i++]; if (!f) continue;
    const { width: w, height: h } = f.canvas, m = measure(f.canvas, w, h, prev);
    prev = m.Y; delete m.Y; m.t = t; s.samples.push(m);
    s.ar = w / h;
    if (!s.thumb || i === Math.ceil(ts.length / 3)) s.thumb = thumb(f.canvas, w, h);
  }
  if (!s.samples.length) throw new Error('codec');
  // Chuẩn hoá trong clip; chuyển động quá mạnh thường là rung máy nên bị trừ điểm
  const q = (k, p) => { const a = s.samples.map(x => x[k]).sort((x, y) => x - y); return a[Math.floor((a.length - 1) * p)] || 1e-6; };
  const m9 = Math.max(q('mot', .8), 2), s9 = q('sharp', .9);
  for (const x of s.samples) { const r = x.mot / m9; x.score = .4 * (r > 2 ? .2 : Math.min(r, 1)) + .4 * Math.min(1, x.sharp / s9) + .2 * x.exp; }
  try { s.audio = await readAudio(input, file); } catch (e) { console.warn(e); s.noAudio = true; }
  return s;
}
function imageSource(img, w, h, name) {
  const m = measure(img, w, h, null);
  return { id: uid++, kind: 'image', name, img, ar: w / h, dur: 3600, samples: [{ t: 0, cx: m.cx, score: .55 }], thumb: thumb(img, w, h) };
}
async function addImage(file) {
  const url = URL.createObjectURL(file), im = new Image();
  try { im.src = url; await im.decode(); } finally { URL.revokeObjectURL(url); }
  const k = Math.min(1, 2400 / Math.max(im.naturalWidth, im.naturalHeight)), c = mk(Math.round(im.naturalWidth * k), Math.round(im.naturalHeight * k));
  c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
  return imageSource(c, c.width, c.height, file.name);
}

/* ---------- Nhạc tự tạo và dò nhịp ---------- */
const PRESET = { soi: { bpm: 122, ch: [57, 53, 60, 55], hat: 2 }, chill: { bpm: 84, ch: [60, 57, 53, 55], hat: 2 }, kich: { bpm: 100, ch: [50, 50, 46, 48], hat: 4 } };
const synthC = {};
async function synth(k) {
  if (synthC[k]) return synthC[k];
  const { bpm, ch, hat } = PRESET[k], b = 60 / bpm, len = b * 32, c = new OfflineAudioContext(2, Math.round(len * SR), SR);
  const master = c.createGain(); master.gain.value = .55; master.connect(c.destination);
  const noise = new AudioBuffer({ length: SR, numberOfChannels: 1, sampleRate: SR }), nd = noise.getChannelData(0); for (let i = 0; i < SR; i++) nd[i] = Math.random() * 2 - 1;
  const env = (t, v, d) => { const g = c.createGain(); g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(.001, t + d); g.connect(master); return g; };
  const tone = (t, f, type, v, d, f2) => { const o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t); if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + d * .4); o.connect(env(t, v, d)); o.start(t); o.stop(t + d); };
  const hiss = (t, v, d, hz) => { const s = c.createBufferSource(), f = c.createBiquadFilter(); s.buffer = noise; f.type = 'highpass'; f.frequency.value = hz; s.connect(f); f.connect(env(t, v, d)); s.start(t, Math.random() * .5, d); };
  const hz = m => 440 * 2 ** ((m - 69) / 12);
  for (let i = 0; i < 32; i++) {
    const t = i * b, root = ch[Math.floor(i / 4) % 4], minor = k === 'kich' || root === 57;
    if (k === 'soi' || (k === 'chill' ? i % 4 === 0 || i % 4 === 2 : i % 4 !== 3)) tone(t, 150, 'sine', .9, .3, 45);
    if (i % 2) { hiss(t, .35, .18, 1500); tone(t, 190, 'triangle', .3, .12); }
    for (let h = 0; h < hat; h++) hiss(t + h * b / hat, h % 2 ? .13 : .07, .05, 7000);
    tone(t, hz(root - 24), 'triangle', .5, b * .9); tone(t + b / 2, hz(root - 12), 'triangle', .25, b * .4);
    const notes = [0, minor ? 3 : 4, 7, 12];
    if (k === 'chill') { if (i % 4 === 0) for (const n of notes) tone(t, hz(root + n), 'sine', .13, b * 3.8); tone(t + b / 2, hz(root + 12 + notes[i * 3 % 4]), 'sine', .12, b); }
    else for (let h = 0; h < 2; h++) tone(t + h * b / 2, hz(root + notes[(i * 2 + h) * 3 % 4] + (k === 'kich' ? 0 : 12)), k === 'kich' ? 'sawtooth' : 'triangle', k === 'kich' ? .07 : .17, b * .45);
  }
  return synthC[k] = { buf: await c.startRendering(), bpm, phase: 0 };
}
function findBeat(buf) {
  const d = buf.getChannelData(0), hop = 512, r = buf.sampleRate / hop, n = Math.min(Math.floor(d.length / hop), Math.floor(r * 120)), on = new Float32Array(n);
  let pe = 0, lp = 0;
  for (let i = 0; i < n; i++) { let e = 0; for (let j = i * hop; j < (i + 1) * hop; j++) { lp += (d[j] - lp) * .03; e += lp * lp * 4 + d[j] * d[j] * .3; } e = Math.log(1e-5 + e / hop); on[i] = i ? Math.max(0, e - pe) : 0; pe = e; }
  let best = 0, bpm = 120;
  for (let b = 72; b <= 168; b += .25) {
    const L = 60 / b * r; let v = 0;
    for (let i = 0; i + L * 4 + 1 < n; i++) { if (!on[i]) continue; for (const k of [1, 2, 4]) { const x = i + L * k, f = Math.floor(x); v += on[i] * (on[f] * (1 - x + f) + on[f + 1] * (x - f)); } }
    v *= Math.exp(-.5 * (Math.log2(b / 118) / .6) ** 2);
    if (v > best) { best = v; bpm = b; }
  }
  const L = 60 / bpm * r; let bp = 0, bv = -1;
  for (let p = 0; p < L; p++) { let v = 0; for (let x = p; x < n; x += L) v += on[Math.floor(x)]; if (v > bv) { bv = v; bp = p; } }
  return { bpm, phase: bp / r };
}
async function music() { return S.music === 'none' ? null : S.music === 'file' ? musicFile : synth(S.music); }

/* ---------- Bộ dựng tự động ---------- */
function windowScore(src, a, len) {
  let s = 0, c = 0, n = 0;
  for (const x of src.samples) if (x.t >= a - .2 && x.t <= a + len + .2) { s += x.score; c += x.cx; n++; }
  if (!n) { const x = src.samples.reduce((p, q) => Math.abs(q.t - a) < Math.abs(p.t - a) ? q : p); return { s: x.score, cx: x.cx }; }
  return { s: s / n, cx: c / n };
}
const seg = (src, a, b, more) => ({ src: src.id, in: a, out: b, cx: windowScore(src, a, b - a).cx, zoom: 1, ...more });

async function planMontage() {
  const m = await music(), beat = m ? 60 / m.bpm : .5, want = { slow: 2.8, mid: 1.6, fast: .85 }[S.pace];
  const T = S.dur === 'auto' ? clamp(sources.reduce((a, s) => a + (s.kind === 'image' ? 2.5 : Math.min(s.dur * .7, 7)), 0), 6, 60) : +S.dur;
  const off = m ? (((m.phase - S.mstart) % beat) + beat) % beat : 0, slots = [];
  for (let t = 0, i = 0; t < T - .3 && i < 400; i++) {
    let e = Math.max(1, Math.round(want * [1.3, 1, .75, 1][i % 4] / beat)) * beat + t;
    if (!i && off > .02) e += off;
    if (e > T - beat * .6) e = T;
    slots.push(e - t); t = e;
  }
  const avg = T / slots.length;
  const pool = sources.map(s => ({ s, used: 0, w: s.kind === 'image' ? 1.4 : Math.sqrt(clamp(s.dur, 1, 60)), cap: s.kind === 'image' ? 4 : Math.max(1, Math.floor(s.dur * .85 / (avg * 1.1))), wins: [] }));
  const picks = [];
  for (let i = 0; i < slots.length; i++) {
    const a = pool.filter(p => p.used < p.cap && (p !== picks[i - 1] || pool.length === 1));
    const c = a.length ? a : pool.filter(p => p.used < p.cap);
    if (!c.length) break;
    const p = c.reduce((x, y) => (y.used + .5) / y.w < (x.used + .5) / x.w - 1e-9 ? y : x); p.used++; picks.push(p);
  }
  if (S.order === 'seq') picks.sort((a, b) => pool.indexOf(a) - pool.indexOf(b));
  for (const p of pool) {
    const mine = picks.map((q, i) => q === p ? i : -1).filter(i => i >= 0);
    if (p.s.kind === 'image') { p.wins = mine.map((_, k) => ({ a: 0, score: .5 - k * .1, k })); continue; }
    const longest = Math.min(p.s.dur, Math.max(...mine.map(i => slots[i]), 0)), edge = p.s.dur > 3 ? .3 : 0, cand = [];
    for (let a = edge; a <= p.s.dur - longest - edge + 1e-3; a += Math.max(.1, p.s.dur / 400)) cand.push({ a, score: windowScore(p.s, a, longest).s + (seed ? Math.random() * .35 : 0) });
    cand.sort((x, y) => y.score - x.score);
    for (const c of cand) if (p.wins.length < mine.length && p.wins.every(w => Math.abs(w.a - c.a) >= longest)) p.wins.push(c);
    // Không đủ chỗ trống thì rải đều các đoạn còn thiếu
    for (let k = 0; p.wins.length < mine.length; k++) p.wins.push({ a: Math.max(0, p.s.dur - longest) * ((k * .618) % 1), score: 0 });
    p.wins.sort((x, y) => x.a - y.a);
  }
  const it = picks.map(p => ({ p, w: p.wins.shift() }));
  if (S.hook && it.length > 2) { let b = 0; it.forEach((x, i) => { if (x.w.score > it[b].w.score + 1e-6) b = i; }); it.unshift(it.splice(b, 1)[0]); }
  const out = it.map(({ p, w }, i) => {
    const L = p.s.kind === 'image' ? slots[i] : Math.min(slots[i], p.s.dur), a = clamp(w.a, 0, Math.max(0, p.s.dur - L));
    return seg(p.s, a, a + L, { zoom: p.s.kind === 'image' ? 1 + .18 * (w.k || 0) : 1, dir: i % 2 });
  });
  const got = out.reduce((a, s) => a + s.out - s.in, 0);
  if (got < T - 1) say(`Clip chỉ đủ cho ${Math.round(got)} giây. Thêm clip để video dài hơn.`);
  return out;
}
function planTalk() {
  const out = []; let cut = 0, z = 0;
  for (const s of sources) {
    if (s.kind === 'image') { out.push(seg(s, 0, 2.5, { dir: out.length % 2 })); continue; }
    const sp = s.audio ? speech(s.audio, S.sil) : { list: [] };
    s.gain = sp.gain || 1;
    if (!sp.list.length) { const L = Math.min(3, s.dur); let b = 0, bs = -1; for (let a = 0; a <= s.dur - L; a += .25) { const v = windowScore(s, a, L).s; if (v > bs) { bs = v; b = a; } } out.push(seg(s, b, b + L)); continue; }
    let keep = 0;
    for (const [a, e0] of sp.list) {
      const e = Math.min(e0, s.dur); if (e - a < .2) continue; keep += e - a;
      const n = S.punch ? Math.max(1, Math.round((e - a) / 5)) : 1;
      for (let i = 0; i < n; i++) out.push(seg(s, a + (e - a) * i / n, a + (e - a) * (i + 1) / n, { zoom: S.punch && z++ % 2 ? 1.14 : 1 }));
    }
    cut += s.dur - keep;
  }
  if (cut > .5) say(`Đã bỏ ${cut.toFixed(1)} giây lặng.`);
  return out;
}
let planVer = 0;
async function plan() {
  const v = ++planVer; stop();
  const r = !sources.length ? [] : S.mode === 'talk' ? planTalk() : await planMontage();
  if (v !== planVer) return;
  if (segs.length) push();
  segs = r; sel = -1; taps = []; changed();
}
const snap = () => JSON.stringify(segs);
function push() { hist.push(snap()); if (hist.length > 40) hist.shift(); $('undo').disabled = false; }
function changed() { layout(); mix = null; mixVer++; caps = null; P.pos = clamp(P.pos, 0, Math.max(0, total() - .05)); $('seek').max = Math.max(.1, total()); drawStrip(); still(); ui(); }

/* ---------- Trộn âm thanh ---------- */
async function getMix() {
  if (mix) return mix;
  const v = mixVer, T = Math.max(.1, total()), c = new OfflineAudioContext(2, Math.ceil(T * SR), SR), lim = c.createDynamicsCompressor();
  lim.threshold.value = -6; lim.ratio.value = 12; lim.attack.value = .003; lim.release.value = .15; lim.connect(c.destination);
  segs.forEach((s, i) => {
    const src = srcOf(s); if (!src?.audio || !S.vorg) return;
    const n = c.createBufferSource(), g = c.createGain(), L = s.out - s.in, V = S.vorg * (S.mode === 'talk' ? src.gain || 1 : 1), p = segs[i - 1], q = segs[i + 1];
    const joinA = p && p.src === s.src && Math.abs(p.out - s.in) < .002, joinB = q && q.src === s.src && Math.abs(q.in - s.out) < .002;
    n.buffer = src.audio; n.connect(g); g.connect(lim);
    if (joinA) g.gain.setValueAtTime(V, s.start); else { g.gain.setValueAtTime(0, s.start); g.gain.linearRampToValueAtTime(V, s.start + .012); }
    if (!joinB) { g.gain.setValueAtTime(V, Math.max(s.start + .013, s.start + L - .012)); g.gain.linearRampToValueAtTime(0, s.start + L); }
    n.start(s.start, s.in, L);
  });
  if (voice) { const n = c.createBufferSource(), g = c.createGain(); g.gain.value = voice.gain; n.buffer = voice.buf; n.connect(g); g.connect(lim); n.start(0); }
  const m = await music();
  if (m && S.vmus) {
    const n = c.createBufferSource(), g = c.createGain(), f = c.createGain(); n.buffer = m.buf; n.loop = true; n.connect(g); g.connect(f); f.connect(lim);
    g.gain.value = S.vmus;
    if (voice) for (const [a, b] of voice.list) if (a < T) { g.gain.setTargetAtTime(S.vmus * .25, Math.max(0, a - .1), .08); g.gain.setTargetAtTime(S.vmus, b, .25); }
    f.gain.setValueAtTime(1, Math.max(0, T - 1.2)); f.gain.linearRampToValueAtTime(0, T);
    n.start(0, S.mstart % m.buf.duration);
  }
  const r = await c.startRendering();
  if (v !== mixVer) return getMix();
  return mix = r;
}

/* ---------- Phụ đề ---------- */
let caps = null;
function chunks() {
  const out = [];
  for (const sen of S.script.replace(/([.!?…;:,])\s+/g, '$1\n').split(/\n+/)) {
    const w = sen.trim().split(/\s+/).filter(Boolean); if (!w.length) continue;
    const n = Math.ceil(w.length / 6), k = Math.ceil(w.length / n);
    for (let i = 0; i < w.length; i += k) out.push(w.slice(i, i + k));
  }
  return out;
}
const weight = w => w.length + 2 + (/[.!?…]$/.test(w) ? 5 : /[,;:]$/.test(w) ? 2 : 0);
function getCaps() {
  if (caps) return caps;
  const T = total();
  if (S.script.includes('-->')) {
    const tm = x => x.trim().replace(',', '.').split(':').reduce((a, b) => a * 60 + parseFloat(b), 0);
    caps = [];
    for (const b of S.script.replace(/\r/g, '').split(/\n\s*\n/)) {
      const L = b.split('\n'), i = L.findIndex(x => x.includes('-->')); if (i < 0) continue;
      const [a, e] = L[i].split('-->').map(x => tm(x.trim().split(/\s/)[0])), w = L.slice(i + 1).join(' ').replace(/<[^>]*>/g, '').split(/\s+/).filter(Boolean);
      if (w.length && e > a) caps.push(spread(w, a, e));
    }
    return caps;
  }
  const ch = chunks(); if (!ch.length || !T) return caps = [];
  // Trục thời gian chỉ gồm những khoảng thực sự có tiếng nói
  let iv = null;
  if (voice) iv = voice.list.filter(x => x[0] < T).map(x => [x[0], Math.min(T, x[1])]);
  else if (S.mode === 'talk') iv = segs.filter(s => srcOf(s)?.audio).map(s => [s.start, s.start + s.out - s.in]);
  if (!iv?.length) iv = [[S.title ? Math.min(.4, T / 10) : 0, T]];
  const len = iv.reduce((a, x) => a + x[1] - x[0], 0);
  const map = u => { for (const [a, b] of iv) { if (u <= b - a) return a + u; u -= b - a; } return iv[iv.length - 1][1]; };
  const ws = ch.map(c => c.reduce((a, w) => a + weight(w), 0)), sum = ws.reduce((a, b) => a + b, 0);
  let u = 0; const st = ws.map(w => { const a = map(u / sum * len + 1e-4); u += w; return a; });
  const n = Math.min(taps.length, ch.length);
  if (n) {
    for (let i = 0; i < n; i++) st[i] = taps[i];
    const rest = ws.slice(n - 1).reduce((a, b) => a + b, 0); let k = ws[n - 1];
    for (let i = n; i < st.length; i++) { st[i] = taps[n - 1] + (T - taps[n - 1]) * k / rest; k += ws[i]; }
  }
  return caps = ch.map((w, i) => spread(w, st[i], Math.max(st[i] + .1, Math.min(i + 1 < st.length ? st[i + 1] : T, st[i] + 5))));
}
function spread(w, a, b) { const s = w.reduce((x, y) => x + weight(y), 0); let u = 0; return { a, b, w: w.map(t => { const at = a + (b - a) * u / s; u += weight(t); return { t, at }; }) }; }

/* ---------- Vẽ một khung hình ---------- */
const tiny = mk(27, 48), tx = tiny.getContext('2d');
function wrap(x, words, max) {
  const L = [[]]; let w = 0; const sp = x.measureText(' ').width;
  for (const o of words) { const ow = x.measureText(o.s).width; if (w && w + sp + ow > max) { L.push([]); w = 0; } L[L.length - 1].push({ ...o, x: w ? w + sp : 0, w: ow }); w += (w ? sp : 0) + ow; }
  return L.map(l => ({ l, w: l[l.length - 1].x + l[l.length - 1].w }));
}
function rr(x, a, b, w, h, r) { x.beginPath(); if (x.roundRect) x.roundRect(a, b, w, h, r); else x.rect(a, b, w, h); x.fill(); }
function fillAll(x, W, H, op, col, al) { x.globalCompositeOperation = op; x.globalAlpha = al; x.fillStyle = col; x.fillRect(0, 0, W, H); x.globalCompositeOperation = 'source-over'; x.globalAlpha = 1; }
function paint(x, W, H, img, s, t, T) {
  const u = t - s.start, L = s.out - s.in, src = srcOf(s), iw = img?.width || 1, ih = img?.height || 1;
  x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.fillStyle = '#000'; x.fillRect(0, 0, W, H);
  if (img) {
    let z = s.zoom, dx = 0; const k = s.start > 0 && !s.cont ? clamp(1 - u / .24, 0, 1) : 0, soft = S.mode === 'talk' ? 0 : k;
    if (src?.kind === 'image') { const p = clamp(u / L, 0, 1); z *= 1 + .1 * (s.dir ? 1 - p : p); }
    if (S.trans === 'zoom') z *= 1 + .28 * soft ** 3;
    if (S.trans === 'slide') dx = soft ** 3 * W * (s.dir ? -.5 : .5);
    if (S.fit === 'blur' && Math.abs(iw / ih - W / H) > .02) {
      const c = Math.max(27 / iw, 48 / ih); tx.drawImage(img, 13.5 - iw * c / 2, 24 - ih * c / 2, iw * c, ih * c);
      x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high'; x.drawImage(tiny, -W * .08, -H * .08, W * 1.16, H * 1.16);
      fillAll(x, W, H, 'source-over', '#000', .3);
      const f = Math.min(W / iw, H / ih) * z; x.drawImage(img, W / 2 - iw * f / 2 + dx + (.5 - s.cx) * Math.max(0, iw * f - W), H / 2 - ih * f / 2, iw * f, ih * f);
    } else {
      const f = Math.max(W / iw, H / ih) * z, w = iw * f, h = ih * f;
      const px = clamp(W / 2 - s.cx * w, W - w, 0), py = (H - h) * .45;
      x.drawImage(img, px + dx, py, w, h);
      if (dx) x.drawImage(img, px + dx + (dx > 0 ? -w : w), py, w, h);
    }
    if (S.look === 'vivid') { fillAll(x, W, H, 'saturation', '#f00', .12); fillAll(x, W, H, 'soft-light', '#fff', .16); }
    if (S.look === 'warm') fillAll(x, W, H, 'soft-light', '#ff9a3c', .4);
    if (S.look === 'cool') fillAll(x, W, H, 'soft-light', '#3c8cff', .38);
    if (S.look === 'bw') { fillAll(x, W, H, 'saturation', '#808080', 1); fillAll(x, W, H, 'soft-light', '#000', .15); }
    if (S.look === 'cine') {
      const g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#0f7c8c'); g.addColorStop(1, '#ff8a3c'); fillAll(x, W, H, 'soft-light', g, .38);
      const v = x.createRadialGradient(W / 2, H / 2, H * .3, W / 2, H / 2, H * .62); v.addColorStop(0, '#0000'); v.addColorStop(1, '#000'); fillAll(x, W, H, 'source-over', v, .45);
    }
    if (S.trans === 'flash' && soft) fillAll(x, W, H, 'source-over', '#fff', .75 * soft ** 2);
  }
  x.textBaseline = 'middle'; x.lineJoin = 'round';
  if (S.title && t < Math.min(3, T)) {
    const z = Math.round(W * .085); x.font = `800 ${z}px ${FONT}`; const e = clamp(t / .25, 0, 1), al = Math.min(1, .4 + e, (Math.min(3, T) - t) / .2);
    const L = wrap(x, S.title.split(/\s+/).filter(Boolean).map(s => ({ s })), W * .76), lh = z * 1.42, y0 = H * .2; x.globalAlpha = al;
    L.forEach((l, i) => { const a = (W - l.w) / 2, y = y0 + i * lh; x.fillStyle = '#e5371b'; rr(x, a - z * .35, y - lh / 2, l.w + z * .7, lh + 1, z * .22); x.fillStyle = '#fff'; for (const o of l.l) x.fillText(o.s, a + o.x, y); });
    x.globalAlpha = 1;
  }
  if (S.cap !== 'off') {
    const c = getCaps().find(c => t >= c.a && t < c.b);
    if (c) {
      const pop = S.cap === 'pop', z = Math.round(W * (pop ? .078 : .056)); x.font = `${S.cap === 'plain' ? 600 : 800} ${z}px ${FONT}`;
      const L = wrap(x, c.w.map((o, i) => ({ s: pop ? o.t.toLocaleUpperCase('vi') : o.t, on: t >= o.at && (i + 1 === c.w.length || t < c.w[i + 1].at) })), W * .78), lh = z * 1.38, y0 = H * S.capy - (L.length - 1) * lh / 2;
      if (S.cap === 'box') { const w = Math.max(...L.map(l => l.w)); x.fillStyle = '#000000c4'; rr(x, (W - w) / 2 - z * .5, y0 - lh * .68, w + z, lh * (L.length + .36), z * .35); }
      L.forEach((l, i) => l.l.forEach(o => {
        const a = (W - l.w) / 2 + o.x, y = y0 + i * lh;
        if (S.cap !== 'box') { x.strokeStyle = pop ? '#000' : '#000000a0'; x.lineWidth = z * (pop ? .24 : .12); x.strokeText(o.s, a, y); }
        x.fillStyle = o.on && S.cap !== 'plain' ? '#ffe03a' : '#fff'; x.fillText(o.s, a, y);
      }));
    }
  }
  if (S.handle) { x.font = `600 ${Math.round(W * .032)}px ${FONT}`; x.globalAlpha = .8; x.strokeStyle = '#00000080'; x.lineWidth = W * .005; const a = W * .05, y = H * .1; x.strokeText(S.handle, a, y); x.fillStyle = '#fff'; x.fillText(S.handle, a, y); x.globalAlpha = 1; }
  if (S.pbar) { x.fillStyle = '#ffffff50'; x.fillRect(0, H - H * .006, W, H * .006); x.fillStyle = '#e5371b'; x.fillRect(0, H - H * .006, W * t / T, H * .006); }
}
// Kích thước giải mã vừa đủ cho khung đích, tránh giữ khung 4K trong bộ nhớ
function sinkFor(src, W, H, pool) { const k = 1.15, h = Math.max(H * k, W * k / src.ar), nat = src.track.displayHeight || 1e9; return new MB.CanvasSink(src.track, { height: Math.round(Math.min(S.fit === 'blur' ? H : h, nat) / 2) * 2, poolSize: pool }); }

/* ---------- Xem trước ---------- */
const cv = $('c'), cx2 = cv.getContext('2d'), P = { pos: 0, on: false }; let ac = null, node = null, feeds = new Map(), t0 = 0;
const now = () => P.on ? clamp(P.pos + ac.currentTime - t0, 0, total()) : P.pos;
const raf = () => new Promise(r => requestAnimationFrame(r));
function feed(s, from) {
  const src = srcOf(s), f = { img: null, dead: false };
  if (src.kind === 'image') { f.img = src.img; return f; }
  (async () => {
    const it = sinkFor(src, cv.width, cv.height, 3).canvases(Math.max(0, from), s.out);
    try { for await (const w of it) { while (!f.dead && f.img && w.timestamp > now() - s.start + s.in) await raf(); if (f.dead) break; f.img = w.canvas; } } catch (e) { console.warn(e); }
  })();
  return f;
}
let lastImg = null;
function tick() {
  if (!P.on) return;
  const t = now(), T = total();
  if (t >= T - .02) { stop(); P.pos = 0; still(); return; }
  const i = segAt(t);
  for (const k of [i, i + 1]) if (segs[k] && !feeds.has(k) && (k === i || segs[k].start - t < .8)) feeds.set(k, feed(segs[k], segs[k].in + (k === i ? t - segs[k].start : 0)));
  for (const [k, f] of feeds) if (k < i) { f.dead = true; feeds.delete(k); }
  const img = feeds.get(i).img; if (img) { lastImg = img; paint(cx2, cv.width, cv.height, img, segs[i], t, T); }
  clock(t); requestAnimationFrame(tick);
}
function clock(t) { $('seek').value = t; $('time').textContent = fmt(t) + ' / ' + fmt(total()); const i = segAt(t); [...$('strip').children].forEach((b, k) => b.classList.toggle('on', k === (sel >= 0 ? sel : i))); }
const ICON = { play: '<svg viewBox="0 0 20 20"><path d="M4 2l14 8-14 8z"/></svg>', stop: '<svg viewBox="0 0 20 20"><path d="M3 2h5v16H3zM12 2h5v16h-5z"/></svg>' };
async function play() {
  if (!segs.length || exporting) return;
  // Phát được cả khi iPhone đang gạt nút im lặng
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}
  ac ||= new (window.AudioContext || window.webkitAudioContext)(); ac.resume();
  const b = await getMix(); if (P.on || exporting) return;
  await ac.resume();
  node = ac.createBufferSource(); node.buffer = b; node.connect(ac.destination); node.start(0, P.pos); t0 = ac.currentTime;
  P.on = true; $('play').innerHTML = ICON.stop; $('play').setAttribute('aria-label', 'Tạm dừng'); tick();
}
function stop() {
  if (P.on) { P.pos = now(); P.on = false; try { node.stop(); } catch {} }
  for (const f of feeds.values()) f.dead = true; feeds.clear();
  $('play').innerHTML = ICON.play; $('play').setAttribute('aria-label', 'Phát'); if (tapping) endTap();
}
let stillBusy = false, stillAgain = false;
async function still() {
  if (P.on || exporting) return;
  if (stillBusy) { stillAgain = true; return; }
  stillBusy = true;
  do {
    stillAgain = false;
    if (!segs.length) { cx2.fillStyle = '#22060f'; cx2.fillRect(0, 0, cv.width, cv.height); $('time').textContent = '0:00'; break; }
    const t = P.pos, s = segs[segAt(t)], src = srcOf(s); clock(t);
    try { const img = src.kind === 'image' ? src.img : (await sinkFor(src, cv.width, cv.height, 1).getCanvas(clamp(s.in + t - s.start, 0, src.dur - .01)))?.canvas; if (!P.on && !exporting && segs.includes(s) && img) paint(cx2, cv.width, cv.height, img, s, t, total()); } catch (e) { console.warn(e); }
  } while (stillAgain);
  stillBusy = false;
}

/* ---------- Xuất MP4 ---------- */
let result = null, abort = false;
const loadScript = u => new Promise((ok, no) => { const e = document.createElement('script'); e.src = u; e.onload = ok; e.onerror = no; document.head.append(e); });
async function exportVideo() {
  if (!segs.length || exporting || busy) return;
  stop(); exporting = true; abort = false; let lock = null, output = null;
  $('dt').textContent = 'Đang xuất video'; $('working').hidden = false; $('done').hidden = true; $('prog').value = 0; $('dp').textContent = 'Đang trộn âm thanh'; $('dlg').showModal();
  try { lock = await navigator.wakeLock?.request('screen'); } catch {}
  try {
    const W = +S.res, H = W * 16 / 9, T = total(), bitrate = W === 1080 ? 9e6 : 5e6, audio = await getMix();
    await document.fonts.load(`800 80px ${FONT}`, S.title + S.script); await document.fonts.load(`600 60px ${FONT}`, S.handle + S.script);
    const vc = await MB.getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9'], { width: W, height: H, bitrate });
    if (!vc) throw new Error('encoder');
    if (!await MB.canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: SR, bitrate: 160e3 })) { await loadScript('../lib/aac-encoder.js'); window.MediabunnyAacEncoder.registerAacEncoder(); }
    const can = mk(W, H), x = can.getContext('2d', { alpha: false });
    output = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new MB.BufferTarget() });
    const vs = new MB.CanvasSource(can, { codec: vc, bitrate, keyFrameInterval: 2 }), as = new MB.AudioBufferSource({ codec: 'aac', bitrate: 160e3 });
    output.addVideoTrack(vs, { frameRate: FPS }); output.addAudioTrack(as); await output.start();
    const N = Math.round(T * FPS); let f = 0, a = 0; const began = performance.now();
    const sound = async to => { while (a < audio.length && a < to * SR) { const n = Math.min(SR, audio.length - a), b = new AudioBuffer({ length: n, numberOfChannels: 2, sampleRate: SR }); for (let c = 0; c < 2; c++) b.copyToChannel(audio.getChannelData(c).subarray(a, a + n), c); a += n; await as.add(b); } };
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i], src = srcOf(s), end = i + 1 < segs.length ? Math.round(segs[i + 1].start * FPS) : N, ts = [];
      for (let k = f; k < end; k++) ts.push(clamp(s.in + k / FPS - s.start, 0, Math.max(0, src.dur - .005)));
      if (!ts.length) continue;
      const frames = src.kind === 'image' ? null : sinkFor(src, W, H, 2).canvasesAtTimestamps(ts); let img = src.img || null;
      try {
        for (let k = 0; k < ts.length; k++, f++) {
          if (abort) throw new Error('abort');
          if (frames) { const w = (await frames.next()).value; if (w) img = w.canvas; }
          paint(x, W, H, img, s, Math.max(s.start, f / FPS), T);
          await sound(f / FPS + 1); await vs.add(f / FPS, 1 / FPS);
          if (f % 15 === 0) {
            const p = f / N, el = (performance.now() - began) / 1000; $('prog').value = p;
            $('dp').textContent = Math.round(p * 100) + '%' + (el > 3 ? `, còn khoảng ${Math.max(1, Math.round(el / p - el))} giây` : '');
            await new Promise(r => setTimeout(r));
          }
        }
      } finally { await frames?.return?.(); }
    }
    await sound(T + 1); vs.close(); as.close(); $('dp').textContent = 'Đang đóng gói MP4'; await output.finalize();
    result = new Blob([output.target.buffer], { type: 'video/mp4' });
    if ($('out').src) URL.revokeObjectURL($('out').src);
    $('out').src = URL.createObjectURL(result); $('dt').textContent = 'Video đã xong';
    $('dn').textContent = `${W} × ${H}, ${T.toFixed(1)} giây, ${(result.size / 1e6).toFixed(1)} MB.` + (vc === 'avc' ? '' : ` Mã hoá ${vc.toUpperCase()}.`);
    $('working').hidden = true; $('done').hidden = false;
  } catch (e) {
    try { if (output && output.state !== 'finalized') await output.cancel(); } catch {}
    $('dlg').close(); if (e.message !== 'abort') { console.error(e); say(e.message === 'encoder' ? 'Máy này chưa hỗ trợ xuất video. Hãy cập nhật lên iOS 16.4 trở lên.' : 'Xuất không thành công. Hãy thử 720p hoặc bớt clip rồi xuất lại.', 8000); }
  }
  lock?.release?.().catch(() => {}); exporting = false; still();
}
let dl = null; window.claude?.use?.('downloads').then(d => dl = d).catch(() => {});
async function save() {
  if (!result) return;
  const d = new Date(), p = n => String(n).padStart(2, '0'), filename = `video-doc-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.mp4`;
  try {
    if (dl) { await dl.save({ filename, data: result }); $('dn').textContent = 'Đã chuyển video sang phần lưu của máy. Trong bảng chia sẻ, chọn Lưu video để đưa vào Ảnh.'; return; }
    if (window.claude) { $('dn').textContent = 'Chưa lưu được từ khung này. Đợi vài giây rồi bấm lại, hoặc mở trang bằng tài khoản của bạn trong app Claude.'; return; }
    const file = new File([result], filename, { type: 'video/mp4' });
    if (navigator.canShare?.({ files: [file] })) return await navigator.share({ files: [file] });
    const a = document.createElement('a'); a.href = $('out').src; a.download = filename; a.click();
  } catch (e) { if (e?.code !== 'declined' && e?.name !== 'AbortError') $('dn').textContent = 'Chưa lưu được video. Bấm Lưu video để thử lại.'; }
}

/* ---------- Khớp phụ đề bằng cách chạm ---------- */
let tapping = false;
async function tapNow() {
  if (!tapping) {
    if (S.script.includes('-->')) return say('Nội dung SRT đã có sẵn thời gian nên không cần khớp tay.');
    if (!chunks().length) return say('Hãy dán lời thoại trước.');
    if (S.cap === 'off') return say('Hãy bật một kiểu phụ đề trước.');
    stop(); P.pos = 0; await play(); if (!P.on) return;
    tapping = true; taps = [0]; caps = null; tapLabel(); return;
  }
  taps.push(now()); caps = null; if (taps.length >= chunks().length) endTap(); else tapLabel();
}
function tapLabel() { const c = chunks(); $('tap').classList.add('hot'); $('tap').textContent = 'Chạm khi nghe: ' + c[taps.length]?.join(' '); if (!c[taps.length]) endTap(); }
function endTap() { tapping = false; $('tap').classList.remove('hot'); $('tap').textContent = 'Khớp phụ đề bằng tay'; $('untap').hidden = !taps.length; }

/* ---------- Giao diện ---------- */
function ui() {
  for (const g in GROUPS) for (const r of $('g-' + g).querySelectorAll('input')) r.checked = r.value === S[g];
  for (const k of ['mstart', 'vmus', 'vorg', 'title', 'script', 'capy', 'handle']) if ($(k) !== document.activeElement) $(k).value = S[k];
  for (const k of ['hook', 'punch', 'pbar']) $(k).checked = S[k];
  $('montage').hidden = S.mode !== 'montage'; $('talk').hidden = S.mode !== 'talk';
  $('mstartw').hidden = S.music !== 'file'; $('mso').textContent = S.mstart; $('voidel').hidden = !voice; $('untap').hidden = !taps.length;
  $('demo').hidden = !sources.some(s => s.demo); $('undo').disabled = !hist.length;
  $('export').disabled = $('again').disabled = $('play').disabled = !segs.length || !!busy;
  drawEdit();
  const d = { ...S }; if (d.music === 'file') d.music = 'soi';
  try { localStorage.setItem(KEY, JSON.stringify(d)); } catch {}
}
function drawStrip() {
  const el = $('strip'), x = el.scrollLeft; el.textContent = '';
  segs.forEach((s, i) => {
    const b = document.createElement('button'), t = document.createElement('span'), L = s.out - s.in, src = srcOf(s);
    b.style.width = clamp(L * 34, 46, 190) + 'px'; b.style.backgroundImage = `url(${src.turl ||= src.thumb.toDataURL('image/jpeg', .7)})`;
    b.setAttribute('aria-label', `Cảnh ${i + 1}, ${L.toFixed(1)} giây`); t.textContent = L.toFixed(1).replace('.', ',') + 's'; b.append(t);
    b.onclick = () => { stop(); sel = sel === i ? -1 : i; P.pos = s.start + Math.min(.3, L / 2); still(); drawEdit(); };
    el.append(b);
  });
  el.scrollLeft = x;
}
function drawEdit() {
  const s = segs[sel]; $('edit').hidden = !s; if (!s) return;
  const src = srcOf(s), L = s.out - s.in, img = src.kind === 'image';
  $('e-inw').hidden = img; $('e-in').max = Math.max(0, src.dur - L); $('e-in').value = s.in; $('e-len').max = img ? 10 : Math.min(20, src.dur); $('e-len').value = L; $('e-cx').value = s.cx; $('e-zoom').value = s.zoom;
  $('e-l').disabled = !sel; $('e-r').disabled = sel === segs.length - 1; $('e-del').disabled = segs.length < 2;
}
function drawSources() {
  $('srcs').textContent = '';
  for (const s of sources) {
    const li = document.createElement('li'), d = document.createElement('div'), n = document.createElement('b'), m = document.createElement('small'), b = document.createElement('button');
    n.textContent = s.name; m.textContent = s.kind === 'image' ? 'Ảnh' : fmt(s.dur) + (s.audio ? '' : s.noAudio ? ', không đọc được tiếng' : ', không có tiếng');
    b.textContent = 'Bỏ'; b.setAttribute('aria-label', 'Bỏ ' + s.name); b.disabled = !!busy;
    b.onclick = () => { stop(); sources = sources.filter(x => x !== s); hist = []; segs = []; drawSources(); plan(); };
    d.append(n, m); li.append(s.thumb, d, b); $('srcs').append(li);
  }
}
for (const g in GROUPS) {
  $('g-' + g).setAttribute('role', 'radiogroup');
  $('g-' + g).innerHTML = GROUPS[g].map(([v, t, sub]) => `<label><input type="radio" name="${g}" id="${g}-${v}" value="${v}"><span>${t}${sub ? `<small>${sub}</small>` : ''}</span></label>`).join('');
  $('g-' + g).addEventListener('change', e => {
    S[g] = e.target.value;
    if (g === 'mode') { const t = S.mode === 'talk'; S.vorg = t ? 1 : .25; S.vmus = t ? .12 : .8; }
    if (g === 'music') S.mstart = 0;
    if (['mode', 'dur', 'pace', 'order', 'sil'].includes(g) || (g === 'music' && S.mode === 'montage')) plan();
    else if (g === 'music') { stop(); mix = null; mixVer++; ui(); } else { caps = null; ui(); still(); }
  });
}
for (const k of ['hook', 'punch', 'pbar']) $(k).onchange = e => { S[k] = e.target.checked; if (k === 'pbar') { ui(); still(); } else plan(); };
for (const k of ['title', 'script', 'handle', 'capy']) $(k).oninput = e => { S[k] = k === 'capy' ? +e.target.value : e.target.value; if (k === 'script') { taps = []; if (tapping) endTap(); } caps = null; ui(); still(); };
for (const k of ['vmus', 'vorg']) { $(k).oninput = e => { S[k] = +e.target.value; }; $(k).onchange = () => { const was = P.on; stop(); mix = null; mixVer++; ui(); if (was) play(); }; }
$('mstart').oninput = e => { S.mstart = +e.target.value; $('mso').textContent = S.mstart; }; $('mstart').onchange = () => { if (S.mode === 'montage') plan(); else { stop(); mix = null; mixVer++; ui(); } };

$('files').onchange = async e => {
  const list = [...e.target.files]; e.target.value = ''; if (!list.length) return;
  if (!MB || !('VideoDecoder' in window)) return say('Trình duyệt này chưa đọc được từng khung hình. Hãy cập nhật lên iOS 16.4 trở lên.', 0);
  stop(); busy++; ui(); const bad = [];
  if (sources.some(s => s.demo)) { sources = []; segs = []; hist = []; if (S.title === DEMO_TITLE) S.title = ''; if (S.script === DEMO_SCRIPT) S.script = ''; changed(); }
  for (let i = 0; i < list.length; i++) {
    const f = list[i]; say(`Đang xem clip ${i + 1} trên ${list.length}: ${f.name}`, 0);
    try { sources.push(f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic)$/i.test(f.name) ? await addImage(f) : await addVideo(f)); drawSources(); } catch (x) { console.warn(x); bad.push(f.name); }
  }
  busy--; hist = []; segs = []; $('msg').hidden = true; drawSources(); await plan(); if (bad.length) say('Không đọc được: ' + bad.join(', '), 8000);
};
async function audioFile(f) {
  let b; try { b = await decCtx().decodeAudioData(await f.arrayBuffer()); } catch {
    b = await readAudio(new MB.Input({ source: new MB.BlobSource(f), formats: MB.ALL_FORMATS }), f); if (!b) throw new Error('audio'); }
  return b;
}
$('musfile').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; say('Đang dò nhịp nhạc', 0);
  try { const b = await audioFile(f); musicFile = { buf: b, ...findBeat(b) }; S.music = 'file'; S.mstart = 0; $('mstart').max = Math.max(1, Math.floor(b.duration - 5)); $('musname').textContent = f.name; say(`Nhịp nhạc khoảng ${Math.round(musicFile.bpm)} BPM.`); if (S.mode === 'montage') await plan(); else { stop(); mix = null; mixVer++; ui(); } } catch (x) { console.warn(x); say('Không đọc được file nhạc này. Hãy thử MP3, M4A hoặc WAV.'); } };
$('voifile').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; say('Đang đọc lồng tiếng', 0);
  try { const b = await audioFile(f), m = monoBuf(toMono(b), b.sampleRate); voice = { buf: m, ...speech(m) }; stop(); $('voiname').textContent = f.name; mix = null; mixVer++; caps = null; ui(); still(); say(b.duration > total() + .5 ? `Lồng tiếng dài ${Math.round(b.duration)} giây, dài hơn video. Hãy tăng độ dài video.` : 'Đã thêm lồng tiếng.'); } catch (x) { console.warn(x); say('Không đọc được file lồng tiếng này.'); } };
$('voidel').onclick = () => { stop(); voice = null; $('voiname').textContent = 'Thêm lồng tiếng'; mix = null; mixVer++; caps = null; ui(); still(); };

$('play').onclick = () => P.on ? stop() : play().catch(e => { console.warn(e); say('Chưa phát được. Bấm lại lần nữa.'); });
$('seek').oninput = e => { stop(); P.pos = Math.min(+e.target.value, Math.max(0, total() - .03)); still(); };
$('again').onclick = () => { seed++; if (S.mode === 'montage') { sources.push(sources.shift()); drawSources(); } plan(); };
$('undo').onclick = () => { if (!hist.length) return; stop(); segs = JSON.parse(hist.pop()); sel = -1; changed(); };
const edit = f => { const s = segs[sel]; if (!s) return; stop(); push(); f(s); changed(); };
const move = d => edit(s => { segs.splice(sel, 1); sel += d; segs.splice(sel, 0, s); });
$('e-l').onclick = () => move(-1); $('e-r').onclick = () => move(1);
$('e-dup').onclick = () => edit(s => segs.splice(sel + 1, 0, { ...s })); $('e-del').onclick = () => edit(() => { segs.splice(sel, 1); sel = -1; });
{ let live = false; const setters = { 'e-in': (s, v) => { const L = s.out - s.in; s.in = v; s.out = v + L; }, 'e-len': (s, v) => { const d = srcOf(s).dur; s.in = Math.max(0, Math.min(s.in, d - v)); s.out = s.in + v; }, 'e-cx': (s, v) => s.cx = v, 'e-zoom': (s, v) => s.zoom = v };
  for (const k in setters) { $(k).oninput = e => { const s = segs[sel]; if (!s) return; stop(); if (!live) { push(); live = true; } setters[k](s, +e.target.value); layout(); P.pos = s.start + Math.min(.3, (s.out - s.in) / 2); still(); }; $(k).onchange = () => { live = false; changed(); }; } }
$('export').onclick = exportVideo; $('cancel').onclick = () => abort = true; $('dlg').addEventListener('cancel', e => { if (exporting) { e.preventDefault(); abort = true; } });
$('close').onclick = () => { $('out').pause(); $('dlg').close(); }; $('save').onclick = save; $('tap').onclick = tapNow; $('untap').onclick = () => { taps = []; caps = null; ui(); still(); };
document.addEventListener('visibilitychange', () => { if (document.hidden && !exporting) stop(); });

/* ---------- Cảnh mẫu tự vẽ ---------- */
function demo() {
  const make = (name, a, b, f) => { const c = mk(1280, 960), x = c.getContext('2d'), g = x.createLinearGradient(0, 0, 0, 960); g.addColorStop(0, a); g.addColorStop(1, b); x.fillStyle = g; x.fillRect(0, 0, 1280, 960);
    const o = (col, X, Y, r, r2 = r, s = 0, e = 7) => { x.fillStyle = col; x.beginPath(); x.ellipse(X, Y, r, r2, 0, s, e); x.fill(); }, poly = (col, ...p) => { x.fillStyle = col; x.beginPath(); for (let i = 0; i < p.length; i += 2) x.lineTo(p[i], p[i + 1]); x.fill(); }, r = (col, ...p) => { x.fillStyle = col; x.fillRect(...p); };
    f({ x, o, poly, r }); const s = imageSource(c, 1280, 960, name); s.samples[0].cx = .5; s.demo = true; return s; };
  const hill = (x, col, y, amp, k, ph) => { x.fillStyle = col; x.beginPath(); x.moveTo(0, 960); for (let i = 0; i <= 1280; i += 10) x.lineTo(i, y + Math.sin(i * k + ph) * amp + Math.sin(i * k * 2.3 + ph) * amp * .4); x.lineTo(1280, 960); x.fill(); };
  return [
    make('Biển sáng sớm', '#ff9e7a', '#ffe0a8', ({ x, o, r, poly }) => { o('#fff4d6', 640, 430, 110); r('#1f8a9c', 0, 500, 1280, 460); for (let i = 0; i < 14; i++) r('#ffe9b8', 640 - (150 - i * 6) / 2 + (i % 3 - 1) * 26, 512 + i * 17, 150 - i * 6, 5); poly('#7a2436', 540, 640, 760, 640, 720, 690, 575, 690); poly('#fff3e2', 650, 400, 650, 625, 755, 625); poly('#ffd2bd', 640, 440, 640, 625, 565, 625); hill(x, '#f3d3a0', 850, 16, .006, 1); }),
    make('Núi buổi chiều', '#6fb7d6', '#fbe6c4', ({ x, o }) => { o('#fff7e0', 800, 250, 70); hill(x, '#9cc0cc', 470, 80, .006, 0); hill(x, '#5b93a0', 590, 80, .008, 2); hill(x, '#2f6b63', 710, 60, .007, 4); hill(x, '#1c4a3f', 840, 40, .01, 1); }),
    make('Phố đêm', '#231447', '#c9466b', ({ x, r, o }) => { o('#ffe9c9', 700, 190, 60); for (let i = 0; i < 13; i++) { const h = 300 + (i * 137) % 330; r(i % 2 ? '#1a0f33' : '#2b1950', i * 100, 960 - h, 104, h); for (let a = 0; a < 3; a++) for (let b = 0; b < h / 55 - 1; b++) if ((i * 7 + a * 3 + b * 5) % 4) r('#ffcf70', i * 100 + 16 + a * 28, 985 - h + b * 52, 15, 24); } }),
    make('Tô phở nóng', '#c9542c', '#8c2f1c', ({ x, o, r }) => { o('#6e2114', 640, 660, 370, 110); o('#f6efe4', 640, 560, 330, 300, 0, Math.PI); o('#2d5fa8', 640, 600, 290, 235, .15, Math.PI - .15); o('#f6efe4', 640, 588, 310, 225, 0, Math.PI); o('#fffaf0', 640, 560, 335, 100); o('#d98b3a', 640, 562, 300, 82); x.strokeStyle = '#fff1cf'; x.lineWidth = 11; for (let i = 0; i < 9; i++) { x.beginPath(); x.arc(520 + i * 30, 580, 60, Math.PI * 1.1, Math.PI * 1.9); x.stroke(); } o('#8a3d2b', 560, 545, 70, 24); o('#a04a35', 700, 540, 75, 24); for (let i = 0; i < 9; i++) o('#3f8f3a', 480 + i * 40, 560 + (i % 3) * 14, 13, 7); x.strokeStyle = '#ffffff70'; x.lineWidth = 16; x.lineCap = 'round'; for (const a of [540, 640, 740]) { x.beginPath(); x.moveTo(a, 430); x.bezierCurveTo(a - 60, 350, a + 60, 290, a, 200); x.stroke(); } }),
    make('Đèn trên sông', '#0f2547', '#1d4f73', ({ x, o, r, poly }) => { hill(x, '#0a1a33', 400, 25, .01, 1); r('#123a5c', 0, 460, 1280, 500); [[640, 640, 1.5], [380, 560, .9], [880, 550, .8], [500, 820, 1.9], [820, 800, 1.6], [180, 740, 1.3], [1080, 700, 1.2]].forEach(([X, Y, k], i) => { const c = ['#ff7a3c', '#ffc23c', '#ff5470'][i % 3]; for (let j = 0; j < 4; j++) r(c + '55', X - (30 - j * 5) * k, Y + (34 + j * 12) * k, (60 - j * 10) * k, 5 * k); o(c + '30', X, Y, 95 * k); poly(c, X - 26 * k, Y - 40 * k, X + 26 * k, Y - 40 * k, X + 36 * k, Y + 25 * k, X - 36 * k, Y + 25 * k); o('#fff2c2', X, Y - 2 * k, 13 * k, 20 * k); }); })];
}
$('play').innerHTML = ICON.play;
if (!MB) say('Chưa tải được bộ xử lý video. Hãy tải lại trang.', 0);
const boot = d => { if (d && d.S) Object.assign(S, d.S); if (S.music === 'file') S.music = 'soi'; sources = demo(); drawSources(); P.pos = 1; plan(); document.fonts?.load(`800 40px ${FONT}`, 'Aắộ').then(still).catch(() => {}); document.fonts?.load(`600 40px ${FONT}`, 'Aắộ').then(still).catch(() => {}); };
const hot = window.claude?.hot; hot?.snapshot?.(() => ({ S: { ...S } }));
if (hot?.ready) hot.ready(boot); else boot(hot?.data);
}
