"use strict";

/**
 * DSH browser bridge - content script (direct polling mode)
 *
 * Runs on every page. Polls the local bridge service (127.0.0.1:65400)
 * directly and executes actions in the page context. This avoids MV3
 * Service Worker idle suspension entirely.
 *
 * Actions: getPage, getSelection, click, fill, press, scroll, eval.
 * Also answers messages from the extension background/side panel.
 */

(() => {
  if (window.__dshBridgeContent) return;
  window.__dshBridgeContent = true;

  const MAX_TEXT = 200000;
  const MAX_LINKS = 200;
  const BRIDGE = "http://127.0.0.1:65400";

  function cssPath(el) {
    if (!(el instanceof Element)) return "";
    const parts = [];
    while (el && el.nodeType === 1 && parts.length < 5) {
      let sel = el.nodeName.toLowerCase();
      if (el.id) { sel = `#${CSS.escape(el.id)}`; parts.unshift(sel); break; }
      if (el.name) sel += `[name="${el.name}"]`;
      else if (el.placeholder) sel += `[placeholder="${el.placeholder.slice(0, 40)}"]`;
      else if (el.getAttribute("aria-label")) sel += `[aria-label="${el.getAttribute("aria-label").slice(0, 40)}"]`;
      const parent = el.parentNode;
      if (parent && parent.nodeType === 1) {
        const sibs = Array.from(parent.children).filter((c) => c.nodeName === el.nodeName);
        if (sibs.length > 1) sel += `:nth-of-type(${sibs.indexOf(el) + 1})`;
      }
      parts.unshift(sel);
      el = parent;
    }
    return parts.join(" > ");
  }

  function visible(el) {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
  }

  function getPage() {
    const title = document.title || "";
    const url = location.href;
    const sel = String(window.getSelection() || "").trim();
    let text = "";
    const body = document.body;
    if (body) {
      text = (body.innerText || "").replace(/\n{3,}/g, "\n\n").trim();
      if (text.length > MAX_TEXT) text = text.slice(0, MAX_TEXT) + `\n...(truncated, total ~${body.innerText.length} chars)`;
    }
    const links = [];
    const seen = new Set();
    for (const a of document.querySelectorAll("a[href]")) {
      if (!visible(a)) continue;
      let href;
      try { href = new URL(a.getAttribute("href"), location.href).href; } catch { continue; }
      if (!/^https?:/.test(href) || seen.has(href)) continue;
      seen.add(href);
      const label = (a.innerText || a.getAttribute("aria-label") || "").trim().slice(0, 80);
      links.push({ label, href });
      if (links.length >= MAX_LINKS) break;
    }
    const inputs = [];
    for (const el of document.querySelectorAll("input, textarea, select")) {
      if (!visible(el)) continue;
      if (["hidden", "submit", "button", "image", "file"].includes(el.type)) continue;
      inputs.push({
        tag: el.tagName.toLowerCase(),
        type: el.type || "",
        label: (el.labels && el.labels[0] && el.labels[0].innerText.trim().slice(0, 60)) ||
               el.getAttribute("aria-label") || el.placeholder || el.name || el.id || "",
        value: el.type === "password" ? "(password)" : String(el.value || "").slice(0, 120),
        selector: cssPath(el),
      });
      if (inputs.length >= 60) break;
    }
    const max = Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0);
    const scrollPct = max > 0 ? Math.round(((window.scrollY + innerHeight) / max) * 100) : 0;
    return { title, url, selection: sel, text, links, inputs, scrollPct };
  }

  function fill(selector, value) {
    const el = document.querySelector(selector);
    if (!el) return { error: `element not found: ${selector}` };
    el.focus();
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype
      : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value").set;
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return { filled: value.length };
  }

  function press(key) {
    const el = document.activeElement || document.body;
    const opts = { key, bubbles: true, cancelable: true };
    el.dispatchEvent(new KeyboardEvent("keydown", opts));
    el.dispatchEvent(new KeyboardEvent("keypress", opts));
    el.dispatchEvent(new KeyboardEvent("keyup", opts));
    return { pressed: key };
  }

  /** Unified action dispatcher used by both message listener and polling. */
  function perform(action, params) {
    params = params || {};
    try {
      switch (action) {
        case "ping": return { pong: true };
        case "getPage": return getPage();
        case "getSelection": return { text: String(window.getSelection() || "").trim() };
        case "click": {
          const el = document.querySelector(params.selector || "");
          if (!el) return { error: `element not found: ${params.selector}` };
          el.scrollIntoView({ block: "center" });
          el.click();
          return { clicked: params.selector };
        }
        case "fill": return fill(params.selector, params.value ?? "");
        case "press": return press(params.key || "Enter");
        case "scroll": {
          const d = params.dir === "up" ? -1 : 1;
          window.scrollBy({ top: d * (params.amount || 800), behavior: "instant" });
          return { scrollY: Math.round(window.scrollY) };
        }
        case "eval": {
          try {
            const r = eval(params.code);
            return { ok: true, result: typeof r === "string" ? r : (JSON.stringify(r) ?? String(r)) };
          } catch (e) { return { error: String((e && e.message) || e) }; }
        }
        default: return { error: `unknown action: ${action}` };
      }
    } catch (e) {
      return { error: String((e && e.message) || e) };
    }
  }

  /* ---------- message listener (background / sidebar) ---------- */
  try {
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (!msg || msg.type !== "dsh-cs") return;
      const data = perform(msg.action, msg.params || {});
      sendResponse({ ok: !data.error, data });
    });
  } catch (e) { /* no chrome runtime in some contexts */ }

})();
