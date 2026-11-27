"use strict";

/* DSH 侧边栏 - 前端逻辑：状态渲染、iframe 装载、设置面板、页面引用 */

const $ = (id) => document.getElementById(id);
const frame = $("dshFrame");
const overlay = $("overlay");
const pill = $("statusPill");

const STATUS_TEXT = {
  ok: "已连接",
  auth: "待认证",
  down: "离线",
  scanning: "扫描中",
  unknown: "初始化",
};

let currentCfg = null;
let currentState = null;
let frameLoadedFor = null;
let reloadTimer = null;

/* ---------------- 状态渲染 ---------------- */

function renderState() {
  const st = currentState || { status: "unknown" };
  const status = st.status || "unknown";
  pill.textContent = STATUS_TEXT[status] || status;
  pill.className = "pill pill-" + status;

  const connected = status === "ok";
  const base = currentCfg && currentCfg.base;

  if (connected && base) {
    if (frameLoadedFor !== base) {
      frameLoadedFor = base;
      frame.src = base + "/";
    }
    frame.hidden = false;
    overlay.hidden = true;
  } else {
    frame.hidden = true;
    frameLoadedFor = null;
    overlay.hidden = false;
    if (status === "scanning") {
      $("overlayIcon").textContent = "🔍";
      $("overlayTitle").textContent = "正在扫描本机端口…";
      $("overlayDesc").textContent = "DSH 桌面端可能在重启后更换了端口。";
      $("btnScan").disabled = true;
    } else if (status === "auth") {
      $("overlayIcon").textContent = "🔐";
      $("overlayTitle").textContent = "需要认证凭据";
      $("overlayDesc").textContent = "请在设置中填写会话密钥，或先用 Edge 打开一次带 token 的 DSH 地址。";
      $("btnScan").disabled = false;
    } else if (status === "down") {
      $("overlayIcon").textContent = "📴";
      $("overlayTitle").textContent = "DSH 未运行";
      $("overlayDesc").textContent = "请启动 DeepSeek Harness 桌面端，或检查设置中的地址。";
      $("btnScan").disabled = false;
    } else {
      $("overlayIcon").textContent = "⏳";
      $("overlayTitle").textContent = "正在连接 DSH…";
      $("overlayDesc").textContent = "正在探测本机 DeepSeek Harness Web 服务。";
      $("btnScan").disabled = false;
    }
  }
}

/* ---------------- 与 background 通信 ---------------- */

function send(msg) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (res) => {
      resolve(res || { ok: false, error: chrome.runtime.lastError && chrome.runtime.lastError.message });
    });
  });
}

async function refreshState() {
  const res = await send({ type: "dsh-bg:getState" });
  if (res.ok) {
    currentCfg = res.cfg;
    currentState = res.state;
    renderState();
  }
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.state) currentState = changes.state.newValue;
  if (changes.cfg) currentCfg = changes.cfg.newValue;
  renderState();
});

/* ---------------- 顶栏按钮 ---------------- */

$("btnOpen").addEventListener("click", () => {
  if (currentCfg && currentCfg.base) chrome.tabs.create({ url: currentCfg.base + "/" });
});

$("btnSettings").addEventListener("click", () => openSettings());
$("btnCfgFromOverlay").addEventListener("click", () => openSettings());

function openSettings() {
  $("inpBase").value = (currentCfg && currentCfg.base) || "";
  $("inpSecret").value = (currentCfg && currentCfg.secret) || "";
  $("inpAutoHeal").checked = !!(currentCfg && currentCfg.autoHeal);
  $("settings").hidden = false;
}

$("btnCloseSettings").addEventListener("click", () => {
  $("settings").hidden = true;
});

$("btnSave").addEventListener("click", async () => {
  const base = $("inpBase").value.trim();
  try {
    new URL(base);
  } catch {
    alert("地址格式不正确，例如 http://127.0.0.1:63813");
    return;
  }
  $("btnSave").disabled = true;
  $("btnSave").textContent = "连接中…";
  const res = await send({
    type: "dsh-bg:saveConfig",
    cfg: {
      base,
      secret: $("inpSecret").value.trim(),
      autoHeal: $("inpAutoHeal").checked,
    },
  });
  $("btnSave").disabled = false;
  $("btnSave").textContent = "保存并连接";
  if (res.ok) {
    $("settings").hidden = true;
    refreshState();
  } else {
    alert("保存失败：" + (res.error || "未知错误"));
  }
});

$("btnRetry").addEventListener("click", async () => {
  const res = await send({ type: "dsh-bg:refresh" });
  if (res.ok) refreshState();
});

$("btnScan").addEventListener("click", async () => {
  await send({ type: "dsh-bg:scan" });
});

/* ---------------- 引用当前页面 ---------------- */

function showRefTip() {
  const tip = $("refTip");
  tip.hidden = false;
  setTimeout(() => { tip.hidden = true; }, 2500);
}

$("btnRef").addEventListener("click", async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab) return;
    const title = (tab.title || "").trim();
    const url = tab.url || "";
    const text = title ? `[${title}](${url})` : url;
    await navigator.clipboard.writeText(text);
    showRefTip();
  } catch (e) {
    console.warn("引用页面失败", e);
  }
});

/* ---------------- iframe composer 注入 ----------------
 * 侧边栏页面（chrome-extension://）里嵌的 DSH iframe 与扩展不同源，
 * 通过 background 的 scripting API 以 frame 粒度注入文本。 */

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === "dsh-sb:injectComposer") {
    (async () => {
      const ok = await injectIntoDshComposer(msg.text);
      sendResponse({ ok });
    })();
    return true;
  }
});

async function injectIntoDshComposer(text) {
  const frame = $("dshFrame");
  if (!frame || !frame.src) return false;
  const res = await new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: "dsh-bg:injectFrameComposer", text }, (r) =>
      resolve(r || { ok: false, error: chrome.runtime.lastError?.message }));
  });
  return !!(res && res.ok);
}

async function readActivePage() {
  const res = await send({ type: "dsh-bg:pageAction", action: "getPage" });
  if (res && res.ok && res.data && !res.data.error) return res.data;
  return null;
}

function buildPagePrompt(page) {
  const parts = [];
  parts.push(`请基于当前网页内容回答我的问题。`);
  parts.push(`\n【页面】${page.title || "(无标题)"}\n【URL】${page.url}`);
  if (page.selection) parts.push(`\n【用户选中的文本】\n${page.selection.slice(0, 5000)}`);
  if (page.inputs && page.inputs.length) {
    parts.push(`\n【页面表单字段】\n` + page.inputs.map((i) =>
      `- ${i.tag}${i.type ? `[type=${i.type}]` : ""} "${i.label}" = "${i.value}" (selector: ${i.selector})`
    ).join("\n"));
  }
  parts.push(`\n【页面正文】\n${page.text || "(空)"}`);
  return parts.join("\n");
}

$("btnAskPage").addEventListener("click", async () => {
  const btn = $("btnAskPage");
  btn.disabled = true;
  btn.textContent = "读取中…";
  try {
    const page = await readActivePage();
    if (!page) {
      alert("读取页面失败：请确保当前标签页是普通网页（非浏览器内部页面）");
      return;
    }
    const prompt = buildPagePrompt(page);
    const injected = await injectIntoDshComposer(prompt + "\n\n（我的问题：请总结这个页面的要点）");
    if (!injected) {
      await navigator.clipboard.writeText(prompt);
      showRefTip2("页面内容已复制，粘贴到 DSH 输入框即可");
    } else {
      showRefTip2("已填入 DSH 输入框，点发送即可");
    }
  } finally {
    btn.disabled = false;
    btn.textContent = "问本页";
  }
});

function showRefTip2(msg) {
  const tip = $("refTip");
  tip.textContent = msg;
  tip.hidden = false;
  setTimeout(() => { tip.hidden = true; }, 3000);
}

/* ---------------- 桥接状态显示 ---------------- */

async function refreshBridgeStatus() {
  const res = await send({ type: "dsh-bg:bridgeStatus" });
  const dot = $("bridgeDot");
  if (!dot) return;
  dot.className = "bridge-dot " + (res.ok && res.connected ? "on" : "off");
  dot.title = res.ok && res.connected
    ? "浏览器桥接已连接：DSH 可通过 dsh-browser 命令控制浏览器"
    : "浏览器桥接未连接：运行 bridge-start.cmd 启动";
}

/* ---------------- 桥接轮询（侧边栏常驻页，扩展源，不受 PNA 限制） ----------------
 * 侧边栏页面在 chrome-extension:// 源，能直接 fetch 127.0.0.1:65400。
 * 每 1.5 秒取任务，通过 background 的 pageAction 在网页里执行，再推回结果。
 * 侧边栏打开期间即使 SW 休眠也能工作。 */
const BRIDGE = "http://127.0.0.1:65400";
let bridgePollTimer = null;

async function bridgePollOnce() {
  try {
    const res = await fetch(`${BRIDGE}/poll`, { cache: "no-store", signal: AbortSignal.timeout(1500) });
    const j = await res.json();
    const jobs = j.jobs || [];
    for (const job of jobs) {
      let payload;
      try {
        if (job.method === "tabs") {
          const tabs = await chrome.tabs.query({});
          payload = { tabs: tabs.map((t) => ({ id: t.id, title: t.title, url: t.url, active: t.active })) };
        } else if (job.method === "open") {
          await chrome.tabs.create({ url: job.params.url });
          payload = { opened: job.params.url };
        } else if (job.method === "page") {
          payload = await send({ type: "dsh-bg:pageAction", action: "getPage" });
        } else if (job.method === "cs") {
          payload = await send({ type: "dsh-bg:pageAction", action: job.params.action, params: job.params });
        } else {
          payload = { error: `未知任务类型: ${job.method}` };
        }
        // send() 返回 {ok, data}，桥接 CLI 期望 data 平铺
        if (payload && payload.ok && payload.data) payload = payload.data;
      } catch (e) {
        payload = { error: String((e && e.message) || e) };
      }
      try {
        await fetch(`${BRIDGE}/push`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id: job.id, payload }),
        });
      } catch {}
    }
    // 上报标签页
    try {
      const tabs = await chrome.tabs.query({});
      await fetch(`${BRIDGE}/report-tabs`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(tabs.map((t) => ({ id: t.id, title: t.title, url: t.url, active: t.active }))),
      });
    } catch {}
  } catch (e) { /* bridge not running */ }
}

function startBridgePolling() {
  if (bridgePollTimer) return;
  const tick = async () => {
    await bridgePollOnce();
    bridgePollTimer = setTimeout(tick, 1500);
  };
  tick();
}

startBridgePolling();

/* ---------------- 初始化 ---------------- */

refreshState();
refreshBridgeStatus();
setInterval(refreshState, 5000);
setInterval(refreshBridgeStatus, 15000);
