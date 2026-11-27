/**
 * DSH browser bridge - resident HTTP service (extension polls for jobs)
 * Flow: DSH CLI -> HTTP(65400) -> job queue <- extension SW /poll -> content script -> /push result
 */
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = 65400;
const EXT_DIR = path.join(process.env.USERPROFILE || "", ".dsh-browser-ext", "dsh-edge-sidebar");
const TOKEN_FILE = path.join(EXT_DIR, "bridge-token");

let token = "";
try { token = fs.readFileSync(TOKEN_FILE, "utf8").trim(); } catch {}
if (!token) {
  token = crypto.randomBytes(16).toString("hex");
  try { fs.writeFileSync(TOKEN_FILE, token); } catch {}
}

let reqSeq = 0;
const pendingJobs = [];
const pendingFetch = new Map();
let lastTabReport = [];
let extLastSeen = 0;

function enqueue(method, params, timeoutMs) {
  timeoutMs = timeoutMs || 45000;
  return new Promise((resolve) => {
    const job = { id: ++reqSeq, method: method, params: params || {}, createdAt: Date.now() };
    pendingJobs.push(job);
    pendingFetch.set(job.id, { resolve: resolve, timer: setTimeout(function () {
      if (pendingFetch.has(job.id)) {
        pendingFetch.delete(job.id);
        resolve({ error: "browser response timeout (extension not connected or page unresponsive)" });
      }
    }, timeoutMs) });
  });
}

function resolveJob(id, payload) {
  const p = pendingFetch.get(id);
  if (p) {
    clearTimeout(p.timer);
    pendingFetch.delete(id);
    p.resolve(payload);
    return true;
  }
  return false;
}

function json(res, code, obj) {
  const body = JSON.stringify(obj, null, 2);
  res.writeHead(code, { "content-type": "application/json; charset=utf-8" });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve) => {
    let d = "";
    req.on("data", function (c) { d += c; });
    req.on("end", function () { resolve(d); });
  });
}

const EXT_PATHS = ["poll", "push", "report-tabs"];

const server = http.createServer(async function (req, res) {
  const url = new URL(req.url, "http://127.0.0.1:" + PORT);
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "content-type, x-bridge-token");
  res.setHeader("Access-Control-Allow-Private-Network", "true");
  if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }

  const provided = req.headers["x-bridge-token"] || url.searchParams.get("token") || "";
  const pathname = url.pathname.replace(/^\//, "");
  const isExtPath = EXT_PATHS.includes(pathname);
  const readOnly = ["health", "status"].includes(pathname);
  if (!isExtPath && !readOnly && provided !== token) {
    return json(res, 401, { error: "token mismatch; GET /health returns it" });
  }

  if (url.pathname === "/poll" && req.method === "GET") {
    extLastSeen = Date.now();
    return json(res, 200, { jobs: pendingJobs.splice(0, pendingJobs.length) });
  }
  if (url.pathname === "/push" && req.method === "POST") {
    extLastSeen = Date.now();
    const body = await readBody(req);
    let p = {};
    try { p = JSON.parse(body || "{}"); } catch {}
    const ok = resolveJob(p.id, p.payload !== undefined ? p.payload : { error: "empty payload" });
    return json(res, 200, { ok: ok });
  }
  if (url.pathname === "/report-tabs" && req.method === "POST") {
    extLastSeen = Date.now();
    const body = await readBody(req);
    try { lastTabReport = JSON.parse(body || "[]"); } catch {}
    return json(res, 200, { ok: true });
  }

  if (url.pathname === "/health") {
    return json(res, 200, {
      ok: true,
      extConnected: Date.now() - extLastSeen < 15000,
      tabs: lastTabReport.length,
      token: token,
    });
  }
  if (url.pathname === "/status") {
    return json(res, 200, { extConnected: Date.now() - extLastSeen < 15000, tabs: lastTabReport, queued: pendingJobs.length });
  }

  const map = {
    "/read":     { method: "page", params: {} },
    "/selection":{ method: "cs", params: { action: "getSelection" } },
    "/click":    { method: "cs", build: function (p) { return { action: "click", selector: p.selector }; } },
    "/fill":     { method: "cs", build: function (p) { return { action: "fill", selector: p.selector, value: p.value }; } },
    "/press":    { method: "cs", build: function (p) { return { action: "press", key: p.key || "Enter" }; } },
    "/scroll":   { method: "cs", build: function (p) { return { action: "scroll", dir: p.dir, amount: p.amount }; } },
    "/eval":     { method: "cs", build: function (p) { return { action: "eval", code: p.code }; } },
    "/open":     { method: "open", build: function (p) { return { url: p.url }; } },
  };
  const route = map[url.pathname];
  if (!route) return json(res, 404, { error: "unknown path" });

  let p = {};
  if (req.method === "POST") {
    const body = await readBody(req);
    try { p = JSON.parse(body || "{}"); } catch { return json(res, 400, { error: "bad json" }); }
  }
  const params = route.build ? route.build(p) : (route.params || {});
  const result = await enqueue(route.method, params);
  return json(res, 200, result);
});

server.listen(PORT, "127.0.0.1", function () {
  console.log("DSH browser bridge v2 on http://127.0.0.1:" + PORT + " token=" + token);
});
server.on("error", function (e) {
  if (e.code === "EADDRINUSE") {
    // 已有常驻实例在跑；若当前是 CLI 调用则继续（client only），否则退出
    if (!(cmd && CLI.has(cmd))) {
      console.error("bridge already running");
      process.exit(0);
    }
  } else {
    throw e;
  }
});

const [, , cmd] = process.argv;
const rest = process.argv.slice(3);
const CLI = new Set(["read", "selection", "click", "fill", "press", "scroll", "eval", "tabs", "open", "status"]);
if (cmd && CLI.has(cmd)) {
  server.unref(); // CLI 只做 HTTP 客户端，不保持事件循环
  (async function () {
    const get = function (p) { return fetch("http://127.0.0.1:" + PORT + p, { headers: { "x-bridge-token": token } }); };
    const post = function (p, b) { return fetch("http://127.0.0.1:" + PORT + p, {
      method: "POST",
      headers: { "content-type": "application/json", "x-bridge-token": token },
      body: JSON.stringify(b || {}),
    }); };
    let out;
    if (cmd === "read") out = await (await get("/read")).json();
    else if (cmd === "selection") out = await (await get("/selection")).json();
    else if (cmd === "tabs" || cmd === "status") out = await (await get("/status")).json();
    else if (cmd === "click") out = await (await post("/click", { selector: rest[0] })).json();
    else if (cmd === "fill") out = await (await post("/fill", { selector: rest[0], value: rest.slice(1).join(" ") })).json();
    else if (cmd === "press") out = await (await post("/press", { key: rest[0] || "Enter" })).json();
    else if (cmd === "scroll") out = await (await post("/scroll", { dir: rest[0] || "down", amount: rest[1] ? Number(rest[1]) : undefined })).json();
    else if (cmd === "eval") out = await (await post("/eval", { code: rest.join(" ") })).json();
    else if (cmd === "open") out = await (await post("/open", { url: rest[0] })).json();
    console.log(JSON.stringify(out, null, 2));
    process.exit(0);
  })().catch(function (e) { console.error(String(e)); process.exit(1); });
}