// 舞蹈辨識：找出畫面裡的人，看姿勢和動作幅度，分出「在跳」和「坐著、躺著、聊天、玩」。全部在本機跑。
const G = 'https://storage.googleapis.com/mediapipe-models/';
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
let ready = null;
export function loadDanceModel() {
  return ready ||= (async () => {
    const { PoseLandmarker, ObjectDetector } = await import('./vendor/vision/vision_bundle.mjs');
    const base = new URL('./vendor/vision/', import.meta.url).href, fs = { wasmLoaderPath: base + 'vision_wasm_internal.js', wasmBinaryPath: base + 'vision_wasm_internal.wasm' };
    const make = async delegate => ({
      pose: await PoseLandmarker.createFromOptions(fs, { baseOptions: { modelAssetPath: G + 'pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task', delegate }, numPoses: 1, runningMode: 'IMAGE', minPoseDetectionConfidence: .3, minPosePresenceConfidence: .3 }),
      det: await ObjectDetector.createFromOptions(fs, { baseOptions: { modelAssetPath: G + 'object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite', delegate }, scoreThreshold: .2, categoryAllowlist: ['person'], maxResults: 6, runningMode: 'IMAGE' }),
    });
    return make('GPU').catch(() => make('CPU'));
  })().catch(e => { console.warn('dance model', e); ready = null; return null; });
}
const mk = n => { const c = document.createElement('canvas'); c.width = c.height = n; return [c, c.getContext('2d', { willReadFrequently: n < 200 })]; };
const cover = (a, b) => { const x = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)), y = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)); return x * y / Math.min(a.w * a.h, b.w * b.h); };

// 一支影片一個追蹤器：記住人在哪裡，不用每次都掃整個畫面
export function tracker(model) {
  const [tc, tx] = mk(320), [pc, px] = mk(256), [ac, ax] = mk(96); let last = null, n = 0;
  const detect = (cv, ox, oy, S, out) => {
    tx.drawImage(cv, ox, oy, S, S, 0, 0, 320, 320);
    for (const r of model.det.detect(tc).detections) {
      const b = r.boundingBox, k = S / 320, o = { x: ox + b.originX * k, y: oy + b.originY * k, w: b.width * k, h: b.height * k, s: r.categories[0].score }, j = out.findIndex(q => cover(q, o) > .55);
      if (j < 0) out.push(o); else if (o.s > out[j].s + .15 || o.s > .3 && o.w * o.h > out[j].w * out[j].h * 1.05) out[j] = o;
    }
  };
  return {
    people(cv) {
      const W = cv.width, H = cv.height, S = Math.min(W, H), out = [];
      if (last && n++ % 6) detect(cv, clamp(last.x - S / 2, 0, W - S), clamp(last.y - S / 2, 0, H - S), S, out);
      if (!out.length) for (const f of [0, .5, 1]) detect(cv, (W - S) * f, (H - S) * f, S, out);
      out.sort((a, b) => b.s - a.s).splice(4);
      last = out.length ? { x: out.reduce((a, p) => a + p.x + p.w / 2, 0) / out.length, y: out.reduce((a, p) => a + p.y + p.h / 2, 0) / out.length } : null;
      for (const b of out) {
        const z = Math.max(b.w, b.h) * 1.35, x0 = b.x + b.w / 2 - z / 2, y0 = b.y + b.h / 2 - z / 2;
        px.fillStyle = '#777'; px.fillRect(0, 0, 256, 256); px.drawImage(cv, x0, y0, z, z, 0, 0, 256, 256);
        const l = model.pose.detect(pc).landmarks[0]; b.l = l && l.map(p => ({ x: x0 + p.x * z, y: y0 + p.y * z, v: p.visibility }));
      }
      return out;
    },
    gray(cv, b) { ax.drawImage(cv, b.x, b.y, b.w, b.h, 0, 0, 96, 96); const d = ax.getImageData(0, 0, 96, 96).data, g = new Float32Array(9216); for (let i = 0; i < 9216; i++) g[i] = .3 * d[i * 4] + .59 * d[i * 4 + 1] + .11 * d[i * 4 + 2]; return g; },
  };
}
const diff = (a, b) => { let q = 0; for (let i = 0; i < a.length; i++) q += Math.min(60, Math.abs(a[i] - b[i])); return q / a.length; };
export const boxMotion = (g1, g2) => diff(g1, g2);

// 單一個人的姿勢：回傳種類和 0–1 分
export function posture(p) {
  if (!p.l) return { kind: '?', s: .15 };
  const l = p.l, mid = (a, b) => ({ x: (l[a].x + l[b].x) / 2, y: (l[a].y + l[b].y) / 2 }), sh = mid(11, 12), hip = mid(23, 24), ank = mid(27, 28), nose = l[0];
  const size = Math.max(p.h, p.w) * .32, floor = p.y + p.h, up = v => (floor - v) / size; // 離地高度，以身體大小為單位
  const torso = Math.hypot(sh.x - hip.x, sh.y - hip.y) / size, flat = p.h / p.w;
  const headLow = (nose.y - hip.y) / size, footUp = (hip.y - Math.min(l[27].y, l[28].y)) / size;
  const hand = Math.max(l[15].y, l[16].y), handDown = up(hand) < .4, hipUp = up(hip.y);
  if (headLow > .45 && (footUp > .15 || hipUp > 1.1) && flat > .55) return { kind: 'invert', s: 1 };
  if (footUp > .55 && hipUp > .6) return { kind: 'invert', s: .9 };
  if (up(sh.y) > 2 && (ank.y - hip.y) / size > .9) return { kind: 'stand', s: .5 };
  if (handDown && hipUp > .85 && nose.y > sh.y - .75 * size && (sh.y - hip.y) / size > -.65) return { kind: 'support', s: .85 };
  if (flat < .6 || Math.abs(sh.y - hip.y) < .35 * size && hipUp < .7) return { kind: 'lie', s: .12 };
  if (torso < .25) return { kind: '?', s: .2 };
  return { kind: 'sit', s: .08 };
}

// 一個瞬間的舞蹈分數：取跳得最明顯的人。m 是 0.27 秒內身體附近的畫面變化，bgm 是背景變化（手持晃動）
export function danceScore(ps, bgm, W) {
  let best = 0, movers = 0;
  for (const p of ps) {
    const mv = clamp((p.m - bgm * 1.2 - 5) / 22, 0, 1), k = posture(p).kind;
    let s = k === 'invert' ? .62 + .38 * mv : k === 'support' ? .4 + .5 * mv : k === 'stand' ? .1 + .7 * mv : k === 'lie' ? .05 + .25 * mv : .08 + .35 * mv;
    if (p.x < W * .012 || p.x + p.w > W * .988) s *= .6; // 只拍到半個人
    if (k === 'stand' && mv > .3) movers++;
    best = Math.max(best, s);
  }
  return clamp(best + Math.min(.12, Math.max(0, movers - 1) * .04), 0, 1); // 一群人一起跳再加一點
}
