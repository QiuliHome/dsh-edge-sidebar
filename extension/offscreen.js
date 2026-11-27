"use strict";
/**
 * DSH bridge offscreen document.
 * Offscreen documents live in the extension origin, can fetch 127.0.0.1
 * (no PNA restriction), and are NOT subject to Service Worker idle sleep.
 * They poll the local bridge and ask the SW to execute page actions.
 */
const BRIDGE = "http://127.0.0.1:65400";
let timer = null;

async function pollOnce() {
  try {
    const res = await fetch(`${BRIDGE}/poll`, { cache: "no-store", signal: AbortSignal.timeout(1500) });
    const j = await res.json();
    for (const job of (j.jobs || [])) {
      let payload;
      try {
        if (job.method === "tabs") {
          const tabs = await chrome.tabs.query({});
          payload = { tabs: tabs.map((t) => ({ id: t.id, title: t.title, url: t.url, active: t.active })) };
        } else if (job.method === "open") {
          await chrome.tabs.create({ url: job.params.url });
          payload = { opened: job.params.url };
        } else {
          // page / cs actions need a content script -> ask background
          payload = await new Promise((resolve) => {
            chrome.runtime.sendMessage({
              type: "dsh-bg:pageAction",
              action: job.method === "page" ? "getPage" : job.params.action,
              params: job.params || {},
            }, (r) => resolve(r));
          });
          if (payload && payload.ok && payload.data) payload = payload.data;
        }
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

function start() {
  if (timer) return;
  const tick = async () => { await pollOnce(); timer = setTimeout(tick, 1500); };
  tick();
}
start();
