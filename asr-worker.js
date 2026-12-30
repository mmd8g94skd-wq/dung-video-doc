importScripts('lib/ort.wasm.min.js', 'asr-core.js');
const REPO = 'https://huggingface.co/csukuangfj/sherpa-onnx-zipformer-vi-int8-2025-04-20/resolve/b2745a435379992ad3f299635468db0c34918e1e/';
const FILES = { encoder: ['encoder-epoch-12-avg-8.int8.onnx', 70876129], decoder: ['decoder-epoch-12-avg-8.onnx', 5165084], joiner: ['joiner-epoch-12-avg-8.int8.onnx', 1033417], tokens: ['tokens.txt', 25847] };
const ALL = Object.values(FILES).reduce((a, f) => a + f[1], 0);
let rec = null, base = '';
async function get(name, size, tick) {
  let cache = null; try { cache = await caches.open('asr-vi-1'); const hit = await cache.match(REPO + name); if (hit) { const b = new Uint8Array(await hit.arrayBuffer()); if (b.length === size) { tick(size); return b; } } } catch {}
  const r = await fetch((base || REPO) + name); if (!r.ok) throw new Error('model ' + r.status);
  const out = new Uint8Array(size), rd = r.body.getReader(); let n = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; out.set(value, n); n += value.length; tick(value.length); }
  if (n !== size) throw new Error('model size');
  try { await cache?.put(REPO + name, new Response(out)); } catch {}
  return out;
}
let q = Promise.resolve();
onmessage = e => { q = q.then(() => run(e.data)); };
async function run(m) {
  try {
    if (m.type === 'load') {
      base = m.base || '';
      if (!rec) {
        ort.env.wasm.numThreads = 1; ort.env.wasm.wasmPaths = { mjs: new URL('lib/ort-wasm-simd-threaded.mjs?v=4', location.href).href, wasm: new URL('lib/ort-wasm-simd-threaded.wasm', location.href).href };
        let n = 0; const tick = k => { n += k; postMessage({ id: m.id, type: 'load', p: n / ALL }); }, b = {};
        for (const k in FILES) b[k] = await get(...FILES[k], tick);
        rec = await Recognizer.create(ort, b, new TextDecoder().decode(b.tokens));
      }
      postMessage({ id: m.id, type: 'done' });
    } else if (m.type === 'words') postMessage({ id: m.id, type: 'done', words: await rec.words(m.pcm, m.t0) });
  } catch (x) { postMessage({ id: m.id, type: 'error', msg: String(x && x.message || x) }); }
}
