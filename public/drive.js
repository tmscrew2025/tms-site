// Google 雲端硬碟：登入、列資料夾、下載（有暫存，同一支片不會重複下載）
import { CONFIG } from './config.js';
const SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
const KEEP_DAYS = 7;
let token = null, tokenExp = 0, client = null;

export const folderId = s => (String(s || '').match(/folders\/([\w-]+)/) || String(s || '').match(/[?&]id=([\w-]+)/) || String(s || '').match(/^\s*([\w-]{15,})\s*$/) || [])[1] || '';
export const folderSet = s => !!folderId(s) || /^name:./.test(s || '');
const found = {};
// 把設定（網址或 name:名稱）換成資料夾 ID；用名稱找時需要先登入
export async function resolveFolder(s) {
  if (!/^name:/.test(s)) return folderId(s);
  if (found[s]) return found[s];
  const name = s.slice(5).trim(), esc = t => t.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const q = new URLSearchParams({ q: `mimeType='application/vnd.google-apps.folder' and trashed=false and name='${esc(name)}'` + (CONFIG.owner ? ` and '${esc(CONFIG.owner)}' in owners` : ''), fields: 'files(id,name)', pageSize: '10', orderBy: 'modifiedTime desc', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true' });
  const f = (await (await api('https://www.googleapis.com/drive/v3/files?' + q)).json()).files.filter(f => f.name === name);
  if (!f.length) throw new Error(`在你的雲端找不到「${name}」資料夾，請確認登入的帳號有被分享這個資料夾`);
  return found[s] = f[0].id;
}
export function getSettings() {
  let o = {};
  try { o = JSON.parse(localStorage.getItem('tms-cut-settings') || '{}'); } catch {}
  return { clientId: o.clientId || CONFIG.clientId, rawFolder: o.rawFolder || CONFIG.rawFolder, musicFolder: o.musicFolder || CONFIG.musicFolder };
}
export function saveSettings(o) { try { localStorage.setItem('tms-cut-settings', JSON.stringify(o)); } catch {} client = null; token = null; }
export const signedIn = () => !!token && Date.now() < tokenExp;

function loadGis() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  return new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.onload = ok; s.onerror = () => no(new Error('連不到 Google 登入，請檢查網路或擋廣告外掛'));
    document.head.append(s);
  });
}
export const preload = () => { if (getSettings().clientId) loadGis().catch(() => {}); };
export async function signIn() {
  const { clientId } = getSettings();
  if (!clientId) throw new Error('還沒填 Google 用戶端 ID，請先到「設定」');
  await loadGis();
  return new Promise((ok, no) => {
    client = google.accounts.oauth2.initTokenClient({
      client_id: clientId, scope: SCOPE,
      callback: r => {
        if (r.error || !r.access_token) return no(new Error('Google 登入沒有完成'));
        if (!google.accounts.oauth2.hasGrantedAllScopes(r, SCOPE)) return no(new Error('登入時請勾選「查看雲端硬碟檔案」，否則讀不到毛片'));
        token = r.access_token; tokenExp = Date.now() + (r.expires_in - 60) * 1000; ok();
      },
      error_callback: e => no(new Error(e.type === 'popup_failed_to_open' ? '登入視窗被瀏覽器擋住了，請允許彈出視窗後再按一次' : 'Google 登入視窗被關閉了')),
    });
    client.requestAccessToken({ prompt: '' });
  });
}
async function api(url, opt = {}) {
  if (!signedIn()) { token = null; throw Object.assign(new Error('Google 登入已過期，請再按一次登入'), { auth: true }); }
  const r = await fetch(url, { ...opt, headers: { ...(opt.headers || {}), Authorization: 'Bearer ' + token } });
  if (r.status === 401) { token = null; throw Object.assign(new Error('Google 登入已過期，請再按一次登入'), { auth: true }); }
  if (r.status === 404) throw new Error('找不到這個資料夾或檔案，請確認已分享給你登入的帳號');
  if (r.status === 403) throw new Error('Google 拒絕讀取：請確認已啟用 Google Drive API，且資料夾有分享給你');
  if (!r.ok) throw new Error('Google 雲端回應錯誤（' + r.status + '）');
  return r;
}
export async function listFolder(id) {
  let files = [], page = '';
  do {
    const q = new URLSearchParams({
      q: `'${id}' in parents and trashed=false`, pageSize: '1000', orderBy: 'folder,name_natural',
      fields: 'nextPageToken,files(id,name,mimeType,size,createdTime,modifiedTime,thumbnailLink,videoMediaMetadata(durationMillis))',
      supportsAllDrives: 'true', includeItemsFromAllDrives: 'true',
    });
    if (page) q.set('pageToken', page);
    const j = await (await api('https://www.googleapis.com/drive/v3/files?' + q)).json();
    files.push(...j.files); page = j.nextPageToken || '';
  } while (page);
  const ext = (n, r) => r.test(n);
  return {
    folders: files.filter(f => f.mimeType === 'application/vnd.google-apps.folder'),
    videos: files.filter(f => /^video\//.test(f.mimeType) && !ext(f.name, /\.(aac|m4a|mp3)$/i) || ext(f.name, /\.(mov|mp4|m4v)$/i)),
    audios: files.filter(f => /^audio\//.test(f.mimeType) || ext(f.name, /\.(mp3|m4a|wav|aac|flac)$/i)),
  };
}

const opfs = async () => { try { return await (await navigator.storage.getDirectory()).getDirectoryHandle('clips', { create: true }); } catch { return null; } };
const cacheKey = f => (f.id + '_' + (f.modifiedTime || '')).replace(/[^\w-]/g, '');
export async function download(f, onProgress, signal) {
  const total = +f.size || 0, dir = await opfs(), key = cacheKey(f);
  if (dir) try {
    const file = await (await dir.getFileHandle(key)).getFile();
    if (total && file.size === total) { onProgress(total, total); return file; }
  } catch {}
  const res = await api(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(f.id)}?alt=media&supportsAllDrives=true`, { signal });
  let w = null, handle = null;
  if (dir) try {
    const est = await navigator.storage.estimate();
    if (est.quota - est.usage > total * 1.1) { handle = await dir.getFileHandle(key, { create: true }); w = await handle.createWritable(); }
  } catch { w = null; }
  const parts = [], rd = res.body.getReader(); let got = 0;
  try {
    for (;;) {
      const { done, value } = await rd.read(); if (done) break;
      if (w) await w.write(value); else parts.push(value);
      got += value.length; onProgress(got, total);
    }
    if (total && got !== total) throw new Error('下載中斷，請再試一次');
    if (w) { await w.close(); return await handle.getFile(); }
    return new Blob(parts);
  } catch (e) { try { await w?.abort(); await dir?.removeEntry(key); } catch {} throw e; }
}
// 共用電腦不留學員影片：超過 7 天自動清掉，也可以手動清
export async function cleanCache(all) {
  const dir = await opfs(); let n = 0; if (!dir) return 0;
  const names = []; for await (const [k, h] of dir.entries()) names.push([k, h]);
  for (const [k, h] of names) try {
    const f = await h.getFile();
    if (all || Date.now() - f.lastModified > KEEP_DAYS * 864e5) { n += f.size; await dir.removeEntry(k); }
  } catch {}
  return n;
}
