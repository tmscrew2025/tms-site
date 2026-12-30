import * as E from './engine.js';
import * as D from './drive.js';
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const el = (tag, props = {}, ...kids) => { const n = document.createElement(tag); for (const k in props) k in n && k !== 'style' ? n[k] = props[k] : n.setAttribute(k, props[k]); n.append(...kids.filter(k => k != null)); return n; };
const f1 = n => n.toFixed(1), clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const mmss = t => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
let toastT; const toast = (m, ms = 4200) => { $('#toast').textContent = m; $('#toast').classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => $('#toast').classList.remove('on'), ms); };
const guard = fn => async (...a) => { try { await fn(...a); } catch (e) { if (e.name !== 'AbortError') { console.error(e); toast(e.message || '發生錯誤，請再試一次', 7000); } } };

const opt = { target: 35, pace: 'mid', voices: 1, focus: 'dance' };
const raw = [], songs = [];             // 選單上的項目
let song = null, clips = [], music = E.NO_MUSIC, P = null, sel = null, tab = 'swap';
const mix = { music: .85, live: .1 };
const clipOf = s => clips.find(c => c.id === s.clip);
const natural = (a, b) => a.name.localeCompare(b.name, 'zh-Hant', { numeric: true });

// ───────── 選素材 ─────────
function drawRaw() {
  const box = $('#rawList'); box.replaceChildren();
  if (!raw.length) box.append(el('p', { className: 'empty', textContent: '這裡還沒有影片。' }));
  for (const r of raw) {
    const th = r.clip?.samples?.[0]?.thumb || r.thumb, sec = r.clip?.dur || r.sec;
    box.append(el('div', { className: 'cw' }, el('button', { className: 'clip' + (r.on ? ' on' : ''), title: r.name, ariaPressed: String(r.on), onclick: () => { r.on = !r.on; drawRaw(); } },
      th ? el('img', { src: th, alt: '', referrerPolicy: 'no-referrer', onerror() { this.remove(); } }) : null,
      el('i', { textContent: '✓' }), el('span', { textContent: r.name + (sec ? '　' + mmss(sec) : '') })),
      r.on ? el('button', { className: 'fav' + (r.fav ? ' on' : ''), textContent: r.fav ? '★ 多用這支' : '☆ 多用', ariaPressed: String(!!r.fav), onclick: () => { r.fav = !r.fav; drawRaw(); } }) : null));
  }
  const on = raw.filter(r => r.on), s = on.reduce((a, r) => a + (r.clip?.dur || r.sec || 0), 0), mb = on.reduce((a, r) => a + (r.size || 0), 0) / 1e6;
  $('#rawCount').textContent = raw.length ? `已選 ${on.length} 支` + (s ? `，共 ${mmss(s)}` : '') + (mb ? `，${mb > 1000 ? f1(mb / 1000) + ' GB' : Math.round(mb) + ' MB'}` : '') : '';
  $('#auto').disabled = !on.length;
}
const aud = new Audio(); let pvId = null;
aud.onended = () => { pvId = null; drawSongs(); };
async function songBlob(m) { if (!m.blob) { m.blob = await D.download(m.file, () => {}); } return m.blob; }
const preview = guard(async m => {
  if (pvId === m.id) { aud.pause(); pvId = null; return drawSongs(); }
  pvId = m.id; drawSongs(); player.stop();
  aud.src = m.url ||= URL.createObjectURL(await songBlob(m)); if (pvId === m.id) await aud.play();
});
function songRows(cur, choose) {
  return [{ id: '', name: '不放音樂' }, ...songs].map(m => el('div', { className: 'song' + ((cur?.id || '') === m.id ? ' on' : '') },
    m.id ? el('button', { className: 'pv', ariaLabel: '試聽 ' + m.name, textContent: pvId === m.id ? '❚❚' : '▶', onclick: () => preview(m) }) : null,
    el('button', { className: 'nm', textContent: m.name.replace(/\.\w{2,4}$/, ''), onclick: () => choose(m.id ? m : null) }),
    m.bpm ? el('small', { textContent: m.bpm + ' BPM' }) : null));
}
function drawSongs() {
  $('#musList').replaceChildren(...songs.length ? songRows(song, m => { song = m; drawSongs(); }) : [el('p', { className: 'empty', textContent: '選一首音樂，畫面會跟著節拍切換。不選也能剪。' })]);
  if (P && tab === 'music') panel();
}
const addFiles = (list, arr, kind) => {
  for (const f of list) { const id = 'f' + f.name + f.size + f.lastModified; if (!arr.some(x => x.id === id)) arr.push({ id, name: f.name, size: f.size, blob: f, on: true }); }
  arr.sort(natural); if (kind === 'music') { song ||= songs[0]; drawSongs(); } else { drawRaw(); localThumbs(); }
};
let thumbing = false;
async function localThumbs() { if (thumbing) return; thumbing = true; for (let r; (r = raw.find(x => x.blob && !x.clip && !x.tried && !x.thumb));) { r.tried = true; try { Object.assign(r, await E.quickThumb(r.blob)); } catch {} drawRaw(); } thumbing = false; }
$('#rawFile').onchange = e => { addFiles(e.target.files, raw); e.target.value = ''; };
$('#musFile').onchange = e => { addFiles(e.target.files, songs, 'music'); e.target.value = ''; };
document.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); });
document.addEventListener('drop', e => { if (!e.dataTransfer.files.length) return; e.preventDefault(); const a = [...e.dataTransfer.files]; addFiles(a.filter(f => /^video|\.(mov|mp4|m4v)$/i.test(f.type + f.name)), raw); addFiles(a.filter(f => /^audio/.test(f.type)), songs, 'music'); });

const openDrive = guard(async (kind, id, trail = []) => {
  const st = D.getSettings();
  if (!st.clientId || !D.folderSet(kind === 'raw' ? st.rawFolder : st.musicFolder)) { openSettings(); return; }
  if (!D.signedIn()) await D.signIn();
  const box = $(kind === 'raw' ? '#rawPath' : '#musPath'); box.textContent = '讀取中…';
  let r; try {
    id ||= await D.resolveFolder(kind === 'raw' ? st.rawFolder : st.musicFolder); r = await D.listFolder(id);
    if (kind === 'raw') { const mus = await D.resolveFolder(st.musicFolder).catch(() => ''); r.folders = r.folders.filter(f => f.id !== mus); } // 音樂資料夾不用出現在毛片這邊
  } catch (e) { box.textContent = ''; throw e; }
  box.replaceChildren(...(trail.length ? [el('button', { textContent: '← 上一層', onclick: () => { const t = trail.slice(0, -1); openDrive(kind, trail[trail.length - 1], t); } })] : []),
    ...r.folders.map(f => el('button', { textContent: '📁 ' + f.name, onclick: () => openDrive(kind, f.id, [...trail, id]) })));
  if (kind === 'raw') {
    const old = raw.filter(x => x.blob && !x.file); raw.length = 0; raw.push(...old);
    for (const f of r.videos) raw.push(known.get(f.id) || { id: f.id, name: f.name, size: +f.size || 0, file: f, on: true, thumb: f.thumbnailLink, sec: (+f.videoMediaMetadata?.durationMillis || 0) / 1000 });
    drawRaw(); if (!r.videos.length && !r.folders.length) toast('這個資料夾裡還沒有影片');
  } else {
    for (const f of r.audios) if (!songs.some(s => s.id === f.id)) songs.push({ id: f.id, name: f.name, file: f });
    songs.sort(natural); song ||= songs[0]; drawSongs(); if (!r.audios.length && !r.folders.length) toast('這個資料夾裡沒有音樂');
  }
});
const known = new Map();
$$('[data-drive]').forEach(b => b.onclick = () => openDrive(b.dataset.drive));
for (const [id, k, num] of [['#optLen', 'target', 1], ['#optPace', 'pace'], ['#optVoice', 'voices', 1], ['#optFocus', 'focus']]) $(id).onclick = e => { const b = e.target.closest('button'); if (!b) return; $$(id + ' button').forEach(x => x.classList.toggle('on', x === b)); opt[k] = num ? +b.dataset.v : b.dataset.v; };

// ───────── 進度視窗 ─────────
let ctrl = null;
async function busy(title, fn) {
  ctrl = new AbortController(); $('#busyT').textContent = title; $('#busyP').value = 0; $('#busyS').textContent = ''; $('#busy').showModal();
  let lock; try { lock = await navigator.wakeLock?.request('screen'); } catch {}
  try { return await fn((p, s) => { $('#busyP').value = p; if (s) $('#busyS').textContent = s; }, ctrl.signal); } finally { $('#busy').close(); lock?.release(); }
}
$('#busyX').onclick = () => ctrl?.abort(new DOMException('cancel', 'AbortError')); $('#busy').oncancel = e => { e.preventDefault(); ctrl?.abort(new DOMException('cancel', 'AbortError')); };

async function prepMusic(m) {
  if (!m) return E.NO_MUSIC;
  if (!m.beats) { await songBlob(m); await E.analyzeMusic(m); drawSongs(); }
  return m;
}
$('#auto').onclick = guard(async () => {
  const items = raw.filter(r => r.on); aud.pause(); pvId = null; player.init();
  if (P && !await ask('重新剪一版？', '目前修改過的片段會被新的版本取代。')) return;
  const bad = [];
  await busy('正在剪精華', async (prog, signal) => {
    prog(0, '分析音樂節拍…'); const m = await prepMusic(song);
    const total = items.reduce((a, r) => a + (r.size || 1), 0), dl = new Map(), an = new Map(); let nowName = '';
    const show = () => { let a = 0, b = 0; for (const r of items) { a += (dl.get(r) || 0) * (r.size || 1); b += (an.get(r) || 0) * (r.size || 1); } const left = items.filter(r => !r.clip && !bad.some(x => x.r === r)).length; prog(.5 * a / total + .5 * b / total, (left ? `還剩 ${left} 支` : '挑選片段中') + (nowName ? `，正在看「${nowName}」` : '')); };
    const step = clamp(items.reduce((a, r) => a + (r.sec || 60), 0) / 1500, 1, 3);
    // 同時下載 3 支，下載好就排隊分析
    let chain = Promise.resolve(), qi = 0;
    const work = async () => {
      while (qi < items.length) {
        const r = items[qi++]; signal.throwIfAborted();
        if (r.clip) { dl.set(r, 1); an.set(r, 1); show(); continue; }
        try { if (!r.blob) r.blob = await D.download(r.file, (g, t) => { dl.set(r, t ? g / t : 0); show(); }, signal); }
        catch (e) { if (e.name === 'AbortError' || e.auth) throw e; bad.push({ r, e }); dl.set(r, 1); an.set(r, 1); continue; }
        dl.set(r, 1); show();
        chain = chain.then(async () => {
          signal.throwIfAborted(); nowName = r.name; const c = { id: r.id, name: r.name, blob: r.blob };
          try { await E.analyzeClip(c, { step, signal, onProgress: p => { an.set(r, p); show(); } }); c.url = URL.createObjectURL(r.blob); r.clip = c; known.set(r.id, r); }
          catch (e) { if (e.name === 'AbortError') throw e; console.error(e); bad.push({ r, e }); an.set(r, 1); }
        }); chain.catch(() => {});
      }
    };
    await Promise.all([work(), work(), work()]); await chain;
    const cs = items.map(r => r.clip).filter(Boolean);
    if (!cs.length) throw new Error(bad[0]?.e.message || '沒有可以用的影片');
    if (cs.reduce((a, c) => a + c.dur, 0) < 8) throw new Error('毛片加起來太短，請多選幾支');
    for (const r of items) if (r.clip) r.clip.fav = !!r.fav;
    clips = cs; music = m; E.rankClips(clips, opt.focus);
    hist = []; fut = []; P = E.autoEdit(clips, music, opt); sel = P.segs[0].id;
  });
  drawRaw(); $('#goEdit').disabled = false; view('edit'); draw(); player.seek(0);
  if (!bad.length && clips.some(c => !c.danceModel)) toast('舞蹈辨識沒有載入成功，這次只用畫面動態挑選。請確認網路後重新整理再試。', 9000);
  if (bad.length) toast(`有 ${bad.length} 支影片沒用到：${bad[0].r.name}，${bad[0].e.message}`, 9000);
});
function ask(t, s) { return new Promise(ok => { const d = el('dialog', {}, el('h3', { textContent: t }), el('p', { textContent: s }), el('div', { className: 'row' }, el('button', { className: 'btn hot', textContent: '好', onclick: () => { d.close('y'); } }), el('button', { className: 'btn alt', textContent: '先不要', onclick: () => d.close() }))); d.onclose = () => { d.remove(); ok(d.returnValue === 'y'); }; document.body.append(d); d.showModal(); }); }

function view(v) { $('#pick').hidden = $('#go').hidden = v !== 'pick'; $('#edit').hidden = v !== 'edit'; $('#goPick').classList.toggle('on', v === 'pick'); $('#goEdit').classList.toggle('on', v === 'edit'); if (v === 'pick') player.stop(); else { aud.pause(); pvId = null; } window.scrollTo(0, 0); }
$('#goPick').onclick = () => view('pick'); $('#goEdit').onclick = () => { view('edit'); draw(); };

// ───────── 播放器：兩個 video 輪流，下一段先備好 ─────────
const player = {
  ctx: null, v: $$('#phone video').map(e => ({ e, clip: null, seg: null, g: null })), cur: 0, pos: 0, playing: false, t0: 0, ms: null, solo: null,
  init() {
    if (this.ctx) return this.ctx.resume();
    this.ctx = new AudioContext({ sampleRate: 48000 }); const lim = this.ctx.createDynamicsCompressor(); lim.threshold.value = -4; lim.ratio.value = 16; lim.connect(this.ctx.destination); this.out = lim;
    for (const p of this.v) { p.g = this.ctx.createGain(); p.g.gain.value = 0; this.ctx.createMediaElementSource(p.e).connect(p.g).connect(lim); }
  },
  at(t) { const i = P.segs.findIndex(s => t < s.t + s.d - 1e-4); return i < 0 ? P.segs.length - 1 : i; },
  prep(p, s, off = 0) {
    const c = clipOf(s), want = s.start + off;
    p.seg = s.id; p.e.style.objectPosition = c.w / c.h > 9 / 16 ? `${(s.cx ?? .5) * 100}% 50%` : `50% ${(s.cx ?? .5) * 100}%`;
    if (p.clip !== c.id) { p.clip = c.id; p.e.src = c.url; p.e.onloadedmetadata = () => { if (Math.abs(p.e.currentTime - p.want) > .02) p.e.currentTime = p.want; }; }
    p.want = want; if (Math.abs(p.e.currentTime - want) > .02) p.e.currentTime = want;
  },
  show(i) { this.cur = i; this.v.forEach((p, k) => p.e.classList.toggle('on', k === i)); },
  seek(t) {
    if (!P) return; const was = this.playing; this.stop(true); this.pos = clamp(t, 0, P.total - .01);
    const s = P.segs[this.at(this.pos)]; let k = this.v.findIndex(p => p.clip === s.clip); if (k < 0) k = this.cur; this.prep(this.v[k], s, this.pos - s.t); this.show(k); $('#phone').style.backgroundImage = `url(${thumb(clipOf(s), s.start)})`; this.ui(); if (was) this.play();
  },
  async play() {
    if (!P) return; this.init(); aud.pause(); this.solo = null; if (this.pos > P.total - .1) this.pos = 0;
    await this.ctx.resume(); this.playing = true; const at = this.ctx.currentTime + .15; this.t0 = at - this.pos; this.idx = -1;
    this.ms = E.startMusic(this.ctx, this.out, P, music, mix, at, this.pos); this.ui(); cancelAnimationFrame(this.raf); this.loop();
  },
  stop(q) { this.playing = false; this.solo = null; try { this.ms?.stop(); } catch {} this.ms = null; this.v.forEach(p => { p.e.pause(); if (p.g) { p.g.gain.cancelScheduledValues(0); p.g.gain.value = 0; } }); cancelAnimationFrame(this.raf); if (!q) this.ui(); },
  loop() {
    if (!this.playing) return; const t = this.ctx.currentTime - this.t0;
    if (t >= P.total) { this.stop(true); this.pos = 0; this.seek(0); return; }
    this.pos = Math.max(this.pos, t); const i = this.at(Math.max(0, t)), s = P.segs[i], off = Math.max(0, t - s.t);
    if (i !== this.idx) {
      this.idx = i; let k = this.v.findIndex(p => p.seg === s.id && p.clip === s.clip); if (k < 0) k = 1 - this.cur;
      const p = this.v[k], o = this.v[1 - k]; if (p.seg !== s.id || Math.abs(p.e.currentTime - s.start - off) > .12) this.prep(p, s, off);
      p.e.play().catch(() => {}); this.show(k); const now = this.ctx.currentTime, c = clipOf(s);
      p.g.gain.setTargetAtTime(c.hasAudio ? E.segGain(s, c, mix) : 0, now, .02); o.g.gain.setTargetAtTime(0, now, .012); o.e.pause();
      const n = P.segs[i + 1]; if (n) this.prep(o, n); mark(s.id);
    } else { const p = this.v[this.cur], dr = p.e.currentTime - s.start - off; if (Math.abs(dr) > .25 && !p.e.seeking && p.e.readyState > 2) p.e.currentTime = s.start + off; }
    this.ui(); this.raf = requestAnimationFrame(() => this.loop());
  },
  // 單獨試看一段原始畫面
  audition(clip, start, len) {
    this.init(); this.stop(true); const p = this.v[this.cur], tag = this.solo = {}; this.prep(p, { id: 'solo', clip, start, cx: .5 }); p.g.gain.value = 1; p.e.play().catch(() => {});
    const end = () => { if (this.solo !== tag) return; if (p.e.currentTime >= start + len) { this.stop(true); this.seek(this.pos); } else requestAnimationFrame(end); }; end();
  },
  ui() { if (!P) return; $('#phone').classList.toggle('playing', this.playing); $('#play').textContent = this.playing ? '暫停' : '播放'; $('#clock').textContent = `${f1(this.pos)} / ${f1(P.total)} 秒`; $('#head').style.left = 100 * this.pos / P.total + '%'; }
};
$('#play').onclick = $('#playBig').onclick = guard(() => player.playing ? player.stop() : player.play());

// ───────── 修改與復原 ─────────
let hist = [], fut = [];
const snap = () => JSON.stringify({ segs: P.segs, beat0: P.beat0, m: music.id, sel }), restore = j => { const o = JSON.parse(j); music = songs.find(s => s.id === o.m && s.beats) || E.NO_MUSIC; song = music.none ? null : music; P = E.layout({ segs: o.segs, beat0: o.beat0 }, music); sel = o.sel; };
let lastKey = null, lastT = 0;
function change(fn, { key = null, at } = {}) { // key 相同的連續拖拉只算一步
  const before = snap(); fn();
  if (!(key && key === lastKey && Date.now() - lastT < 1200)) { hist.push(before); if (hist.length > 80) hist.shift(); } lastKey = key; lastT = Date.now(); fut = [];
  E.layout(P, music); P.segs.forEach(s => E.clampSeg(s, clips)); if (!P.segs.some(s => s.id === sel)) sel = P.segs[0].id;
  const s = P.segs.find(s => s.id === sel); draw(key); player.seek(at ?? s.t + .01);
}
const jump = (from, to) => () => { if (!from().length) return; to().push(snap()); restore(from().pop()); lastKey = null; draw(); player.seek(Math.min(player.pos, P.total)); };
$('#undo').onclick = jump(() => hist, () => fut); $('#redo').onclick = jump(() => fut, () => hist);
$('#again').onclick = () => { const keep = P.segs.map((seg, i) => ({ seg, i })).filter(k => k.seg.lock); change(() => { const b0 = P.beat0; P = E.autoEdit(clips, music, { ...opt, keep, shuffle: true }); if (movedStart) P.beat0 = b0; sel = P.segs[0].id; }, { at: 0 }); toast(keep.length ? `換好了，鎖定的 ${keep.length} 段沒有動` : '換好了一版，不喜歡可以按復原'); };
let movedStart = false;
const sampleAt = (c, t) => c.samples.reduce((a, b) => Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a), thumb = (c, t) => sampleAt(c, t).thumb;
const focusY = (c, t) => `50% ${Math.min(100, (sampleAt(c, t).fy ?? 50) * 1.15)}%`; // 縮圖對準人，不要照到天花板
const mark = id => $$('.sg').forEach(n => n.classList.toggle('sel', n.dataset.id === (player.playing ? id : sel)));

function draw(key) {
  $('#undo').disabled = !hist.length; $('#redo').disabled = !fut.length;
  const ok = P.total >= 29.95 && P.total <= 40.05; $('#total').classList.toggle('bad', !ok); $('#total').textContent = `${P.segs.length} 段，共 ${f1(P.total)} 秒` + (ok ? '' : P.total < 30 ? '（不到 30 秒）' : '（超過 40 秒）');
  $('#segs').replaceChildren(...P.segs.map((s, i) => {
    const c = clipOf(s), n = el('button', { className: 'sg' + (s.kind === 'voice' ? ' voice' : '') + (s.lock ? ' lock' : '') + (s.id === sel ? ' sel' : ''), draggable: true, title: `第 ${i + 1} 段，${f1(s.d)} 秒，${c.name}`, ariaLabel: `第 ${i + 1} 段` });
    n.dataset.id = s.id; n.style.width = 100 * s.d / P.total + '%'; n.style.backgroundImage = `url(${thumb(c, s.start + s.d / 2)})`; n.style.backgroundPosition = focusY(c, s.start + s.d / 2);
    n.onclick = () => { sel = s.id; player.stop(true); player.seek(s.t + .01); if (tab !== 'voice') tab = 'swap'; draw(); };
    n.ondragstart = e => { e.dataTransfer.setData('text/x-seg', s.id); e.dataTransfer.effectAllowed = 'move'; }; n.ondragover = e => { if (e.dataTransfer.types.includes('text/x-seg')) { e.preventDefault(); n.classList.add('over'); } }; n.ondragleave = () => n.classList.remove('over');
    n.ondrop = e => { const id = e.dataTransfer.getData('text/x-seg'); if (!id) return; e.preventDefault(); if (id !== s.id) change(() => { const a = P.segs.findIndex(x => x.id === id), [m] = P.segs.splice(a, 1); P.segs.splice(i, 0, m); sel = id; }); };
    return n;
  }));
  const tk = []; const n = P.segs.reduce((a, s) => a + s.beats, 0), t0 = E.beatAt(music, P.beat0); for (let i = 0; i <= n; i++) { const b = el('i', { className: (P.beat0 + i - music.down) % 4 === 0 ? 'd' : '' }); b.style.left = 100 * (E.beatAt(music, P.beat0 + i) - t0) / P.total + '%'; tk.push(b); } $('#ticks').replaceChildren(...tk);
  $$('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab)); if (!key) panel(); player.ui();
}
$$('.tabs button').forEach(b => b.onclick = () => { tab = b.dataset.tab; draw(); });
const slider = (label, val, min, max, step, fmt, on) => { const out = el('b', { textContent: fmt(val) }), r = el('input', { type: 'range', min, max, step, ariaLabel: label }); r.value = val; r.oninput = () => { out.textContent = fmt(+r.value); on(+r.value); }; return el('label', { className: 'sl' }, label, r, out); };

let from = '';
function panel() { const top = $('#panel').scrollTop, was = $('#panel').dataset.k; $('#panel').replaceChildren(...PANEL[tab]()); $('#panel').dataset.k = tab; $('#panel').scrollTop = was === tab ? top : 0; if (tab === 'music') wave(); }
const PANEL = {
  swap() {
    const i = P.segs.findIndex(s => s.id === sel), s = P.segs[i], c = clipOf(s), q = () => P.segs.find(x => x.id === sel), b = (t, fn, dis, cls = '') => el('button', { className: 'sm ' + cls, textContent: t, disabled: !!dis, onclick: fn });
    const box = el('u'), film = el('div', { className: 'film', title: '拖拉選擇要用哪一段' }), N = 14; for (let k = 0; k < N; k++) film.append(el('img', { src: thumb(c, c.dur * (k + .5) / N), alt: '', style: 'object-position:' + focusY(c, c.dur * (k + .5) / N) })); film.append(box);
    const place = () => { const s = q(); box.style.left = 100 * s.start / c.dur + '%'; box.style.width = Math.min(100, 100 * s.d / c.dur) + '%'; }; place();
    const setStart = v => { change(() => { q().start = v; }, { key: 'start' + sel }); place(); rs.querySelector('b').textContent = f1(q().start) + ' 秒'; rs.querySelector('input').value = q().start; };
    const mv = e => { const r = film.getBoundingClientRect(); setStart((e.clientX - r.left) / r.width * c.dur - q().d / 2); }; film.onpointerdown = e => { film.setPointerCapture(e.pointerId); mv(e); }; film.onpointermove = e => { if (film.hasPointerCapture(e.pointerId)) mv(e); };
    const rs = slider('從第幾秒', s.start, 0, Math.max(.1, c.dur - s.d), .1, v => f1(v) + ' 秒', setStart);
    const list = E.candidates(from ? clips.filter(x => x.id === from) : clips, s.d), out = [];
    const near = (a, x) => a.clip === x.clip && Math.abs(a.start - x.start) < Math.max(1.5, s.d);
    for (const x of list) { if (out.length >= 30) break; if (out.some(o => near(o, x)) || P.segs.some(o => near(o, x))) continue; out.push(x); }
    const wide = Math.abs(c.w / c.h - 9 / 16) > .02;
    return [
      el('div', { className: 'now' }, el('b', { textContent: `第 ${i + 1} 段，${f1(s.d)} 秒` }),
        b('短一點', () => change(() => { const s = q(); s.beats = s.beats > 2 ? s.beats - (s.beats > 4 ? 2 : 1) : 1; }), s.beats < 2), b('長一點', () => change(() => { const s = q(); s.beats += s.beats >= 4 ? 2 : 1; }), s.d + music.period > c.dur),
        b('←', () => change(() => { P.segs.splice(i - 1, 0, P.segs.splice(i, 1)[0]); }), !i), b('→', () => change(() => { P.segs.splice(i + 1, 0, P.segs.splice(i, 1)[0]); }), i === P.segs.length - 1),
        b(s.lock ? '已鎖定' : '鎖定', () => change(() => { q().lock = !q().lock; }), false, s.lock ? 'on' : ''), b('加一段', () => change(() => { const n = { id: E.newId(), beats: s.beats, cx: .5, kind: 'cut', clip: out[0]?.clip ?? s.clip, start: out[0]?.start ?? 0 }; P.segs.splice(i + 1, 0, n); sel = n.id; })), b('刪除', () => change(() => { P.segs.splice(i, 1); sel = P.segs[Math.min(i, P.segs.length - 1)].id; }), P.segs.length < 2)),
      film, rs, wide ? slider(c.w / c.h > 9 / 16 ? '左右取景' : '上下取景', (s.cx ?? .5) * 100, 0, 100, 1, v => Math.round(v) + '%', v => change(() => { q().cx = v / 100; }, { key: 'cx' + sel })) : null,
      el('div', { className: 'pickhd' }, el('b', { textContent: '換成別的片段' }), (() => { const o = el('select', { ariaLabel: '從哪支毛片挑' }, el('option', { value: '', textContent: '全部毛片，推薦優先' }), ...clips.map(c => el('option', { value: c.id, textContent: c.name }))); o.value = from; o.onchange = () => { from = o.value; panel(); }; return o; })()),
      el('div', { className: 'cands' }, ...out.map(x => { const cc = clips.find(k => k.id === x.clip); return el('button', { className: 'cand', title: cc.name, ariaLabel: `換成 ${cc.name} 第 ${f1(x.start)} 秒`, onclick: () => change(() => { const s = q(); Object.assign(s, { clip: x.clip, start: x.start, kind: 'cut', cx: .5 }); delete s.vol; delete s.tag; }) }, el('img', { src: thumb(cc, x.start + s.d / 2), alt: '' }), el('span', { textContent: mmss(x.start) })); })),
      out.length ? null : el('p', { className: 'muted', textContent: '這支毛片沒有其他夠長、還沒用到的片段了。' })
    ].filter(Boolean);
  },
  voice() {
    const vm = E.voiceMoments(clips), i = P.segs.findIndex(s => s.id === sel);
    const head = el('p', { className: 'muted', textContent: vm.length ? `聽到的笑聲、歡呼和說話，越上面越推薦。按「放進影片」會取代目前選的第 ${i + 1} 段，音樂會自動變小聲。` : '這批毛片沒有找到明顯的人聲。' });
    if (clips.some(c => c.hasAudio && !c.voiceModel)) head.textContent += '（人聲辨識沒有載入成功，目前只用音量大小判斷，請重新整理網頁再試。）';
    return [head, ...vm.map(v => { const c = clips.find(c => c.id === v.clip), used = P.segs.some(s => s.kind === 'voice' && s.clip === v.clip && Math.abs(s.start - v.start) < 1.5);
      return el('div', { className: 'vm' }, el('img', { src: thumb(c, v.start + 1), alt: '' }), el('div', {}, el('em', { textContent: E.VOICE_NAME[v.kind] }), f1(v.len) + ' 秒', el('p', { textContent: `${c.name}，${mmss(v.start)}` })),
        el('button', { className: 'sm', textContent: '試聽', onclick: () => player.audition(v.clip, v.start, v.len) }),
        el('button', { className: 'sm on', textContent: used ? '已放進' : '放進影片', disabled: used, onclick: () => change(() => {
          const s = P.segs.find(x => x.id === sel); Object.assign(s, { clip: v.clip, start: v.start, kind: 'voice', tag: v.kind, cx: .5, beats: Math.max(2, Math.ceil(v.len / music.period - .15)) }); delete s.vol;
          for (let g = 0; g < 99; g++) { E.layout(P, music); if (P.total <= E.MAX_LEN) break; const k = P.segs.filter(x => x !== s && !x.lock && x.kind !== 'voice' && x.beats > 1).sort((a, b) => b.beats - a.beats)[0]; if (!k) break; k.beats--; }
        }) })); })];
  },
  music() {
    const pick = guard(async m => { if ((m?.id || '') === music.id) return; let nm; await busy('分析音樂節拍', async () => { nm = await prepMusic(m); }); change(() => { P = E.refit(P, clips, music, nm, clamp(P.total, 30, 40)); music = nm; song = m; movedStart = false; }, { at: 0 }); drawSongs(); });
    return [music.none ? null : el('div', {}, el('b', { textContent: `用音樂的哪一段（${music.bpm} BPM）` }), el('canvas', { id: 'wave' }), el('p', { className: 'muted', textContent: '在波形上拖拉橘色範圍，會自動對齊重拍。' })),
      ...songRows(music, pick), el('label', { className: 'btn alt', style: 'margin-top:10px' }, '加入其他音樂', el('input', { type: 'file', accept: 'audio/*,.mp3,.m4a,.wav', multiple: true, onchange: e => addFiles(e.target.files, songs, 'music') }))].filter(Boolean);
  },
  mix() {
    const s = P.segs.find(s => s.id === sel), i = P.segs.indexOf(s), c = clipOf(s), pc = v => Math.round(v) + '%';
    const live = () => { if (player.playing) player.seek(player.pos); };
    return [el('b', { textContent: '整支影片' }), slider('背景音樂', mix.music * 100, 0, 130, 5, pc, v => { mix.music = v / 100; live(); }), slider('現場原音', mix.live * 100, 0, 100, 5, pc, v => { mix.live = v / 100; live(); }),
      el('p', { className: 'muted', textContent: '現場也有放音樂的話，原音調低比較不會打架。標示「人聲」的段落會自動放大原音、壓低音樂。' }),
      el('b', { textContent: `只調第 ${i + 1} 段` }), c.hasAudio ? slider('這段原音', (s.vol ?? (s.kind === 'voice' ? 1 : mix.live)) * 100, 0, 150, 5, pc, v => change(() => { P.segs.find(x => x.id === sel).vol = v / 100; }, { key: 'vol' + sel })) : el('p', { className: 'muted', textContent: '這段沒有錄到聲音。' }),
      el('label', { className: 'row', style: 'align-items:center;min-height:44px' }, el('input', { type: 'checkbox', checked: s.kind === 'voice', style: 'width:22px;height:22px', onchange: e => change(() => { const s = P.segs.find(x => x.id === sel); s.kind = e.target.checked ? 'voice' : 'cut'; delete s.vol; }) }), '當成人聲段落（這段音樂自動變小聲）')];
  }
};
function wave() {
  const cv = $('#wave'); if (!cv || music.none) return; const dpr = devicePixelRatio || 1, w = cv.clientWidth, h = 84; cv.width = w * dpr; cv.height = h * dpr; const x = cv.getContext('2d'); x.scale(dpr, dpr);
  const a = E.beatAt(music, P.beat0) / music.dur * w, b = a + P.total / music.dur * w; x.fillStyle = '#FBD9BF'; x.fillRect(a, 0, b - a, h);
  const n = music.peaks.length, mx = Math.max(...music.peaks) || 1; for (let i = 0; i < w; i += 3) { const p = music.peaks[Math.floor(i / w * n)] / mx * (h - 8); x.fillStyle = i >= a && i <= b ? '#D9662A' : '#d8c3ae'; x.fillRect(i, (h - p) / 2, 2, Math.max(1, p)); }
  const mv = e => { const r = cv.getBoundingClientRect(), t = clamp((e.clientX - r.left) / r.width * music.dur - P.total / 2, 0, Math.max(0, music.dur - P.total)); let bi = music.down; for (let i = music.down; i < music.beats.length; i += 4) if (Math.abs(music.beats[i] - t) < Math.abs(music.beats[bi] - t)) bi = i; if (bi !== P.beat0) { movedStart = true; change(() => { P.beat0 = bi; }, { key: 'beat', at: 0 }); wave(); } };
  cv.onpointerdown = e => { cv.setPointerCapture(e.pointerId); mv(e); }; cv.onpointermove = e => { if (cv.hasPointerCapture(e.pointerId)) mv(e); };
}
let rz; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => P && tab === 'music' && wave(), 150); });
addEventListener('keydown', e => {
  if ($('#edit').hidden || document.querySelector('dialog[open]') || /INPUT|SELECT/.test(e.target.tagName) && e.target.type !== 'range') return;
  if (e.code === 'Space' && e.target.tagName !== 'BUTTON') { e.preventDefault(); $('#play').click(); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); $(e.shiftKey ? '#redo' : '#undo').click(); }
  else if (/^Arrow(Left|Right)$/.test(e.key) && e.target.type !== 'range') { const i = P.segs.findIndex(s => s.id === sel) + (e.key === 'ArrowLeft' ? -1 : 1); if (P.segs[i]) { sel = P.segs[i].id; player.seek(P.segs[i].t + .01); draw(); } }
});
addEventListener('beforeunload', e => { if (P) e.preventDefault(); });

// ───────── 輸出 ─────────
$('#export').onclick = () => {
  player.stop(); $('#outT').textContent = '輸出影片'; const r = (v, t, s, on) => el('label', { className: 'opt' }, el('input', { type: 'radio', name: 'om', value: v, checked: on }), el('span', {}, t, el('small', { textContent: s })));
  $('#outB').replaceChildren(music.none ? '' : r('full', '含背景音樂', '下載後可以直接發。', true), music.none ? '' : r('voice', '只留現場原音', '到 Instagram 再加同一首歌；切換點仍在節拍上，音樂起點要對到這裡選的位置。', false),
    el('p', { className: 'muted', textContent: `直式 1080×1920，${f1(P.total)} 秒，MP4。輸出時請讓這個分頁保持開著。` }), el('div', { className: 'row' }, el('button', { className: 'btn hot', textContent: '開始輸出', onclick: run }), el('button', { className: 'btn alt', textContent: '返回', onclick: () => $('#outD').close() })));
  $('#outD').showModal();
};
let outUrl;
const run = guard(async () => {
  const vo = document.querySelector('[name=om]:checked')?.value === 'voice'; $('#outD').close(); let blob;
  await busy('輸出影片中', async (prog, signal) => { const t = Date.now(); blob = await E.exportVideo(P, clips, music, vo ? { ...mix, music: 0, live: Math.max(mix.live, .5) } : mix, { signal, onProgress: p => prog(p, p > .08 ? `${Math.round(p * 100)}%，大約還要 ${Math.max(1, Math.ceil((Date.now() - t) / p * (1 - p) / 1000))} 秒` : '混音中…') }); });
  if (outUrl) URL.revokeObjectURL(outUrl); outUrl = URL.createObjectURL(blob); const d = new Date(), name = `TMS_highlight_${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}_${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}.mp4`;
  const file = new File([blob], name, { type: 'video/mp4' }), can = navigator.canShare?.({ files: [file] }); $('#outT').textContent = '剪好了';
  $('#outB').replaceChildren(el('video', { src: outUrl, controls: true, playsInline: true }), el('div', { className: 'row' }, el('a', { className: 'btn hot', href: outUrl, download: name, textContent: `下載（${f1(blob.size / 1e6)} MB）` }), can ? el('button', { className: 'btn', textContent: '分享或存到相簿', onclick: guard(() => navigator.share({ files: [file] })) }) : '', el('button', { className: 'btn alt', textContent: '回去修改', onclick: () => $('#outD').close() })));
  $('#outD').showModal();
});
$('#outD').onclose = () => $('#outB video')?.pause();

// ───────── 設定 ─────────
function openSettings() { const s = D.getSettings(); $('#sId').value = s.clientId; $('#sRaw').value = s.rawFolder; $('#sMus').value = s.musicFolder; $('#sMsg').textContent = ''; $('#setD').showModal(); }
const readSet = () => ({  clientId: $('#sId').value.trim(), rawFolder: $('#sRaw').value.trim(), musicFolder: $('#sMus').value.trim() });
$('#openSet').onclick = openSettings; $('#sClose').onclick = () => $('#setD').close();
$('#sSave').onclick = () => { const o = readSet(), m = !/\.apps\.googleusercontent\.com$/.test(o.clientId) ? '用戶端 ID 應該以 .apps.googleusercontent.com 結尾' : !D.folderSet(o.rawFolder) ? '毛片資料夾網址看起來不對' : !D.folderSet(o.musicFolder) ? '音樂資料夾網址看起來不對' : ''; if (m) return $('#sMsg').textContent = m; D.saveSettings(o); D.preload(); $('#setD').close(); toast('存好了，現在可以開啟雲端毛片'); };
$('#sCopy').onclick = async () => { const t = 'export const CONFIG = ' + JSON.stringify({ ...readSet(), owner: 'tmscrew2025@gmail.com' }, null, 2) + ';\n'; try { await navigator.clipboard.writeText(t); $('#sMsg').textContent = '複製好了。打開 config.js，全部換成剛剛複製的內容。'; } catch { $('#sMsg').textContent = t; } };
$('#sClean').onclick = guard(async () => { const n = await D.cleanCache(true); $('#sMsg').textContent = `清掉了 ${f1(n / 1e9)} GB。已經選進來的雲端毛片要重新整理網頁後再下載。`; });
D.cleanCache(false).catch(() => {}); D.preload(); drawRaw(); drawSongs();
$('#rawList').replaceChildren(el('p', { className: 'empty', textContent: '把同一次課程或活動的 iPhone 毛片選進來。片段多、長短不一都可以。' }));
window.__tms = { get P() { return P; }, get clips() { return clips; }, get music() { return music; }, E, player };
