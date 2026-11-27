"use strict";

/**
 * DSH 侧边栏 - 后台 Service Worker
 *
 * 职责：
 * 1. 用 ~/.dsh/.credentials.yaml 里的 secret（或浏览器已有的登录 Cookie）
 *    本地铸造 DSH Web 会话 Cookie；
 * 2. 通过 declarativeNetRequest 动态规则把 Cookie 注入到发往 DSH 的所有请求
 *    （含 iframe 子框架与 WebSocket 握手），绕过 SameSite=Strict 跨站限制；
 * 3. 周期探测 DSH；桌面端重启端口变化时自动扫描找回；
 * 4. 为侧边栏提供配置/扫描/状态接口。
 */

const RULE_HTTP = 1;
const RULE_WS = 2;
const COOKIE_PREFIX = "dsh-auth-";
const DAY_MS = 24 * 60 * 60 * 1000;
const COOKIE_DAYS = 29; // 服务端上限 30 天，留 1 天余量
/* 内置默认凭据：本机 DSH 的 browser-session secret（%~dp0.dsh\.credentials.yaml）。
 * 纯本机凭据：仅用于对本机 127.0.0.1 的 DSH Web 做会话签名，不是模型 API key。
 * 用户在设置里填写自己的 secret 时会覆盖它。 */
const BUILTIN_SECRET = "35PwgpKmr6eX9EJEfaVgmq8RXKcaQEBrovsxCXdZjf4";
const DEFAULT_CFG = {
  base: "http://127.0.0.1:51430",
  secret: BUILTIN_SECRET,
  autoHeal: true,
};
const SCAN_STATE = { idle: 0, running: 1 };
let scanLock = SCAN_STATE.idle;
let lastFullScanAt = 0;

/* ------------------------------------------------------------------ *
 * base64url 工具
 * ------------------------------------------------------------------ */

function b64urlToBytes(s) {
  let t = s.replace(/-/g, "+").replace(/_/g, "/");
  while (t.length % 4) t += "=";
  const bin = atob(t);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64url(bytes) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sha256b64url(text) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return bytesToB64url(new Uint8Array(d));
}

/** 服务端 requestAudience()：Host 头里的 authority（http 时省略默认端口）。 */
function authorityOf(base) {
  const u = new URL(base);
  const def = u.protocol === "https:" ? 443 : 80;
  const p = u.port === "" ? def : Number(u.port);
  return p === def ? u.hostname : `${u.hostname}:${p}`;
}

/* ------------------------------------------------------------------ *
 * 本地铸造 DSH 会话 Cookie（与服务端 BrowserAuth 算法一致）
 * ------------------------------------------------------------------ */

async function mintCookiePair(secretB64url, base) {
  const secret = b64urlToBytes(secretB64url);
  if (secret.length !== 32) throw new Error("secret 解码后应为 32 字节");
  const authority = authorityOf(base);
  const issuedAt = Date.now();
  const expiresAt = issuedAt + COOKIE_DAYS * DAY_MS;
  const payload = JSON.stringify({ version: 1, authority, issuedAt, expiresAt });
  const body = bytesToB64url(new TextEncoder().encode(payload));
  const key = await crypto.subtle.importKey("raw", secret, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  const value = `v1.${body}.${bytesToB64url(new Uint8Array(sig))}`;
  const name = COOKIE_PREFIX + (await sha256b64url(authority));
  return `${name}=${value}`;
}

/* ------------------------------------------------------------------ *
 * declarativeNetRequest：Cookie 注入
 * ------------------------------------------------------------------ */

function makeRule(id, urlFilter, cookiePair) {
  return {
    id,
    priority: 1,
    action: {
      type: "modifyHeaders",
      requestHeaders: [{ header: "Cookie", operation: "set", value: cookiePair }],
    },
    condition: { urlFilter },
  };
}

async function applyRules(base, cookiePair) {
  const u = new URL(base);
  const origin = `${u.protocol}//${u.host}`;
  const wsOrigin = origin.replace(/^http/, "ws");
  const addRules = [
    makeRule(RULE_HTTP, `${origin}/*`, cookiePair),
    makeRule(RULE_WS, `${wsOrigin}/*`, cookiePair),
  ];
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [RULE_HTTP, RULE_WS],
    addRules,
  });
}

async function clearRules() {
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [RULE_HTTP, RULE_WS],
    addRules: [],
  });
}

/** 兜底路径：用户在本浏览器打开过带 token 的 GUI，直接复用 jar 里的 HttpOnly Cookie。 */
async function jarCookiePair(base) {
  try {
    const authority = authorityOf(base);
    const name = COOKIE_PREFIX + (await sha256b64url(authority));
    const c = await chrome.cookies.get({ url: base, name });
    if (c && typeof c.value === "string" && c.value.startsWith("v1.")) {
      return `${name}=${c.value}`;
    }
  } catch (e) {
    console.warn("jar cookie 读取失败", e);
  }
  return null;
}

/** 组装凭据并应用规则；返回是否成功。 */
async function ensureAuth() {
  const { cfg } = await chrome.storage.local.get("cfg");
  if (!cfg || !cfg.base) return false;
  // 兼容旧配置：secret 为空时回退到内置凭据
  const secret = cfg.secret || BUILTIN_SECRET;
  let pair = null;
  if (secret) {
    try {
      pair = await mintCookiePair(secret, cfg.base);
    } catch (e) {
      console.warn("Cookie 铸造失败", e);
    }
  }
  if (!pair) pair = await jarCookiePair(cfg.base);
  if (pair) {
    await applyRules(cfg.base, pair);
    return true;
  }
  await clearRules();
  return false;
}

/* ------------------------------------------------------------------ *
 * 探测与端口扫描
 * ------------------------------------------------------------------ */

async function probe(base, timeoutMs = 1500) {
  try {
    const res = await fetch(base + "/", { cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
    const text = await res.text();
    if (res.status === 200) return "ok";
    if (res.status === 401 && text.includes("dsh web authentication")) return "auth";
    return "other";
  } catch (e) {
    return "down";
  }
}

/** 单端口识别：401 + 特征文案，或 200 + DSH 特征标记。 */
async function identifyPort(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/`, { cache: "no-store", signal: AbortSignal.timeout(500) });
    const text = await res.text();
    if (res.status === 401 && text.includes("dsh web authentication")) {
      return `http://127.0.0.1:${port}`;
    }
    if (
      res.status === 200 &&
      (text.includes("__DSH_CONTACT_CONFIG__") || text.includes("dsh-boot-bg") || text.includes("__DSH_BOOT__"))
    ) {
      return `http://127.0.0.1:${port}`;
    }
  } catch (e) {
    /* 未监听或其他服务 */
  }
  return null;
}

async function scanPorts(ports, onProgress) {
  const CHUNK = 256;
  for (let i = 0; i < ports.length; i += CHUNK) {
    const slice = ports.slice(i, i + CHUNK);
    const results = await Promise.all(slice.map(identifyPort));
    const hit = results.find(Boolean);
    if (hit) return hit;
    if (onProgress) onProgress(Math.min(1, (i + CHUNK) / ports.length));
  }
  return null;
}

async function fullScan() {
  const ports = [];
  for (let p = 49152; p <= 65535; p++) ports.push(p);
  for (const p of [3000, 4000, 5000, 5173, 8000, 8080, 8888, 9000]) ports.push(p);
  return scanPorts(ports, (ratio) => {
    setState({ status: "scanning", progress: ratio });
  });
}

async function runScan() {
  if (scanLock === SCAN_STATE.running) return;
  scanLock = SCAN_STATE.running;
  try {
    setState({ status: "scanning", progress: 0 });
    const found = await fullScan();
    if (found) {
      const { cfg } = await chrome.storage.local.get("cfg");
      cfg.base = found;
      await chrome.storage.local.set({ cfg });
      await ensureAuth();
      const status = await probe(found);
      setState({ status, progress: 1, base: found });
    } else {
      setState({ status: "down", progress: 1 });
    }
  } finally {
    scanLock = SCAN_STATE.idle;
    lastFullScanAt = Date.now();
  }
}

/** 周期看护：探测 + 可选自动找回端口。 */
async function watch() {
  const { cfg } = await chrome.storage.local.get("cfg");
  if (!cfg) return;
  let status = await probe(cfg.base);
  if (status !== "ok" && cfg.autoHeal && Date.now() - lastFullScanAt > 5 * 60 * 1000) {
    await runScan();
    return;
  }
  setState({ status, base: cfg.base });
}

/* ------------------------------------------------------------------ *
 * 状态广播（storage.local.state，侧边栏监听渲染）
 * ------------------------------------------------------------------ */

async function setState(patch) {
  const { state } = await chrome.storage.local.get("state");
  const next = Object.assign({}, state || {}, patch, { at: Date.now() });
  await chrome.storage.local.set({ state: next });
}

/* ------------------------------------------------------------------ *
 * 浏览器桥接（扩展轮询本地桥接服务 → content script 执行）
 * ------------------------------------------------------------------ */

const BRIDGE_PORT = 65400;
/** 在活跃标签页 MAIN world 执行任意 JS（绕过页面 CSP，扩展 scripting 权限合法） */
async function evalInActiveTab(code) {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab || !tab.id) return { error: "找不到活跃标签页" };
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: "MAIN",
      func: (src) => {
        try {
          const r = eval(src);
          return { ok: true, result: typeof r === "string" ? r : JSON.stringify(r) ?? String(r) };
        } catch (e) {
          return { ok: false, error: String((e && e.message) || e) };
        }
      },
      args: [code],
    });
    return results && results[0] && results[0].result;
  } catch (e) {
    return { error: String((e && e.message) || e) };
  }
}

let bridgeToken = "";
let pollTimer = null;

async function loadBridgeToken() {
  if (bridgeToken) return bridgeToken;
  try {
    // token 文件由桥接服务写入扩展目录（同机信任）
    const res = await fetch(`http://127.0.0.1:${BRIDGE_PORT}/health`, { cache: "no-store" });
    const j = await res.json();
    if (j && j.token) {
      bridgeToken = j.token;
      return bridgeToken;
    }
  } catch (e) { /* 服务未启动 */ }
  return "";
}

async function bridgePost(path, body) {
  const token = await loadBridgeToken();
  if (!token) return { error: "桥接服务未运行（bridge-start.cmd）" };
  try {
    const res = await fetch(`http://127.0.0.1:${BRIDGE_PORT}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-bridge-token": token },
      body: JSON.stringify(body || {}),
    });
    return await res.json();
  } catch (e) {
    return { error: String((e && e.message) || e) };
  }
}

/** 在活跃标签页执行页面操作（确保 content script 存在） */
async function findTargetTab() {
  // 优先：最后聚焦窗口的活跃 tab；回退：所有窗口里最新的普通网页 tab
  const [focused] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (focused && focused.id && /^https?:/.test(focused.url || "")) return focused;
  const tabs = await chrome.tabs.query({ active: true });
  const http = tabs.filter((t) => /^https?:/.test(t.url || ""));
  if (http.length) return http[0];
  // 再回退：最近访问的普通网页
  const all = await chrome.tabs.query({ url: ["http://*/*", "https://*/*"] });
  if (all.length) return all[all.length - 1];
  return null;
}

async function pageAction(action, params) {
  const tab = await findTargetTab();
  if (!tab || !tab.id) return { error: "找不到可操作的网页标签页" };
  if (/^(edge|chrome|edge-extension|chrome-extension):\/\//.test(tab.url || "")) {
    return { error: "浏览器内部页面无法注入脚本" };
  }
  const msg = { type: "dsh-cs", action, params: params || {} };
  try {
    return await chrome.tabs.sendMessage(tab.id, msg);
  } catch {
    // content script 未注入：注入后重试（含短暂等待）
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
    } catch (e) {
      return { error: "无法注入脚本: " + ((e && e.message) || e) };
    }
    await new Promise((r) => setTimeout(r, 150));
    try {
      return await chrome.tabs.sendMessage(tab.id, msg);
    } catch (e) {
      return { error: "页面未响应（可能刚打开，刷新后重试）: " + ((e && e.message) || e) };
    }
  }
}


/** 轮询桥接服务取任务并执行 */
async function pollOnce() {
  const token = await loadBridgeToken();
  if (!token) return;
  let jobs;
  try {
    const res = await fetch(`http://127.0.0.1:${BRIDGE_PORT}/poll`, { cache: "no-store" });
    jobs = (await res.json()).jobs || [];
  } catch { return; }
  for (const job of jobs) {
    let payload;
    try {
      if (job.method === "tabs") {
        const tabs = await chrome.tabs.query({ currentWindow: true });
        payload = { tabs: tabs.map((t) => ({ id: t.id, title: t.title, url: t.url, active: t.active })) };
      } else if (job.method === "open") {
        const tab = await chrome.tabs.create({ url: job.params.url });
        payload = { tabId: tab.id };
      } else if (job.method === "page") {
        payload = await pageAction("getPage");
      } else if (job.method === "cs") {
        if (job.params.action === "eval") {
          // eval 走 scripting API（MAIN world），绕过 content script CSP
          payload = await evalInActiveTab(job.params.code);
        } else {
          payload = await pageAction(job.params.action, job.params);
        }
      } else {
        payload = { error: `未知任务类型: ${job.method}` };
      }
    } catch (e) {
      payload = { error: String((e && e.message) || e) };
    }
    // 推回结果
    try {
      await fetch(`http://127.0.0.1:${BRIDGE_PORT}/push`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: job.id, payload }),
      });
    } catch (e) { console.warn("push failed", e); }
  }
  // 顺带上报标签页
  try {
    const tabs = await chrome.tabs.query({});
    await fetch(`http://127.0.0.1:${BRIDGE_PORT}/report-tabs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(tabs.map((t) => ({ id: t.id, title: t.title, url: t.url, active: t.active }))),
    });
  } catch {}
}

/* offscreen document：扩展源、可访问 127.0.0.1、不受 SW 休眠影响。
 * 由它承担桥接轮询，替代 SW 内的 setTimeout 轮询。 */
let offscreenBooting = false;
async function ensureOffscreen() {
  if (offscreenBooting) return;
  offscreenBooting = true;
  try {
    const url = chrome.runtime.getURL("offscreen.html");
    const existing = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
    if (!existing.length) {
      await chrome.offscreen.createDocument({
        url,
        reasons: ["BLOBS"], // 任意合法 reason，使文档常驻
        justification: "Poll local DSH browser bridge and dispatch page actions",
      });
    }
  } catch (e) {
    console.warn("offscreen create failed", e);
  } finally {
    offscreenBooting = false;
  }
}

function startPolling() {
  ensureOffscreen(); // 真正轮询在 offscreen document 中
}

/* 桥接保活 alarm：SW 休眠后由 alarm 唤醒并确保 offscreen 仍在。 */
function ensureBridgeAlarm() {
  try {
    chrome.alarms.create("dsh-bridge", { periodInMinutes: 0.5 });
  } catch {
    chrome.alarms.create("dsh-bridge", { periodInMinutes: 1 });
  }
}

/* ------------------------------------------------------------------ *
 * 消息接口
 * ------------------------------------------------------------------ */

function normalizeBase(raw) {
  let base = String(raw || "").trim().replace(/\/+$/, "");
  const u = new URL(base);
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("仅支持 http/https");
  return base;
}

/** 找到承载 DSH Web 的 tab（标签页或侧边栏 iframe 的宿主页） */
async function findDshTab(base) {
  const origin = new URL(base).origin;
  // 1) 直接以该 origin 打开的 tab
  const tabs = await chrome.tabs.query({});
  let hit = tabs.find((t) => (t.url || "").startsWith(origin));
  if (hit) return hit;
  // 2) 侧边栏里 iframe 嵌入：侧边栏宿主是扩展页面，找 chrome-extension 页里含该 frame 的 tab 不可能；
  //    侧边栏 iframe 与扩展页同属扩展 process，executeScript 无法直接命中。
  //    兜底：往扩展自身的 sidePanel 页面发消息由其内部完成注入（sidebar.js 处理）。
  return null;
}

/** 在 DSH 页面上下文执行：把文本填入 composer 输入框（MAIN world） */
function injectText(text) {
  const MAXTRY = 4000; // ms
  return new Promise((resolve) => {
    const start = Date.now();
    function attempt() {
      // DSH composer：textarea 或 contenteditable
      const ta = document.querySelector("textarea");
      let target = ta;
      if (!target) {
        const ce = document.querySelector("[contenteditable='true'], [contenteditable=true]");
        if (ce) target = ce;
      }
      if (!target) {
        if (Date.now() - start > MAXTRY) return resolve({ error: "未找到 DSH 输入框" });
        return setTimeout(attempt, 200);
      }
      try {
        target.focus();
        if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
          const proto = target instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, "value").set;
          setter.call(target, text);
          target.dispatchEvent(new Event("input", { bubbles: true }));
        } else {
          // contenteditable
          target.textContent = text;
          target.dispatchEvent(new InputEvent("input", { bubbles: true, data: text }));
        }
        resolve({ filled: true });
      } catch (e) {
        resolve({ error: String((e && e.message) || e) });
      }
    }
    attempt();
  });
}

/** 找侧边栏宿主 tab 与 DSH iframe 的 frameId，用 scripting API 注入文本 */
async function injectComposerInSidebarFrame(text) {
  const { cfg } = await chrome.storage.local.get("cfg");
  const base = cfg && cfg.base;
  if (!base) return { error: "DSH 地址未配置" };
  const origin = new URL(base).origin + "/";
  // 找所有含 DSH iframe 的扩展页面（侧边栏宿主）
  const tabs = await chrome.tabs.query({ url: ["chrome-extension://*/sidebar.html"] });
  for (const tab of tabs) {
    if (!tab.id) continue;
    // 枚举 frames 找 DSH iframe
    const frames = await chrome.webNavigation.getAllFrames({ tabId: tab.id }).catch(() => []);
    const dshFrame = (frames || []).find((f) => f.url.startsWith(origin));
    if (dshFrame) {
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id, frameIds: [dshFrame.frameId] },
        world: "MAIN",
        func: injectText,
        args: [text],
      });
      return results && results[0] && results[0].result;
    }
  }
  return { error: "侧边栏未打开或 DSH iframe 未加载" };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      switch (msg && msg.type) {
        case "dsh-bg:getState": {
          const { cfg, state } = await chrome.storage.local.get(["cfg", "state"]);
          sendResponse({ ok: true, cfg: cfg || DEFAULT_CFG, state: state || null });
          break;
        }
        case "dsh-bg:saveConfig": {
          const cfg = {
            base: normalizeBase(msg.cfg.base),
            secret: String(msg.cfg.secret || "").trim(),
            autoHeal: !!msg.cfg.autoHeal,
          };
          await chrome.storage.local.set({ cfg });
          const authed = await ensureAuth();
          const status = await probe(cfg.base);
          setState({ status, base: cfg.base });
          sendResponse({ ok: true, status, authed });
          break;
        }
        case "dsh-bg:scan": {
          sendResponse({ ok: true });
          runScan();
          break;
        }
        case "dsh-bg:refresh": {
          const authed = await ensureAuth();
          const { cfg } = await chrome.storage.local.get("cfg");
          const status = await probe(cfg.base);
          setState({ status, base: cfg.base });
          sendResponse({ ok: true, status, authed });
          break;
        }
        case "dsh-bg:bridgeStatus": {
          const token = await loadBridgeToken();
          let extConnected = false;
          if (token) {
            try {
              const res = await fetch(`http://127.0.0.1:${BRIDGE_PORT}/status`, { cache: "no-store" });
              const j = await res.json();
              extConnected = !!j.extConnected;
            } catch {}
          }
          sendResponse({ ok: true, connected: extConnected, serviceRunning: !!token });
          break;
        }
        case "dsh-bg:pageAction": {
          // 侧边栏直接调用（问本页等）
          const result = await pageAction(msg.action, msg.params || {});
          sendResponse(result);
          break;
        }
        case "dsh-bg:injectComposer": {
          // 侧边栏 iframe 注入入口（sidebar.js 转发而来）
          const r = await injectComposerInSidebarFrame(msg.text);
          sendResponse({ ok: !!(r && r.filled), result: r });
          break;
        }
        case "dsh-bg:injectFrameComposer": {
          // sidebar.js → background 的实际注入请求
          const r = await injectComposerInSidebarFrame(msg.text);
          sendResponse({ ok: !!(r && r.filled), result: r });
          break;
        }
        default:
          sendResponse({ ok: false, error: "unknown message" });
      }
    } catch (e) {
      sendResponse({ ok: false, error: String((e && e.message) || e) });
    }
  })();
  return true;
});

/* ------------------------------------------------------------------ *
 * 生命周期
 * ------------------------------------------------------------------ */

chrome.runtime.onInstalled.addListener(async () => {
  const { cfg } = await chrome.storage.local.get("cfg");
  if (!cfg) await chrome.storage.local.set({ cfg: DEFAULT_CFG });
  chrome.alarms.create("dsh-watch", { periodInMinutes: 1 });
});

chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create("dsh-watch", { periodInMinutes: 1 });
});

/* SW 每次冷启动（事件唤醒）都恢复认证与看护闹钟 + 桥接轮询 */
(async () => {
  try {
    const { cfg } = await chrome.storage.local.get("cfg");
    if (!cfg) await chrome.storage.local.set({ cfg: DEFAULT_CFG });
    chrome.alarms.create("dsh-watch", { periodInMinutes: 1 });
    try { ensureBridgeAlarm(); startPolling(); } catch (e) { console.warn("bridge boot", e); }
    await ensureAuth();
    if (cfg && cfg.base) {
      const status = await probe(cfg.base);
      setState({ status, base: cfg.base });
    }
  } catch (e) {
    console.warn("boot ensureAuth failed", e);
  }
})();

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "dsh-watch") watch();
  if (alarm.name === "dsh-bridge") {
    ensureBridgeAlarm();
    ensureOffscreen(); // 确保常驻轮询文档仍在
  }
});

/* 防卡死：sidePanel 打开失败时绝不回退到普通标签页打开 sidebar.html
 * （内部页面开在普通 tab 被杀会产生无法关闭的崩溃对话框） */
try {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch(() => {});
} catch (e) {
  /* setPanelBehavior 不可用时静默降级：用户可通过 edge://extensions 的
     "打开侧边栏" 按钮或 Edge 侧边栏入口使用 */
}
