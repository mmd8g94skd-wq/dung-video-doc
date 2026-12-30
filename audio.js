'use strict';
// Âm thanh: đọc tiếng, dò khoảng nói, nhạc và âm hiệu tự tạo, chuẩn hoá -14 LUFS
const SR = 48000;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const MB = window.Mediabunny;
const decCtx = () => new OfflineAudioContext(1, 1, SR);
function toMono(b) {
  const o = new Float32Array(b.length), n = b.numberOfChannels;
  for (let c = 0; c < n; c++) { const d = b.getChannelData(c); for (let i = 0; i < o.length; i++) o[i] += d[i] / n; }
  return o;
}
function monoBuf(data, rate) { const b = new AudioBuffer({ length: Math.max(1, data.length), numberOfChannels: 1, sampleRate: rate }); b.copyToChannel(data, 0); return b; }

// Đọc tiếng về mono 48 kHz theo từng khúc, không bao giờ nạp cả file video vào bộ nhớ
async function readAudio(input, file, on = () => {}) {
  const all = await input.getAudioTracks(); if (!all.length) return null;
  const tracks = [...all.filter(t => t.codec === 'aac'), ...all.filter(t => t.codec !== 'aac')]; let err = null;
  for (const tr of tracks) try {
    const dur = await tr.computeDuration(), can = !window.NO_AD && 'AudioDecoder' in window && await tr.canDecode().catch(() => false);
    const b = can ? await decodeDirect(tr, dur, on).catch(e => (err = e, null)) : null; if (b) return b;
    const c = await decodeRemux(tr, dur, on); if (c) return c;
  } catch (e) { console.warn(e); err = e; }
  if (file.size < 150e6) { const b = await decCtx().decodeAudioData(await file.arrayBuffer()); return monoBuf(toMono(b), b.sampleRate); }
  throw err || new Error('audio');
}
async function decodeDirect(tr, dur, on) {
  let out = null, rate = 0;
  for await (const { buffer, timestamp } of new MB.AudioBufferSink(tr).buffers()) {
    if (!out) { rate = buffer.sampleRate; out = new Float32Array(Math.ceil((dur + .1) * rate)); }
    put(out, toMono(buffer), Math.round(timestamp * rate)); on(timestamp / dur);
  }
  return out && monoBuf(out, rate);
}
function put(out, m, at) { if (at < 0) { m = m.subarray(-at); at = 0; } if (at < out.length) out.set(m.subarray(0, out.length - at), at); }
// iOS trước bản 26 chưa có AudioDecoder: tách riêng gói tiếng, đóng thành file nhỏ 60 giây rồi nhờ Web Audio giải mã
async function decodeRemux(tr, dur, on) {
  const sink = new MB.EncodedPacketSink(tr), cfg = await tr.getDecoderConfig(); let out = null, box = [];
  const flush = async first => {
    if (!box.length) return; const o = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new MB.BufferTarget() }), s = new MB.EncodedAudioPacketSource(tr.codec), t0 = box[0].timestamp;
    o.addAudioTrack(s); await o.start(); for (const [k, p] of box.entries()) await s.add(p.clone({ timestamp: Math.max(0, p.timestamp - t0) }), k ? undefined : { decoderConfig: cfg }); await o.finalize();
    const b = await decCtx().decodeAudioData(o.target.buffer), l = box[box.length - 1], miss = clamp(l.timestamp + l.duration - t0 - b.duration, 0, .05), skip = first ? 0 : Math.round(.085 * b.sampleRate);
    out ||= new Float32Array(Math.ceil((dur + .1) * SR)); put(out, toMono(b).subarray(skip), Math.round((t0 + miss) * SR) + skip); on(Math.min(1, (l.timestamp + l.duration) / dur));
  };
  let first = true; for await (const p of sink.packets()) { box.push(p); if (p.timestamp - box[0].timestamp > 60) { await flush(first); first = false; box = box.slice(-7); } }
  await flush(first); return out && monoBuf(out, SR);
}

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

async function audioFile(f) {
  try { return await decCtx().decodeAudioData(await f.arrayBuffer()); } catch { const b = await readAudio(new MB.Input({ source: new MB.BlobSource(f), formats: MB.ALL_FORMATS }), f); if (!b) throw new Error('audio'); return b; }
}
async function to16k(buf) {
  const c = new OfflineAudioContext(1, Math.max(1, Math.ceil(buf.duration * 16000)), 16000), n = c.createBufferSource();
  n.buffer = buf; n.connect(c.destination); n.start(); return (await c.startRendering()).getChannelData(0);
}
// Mức năng lượng mỗi 10 ms (dB) và ngưỡng tiếng nói thích nghi theo nền ồn
function levels(pcm) {
  const hop = 160, n = Math.floor(pcm.length / hop), db = new Float32Array(n);
  for (let i = 0; i < n; i++) { let e = 0; for (let j = i * hop, z = j + hop; j < z; j++) e += pcm[j] * pcm[j]; db[i] = 10 * Math.log10(e / hop + 1e-9); }
  const so = Float32Array.from(db).sort(), lo = so[Math.floor(n * .08)] ?? -90, hi = so[Math.floor(n * .92)] ?? -90;
  return { db, thr: hi - lo < 8 ? lo - 1 : Math.max(lo + (hi - lo) * .32, hi - 34), silent: hi < -62 };
}
// Chia thành đoạn dưới 18 giây, chỉ chia ở chỗ êm nhất
function pieces(pcm, lv, max = 18) {
  const n = lv.db.length, out = []; let a = 0;
  while (a < n) {
    while (a < n && lv.db[a] < lv.thr) a++;
    if (a >= n) break;
    a = Math.max(0, a - 20); let b = Math.min(n, a + max * 100), cut = 0;
    // Ưu tiên kết thúc ở một quãng nghỉ thật từ giây thứ 4 trở đi: bộ nghe ít sót từ hơn
    for (let i = a + 400, q = 0; i < b && !cut; i++) { q = lv.db[i] < lv.thr ? q + 1 : 0; if (q >= 40) cut = i - 10; }
    if (cut) b = cut; else if (b < n) { let best = b, bv = 1e9; for (let i = a + Math.min(600, b - a >> 1); i < b - 10; i++) { let v = 0; for (let k = -12; k <= 12; k++) v += lv.db[i + k] ?? -90; if (v < bv) { bv = v; best = i; } } b = best; }
    out.push([a / 100, b / 100]); a = b;
  }
  return out;
}
// ITU-R BS.1770: lọc K, khối 400 ms, cổng tuyệt đối và tương đối
function lufs(chs) {
  const n = chs[0].length, bl = 19200, st = 4800, en = new Float64Array(Math.ceil(n / st));
  for (const d of chs) { let x1 = 0, x2 = 0, y1 = 0, y2 = 0, u1 = 0, u2 = 0, v1 = 0, v2 = 0;
    for (let i = 0; i < n; i++) { const x = d[i], y = 1.53512485958697 * x - 2.69169618940638 * x1 + 1.19839281085285 * x2 + 1.69065929318241 * y1 - .73248077421585 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; const v = y - 2 * u1 + u2 + 1.99004745483398 * v1 - .99007225036621 * v2; u2 = u1; u1 = y; v2 = v1; v1 = v; en[i / st | 0] += v * v; } }
  const z = []; for (let i = 0; i + 4 <= en.length; i++) z.push((en[i] + en[i + 1] + en[i + 2] + en[i + 3]) / bl);
  const L = p => -.691 + 10 * Math.log10(p + 1e-12), mean = a => a.reduce((x, y) => x + y, 0) / a.length;
  const g = z.filter(p => L(p) > -70); if (!g.length) return -70;
  const rel = L(mean(g)) - 10, h = g.filter(p => L(p) > rel); return L(mean(h));
}
// Tăng về mức đích rồi chặn đỉnh ở -1,5 dBFS bằng limiter nhìn trước 5 ms
function normalize(buf, target = -14) {
  const chs = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c)), n = buf.length, ceil = 10 ** (-1.5 / 20), look = 240;
  for (let r = 0; r < 3; r++) {
    const l = lufs(chs); if (l < -60) break; const k = 10 ** ((target - l) / 20); if (Math.abs(target - l) < .2 && r) break;
    for (const d of chs) for (let i = 0; i < n; i++) d[i] *= k;
    const need = new Float32Array(Math.ceil(n / look) + 2).fill(1);
    for (let i = 0; i < n; i++) { let p = 0; for (const d of chs) p = Math.max(p, Math.abs(d[i])); if (p > ceil) { const b = i / look | 0; need[b] = Math.min(need[b], ceil / p); } }
    const g = new Float32Array(need.length); for (let i = 0; i < g.length; i++) g[i] = Math.min(need[Math.max(0, i - 1)], need[i], need[i + 1] ?? 1);
    for (let i = 1; i < g.length; i++) g[i] = Math.min(g[i], g[i - 1] + .04);
    for (let i = 0; i < n; i++) { const b = i / look | 0, f = i / look - b, v = g[b] + ((g[b + 1] ?? 1) - g[b]) * f; for (const d of chs) d[i] *= v; }
  }
  return lufs(chs);
}
let sfxC = null;
async function sfxBank() {
  if (sfxC) return sfxC;
  const mk = async (d, f) => { const c = new OfflineAudioContext(1, d * SR, SR); f(c); return c.startRendering(); };
  const noise = c => { const b = c.createBuffer(1, SR, SR), x = b.getChannelData(0); for (let i = 0; i < SR; i++) x[i] = Math.random() * 2 - 1; const n = c.createBufferSource(); n.buffer = b; return n; };
  return sfxC = {
    zoom: await mk(.4, c => { const n = noise(c), f = c.createBiquadFilter(), g = c.createGain(); f.type = 'bandpass'; f.Q.value = 1.2; f.frequency.setValueAtTime(500, 0); f.frequency.exponentialRampToValueAtTime(3800, .18); f.frequency.exponentialRampToValueAtTime(700, .38); g.gain.setValueAtTime(.001, 0); g.gain.exponentialRampToValueAtTime(.5, .15); g.gain.exponentialRampToValueAtTime(.001, .39); n.connect(f); f.connect(g); g.connect(c.destination); n.start(); }),
    pop: await mk(.18, c => { const o = c.createOscillator(), g = c.createGain(); o.frequency.setValueAtTime(380, 0); o.frequency.exponentialRampToValueAtTime(1050, .07); g.gain.setValueAtTime(.5, 0); g.gain.exponentialRampToValueAtTime(.001, .17); o.connect(g); g.connect(c.destination); o.start(); }) };
}
