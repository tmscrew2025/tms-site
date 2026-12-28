import FRONT from "./client/front.html";
import ADMIN from "./client/admin.html";
import FORMSJS from "./client/forms.client.js";
import DEFAULT from "./default.json";
const SESSION_TTL = 60 * 60 * 24 * 14;
const MAX_IMG = 8 * 1024 * 1024;
const IMG_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };
const SEC = { "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin" };
const json = (o, s = 200, h = {}) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...SEC, ...h } });
const html = (b, h = {}) => new Response(b, { headers: { "content-type": "text/html; charset=utf-8", ...SEC, ...h } });
async function getContent(env, fresh) {
  const c = await env.KV.get("content", fresh ? { type: "json" } : { type: "json", cacheTtl: 60 });
  return c && c.settings ? c : DEFAULT;
}
const inlineJSON = (o) => JSON.stringify(o).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
const enc = new TextEncoder();
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const PW_ITER = 2e4;
async function hashPw(pw, saltB64, it = PW_ITER) {
  const salt = saltB64 ? unb64(saltB64) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", enc.encode(pw), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: it }, key, 256);
  return { salt: b64(salt), hash: b64(bits), it };
}
function sameStr(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
async function getUsers(env) {
  return await env.KV.get("users", { type: "json" }) || {};
}
function cookie(req, name) {
  const m = (req.headers.get("cookie") || "").match(new RegExp("(?:^|;\\s*)" + name + "=([^;]+)"));
  return m ? m[1] : "";
}
async function sessionUser(req, env) {
  const t = cookie(req, "tms_s");
  if (!/^[A-Za-z0-9_-]{30,}$/.test(t)) return null;
  return await env.KV.get("sess:" + t);
}
const newToken = () => b64(crypto.getRandomValues(new Uint8Array(32))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const sessCookie = (t, age) => `tms_s=${t}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;
const cleanName = (s) => String(s || "").trim().slice(0, 30);
const str = (v, n = 500) => (v == null ? "" : String(v)).slice(0, n);
const numOrNull = (v) => v === "" || v == null || isNaN(Number(v)) ? null : Number(v);
const arrStr = (a, n = 300) => Array.isArray(a) ? a.map((x) => str(x, n)).filter(Boolean).slice(0, 50) : [];
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s);
const isTime = (s) => /^\d{2}:\d{2}$/.test(s);
function sanitize(c) {
  if (!c || typeof c !== "object") throw new Error("內容格式錯誤");
  const s = c.settings || {};
  const out = { v: 1, settings: { line: str(s.line, 300), addr: str(s.addr, 200), ig: str(s.ig, 300), notice: str(s.notice, 200), aboutTitle: str(s.aboutTitle, 60), about: str(s.about, 2e3), cityLine: str(s.cityLine, 60), poster: str(s.poster, 300), perks: arrStr(s.perks), rules: arrStr(s.rules), aboutCats: arrStr(s.aboutCats), services: arrStr(s.services), days: Math.min(60, Math.max(1, Number(s.days) || 14)), api: str(s.api, 300), until: isDate(s.until) ? s.until : "", bg: str(s.bg, 300), bgMode: ["tile", "cover", "none"].includes(s.bgMode) ? s.bgMode : "", bgSize: Math.min(1200, Math.max(60, Number(s.bgSize) || 300)) }, hero: { interval: Math.min(30, Math.max(3, Number(c.hero && c.hero.interval) || 5)), slides: (Array.isArray(c.hero && c.hero.slides) ? c.hero.slides : []).slice(0, 10).map((x) => ({ on: x.on !== false, img: str(x.img, 300), imgM: str(x.imgM, 300), alt: str(x.alt, 120), title: str(x.title, 80), sub: str(x.sub, 200), btn: str(x.btn, 30), link: str(x.link, 300) })) }, events: (Array.isArray(c.events) ? c.events : []).slice(0, 30).map((x) => ({ on: x.on !== false, title: str(x.title, 80), date: str(x.date, 60), desc: str(x.desc, 600), img: str(x.img, 300), btn: str(x.btn, 30), link: str(x.link, 300), start: isDate(x.start) ? x.start : "", end: isDate(x.end) ? x.end : "" })), classes: (Array.isArray(c.classes) ? c.classes : []).slice(0, 200).filter((x) => isTime(x.t) && isTime(x.e) && Number(x.d) >= 0 && Number(x.d) <= 6).map((x) => ({ d: Number(x.d), t: x.t, e: x.e, n: str(x.n, 60), tc: str(x.tc, 30), lv: ["b", "o", "y"].includes(x.lv) ? x.lv : "y", cap: Math.min(200, Math.max(1, Number(x.cap) || 15)), jam: x.jam ? 1 : 0 })), teachers: (Array.isArray(c.teachers) ? c.teachers : []).slice(0, 50).map((x) => ({ n: str(x.n, 30), st: str(x.st, 80), img: str(x.img, 300), bio: str(x.bio, 1e3), aka: str(x.aka, 60) })).filter((x) => x.n), plans: (Array.isArray(c.plans) ? c.plans : []).slice(0, 80).map((x) => ({ cat: str(x.cat, 30) || "其他", n: str(x.n, 60), desc: str(x.desc, 200), m: numOrNull(x.m), nm: numOrNull(x.nm), q: numOrNull(x.q), hl: x.hl ? 1 : 0, ask: x.ask ? 1 : 0 })).filter((x) => x.n), closed: {}, forms: cleanForms(c.forms) };
  const cl = c.closed && typeof c.closed === "object" ? c.closed : {};
  for (const k of Object.keys(cl).slice(0, 200)) if (isDate(k)) out.closed[k] = str(cl[k], 60) || "停課";
  return out;
}
const FORM_URL = (u) => /^https:\/\/docs\.google\.com\/forms\/d\/e\/[\w-]+\/viewform$/.test(u) ? u : "";
function cleanPre(p) {
  const o = {};
  if (p && typeof p === "object") {
    for (const k of Object.keys(p).slice(0, 10)) if (/^\d{1,12}$/.test(k)) o[k] = str(p[k], 300);
  }
  return o;
}
function cleanForms(f) {
  f = f && typeof f === "object" ? f : {};
  const base = (x) => ({ url: FORM_URL(str(x.url, 300)), src: str(x.src, 300), title: str(x.title, 200), at: str(x.at, 40), schema: cleanSchema(x.schema), imgs: cleanImgs(x.imgs) });
  const b = f.booking || {}, pu = f.purchase || {}, me = f.member || {};
  return { booking: { ...base(b), url: FORM_URL(str(b.url, 300)) || (/^https:\/\//.test(str(b.url)) ? "" : ""), sessions: (Array.isArray(b.sessions) ? b.sessions : []).slice(0, 400).filter((x) => isDate(x.date) && isTime(x.t) && isTime(x.e)).map((x) => ({ date: x.date, d: Number(x.d) || 0, t: x.t, e: x.e, n: str(x.n, 80), tc: str(x.tc, 30), lv: ["b", "o", "y"].includes(x.lv) ? x.lv : "y", pre: cleanPre(x.pre) })) }, purchase: { ...base(pu), qs: (Array.isArray(pu.qs) ? pu.qs : []).slice(0, 20).filter((q) => /^\d{1,12}$/.test(String(q.id))).map((q) => ({ id: String(q.id), who: str(q.who, 100), opts: (Array.isArray(q.opts) ? q.opts : []).slice(0, 30).map((x) => str(x, 300)), pre: cleanPre(q.pre) })) }, member: base(me) };
}
const pad2 = (n) => String(n).padStart(2, "0");
function parseGForm(d, kind) {
  const items = d && d[1] && Array.isArray(d[1][1]) ? d[1][1] : [];
  let sec = 0;
  const inc = {}, qs = [], order = [0];
  for (const q of items) {
    if (q[3] === 8) {
      sec = q[0];
      order.push(sec);
      continue;
    }
    const es = q[4] || [];
    if (!es.length || !es[0]) continue;
    const e0 = es[0];
    const raw = e0[1] || [];
    qs.push({ sec, id: String(e0[0]), title: q[1] || "", type: q[3], opts: raw.map((o) => o[0]).filter((x) => x !== "") });
    for (const o of raw) if (o[2] && o[2] > 0 && !inc[o[2]]) inc[o[2]] = { id: String(e0[0]), opt: o[0], sec };
  }
  const chain = (s0, seq) => {
    const P = {}, who = [];
    let s = s0, g = 0;
    while (g++ < 40) {
      const x = inc[s];
      if (x) {
        if (P[x.id] == null && (!seq || x.sec === 0)) {
          P[x.id] = x.opt;
          who.unshift(x.opt);
        }
        s = x.sec;
        continue;
      }
      if (!seq) break;
      const i = order.indexOf(s);
      if (i <= 0) break;
      s = order[i - 1];
    }
    return { P, who };
  };
  const title = String(d[1][8] || d[3] || "");
  if (kind === "booking") {
    const now = new Date(Date.now() + 8 * 36e5), Y = now.getUTCFullYear(), M0 = now.getUTCMonth() + 1;
    const re = /^\s*(\d{1,2})\s*\/\s*(\d{1,2})\s*[（(]\s*([日一二三四五六])\s*[)）]\s*(\d{1,2}:\d{2})\s*[-~–－]\s*(\d{1,2}:\d{2})\s*(.+?)\s*[（(]\s*([^()（）]*?)\s*老師\s*[)）]\s*$/;
    const out = [];
    for (const q of qs) {
      if (q.type !== 3 && q.type !== 4 && q.type !== 2) continue;
      const ch = chain(q.sec);
      for (const o of q.opts) {
        const m = o.match(re);
        if (!m) continue;
        const mo = +m[1], da = +m[2];
        let y = Y;
        if (mo < M0 - 6) y++;
        else if (mo > M0 + 6) y--;
        const date = `${y}-${pad2(mo)}-${pad2(da)}`;
        const hhmm = (x) => {
          const [a, b] = x.split(":");
          return pad2(a) + ":" + b;
        };
        const allp = Object.values(ch.P).join(" ");
        const lv = /進階/.test(allp) ? "o" : /入門/.test(allp) ? "b" : "y";
        out.push({ date, d: new Date(y, mo - 1, da).getDay(), t: hhmm(m[4]), e: hhmm(m[5]), n: m[6].replace(/\s+/g, " ").trim(), tc: m[7].trim(), lv, pre: { ...ch.P, [q.id]: o } });
      }
    }
    return { title, sessions: out };
  }
  if (kind === "purchase") {
    const buy = qs.filter((q) => q.type === 2 && q.opts.some((o) => /\$\s?[\d,]+/.test(o))).map((q) => {
      const ch = chain(q.sec, true);
      return { id: q.id, who: ch.who.join(" "), opts: q.opts, pre: ch.P };
    });
    return { title, qs: buy };
  }
  return { title };
}
async function fetchGForm(u) {
  const r = await fetch(u, { redirect: "follow", headers: { "user-agent": "Mozilla/5.0 (TMS site sync)", "accept-language": "zh-TW,zh;q=0.9" } });
  const finalUrl = r.url.split("?")[0].split("#")[0];
  if (!r.ok) throw new Error("表單打不開（" + r.status + "），請確認表單是公開的");
  const h = await r.text();
  const k = h.indexOf("FB_PUBLIC_LOAD_DATA_");
  if (k < 0) throw new Error("讀不到表單內容，請確認連結是 Google 表單、而且不需要登入");
  const a = h.indexOf("[", k), b = h.indexOf(";<\/script>", a);
  if (a < 0 || b < 0) throw new Error("表單格式無法辨識");
  return { data: JSON.parse(h.slice(a, b)), url: finalUrl.replace(/\/formResponse$/, "/viewform") };
}
function formSchema(d) {
  const items = d && d[1] && Array.isArray(d[1][1]) ? d[1][1] : [];
  const secs = [{ id: 0, title: "", help: "", nav: null }];
  const out = [];
  for (const q of items) {
    const t = q[3];
    if (t === 8) {
      secs[secs.length - 1].nav = typeof q[5] === "number" ? q[5] : null;
      secs.push({ id: q[0], title: str(q[1], 200), help: str(q[2], 2e3), nav: null });
      continue;
    }
    const it = { sec: secs.length - 1, t, title: str(q[1], 300), help: str(q[2], 2e3) };
    if (t === 11 && Array.isArray(q[6])) it.img = str(q[6][0], 80);
    const es = q[4];
    if (Array.isArray(es) && es.length && es[0]) {
      const e = es[0];
      it.eid = String(e[0]);
      if (es.length > 1 || t === 7 || t === 13) {
        it.t = 99;
        it.req = 0;
      } else {
        it.req = e[2] ? 1 : 0;
        if (Array.isArray(e[1])) it.opts = e[1].slice(0, 80).map((o) => ({ v: str(o[0], 300), go: typeof o[2] === "number" ? o[2] : null, other: o[0] === "" || o[4] === 1 ? 1 : 0 }));
      }
    }
    out.push(it);
  }
  const cf = d && d[1] && d[1][2];
  return { desc: str(d && d[1] && d[1][0], 4e3), confirm: str(Array.isArray(cf) ? cf[0] : "", 500), sections: secs.slice(0, 120), items: out.slice(0, 400) };
}
function cleanSchema(x) {
  if (!x || typeof x !== "object" || !Array.isArray(x.items) || !Array.isArray(x.sections)) return null;
  const num = (v) => typeof v === "number" && isFinite(v) ? v : null;
  return { desc: str(x.desc, 4e3), confirm: str(x.confirm, 500), sections: x.sections.slice(0, 120).map((s) => ({ id: num(s.id) || 0, title: str(s.title, 200), help: str(s.help, 2e3), nav: num(s.nav) })), items: x.items.slice(0, 400).map((i) => {
    const o = { sec: Math.max(0, Math.min(119, Number(i.sec) || 0)), t: Number(i.t) || 0, title: str(i.title, 300), help: str(i.help, 2e3) };
    if (i.img) o.img = str(i.img, 80);
    if (/^\d{1,12}$/.test(String(i.eid || ""))) {
      o.eid = String(i.eid);
      o.req = i.req ? 1 : 0;
    }
    if (Array.isArray(i.opts)) o.opts = i.opts.slice(0, 80).map((p) => ({ v: str(p.v, 300), go: num(p.go), other: p.other ? 1 : 0 }));
    return o;
  }) };
}
function cleanImgs(m) {
  const o = {};
  if (m && typeof m === "object") {
    for (const k of Object.keys(m).slice(0, 30)) if (/^[\w-]{1,80}$/.test(k) && m[k]) o[k] = str(m[k], 300);
  }
  return o;
}
var worker_default = { async fetch(req, env, ctx) {
  const url = new URL(req.url);
  const p = url.pathname;
  if (!env.KV) return new Response("尚未綁定 KV（變數名稱需為 KV）", { status: 500 });
  if (p === "/" || p === "/index.html") {
    const c = await getContent(env);
    const body = FRONT.replace('"__TMS_CONTENT__"', inlineJSON(c));
    return html(body, { "cache-control": "no-cache" });
  }
  if (p.startsWith("/img/")) {
    const name = decodeURIComponent(p.slice(5));
    const { value, metadata } = await env.KV.getWithMetadata("img:" + name, { type: "stream", cacheTtl: 3600 });
    if (!value) return new Response("Not found", { status: 404 });
    return new Response(value, { headers: { "content-type": metadata && metadata.type || "image/jpeg", "cache-control": "public, max-age=3600", ...SEC } });
  }
  if (p === "/forms.js") return new Response(FORMSJS, { headers: { "content-type": "application/javascript; charset=utf-8", "cache-control": "public, max-age=300", ...SEC } });
  if (p === "/admin" || p === "/admin/") {
    return html(ADMIN, { "cache-control": "no-store", "x-frame-options": "DENY", "content-security-policy": "frame-ancestors 'none'" });
  }
  if (!p.startsWith("/api/")) return new Response("Not found", { status: 404 });
  const write = req.method !== "GET";
  if (write) {
    const origin = req.headers.get("origin");
    if (req.headers.get("x-tms") !== "1" || origin && origin !== url.origin) return json({ ok: false, msg: "拒絕存取" }, 403);
  }
  const users = await getUsers(env);
  const hasUsers = Object.keys(users).length > 0;
  if (p === "/api/state" && req.method === "GET") {
    const u = await sessionUser(req, env);
    return json({ ok: true, setup: !hasUsers, user: u && users[u] ? u : null });
  }
  if (p === "/api/setup" && req.method === "POST") {
    if (hasUsers) return json({ ok: false, msg: "帳號已建立，請直接登入" }, 400);
    const b = await req.json().catch(() => ({}));
    if (!env.SETUP_CODE || !sameStr(String(b.code || ""), String(env.SETUP_CODE))) return json({ ok: false, msg: "設定碼不正確" }, 403);
    const list = Array.isArray(b.users) ? b.users : [];
    const nu = {};
    for (const x of list) {
      const n = cleanName(x.u);
      if (!n) continue;
      if (String(x.p || "").length < 8) return json({ ok: false, msg: `「${n}」的密碼至少要 8 個字` }, 400);
      nu[n] = await hashPw(String(x.p));
    }
    if (!Object.keys(nu).length) return json({ ok: false, msg: "至少建立一組帳號" }, 400);
    await env.KV.put("users", JSON.stringify(nu));
    return json({ ok: true });
  }
  if (p === "/api/login" && req.method === "POST") {
    const ip = req.headers.get("cf-connecting-ip") || "x";
    const fk = "fail:" + ip;
    const fails = Number(await env.KV.get(fk)) || 0;
    if (fails >= 8) return json({ ok: false, msg: "嘗試太多次，請 15 分鐘後再試" }, 429);
    const b = await req.json().catch(() => ({}));
    const n = cleanName(b.u), rec = users[n];
    const h = await hashPw(String(b.p || ""), rec ? rec.salt : void 0, rec ? rec.it || 1e5 : PW_ITER);
    if (!rec || !sameStr(h.hash, rec.hash)) {
      await env.KV.put(fk, String(fails + 1), { expirationTtl: 900 });
      return json({ ok: false, msg: "帳號或密碼錯誤" }, 401);
    }
    const t = newToken();
    await env.KV.put("sess:" + t, n, { expirationTtl: SESSION_TTL });
    return json({ ok: true, user: n }, 200, { "set-cookie": sessCookie(t, SESSION_TTL) });
  }
  if (p === "/api/submit" && req.method === "POST") {
    const ip = req.headers.get("cf-connecting-ip") || "x";
    const rk = "rl:" + ip;
    const rn = Number(await env.KV.get(rk)) || 0;
    if (rn >= 20) return json({ ok: false, msg: "送出太頻繁，請 10 分鐘後再試" }, 429);
    const b = await req.json().catch(() => ({}));
    const kind = ["booking", "purchase", "member"].includes(b.kind) ? b.kind : "";
    const c = await getContent(env, true);
    const f = kind && c.forms && c.forms[kind];
    if (!f || !f.url || !f.schema || !Array.isArray(f.schema.items)) return json({ ok: false, msg: "表單尚未設定" }, 400);
    const sch = f.schema;
    const hist = (Array.isArray(b.history) ? b.history : []).map(Number).filter((x) => Number.isInteger(x) && x >= 0 && x < sch.sections.length).slice(0, 80);
    if (!hist.length || hist[0] !== 0) return json({ ok: false, msg: "資料不完整，請重新填寫" }, 400);
    const vis = new Set(hist);
    const A = b.answers && typeof b.answers === "object" ? b.answers : {};
    const O = b.other && typeof b.other === "object" ? b.other : {};
    const params = new URLSearchParams();
    const summary = [];
    let name = "", phone = "", line = "";
    for (const it of sch.items) {
      if (!it.eid || !vis.has(it.sec) || it.t === 99) continue;
      const v = A[it.eid];
      const vals = (Array.isArray(v) ? v : [v]).filter((x) => x != null && String(x).trim() !== "").map((x) => String(x).trim().slice(0, 1e3)).slice(0, 40);
      if (!vals.length) {
        if (it.req) return json({ ok: false, msg: `「${it.title}」是必填問題` }, 400);
        continue;
      }
      if (Array.isArray(it.opts) && it.opts.length && it.t !== 0 && it.t !== 1) {
        for (const x of vals) {
          const okv = x === "__other_option__" ? it.opts.some((o) => o.other) : it.opts.some((o) => o.v === x);
          if (!okv) return json({ ok: false, msg: `「${it.title}」的選項已經更新，請重新整理網頁後再填一次` }, 409);
        }
      }
      if (it.t === 9) {
        const m = vals[0].match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!m) return json({ ok: false, msg: `「${it.title}」日期格式不正確` }, 400);
        params.append(`entry.${it.eid}_year`, m[1]);
        params.append(`entry.${it.eid}_month`, String(+m[2]));
        params.append(`entry.${it.eid}_day`, String(+m[3]));
      } else for (const x of vals) params.append("entry." + it.eid, x);
      if (vals.includes("__other_option__")) params.append(`entry.${it.eid}.other_option_response`, str(O[it.eid], 500));
      const shown = vals.map((x) => x === "__other_option__" ? "其他：" + str(O[it.eid], 300) : x).join("、");
      summary.push([it.title, shown]);
      if (!name && /姓名/.test(it.title) && !/緊急/.test(it.title)) name = shown;
      if (!phone && /電話|手機/.test(it.title) && !/緊急/.test(it.title)) phone = shown;
      if (!line && /line/i.test(it.title)) line = shown;
    }
    params.append("pageHistory", hist.join(","));
    params.append("fvv", "1");
    await env.KV.put(rk, String(rn + 1), { expirationTtl: 600 });
    let r, h = "";
    try {
      r = await fetch(f.url.replace(/\/viewform$/, "/formResponse"), { method: "POST", body: params.toString(), redirect: "follow", headers: { "content-type": "application/x-www-form-urlencoded;charset=UTF-8", "user-agent": "Mozilla/5.0 (TMS site)", "accept-language": "zh-TW,zh;q=0.9", referer: f.url } });
      h = await r.text();
    } catch (e) {
      return json({ ok: false, msg: "連不到 Google 表單，請稍後再試" }, 502);
    }
    const conf = String(sch.confirm || "").slice(0, 12);
    const okSub = r.ok && (conf && h.includes(conf) || /已記錄|回應已|response has been recorded|freebirdFormviewerViewResponseConfirmation/i.test(h));
    if (!okSub) return json({ ok: false, msg: "Google 表單沒有收下這筆資料（" + r.status + "）" }, 502);
    const ph = String(phone).replace(/\D/g, "").slice(0, 15) || "unknown";
    const at = (/* @__PURE__ */ new Date()).toISOString();
    ctx.waitUntil((async () => {
      await env.KV.put(`sub:${ph}:${at}`, JSON.stringify({ kind, title: f.title, at, ans: summary }), { metadata: { kind, at } });
      const sk = "stu:" + ph;
      const old = await env.KV.get(sk, { type: "json" }) || {};
      const stu = { phone: ph, name: str(name || old.name, 40), line: str(line || old.line, 60), first: old.first || at, last: at, count: (old.count || 0) + 1 };
      await env.KV.put(sk, JSON.stringify(stu), { metadata: { name: stu.name, line: stu.line, last: at, count: stu.count } });
    })());
    return json({ ok: true, summary });
  }
  const me = await sessionUser(req, env);
  if (!me || !users[me]) return json({ ok: false, msg: "請先登入", login: true }, 401);
  if (p === "/api/logout" && req.method === "POST") {
    await env.KV.delete("sess:" + cookie(req, "tms_s"));
    return json({ ok: true }, 200, { "set-cookie": sessCookie("x", 0) });
  }
  if (p === "/api/password" && req.method === "POST") {
    const b = await req.json().catch(() => ({}));
    const h = await hashPw(String(b.old || ""), users[me].salt, users[me].it || 1e5);
    if (!sameStr(h.hash, users[me].hash)) return json({ ok: false, msg: "目前密碼不正確" }, 400);
    if (String(b.nw || "").length < 8) return json({ ok: false, msg: "新密碼至少要 8 個字" }, 400);
    users[me] = await hashPw(String(b.nw));
    await env.KV.put("users", JSON.stringify(users));
    return json({ ok: true });
  }
  if (p === "/api/content" && req.method === "GET") {
    const c = await getContent(env, true);
    const meta = await env.KV.get("content:meta", { type: "json" }) || null;
    const hasPrev = !!await env.KV.get("content:prev");
    return json({ ok: true, content: c, meta, hasPrev });
  }
  if (p === "/api/content" && req.method === "PUT") {
    const raw = await req.text();
    if (raw.length > 4e5) return json({ ok: false, msg: "內容太大" }, 413);
    const cur = await env.KV.get("content");
    let c;
    try {
      const inb = JSON.parse(raw);
      let old = null;
      try {
        old = cur ? JSON.parse(cur) : null;
      } catch (e) {
      }
      if (old && inb && typeof inb === "object") {
        if (!("forms" in inb)) inb.forms = old.forms;
        if (inb.settings && typeof inb.settings === "object" && !("until" in inb.settings)) inb.settings.until = old.settings && old.settings.until;
        if (inb.settings && typeof inb.settings === "object" && !("bgMode" in inb.settings) && old.settings) for (const k of ["bg", "bgMode", "bgSize"]) inb.settings[k] = old.settings[k];
        if (Array.isArray(inb.teachers)) {
          for (const t of inb.teachers) if (t && typeof t === "object" && !("aka" in t)) {
            const o = (old.teachers || []).find((x) => x.n === t.n);
            if (o && o.aka) t.aka = o.aka;
          }
        }
        if (Array.isArray(inb.plans)) {
          for (const t of inb.plans) if (t && typeof t === "object" && !("ask" in t)) {
            const o = (old.plans || []).find((x) => x.n === t.n && x.cat === t.cat);
            if (o && o.ask) t.ask = 1;
          }
        }
      }
      c = sanitize(inb);
    } catch (e) {
      return json({ ok: false, msg: "內容格式錯誤" }, 400);
    }
    if (cur) await env.KV.put("content:prev", cur);
    await env.KV.put("content", JSON.stringify(c));
    const meta = { by: me, at: (/* @__PURE__ */ new Date()).toISOString() };
    await env.KV.put("content:meta", JSON.stringify(meta));
    return json({ ok: true, content: c, meta, hasPrev: !!cur });
  }
  if (p === "/api/undo" && req.method === "POST") {
    const prev = await env.KV.get("content:prev");
    if (!prev) return json({ ok: false, msg: "沒有上一版可以還原" }, 400);
    const cur = await env.KV.get("content");
    await env.KV.put("content", prev);
    if (cur) await env.KV.put("content:prev", cur);
    const meta = { by: me, at: (/* @__PURE__ */ new Date()).toISOString(), undo: true };
    await env.KV.put("content:meta", JSON.stringify(meta));
    return json({ ok: true, content: JSON.parse(prev), meta, hasPrev: !!cur });
  }
  if (p === "/api/form/parse" && req.method === "POST") {
    const b = await req.json().catch(() => ({}));
    const u = String(b.url || "").trim(), kind = ["booking", "purchase", "member"].includes(b.kind) ? b.kind : "member";
    if (!/^https:\/\/(forms\.gle|docs\.google\.com\/forms)\//.test(u)) return json({ ok: false, msg: "請貼上 Google 表單連結" }, 400);
    try {
      const g = await fetchGForm(u);
      if (!FORM_URL(g.url)) return json({ ok: false, msg: "這個連結不是可以填寫的 Google 表單" }, 400);
      const r = { ...parseGForm(g.data, kind), schema: formSchema(g.data) };
      return json({ ok: true, form: { url: g.url, at: (/* @__PURE__ */ new Date()).toISOString(), ...r } });
    } catch (e) {
      return json({ ok: false, msg: String(e.message || e) }, 400);
    }
  }
  if (p === "/api/students" && req.method === "GET") {
    const out = [];
    let cursor;
    do {
      const r = await env.KV.list({ prefix: "stu:", cursor });
      for (const k of r.keys) out.push({ phone: k.name.slice(4), ...k.metadata || {} });
      cursor = r.list_complete ? null : r.cursor;
    } while (cursor);
    out.sort((a, b) => String(b.last || "").localeCompare(String(a.last || "")));
    return json({ ok: true, students: out });
  }
  if (p.startsWith("/api/students/")) {
    const ph = decodeURIComponent(p.slice(14)).replace(/[^\w]/g, "");
    if (!ph) return json({ ok: false, msg: "找不到" }, 404);
    const keys = [];
    let cursor;
    do {
      const r = await env.KV.list({ prefix: `sub:${ph}:`, cursor });
      keys.push(...r.keys.map((k) => k.name));
      cursor = r.list_complete ? null : r.cursor;
    } while (cursor);
    if (req.method === "DELETE") {
      for (const k of keys) await env.KV.delete(k);
      await env.KV.delete("stu:" + ph);
      return json({ ok: true });
    }
    if (req.method === "GET") {
      const subs = [];
      for (const k of keys.slice(-60).reverse()) {
        const v = await env.KV.get(k, { type: "json" });
        if (v) subs.push(v);
      }
      return json({ ok: true, student: await env.KV.get("stu:" + ph, { type: "json" }), subs });
    }
  }
  if (p === "/api/images" && req.method === "GET") {
    const out = [];
    let cursor;
    do {
      const r = await env.KV.list({ prefix: "img:", cursor });
      for (const k of r.keys) out.push({ name: k.name.slice(4), ...k.metadata || {} });
      cursor = r.list_complete ? null : r.cursor;
    } while (cursor);
    out.sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")));
    return json({ ok: true, images: out });
  }
  if (p === "/api/upload" && req.method === "POST") {
    const type = (req.headers.get("content-type") || "").split(";")[0].trim();
    if (!IMG_TYPES[type]) return json({ ok: false, msg: "只接受 JPG、PNG、WebP、GIF 圖片" }, 400);
    const buf = await req.arrayBuffer();
    if (buf.byteLength > MAX_IMG) return json({ ok: false, msg: "圖片超過 8MB，請先縮小" }, 413);
    let base = decodeURIComponent(req.headers.get("x-name") || "").replace(/\.[a-z0-9]+$/i, "").replace(/[^\w\u4e00-\u9fff-]+/g, "-").slice(0, 40) || "img";
    const keep = req.headers.get("x-keep-name") === "1";
    const name = keep ? `${base}.${IMG_TYPES[type]}` : `${Date.now().toString(36)}-${base}.${IMG_TYPES[type]}`;
    const meta = { type, size: buf.byteLength, at: (/* @__PURE__ */ new Date()).toISOString(), by: me };
    await env.KV.put("img:" + name, buf, { metadata: meta });
    return json({ ok: true, name, ...meta });
  }
  if (p.startsWith("/api/images/") && req.method === "DELETE") {
    const name = decodeURIComponent(p.slice(12));
    await env.KV.delete("img:" + name);
    return json({ ok: true });
  }
  return json({ ok: false, msg: "找不到這個功能" }, 404);
} };
export {
  worker_default as default
};
