'use strict';
// Nhận dạng tiếng Việt: đặc trưng fbank kiểu Kaldi + giải mã RNN-T tham lam, có mốc thời gian từng từ
const N_FFT = 512, WIN = 400, HOP = 160, MEL = 80;
const window_ = Float32Array.from({ length: WIN }, (_, i) => (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (WIN - 1))) ** 0.85);
const mel = f => 1127 * Math.log(1 + f / 700);
const banks = (() => {
  const lo = mel(20), hi = mel(7600), d = (hi - lo) / (MEL + 1), out = [];
  for (let b = 0; b < MEL; b++) {
    const l = lo + b * d, c = l + d, r = c + d; let first = -1; const w = [];
    for (let i = 0; i < N_FFT / 2; i++) { const m = mel(i * 16000 / N_FFT); if (m > l && m < r) { if (first < 0) first = i; w.push(m <= c ? (m - l) / d : (r - m) / d); } }
    out.push([first, Float32Array.from(w)]);
  }
  return out;
})();
const cosT = new Float64Array(N_FFT / 2), sinT = new Float64Array(N_FFT / 2);
for (let i = 0; i < N_FFT / 2; i++) { cosT[i] = Math.cos(2 * Math.PI * i / N_FFT); sinT[i] = -Math.sin(2 * Math.PI * i / N_FFT); }
function fft(re, im) {
  for (let i = 1, j = 0; i < N_FFT; i++) { let bit = N_FFT >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { const t = re[i]; re[i] = re[j]; re[j] = t; } }
  for (let len = 2; len <= N_FFT; len <<= 1) { const h = len >> 1, st = N_FFT / len;
    for (let i = 0; i < N_FFT; i += len) for (let k = 0; k < h; k++) { const c = cosT[k * st], s = sinT[k * st], a = i + k, b = a + h, xr = re[b] * c - im[b] * s, xi = re[b] * s + im[b] * c; re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi; } }
}
function fbank(pcm) {
  const T = Math.floor((pcm.length + HOP / 2) / HOP), out = new Float32Array(T * MEL), re = new Float64Array(N_FFT), im = new Float64Array(N_FFT), n = pcm.length;
  for (let t = 0; t < T; t++) {
    const s0 = t * HOP + HOP / 2 - WIN / 2; re.fill(0); im.fill(0); let mean = 0;
    for (let i = 0; i < WIN; i++) { let k = s0 + i; while (k < 0 || k >= n) k = k < 0 ? -k - 1 : 2 * n - 1 - k; re[i] = pcm[k]; mean += pcm[k]; }
    mean /= WIN; for (let i = 0; i < WIN; i++) re[i] -= mean;
    for (let i = WIN - 1; i > 0; i--) re[i] -= .97 * re[i - 1]; re[0] -= .97 * re[0];
    for (let i = 0; i < WIN; i++) re[i] *= window_[i];
    fft(re, im);
    for (let b = 0; b < MEL; b++) { const [f, w] = banks[b]; let e = 0; for (let i = 0; i < w.length; i++) e += w[i] * (re[f + i] ** 2 + im[f + i] ** 2); out[t * MEL + b] = Math.log(Math.max(e, 1.1920929e-7)); }
  }
  return { data: out, T };
}
class Recognizer {
  static async create(ort, bytes, tokensText, opt = {}) {
    const r = new Recognizer(); r.ort = ort; r.cache = new Map();
    const so = { executionProviders: opt.ep || ['wasm'], graphOptimizationLevel: 'all' };
    r.enc = await ort.InferenceSession.create(bytes.encoder, so); r.dec = await ort.InferenceSession.create(bytes.decoder, so); r.joi = await ort.InferenceSession.create(bytes.joiner, so);
    r.tok = []; for (const l of tokensText.split('\n')) { const i = l.lastIndexOf(' '); if (i > 0) r.tok[+l.slice(i + 1)] = l.slice(0, i); }
    return r;
  }
  async decoder(a, b) {
    const k = a * 4096 + b; let v = this.cache.get(k);
    if (!v) { v = (await this.dec.run({ y: new this.ort.Tensor('int64', BigInt64Array.from([BigInt(a), BigInt(b)]), [1, 2]) })).decoder_out; if (this.cache.size > 4000) this.cache.clear(); this.cache.set(k, v); }
    return v;
  }
  // pcm 16 kHz mono trong [-1, 1]; trả về [{w, a, b}] theo giây
  async words(pcm, t0 = 0) {
    const { ort } = this, { data, T } = fbank(pcm); if (T < 20) return [];
    const e = await this.enc.run({ x: new ort.Tensor('float32', data, [1, T, MEL]), x_lens: new ort.Tensor('int64', BigInt64Array.from([BigInt(T)]), [1]) });
    const E = e.encoder_out.data, D = e.encoder_out.dims[2], L = Number(e.encoder_out_lens.data[0]), out = []; let a = 0, b = 0, d = await this.decoder(0, 0);
    for (let t = 0; t < L; t++) for (let n = 0; n < 3; n++) {
      const l = (await this.joi.run({ encoder_out: new ort.Tensor('float32', E.slice(t * D, t * D + D), [1, D]), decoder_out: d })).logit.data;
      let m = 0; for (let i = 1; i < l.length; i++) if (l[i] > l[m]) m = i;
      if (m === 0 || m === 2) break;
      out.push([m, t0 + t * .04]); a = b; b = m; d = await this.decoder(a, b);
    }
    const w = [];
    for (const [m, t] of out) { const s = this.tok[m] || ''; if (s.startsWith('▁') || !w.length) w.push({ w: s.replace('▁', ''), a: t, b: t + .04 }); else { w[w.length - 1].w += s; w[w.length - 1].b = t + .04; } }
    return w.filter(x => x.w).map(x => ({ ...x, w: x.w.toLowerCase() }));
  }
}
if (typeof module === 'object') module.exports = { fbank, Recognizer }; else Object.assign(self, { fbank, Recognizer });
