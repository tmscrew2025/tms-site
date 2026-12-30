// 剪輯引擎：分析毛片、抓音樂節拍、自動剪輯、輸出 MP4。全部在瀏覽器裡完成，影片不會上傳。
import * as MB from 'mediabunny';
import { loadDanceModel, tracker, boxMotion, danceScore } from './dance.js';

export const W = 1080, H = 1920, FPS = 30, MIN_LEN = 30, MAX_LEN = 40;
// 讓畫面喘口氣。不用 setTimeout：分頁切到背景時會被瀏覽器拖慢成一秒一次
const mc = new MessageChannel(), waits = []; mc.port1.onmessage = () => waits.shift()?.();
const tick = () => new Promise(r => { waits.push(r); mc.port2.postMessage(0); });
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
const newInput = blob => new MB.Input({ source: new MB.BlobSource(blob), formats: MB.ALL_FORMATS });

// ───────── 人聲辨識（YAMNet，在本機跑）─────────
const GROUPS = {
  laugh: /^(Laughter|Baby laughter|Giggle|Snicker|Belly laugh|Chuckle, chortle)$/,
  cheer: /^(Cheering|Applause|Clapping|Whoop|Yell|Shout|Children shouting|Crowd|Screaming)$/,
  speech: /^(Speech|Child speech, kid speaking|Conversation|Narration, monologue)$/,
};
let clsPromise = null;
export function loadVoiceModel() {
  return clsPromise ||= (async () => {
    const { AudioClassifier } = await import('./vendor/audio_bundle.mjs');
    const base = new URL('./vendor/', import.meta.url).href;
    return AudioClassifier.createFromOptions(
      { wasmLoaderPath: base + 'audio_wasm_internal.js', wasmBinaryPath: base + 'audio_wasm_internal.wasm' },
      { baseOptions: { modelAssetPath: base + 'yamnet.tflite' }, maxResults: 40, scoreThreshold: 0.03 });
  })().catch(e => { console.warn('voice model', e); clsPromise = null; return null; });
}

// ───────── 分析一支毛片 ─────────
export async function analyzeClip(clip, { step = 1, onProgress = () => {}, signal } = {}) {
  const input = newInput(clip.blob);
  const v = await input.getPrimaryVideoTrack();
  if (!v) throw new Error('這個檔案沒有畫面');
  if (!await v.canDecode()) throw new Error('這台電腦的瀏覽器解不開這種影片格式（多半是 iPhone 的 HEVC）。請改用 Mac 的 Safari，或有顯示卡的電腦用最新版 Chrome／Edge');
  clip.t0 = await v.getFirstTimestamp();
  clip.dur = await v.computeDuration() - clip.t0;
  clip.w = await v.getDisplayWidth(); clip.h = await v.getDisplayHeight();

  // 1) 只讀封包大小：畫面動得越多，每秒資料量越大。不用解碼，非常快
  const keys = [], act = new Float32Array(Math.ceil(clip.dur * 2) + 1);
  const ps = new MB.EncodedPacketSink(v); let n = 0;
  for await (const p of ps.packets(undefined, undefined, { metadataOnly: true })) {
    if (p.type === 'key') keys.push(p.timestamp);
    else act[clamp(Math.floor((p.timestamp - clip.t0) * 2), 0, act.length - 1)] += p.byteLength;
    if (++n % 3000 === 0) { await tick(); signal?.throwIfAborted(); }
  }
  // 2) 只解關鍵畫格：看清晰度、亮度、畫面變化，順便留縮圖
  let times = [], last = -9;
  for (const k of keys) if (k - last >= step * 0.9) { times.push(k); last = k; }
  if (times.length < clip.dur / 4) { times = []; for (let t = clip.t0; t < clip.t0 + clip.dur - .05; t += Math.max(step, 1)) times.push(t); }
  const tw = 144, th = Math.max(2, Math.round(tw * clip.h / clip.w / 2) * 2);
  const cv = Object.assign(document.createElement('canvas'), { width: tw, height: th });
  const cx = cv.getContext('2d', { willReadFrequently: true });
  // 舞蹈辨識要看清楚人，所以用較大的畫面；每個取樣點再多看 0.27 秒後那一格，量動作幅度
  const dance = await loadDanceModel(), k0 = dance ? Math.min(1, 1080 / Math.min(clip.w, clip.h)) : tw / clip.w, GAP = .27;
  clip.danceModel = !!dance;
  const sink = new MB.CanvasSink(v, { width: dance ? Math.round(clip.w * k0 / 2) * 2 : tw, height: dance ? Math.round(clip.h * k0 / 2) * 2 : th, fit: 'fill', poolSize: 2 }), tr = dance && tracker(dance);
  clip.samples = []; let prev = null, i = 0, cur = null, n2 = 0;
  for await (const c of sink.canvasesAtTimestamps(dance ? times.flatMap(t => [t, t + GAP]) : times)) {
    signal?.throwIfAborted();
    if (dance && n2++ % 2) { // 第二格：只算動作
      if (c && cur) { const w = c.canvas.width; cur.s.dance = danceScore(cur.ps.map(p => ({ ...p, m: boxMotion(p.g, tr.gray(c.canvas, p)) })), boxMotion(cur.bg, tr.gray(c.canvas, cur.bgb)), w); }
      cur = null; if (n2 % 24 === 0) await tick(); continue;
    }
    if (c) {
      cx.drawImage(c.canvas, 0, 0);
      const d = cx.getImageData(0, 0, tw, th).data, g = new Float32Array(tw * th);
      let sum = 0; for (let k = 0, j = 0; j < g.length; k += 4, j++) sum += g[j] = .3 * d[k] + .59 * d[k + 1] + .11 * d[k + 2];
      let lap = 0; for (let y = 1; y < th - 1; y += 2) for (let x = 1; x < tw - 1; x++) { const q = y * tw + x; lap += Math.abs(4 * g[q] - g[q - 1] - g[q + 1] - g[q - tw] - g[q + tw]); }
      let diff = 0; if (prev) for (let j = 0; j < g.length; j += 3) diff += Math.abs(g[j] - prev[j]);
      clip.samples.push({ t: c.timestamp - clip.t0, bright: sum / g.length, sharp: lap / g.length, diff: diff / (g.length / 3), thumb: cv.toDataURL('image/jpeg', .6) });
      prev = g;
      if (dance) {
        const ps = tr.people(c.canvas), bgb = { x: 0, y: 0, w: c.canvas.width, h: c.canvas.height * .3 }; for (const p of ps) p.g = tr.gray(c.canvas, p);
        cur = { s: clip.samples[clip.samples.length - 1], ps, bgb, bg: tr.gray(c.canvas, bgb) }; cur.s.dance = 0; if (ps.length) cur.s.fy = Math.round(100 * clamp(ps.reduce((a, p) => a + p.y + p.h / 2, 0) / ps.length / c.canvas.height, 0, 1));
      }
    }
    i++; onProgress(.7 * i / times.length);
  }
  if (!clip.samples.length) throw new Error('讀不到畫面');
  if (clip.samples.length > 1) clip.samples[0].diff = clip.samples[1].diff;
  clip.act = act;

  // 3) 聲音：音量曲線＋找笑聲、歡呼、說話
  clip.rms = []; clip.voice = [];
  const a = await input.getPrimaryAudioTrack().catch(() => null);
  clip.hasAudio = !!(a && await a.canDecode());
  if (clip.hasAudio) {
    const model = await loadVoiceModel(), SR = 16000, CH = SR * 10;
    clip.voiceModel = !!model;
    const out = new Float32Array(Math.ceil((clip.dur + 1) * SR));
    let end = 0, done = 0;
    for await (const { buffer: b, timestamp } of new MB.AudioBufferSink(a).buffers()) {
      const o0 = Math.round((timestamp - clip.t0) * SR), r = b.sampleRate / SR, m = Math.floor(b.length / r);
      const ch = b.getChannelData(0);
      for (let j = 0; j < m; j++) {
        if (o0 + j < 0 || o0 + j >= out.length) continue;
        const s = Math.floor(j * r), e = Math.max(s + 1, Math.floor((j + 1) * r)); let q = 0;
        for (let k = s; k < e; k++) q += ch[k]; out[o0 + j] = q / (e - s); end = o0 + j;
      }
      if (++done % 200 === 0) { await tick(); signal?.throwIfAborted(); onProgress(.7 + .1 * end / out.length); }
    }
    for (let j = 0; j + 1600 <= out.length; j += 1600) { let q = 0; for (let k = 0; k < 1600; k++) q += out[j + k] ** 2; clip.rms.push(Math.sqrt(q / 1600)); }
    for (let o = 0; model && o < end; o += CH) {
      signal?.throwIfAborted();
      const part = out.slice(o, Math.min(o + CH, end)); if (part.length < SR / 2) break;
      try {
        model.classify(part, SR).forEach((r, k) => {
          const f = { t: o / SR + (r.timestampMs ?? k * 975) / 1000, laugh: 0, cheer: 0, speech: 0, music: 0 };
          for (const c of r.classifications[0].categories) {
            for (const g in GROUPS) if (GROUPS[g].test(c.categoryName)) f[g] = Math.max(f[g], c.score);
            if (c.categoryName === 'Music') f.music = c.score;
          }
          clip.voice.push(f);
        });
      } catch (e) { console.warn(e); }
      onProgress(.8 + .2 * o / end); await tick();
    }
  }
  input.dispose?.();
  onProgress(1);
  return clip;
}

// 同一次活動的毛片放在一起比較，分數才公平
// focus：dance 跳舞多、mix 平均、fun 玩樂多
export function rankClips(clips, focus = 'dance') {
  const pct = arr => { const s = [...arr].sort((a, b) => a - b); return v => { let lo = 0, hi = s.length; while (lo < hi) { const m = (lo + hi) >> 1; s[m] < v ? lo = m + 1 : hi = m; } return s.length > 1 ? lo / (s.length - 1) : .5; }; };
  const all = clips.flatMap(c => c.samples);
  const pd = pct(all.map(s => s.diff)), psh = pct(all.map(s => s.sharp));
  const rel = c => { const m = mean([...c.act].filter(x => x > 0)) || 1; return t => (c.act[clamp(Math.floor(t * 2), 0, c.act.length - 1)] || 0) / m; };
  const maxDiff = [...all.map(s => s.diff)].sort((a, b) => a - b)[Math.floor(all.length * .97)] || 1e9;
  for (const c of clips) {
    const ra = rel(c);
    for (const s of c.samples) {
      let q = .45 * pd(s.diff) + .25 * clamp(ra(s.t) / 2, 0, 1) + .3 * psh(s.sharp);
      const f = c.voice.find(f => f.t <= s.t + .5 && f.t + .98 > s.t) || { laugh: 0, cheer: 0, speech: 0 };
      if (s.dance != null && focus !== 'fun') { const d = .78 * s.dance + .12 * psh(s.sharp) + .1 * pd(s.diff) - .1 * Math.max(f.laugh, f.speech * .4); q = focus === 'dance' ? d : (d + q) / 2; }
      if (focus === 'fun') q += .3 * Math.max(f.laugh, f.cheer) - (s.dance != null ? .2 * s.dance : 0);
      if (s.bright < 28) q -= .6; else if (s.bright < 50) q -= .15; if (s.bright > 235) q -= .3;
      if (psh(s.sharp) < .08) q -= .25;                       // 糊掉
      if (s.diff > maxDiff && psh(s.sharp) < .3) q -= .3;     // 鏡頭亂甩
      if (c.dur > 6 && (s.t < .8 || s.t > c.dur - 1.2)) q -= .35; // 剛按下錄影、準備收手機
      s.score = clamp(q, 0, 1);
    }
  }
}
export function scoreWindow(c, a, d) {
  let s = c.samples.filter(x => x.t >= a - .4 && x.t <= a + d + .1);
  if (!s.length) s = [c.samples.reduce((p, q) => Math.abs(q.t - a) < Math.abs(p.t - a) ? q : p)];
  let v = mean(s.map(x => x.score)) * .75 + Math.min(...s.map(x => x.score)) * .25;
  v -= .05 * Math.min(2, Math.min(...s.map(x => Math.abs(x.t + .15 - a - d * .45)))); // 讓精彩瞬間落在片段中間
  return v + (c.fav ? .15 : 0);
}
export function candidates(clips, d, stepS = .5) {
  const out = [];
  for (const c of clips) for (let a = 0; a === 0 || a + d <= c.dur; a += stepS) { out.push({ clip: c.id, start: a, score: scoreWindow(c, a, Math.min(d, c.dur)) }); }
  return out.sort((x, y) => y.score - x.score);
}
export const VOICE_NAME = { laugh: '笑聲', cheer: '歡呼', speech: '說話' };
export function voiceMoments(clips) {
  const out = [];
  for (const c of clips) {
    const med = [...c.rms].sort((a, b) => a - b)[Math.floor(c.rms.length / 2)] || .001;
    const loud = t => { const s = c.rms.slice(Math.floor(t * 10), Math.floor(t * 10) + 10); return s.length ? Math.max(...s) / med : 0; };
    let fr = c.voice.map(f => {
      const l = clamp((loud(f.t) - 1) / 4, 0, 1);
      const sc = { laugh: f.laugh > .12 ? .55 + f.laugh * .6 : 0, cheer: f.cheer > .15 ? .4 + f.cheer * .5 : 0, speech: f.speech > .35 ? f.speech * .55 - f.music * .15 : 0 };
      const kind = Object.keys(sc).reduce((a, b) => sc[b] > sc[a] ? b : a);
      return { t: f.t, kind, s: sc[kind] ? sc[kind] + l * .25 : 0 };
    });
    if (!c.voice.length && c.hasAudio) { // 模型載不到時的備案：找突然變大聲的地方
      fr = []; for (let t = 0; t < c.dur; t++) { const l = loud(t); fr.push({ t, kind: 'cheer', s: l > 3 ? clamp(l / 10, .2, .6) : 0 }); }
    }
    for (let i = 0; i < fr.length; i++) {
      if (!fr[i].s) continue;
      let j = i; while (j + 1 < fr.length && fr[j + 1].s && fr[j + 1].t - fr[i].t < 3.2) j++;
      const run = fr.slice(i, j + 1), best = run.reduce((a, b) => b.s > a.s ? b : a);
      let a = Math.max(0, run[0].t - .25);
      // 從比較安靜的瞬間切進去，不要切在字中間
      let q = a, m = 9; for (let k = Math.max(0, Math.floor(a * 10) - 4); k <= Math.floor(a * 10) + 2 && k < c.rms.length; k++) if (c.rms[k] < m) { m = c.rms[k]; q = k / 10; }
      out.push({ clip: c.id, start: q, len: clamp(run[run.length - 1].t + 1 - q, 1.6, 4), kind: best.kind, score: best.s + Math.min(run.length, 3) * .04 });
      i = j;
    }
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 40);
}

// ───────── 音樂：節拍、重拍、最帶感的段落 ─────────
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let len = 2; len <= n; len <<= 1) {
    const h = len / 2, wr = Math.cos(-2 * Math.PI / len), wi = Math.sin(-2 * Math.PI / len);
    for (let i = 0; i < n; i += len) { let cr = 1, ci = 0; for (let k = 0; k < h; k++) { const a = i + k, b = a + h, xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr; re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi; const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t; } }
  }
}
export async function analyzeMusic(m) {
  const ac = new OfflineAudioContext(2, 1, 48000);
  m.buffer = await ac.decodeAudioData(await m.blob.arrayBuffer()).catch(() => { throw new Error('這首音樂讀不出來，請換成 MP3 或 M4A'); });
  m.dur = m.buffer.duration;
  const SR = 22050, N = 1024, HOP = 220, fps = SR / HOP;
  const oc = new OfflineAudioContext(1, Math.ceil(m.dur * SR), SR), s = oc.createBufferSource(); s.buffer = m.buffer; s.connect(oc.destination); s.start();
  const x = (await oc.startRendering()).getChannelData(0);
  const F = Math.max(1, Math.floor((x.length - N) / HOP)), win = Float32Array.from({ length: N }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / N));
  const edges = [...Array(31)].map((_, i) => Math.round(2 * Math.pow(230, i / 30)) + i), B = 30;
  let prev = new Float32Array(B); const on = new Float32Array(F), low = new Float32Array(F), en = new Float32Array(F);
  const re = new Float32Array(N), im = new Float32Array(N);
  for (let f = 0; f < F; f++) {
    for (let i = 0; i < N; i++) { re[i] = x[f * HOP + i] * win[i]; im[i] = 0; en[f] += re[i] ** 2; }
    fft(re, im); const cur = new Float32Array(B);
    for (let b = 0; b < B; b++) { let q = 0; for (let k = edges[b]; k < Math.min(edges[b + 1], N / 2); k++) q += re[k] ** 2 + im[k] ** 2; cur[b] = Math.log1p(q * 10); const d = Math.max(0, cur[b] - prev[b]); on[f] += d; if (b < 8) low[f] += d; }
    prev = cur; if (f % 1500 === 0) await tick();
  }
  on[0] = low[0] = 0;
  const norm = a => { const w = Math.round(fps * .5), o = new Float32Array(a.length); let sum = 0; for (let i = 0; i < a.length + w; i++) { if (i < a.length) sum += a[i]; if (i > 2 * w) sum -= a[i - 2 * w - 1]; const c = i - w; if (c >= 0 && c < a.length) o[c] = Math.max(0, a[c] - sum / (2 * w + 1)); } const sd = Math.sqrt(mean([...o].map(v => v * v))) || 1; return o.map(v => v / sd); };
  const O = norm(on), L = norm(low);
  // 速度：60–190 BPM，偏好舞蹈常見的 85–130
  const ac1 = lag => { let q = 0; const i0 = Math.floor(lag), w = lag - i0; for (let i = i0 + 1; i < F; i++) q += O[i] * (O[i - i0] * (1 - w) + O[i - i0 - 1] * w); return q / Math.max(1, F - i0); };
  let best = 0, per = fps * .55;
  for (let bpm = 60; bpm <= 190; bpm += .5) { const lag = 60 * fps / bpm, v = (ac1(lag) + .5 * ac1(lag * 2) + .25 * ac1(lag * 4)) * Math.exp(-.5 * (Math.log2(bpm / 106) / .55) ** 2); if (v > best) { best = v; per = lag; } }
  const C = new Float32Array(F), P = new Int32Array(F).fill(-1), sm = O.map((v, i) => (O[i - 1] || 0) * .5 + v + (O[i + 1] || 0) * .5);
  for (let i = 0; i < F; i++) {
    let bs = 0, bp = -1; const a = Math.max(0, Math.round(i - per * 1.6)), b = Math.round(i - per * .6);
    for (let j = a; j <= b; j++) { const v = C[j] - 12 * Math.log((i - j) / per) ** 2 * 8; if (v > bs) { bs = v; bp = j; } }
    C[i] = sm[i] + bs; P[i] = bp;
  }
  let e = F - 1; for (let i = Math.max(0, Math.floor(F - per * 1.2)); i < F; i++) if (C[i] > C[e]) e = i;
  let bt = []; for (let i = e; i >= 0; i = P[i]) bt.push(i); bt.reverse();
  let p0 = bt.length > 4 ? (bt[bt.length - 1] - bt[0]) / (bt.length - 1) : per;
  if (bt.length < 4) { bt = []; for (let i = 0; i < F; i += per) bt.push(i); p0 = per; }
  const toS = f => (f * HOP + N / 2) / SR;
  // 哪一拍是「1」
  const ph = [0, 1, 2, 3].map(k => { let q = 0, n = 0; for (let i = k; i < bt.length; i += 4) { q += L[Math.round(bt[i])] + .4 * O[Math.round(bt[i])]; n++; } return q / Math.max(1, n); });
  const k0 = ph.indexOf(Math.max(...ph));
  m.beats = bt.map(toS); m.period = p0 * HOP / SR; m.bpm = Math.round(60 / m.period); m.down = k0;
  while (m.beats[0] - m.period > -.02) { m.beats.unshift(Math.max(0, m.beats[0] - m.period)); m.down = (m.down + 1) % 4; }
  const pk = 900; m.peaks = new Float32Array(pk); for (let i = 0; i < pk; i++) { let q = 0; const a = Math.floor(i * x.length / pk), b = Math.floor((i + 1) * x.length / pk); for (let k = a; k < b; k += 7) q = Math.max(q, Math.abs(x[k])); m.peaks[i] = q; }
  let r = 0; for (let i = 0; i < x.length; i += 5) r += x[i] ** 2; m.gain = clamp(.16 / (Math.sqrt(r / (x.length / 5)) || .16), .3, 3);
  // 段落能量，挑「副歌」：後面大聲、前面比較小聲的重拍
  const eAt = (a, b) => { const i = clamp(Math.floor(a * fps), 0, F - 1), j = clamp(Math.floor(b * fps), i + 1, F); let q = 0; for (let k = i; k < j; k++) q += Math.sqrt(en[k]); return q / (j - i); };
  m.bestStart = len => { let bi = m.down, bv = -1; const mx = eAt(0, m.dur) || 1; for (let i = m.down; i < m.beats.length; i += 4) { const t = m.beats[i]; if (t + len > m.dur - .5 && i > m.down) break; const v = eAt(t, t + len) / mx + .35 * clamp(eAt(t, t + 4 * m.period) / (eAt(t - 8 * m.period, t) || 1) - 1, 0, 1); if (v > bv) { bv = v; bi = i; } } return bi; };
  return m;
}
export const NO_MUSIC = { id: '', name: '不放音樂', none: true, bpm: 120, period: .5, beats: [0], down: 0, dur: 1e9, gain: 0, bestStart: () => 0 };
// 第 i 拍的秒數，超過音樂長度就照同樣速度往下推
export const beatAt = (m, i) => i < m.beats.length ? m.beats[i] : m.beats[m.beats.length - 1] + (i - m.beats.length + 1) * m.period;

// ───────── 自動剪輯 ─────────
export function layout(p, m) { // 每段在成品裡的起點、長度
  let b = p.beat0; const t0 = beatAt(m, b);
  for (const s of p.segs) { s.t = beatAt(m, b) - t0; b += s.beats; s.d = beatAt(m, b) - t0 - s.t; }
  p.total = beatAt(m, b) - t0; return p;
}
const PACE = { fast: 1.15, mid: 1.9, slow: 3 };
export function cutPlan(m, target, pace) {
  const P = m.period, bars = clamp(Math.round(target / (4 * P)), Math.ceil(MIN_LEN / (4 * P)), Math.max(1, Math.floor(MAX_LEN / (4 * P))));
  let base = 1; for (const b of [1, 2, 4, 8]) if (Math.abs(Math.log(b * P / PACE[pace])) < Math.abs(Math.log(base * P / PACE[pace]))) base = b;
  const out = []; let left = bars * 4, k = 0;
  while (left > 0) {
    // 每四組換一次節奏：前三組固定，第四組切快一點，像八拍的收尾
    const grp = base > 1 && k % 4 === 3 && base / 2 * P > .5 ? [base / 2, base / 2] : [base];
    for (const g of grp) if (left > 0) { const n = Math.min(g, left); out.push(n); left -= n; } k++;
  }
  return out;
}
let uid = 1; export const newId = () => 's' + uid++;
export function clampSeg(s, clips) { const c = clips.find(c => c.id === s.clip); if (c) s.start = clamp(s.start, 0, Math.max(0, c.dur - (s.d || 0) - .05)); return s; }
const overlap = (a, ad, b, bd) => a < b + bd && b < a + ad;

export function autoEdit(clips, m, { target = 35, pace = 'mid', voices = 1, focus = 'dance', keep = [], shuffle = false, order = 'time' } = {}) {
  const plan = cutPlan(m, target, pace), p = { segs: [], beat0: 0 };
  p.beat0 = m.bestStart(plan.reduce((a, b) => a + b, 0) * m.period);
  const J = shuffle ? .16 : .015, segs = plan.map(b => ({ id: newId(), beats: b, cx: .5, kind: 'cut' }));
  const used = [];
  const take = (s, c) => { Object.assign(s, c); used.push({ clip: s.clip, start: s.start, d: s.beats * m.period }); };
  // 有趣的人聲：放在開頭之後，給足時間把話講完
  let vs = [];
  if (voices) {
    const pool = voiceMoments(clips).map(v => ({ ...v, r: v.score + Math.random() * J + (focus === 'dance' ? .6 * scoreWindow(clips.find(c => c.id === v.clip), v.start, v.len) : 0) })).sort((a, b) => b.r - a.r);
    for (const v of pool) { if (vs.length >= voices) break; if (vs.some(q => q.clip === v.clip && Math.abs(q.start - v.start) < 8)) continue; vs.push(v); }
    const slots = vs.map((_, i) => Math.round(segs.length * (i + 1) / (vs.length + 1)));
    vs.forEach((v, i) => {
      const k = clamp(slots[i], 1, segs.length - 1), s = segs[k]; if (!s || s.kind === 'voice') return;
      const need = Math.max(2, Math.ceil(v.len / m.period - .15));
      for (let n; s.beats < need && (n = segs[k + 1]) && n.kind !== 'voice' && segs.length > 4;) {
        const t = Math.min(need - s.beats, n.beats); s.beats += t; n.beats -= t;
        if (n.beats * m.period < .7) { s.beats += n.beats; segs.splice(k + 1, 1); } // 剩太短就併進來
      }
      take(s, { clip: v.clip, start: v.start, kind: 'voice', tag: v.kind });
    });
  }
  const cache = {}, count = {};
  used.forEach(u => count[u.clip] = (count[u.clip] || 0) + 1);
  const total = clips.reduce((a, c) => a + c.dur, 0);
  for (const s of [...segs].filter(s => s.kind !== 'voice').sort((a, b) => b.beats - a.beats)) {
    const d = s.beats * m.period, list = cache[s.beats] ||= candidates(clips, d);
    let bv = -9, bc = null;
    for (const c of list) {
      let v = c.score + Math.random() * J, bad = false;
      const cl = clips.find(q => q.id === c.clip), fair = Math.max(1, segs.length * cl.dur / total);
      v -= (focus === 'dance' ? .07 : .16) * (count[c.clip] || 0) / Math.sqrt(fair);
      for (const u of used) if (u.clip === c.clip) { if (overlap(c.start, d, u.start - .3, u.d + .6)) { bad = true; break; } if (Math.abs(u.start - c.start) < 6) v -= .1; }
      if (bad) v -= 2; if (cl.dur < d) v -= 1;
      if (v > bv) { bv = v; bc = c; }
    }
    take(s, { clip: bc.clip, start: bc.start, score: bc.score }); count[bc.clip] = (count[bc.clip] || 0) + 1;
  }
  // 最亮眼的放第一段抓住目光，其餘照拍攝順序走
  const idx = Object.fromEntries(clips.map((c, i) => [c.id, i])), pos = s => idx[s.clip] * 1e5 + s.start;
  const cuts = segs.filter(s => s.kind !== 'voice').map(({ clip, start, score }) => ({ clip, start, score }));
  const hook = cuts.reduce((a, b) => b.score > a.score ? b : a, cuts[0]);
  const rest = cuts.filter(c => c !== hook); rest.sort(order === 'time' ? (a, b) => pos(a) - pos(b) : () => Math.random() - .5);
  if (order === 'time' && vs.length > 1) { const vv = segs.filter(s => s.kind === 'voice'), c = vv.map(({ clip, start, tag, beats }) => ({ clip, start, tag, beats })).sort((a, b) => pos(a) - pos(b)); vv.forEach((s, i) => Object.assign(s, c[i])); }
  const q = hook ? [hook, ...rest] : rest; let i = 0;
  for (const s of segs) if (s.kind !== 'voice') Object.assign(s, q[i++]);
  // 鎖定的段落原位放回
  for (const k of keep) { const j = clamp(k.i, 0, segs.length - 1); segs[j] = { ...k.seg }; }
  p.segs = segs; layout(p, m); p.segs.forEach(s => clampSeg(s, clips)); return p;
}
// 換音樂：畫面不變，重新貼齊新的節拍
export function refit(p, clips, oldM, m, target) {
  // 每段都用偶數拍，切換點才會落在好聽的位置
  const segs = p.segs.map(s => ({ ...s })), want = segs.map(s => s.beats * oldM.period / m.period), plan = want.map(w => Math.max(2, Math.round(w / 2) * 2));
  const bars = clamp(Math.round(target / (4 * m.period)), Math.ceil(MIN_LEN / (4 * m.period)), Math.floor(MAX_LEN / (4 * m.period))) * 4;
  let sum = plan.reduce((a, b) => a + b, 0);
  for (let g = 0; sum !== bars && g < 999; g++) {
    const up = sum < bars, err = i => (plan[i] - want[i]) / (segs[i].kind === 'voice' ? 2 : 1); let k = -1;
    for (let i = 0; i < plan.length; i++) if ((up || plan[i] > 2) && (k < 0 || (up ? err(i) < err(k) : err(i) > err(k)))) k = i;
    if (k < 0) { sum -= plan.pop(); segs.pop(); want.pop(); } else { plan[k] += up ? 2 : -2; sum += up ? 2 : -2; }
  }
  segs.forEach((s, i) => s.beats = plan[i]);
  const q = { segs, beat0: m.bestStart(bars * m.period) }; layout(q, m); q.segs.forEach(s => clampSeg(s, clips)); return q;
}

// ───────── 混音（預覽和輸出用同一套）─────────
const FADE = .05;
export function segGain(s, c, mix) {
  if (s.vol === 0) return 0;
  const base = s.vol ?? (s.kind === 'voice' ? 1 : mix.live);
  if (s.kind !== 'voice' && s.vol == null) return base;
  const r = c.rms.slice(Math.floor(s.start * 10), Math.ceil((s.start + s.d) * 10)); const pk = r.length ? Math.max(...r) : .1;
  return base * clamp(.2 / (pk || .2), .6, 4); // 人聲太小聲就拉大
}
export function scheduleMusicGain(param, p, m, mix, at, from) {
  const lv = mix.music * m.gain, duck = lv * .28, T = p.total, S = t => at + Math.max(0, t - from), ev = [[0, lv]];
  for (const s of p.segs) if (s.kind === 'voice' && s.vol !== 0) { ev.push([Math.max(0, s.t - .15), null], [s.t + .02, duck], [s.t + s.d - .12, null], [s.t + s.d + .15, lv]); }
  ev.push([T - 1.3, null], [T, 0]);
  // 逐點取包絡，避免相鄰人聲段互相覆蓋
  const env = t => { let g = lv; for (const s of p.segs) if (s.kind === 'voice' && s.vol !== 0) { const a = clamp((t - (s.t - .15)) / .17, 0, 1), b = clamp((s.t + s.d + .15 - t) / .27, 0, 1); g = Math.min(g, lv + (duck - lv) * Math.min(a, b)); } return g * clamp((T - t) / 1.3, 0, 1); };
  param.setValueAtTime(env(from), at);
  for (let t = Math.ceil(from * 20) / 20; t <= T; t += .05) if (t > from) param.linearRampToValueAtTime(env(t), S(t));
}
export function startMusic(ctx, dest, p, m, mix, at, from) {
  if (m.none || !m.buffer) return null;
  const s = ctx.createBufferSource(), g = ctx.createGain(), m0 = beatAt(m, p.beat0); s.buffer = m.buffer; s.loop = true; s.loopStart = m.beats[m.down] || 0; s.loopEnd = m.dur;
  scheduleMusicGain(g.gain, p, m, mix, at, from); s.connect(g).connect(dest); s.start(at, Math.min(m0 + from, m.dur - .01)); return s;
}
async function mixdown(p, clips, m, mix, SR = 48000) {
  const oc = new OfflineAudioContext(2, Math.ceil(p.total * SR), SR), lim = oc.createDynamicsCompressor();
  lim.threshold.value = -4; lim.knee.value = 3; lim.ratio.value = 16; lim.attack.value = .002; lim.release.value = .12; lim.connect(oc.destination);
  startMusic(oc, lim, p, m, mix, 0, 0);
  for (const s of p.segs) {
    const c = clips.find(c => c.id === s.clip), g = segGain(s, c, mix); if (!c.hasAudio || !g) continue;
    const input = newInput(c.blob), a = await input.getPrimaryAudioTrack(), gn = oc.createGain();
    gn.gain.setValueAtTime(0, s.t); gn.gain.linearRampToValueAtTime(g, s.t + FADE); gn.gain.setValueAtTime(g, Math.max(s.t + FADE, s.t + s.d - FADE)); gn.gain.linearRampToValueAtTime(0, s.t + s.d); gn.connect(lim);
    const a0 = c.t0 + s.start;
    for await (const { buffer, timestamp } of new MB.AudioBufferSink(a).buffers(a0, a0 + s.d)) {
      const n = oc.createBufferSource(); n.buffer = buffer; n.connect(gn); const w = s.t + timestamp - a0; w >= 0 ? n.start(w) : n.start(0, Math.min(-w, buffer.duration));
    }
    input.dispose?.();
  }
  const b = await oc.startRendering(), K = .8; // 柔性限幅，避免破音
  for (let c = 0; c < 2; c++) { const x = b.getChannelData(c); for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); if (a > K) x[i] = Math.sign(x[i]) * (K + .16 * Math.tanh((a - K) / .16)); } }
  return b;
}
// 選片時的小縮圖
export async function quickThumb(blob) {
  const input = newInput(blob);
  try { const v = await input.getPrimaryVideoTrack(), sec = await v.computeDuration({ metadataOnly: true }); if (!await v.canDecode()) return { sec };
    const c = await new MB.CanvasSink(v, { width: 180 }).getCanvas(await v.getFirstTimestamp()); const cv = document.createElement('canvas'); cv.width = c.canvas.width; cv.height = c.canvas.height; cv.getContext('2d').drawImage(c.canvas, 0, 0); return { sec, thumb: cv.toDataURL('image/jpeg', .7) };
  } finally { input.dispose?.(); }
}
export function cropRect(c, cx) {
  const ar = W / H; if (c.w / c.h > ar) { const w = c.h * ar; return { left: Math.round((c.w - w) * cx), top: 0, width: Math.round(w), height: c.h }; }
  const h = c.w / ar; return { left: 0, top: Math.round((c.h - h) * cx), width: c.w, height: Math.round(h) };
}

// ───────── 輸出 ─────────
export async function exportVideo(p, clips, m, mix, { onProgress = () => {}, signal } = {}) {
  if (!('VideoEncoder' in window)) throw new Error('這個瀏覽器不能輸出影片，請用電腦版 Chrome、Edge 或 Safari 最新版');
  const vc = await MB.getFirstEncodableVideoCodec(['avc'], { width: W, height: H });
  if (!vc) throw new Error('這台裝置不能輸出 MP4，請用電腦版 Chrome 或 Edge');
  if (!await MB.canEncodeAudio('aac')) (await import('./vendor/mediabunny-aac-encoder.min.mjs')).registerAacEncoder();
  const audio = await mixdown(p, clips, m, mix); signal?.throwIfAborted(); onProgress(.04);
  const out = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new MB.BufferTarget() });
  const cv = Object.assign(document.createElement('canvas'), { width: W, height: H }), cx = cv.getContext('2d', { alpha: false });
  const vs = new MB.CanvasSource(cv, { codec: vc, bitrate: 12e6, keyFrameInterval: 1 }), as = new MB.AudioBufferSource({ codec: 'aac', bitrate: 192e3 });
  out.addVideoTrack(vs, { frameRate: FPS }); out.addAudioTrack(as);
  await out.start();
  const audioDone = as.add(audio).then(() => as.close()); audioDone.catch(() => {});
  const N = Math.round(p.total * FPS); let f = 0;
  try {
    for (const s of p.segs) {
      const c = clips.find(c => c.id === s.clip), input = newInput(c.blob), tr = await input.getPrimaryVideoTrack(), ts = [];
      const last = s === p.segs[p.segs.length - 1], f0 = f;
      for (let k = f; last ? k < N : k / FPS < s.t + s.d - 1e-6; k++) ts.push(c.t0 + clamp(s.start + k / FPS - s.t, 0, c.dur - .04));
      const sink = new MB.CanvasSink(tr, { width: W, height: H, fit: 'fill', crop: cropRect(c, s.cx ?? .5), poolSize: 3 });
      for await (const r of sink.canvasesAtTimestamps(ts)) {
        signal?.throwIfAborted();
        if (r) cx.drawImage(r.canvas, 0, 0);
        await vs.add(f / FPS, 1 / FPS); f++;
        if (f % 5 === 0) onProgress(.04 + .95 * f / N);
      }
      if (f - f0 !== ts.length) throw new Error('「' + c.name + '」有一段畫面讀不到，請換掉這段再輸出');
      input.dispose?.();
    }
    vs.close(); await audioDone; await out.finalize();
  } catch (e) { await out.cancel().catch(() => {}); throw e; }
  onProgress(1);
  return new Blob([out.target.buffer], { type: 'video/mp4' });
}
