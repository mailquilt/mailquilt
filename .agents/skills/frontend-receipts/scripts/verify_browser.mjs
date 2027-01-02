#!/usr/bin/env node
// Zero-dependency Node 20+ headless Chromium CDP verifier (--remote-debugging-pipe).
// Works on running http://localhost:* URLs OR local HTML files/directories.
// Exit codes: 0 = READY/NEEDS_WORK, 1 = BLOCKED (blocking defects found), 2 = COULD_NOT_LOOK (no Chromium / bad target).

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  constants as fsConst,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".cjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".wasm": "application/wasm",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
};

function sanitizeStateName(name) {
  return String(name || "default").trim().replace(/[^a-zA-Z0-9_-]+/g, "-") || "default";
}

function parseViewportSpec(spec) {
  const s = String(spec).trim().toLowerCase();
  const m = s.match(/^(\d+)x(\d+)$/);
  if (m) {
    const width = Number(m[1]);
    const height = Number(m[2]);
    return width >= 240 && height >= 240 ? { width, height, label: `${width}x${height}` } : null;
  }
  const width = Number(s);
  if (!Number.isFinite(width) || width < 240) return null;
  const height = width <= 420 ? 844 : 900;
  return { width, height, label: `${width}x${height}` };
}

function parseArgs(argv) {
  const opts = {
    target: "",
    viewports: [parseViewportSpec("1440"), parseViewportSpec("390")],
    themes: ["light", "dark"],
    deep: false,
    summary: false,
    out: null,
    state: "default",
    steps: [],
    blocks: [],
    expectVisible: null,
    wait: 0,
    statesFile: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--viewports" && argv[i + 1]) opts.viewports = argv[++i].split(",").map(parseViewportSpec).filter(Boolean);
    else if (a === "--themes" && argv[i + 1]) opts.themes = argv[++i].split(",").map((x) => x.trim().toLowerCase()).filter((t) => t === "light" || t === "dark");
    else if (a === "--deep") opts.deep = true;
    else if (a === "--summary") opts.summary = true;
    else if (a === "--out" && argv[i + 1]) opts.out = argv[++i];
    else if (a === "--state" && argv[i + 1]) opts.state = sanitizeStateName(argv[++i]);
    else if (a === "--step" && argv[i + 1]) opts.steps.push(argv[++i]);
    else if (a === "--block" && argv[i + 1]) opts.blocks.push(argv[++i]);
    else if (a === "--expect-visible" && argv[i + 1]) opts.expectVisible = argv[++i];
    else if (a === "--wait" && argv[i + 1]) opts.wait = Math.min(10_000, Math.max(0, Number(argv[++i]) || 0));
    else if (a === "--states" && argv[i + 1]) opts.statesFile = argv[++i];
    else if (!a.startsWith("--") && !opts.target) opts.target = a;
  }
  if (opts.deep) {
    for (const extra of ["768", "320", "844x390"]) {
      const vp = parseViewportSpec(extra);
      if (vp && !opts.viewports.some((v) => v.label === vp.label)) opts.viewports.push(vp);
    }
  }
  return opts;
}

const KEY_DEFS = {
  enter: { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 },
  escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 },
  tab: { key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 },
  space: { key: " ", code: "Space", windowsVirtualKeyCode: 32 },
  arrowdown: { key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 },
  arrowup: { key: "ArrowUp", code: "ArrowUp", windowsVirtualKeyCode: 38 },
  arrowleft: { key: "ArrowLeft", code: "ArrowLeft", windowsVirtualKeyCode: 37 },
  arrowright: { key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 },
};

async function dispatchKey(cdp, sessionId, keyName) {
  const def = KEY_DEFS[String(keyName).toLowerCase()] || { key: keyName, code: keyName, windowsVirtualKeyCode: 0 };
  await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...def }, sessionId);
  if (def.key === "Enter" || def.key === " ") {
    await cdp.send("Input.dispatchKeyEvent", { type: "char", text: def.key === " " ? " " : "\r", ...def }, sessionId);
  }
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...def }, sessionId);
}

async function runInteractiveStep(cdp, sessionId, stepStr) {
  const eq = stepStr.indexOf("=");
  const kind = (eq === -1 ? stepStr : stepStr.slice(0, eq)).trim().toLowerCase();
  const val = eq === -1 ? "" : stepStr.slice(eq + 1);

  if (kind === "wait") {
    const ms = Math.min(5000, Math.max(0, Number(val) || 200));
    await new Promise((r) => setTimeout(r, ms));
    return { ok: true };
  }
  if (kind === "type") {
    await cdp.send("Input.insertText", { text: val }, sessionId);
    return { ok: true };
  }
  if (kind === "press") {
    await dispatchKey(cdp, sessionId, val);
    await new Promise((r) => setTimeout(r, 120));
    return { ok: true };
  }
  if (kind === "click") {
    const locateExpr = `(() => {
      const targetSpec = ${JSON.stringify(val)};
      const isVis = (el) => {
        let cur = el;
        while (cur && cur.nodeType === 1) {
          const cs = getComputedStyle(cur);
          if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0) return false;
          cur = cur.parentElement;
        }
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };
      let el = null;
      if (targetSpec.startsWith("text=")) {
        const want = targetSpec.slice(5).trim().toLowerCase();
        const cands = [...document.querySelectorAll("button,a,[role='button'],[role='menuitem'],[role='tab'],[role='option'],[role='switch'],[role='checkbox'],[role='radio'],[role='combobox'],summary,label,input[type='submit'],input[type='button']")].filter(isVis);
        const matchExact = (c) => {
          const t = (c.innerText || "").trim().toLowerCase();
          const a = (c.getAttribute("aria-label") || "").trim().toLowerCase();
          const v = (c.value || "").trim().toLowerCase();
          return t === want || a === want || v === want;
        };
        const matchPart = (c) => {
          const t = (c.innerText || "").trim().toLowerCase();
          const a = (c.getAttribute("aria-label") || "").trim().toLowerCase();
          const v = (c.value || "").trim().toLowerCase();
          return t.includes(want) || a.includes(want) || v.includes(want);
        };
        el = cands.find(matchExact) || cands.find(matchPart);
      } else {
        try {
          el = [...document.querySelectorAll(targetSpec)].find(isVis) || document.querySelector(targetSpec);
        } catch {
          return { ok: false, reason: "invalid selector: " + targetSpec };
        }
      }
      if (!el) return { ok: false, reason: "target not found: " + targetSpec };
      el.scrollIntoView({ block: "center", inline: "center" });
      const r = el.getBoundingClientRect();
      const vw = window.innerWidth, vh = window.innerHeight;
      const inVp = r.width > 0 && r.height > 0 && r.left >= 0 && r.top >= 0 && r.right <= vw && r.bottom <= vh;
      if (!inVp) {
        el.click();
        return { ok: true, usedSynthetic: true };
      }
      return { ok: true, x: r.left + r.width / 2, y: r.top + r.height / 2, usedSynthetic: false };
    })()`;
    const res = await cdp.send("Runtime.evaluate", { expression: locateExpr, returnByValue: true }, sessionId);
    const info = res?.result?.value;
    if (!info || !info.ok) return info || { ok: false, reason: "click evaluation failed" };
    if (!info.usedSynthetic) {
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: info.x, y: info.y }, sessionId);
      await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: info.x, y: info.y, button: "left", clickCount: 1 }, sessionId);
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: info.x, y: info.y, button: "left", clickCount: 1 }, sessionId);
    }
    await new Promise((r) => setTimeout(r, 150));
    return { ok: true };
  }
  return { ok: false, reason: `unknown step kind '${kind}' (expected click=, type=, press=, wait=)` };
}

async function checkExpectVisible(cdp, sessionId, spec) {
  const expr = `(() => {
    const spec = ${JSON.stringify(spec)};
    const vw = window.innerWidth, vh = window.innerHeight;
    const isVisibleChain = (el) => {
      let cur = el;
      while (cur && cur.nodeType === 1) {
        const cs = getComputedStyle(cur);
        if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0) return false;
        const r = cur.getBoundingClientRect();
        if ((cs.overflow === "hidden" || cs.overflow === "clip") && r.width <= 1 && r.height <= 1) return false;
        cur = cur.parentElement;
      }
      return true;
    };
    const rectInFrame = (r) => r.width > 1 && r.height > 1 && r.bottom > 0 && r.right > 0 && r.top < vh && r.left < vw;
    if (spec.startsWith("text=")) {
      const want = spec.slice(5).trim().toLowerCase();
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        if (!node.nodeValue || !node.nodeValue.toLowerCase().includes(want)) continue;
        const el = node.parentElement;
        if (!el || !isVisibleChain(el)) continue;
        const rng = document.createRange();
        rng.selectNodeContents(node);
        if (rectInFrame(rng.getBoundingClientRect())) return { ok: true };
      }
      return { ok: false, reason: "expected text not visible in viewport: " + spec };
    }
    try {
      const list = [...document.querySelectorAll(spec)];
      if (list.some((el) => isVisibleChain(el) && rectInFrame(el.getBoundingClientRect()))) return { ok: true };
      return { ok: false, reason: "expected selector not visible in viewport: " + spec };
    } catch {
      return { ok: false, reason: "invalid expect-visible selector: " + spec };
    }
  })()`;
  const res = await cdp.send("Runtime.evaluate", { expression: expr, returnByValue: true }, sessionId);
  return res?.result?.value || { ok: false, reason: "expect-visible evaluation failed" };
}

function findChrome() {
  if (process.env.CHROME_PATH) {
    return existsSync(process.env.CHROME_PATH) ? process.env.CHROME_PATH : null;
  }
  const candidates = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  const pwBases = [
    join(homedir(), "Library", "Caches", "ms-playwright"),
    join(homedir(), ".cache", "ms-playwright"),
  ];
  for (const base of pwBases) {
    if (!existsSync(base)) continue;
    try {
      for (const entry of readdirSync(base).sort().reverse()) {
        if (!entry.startsWith("chromium")) continue;
        for (const sub of [
          join(base, entry, "chrome-mac-arm64", "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing"),
          join(base, entry, "chrome-mac", "Chromium.app", "Contents", "MacOS", "Chromium"),
          join(base, entry, "chrome-linux", "chrome"),
          join(base, entry, "chrome-headless-shell-mac-arm64", "chrome-headless-shell"),
          join(base, entry, "chrome-headless-shell-linux64", "chrome-headless-shell"),
        ]) {
          if (existsSync(sub)) return sub;
        }
      }
    } catch {}
  }
  return null;
}

function startStaticServer(targetPath) {
  const abs = realpathSync(resolve(targetPath));
  const st = statSync(abs);
  const isDirTarget = st.isDirectory();
  const rootDir = isDirTarget ? abs : dirname(abs);
  const entryName = isDirTarget ? "index.html" : basename(abs);

  const tryReadFile = (candidatePath) => {
    let real;
    try {
      real = realpathSync(candidatePath);
    } catch {
      return null;
    }
    if (real !== rootDir && !real.startsWith(rootDir + "/")) return { forbidden: true };
    let fst;
    try {
      fst = statSync(real);
    } catch {
      return null;
    }
    if (fst.isDirectory()) {
      const idxPath = join(real, "index.html");
      return existsSync(idxPath) ? tryReadFile(idxPath) : null;
    }
    const flags = fsConst.O_RDONLY | (fsConst.O_NOFOLLOW || 0);
    let fd;
    try {
      fd = openSync(real, flags);
      const data = readFileSync(fd);
      return { real, data };
    } catch {
      return null;
    } finally {
      if (fd !== undefined) {
        try { closeSync(fd); } catch {}
      }
    }
  };

  return new Promise((resolveSrv, rejectSrv) => {
    const server = http.createServer((req, res) => {
      if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405).end();
        return;
      }
      const host = String(req.headers.host || "");
      if (!/^127\.0\.0\.1(?::\d+)?$/.test(host) && !/^localhost(?::\d+)?$/.test(host)) {
        res.writeHead(403).end();
        return;
      }
      let urlPath;
      try {
        urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
      } catch {
        res.writeHead(400).end();
        return;
      }
      const rel = urlPath === "/" ? entryName : urlPath.replace(/^\/+/, "");
      if (rel.split("/").some((seg) => seg.startsWith(".") || seg === "..")) {
        res.writeHead(403).end();
        return;
      }
      let found = tryReadFile(resolve(rootDir, rel));
      // SPA history fallback for extensionless HTML navigation on directory targets
      if (!found && isDirTarget && !extname(rel) && String(req.headers.accept || "").includes("text/html")) {
        found = tryReadFile(join(rootDir, "index.html"));
      }
      if (found && found.forbidden) {
        res.writeHead(403).end();
        return;
      }
      if (!found) {
        res.writeHead(404).end();
        return;
      }
      const mime = MIME[extname(found.real).toLowerCase()] || "application/octet-stream";
      res.writeHead(200, { "Content-Type": mime, "Content-Length": found.data.length, "Cache-Control": "no-store" });
      if (req.method === "HEAD") res.end();
      else res.end(found.data);
    });
    server.on("error", rejectSrv);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolveSrv({ server, url: `http://127.0.0.1:${addr.port}/` });
    });
  });
}

class PipeCDP {
  constructor(chromePath, extraArgs = []) {
    this.profileDir = mkdtempSync(join(tmpdir(), "fe-cdp-"));
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.chunks = [];
    this.exited = false;
    this.exitPromise = null;

    this.proc = spawn(
      chromePath,
      [
        "--headless=new",
        "--remote-debugging-pipe",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-gpu",
        "--disable-dev-shm-usage",
        "--disable-background-networking",
        "--disable-extensions",
        "--mute-audio",
        ...extraArgs,
        `--user-data-dir=${this.profileDir}`,
        "about:blank",
      ],
      { stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"] }
    );

    // Drain stderr so Chrome never deadlocks on a full 64KB pipe buffer
    if (this.proc.stderr) this.proc.stderr.resume();

    this.pipeOut = this.proc.stdio[3];
    this.pipeIn = this.proc.stdio[4];
    this.pipeIn.on("data", (chunk) => this._onData(chunk));
    this.pipeOut.on("error", (err) => this._failAll(new Error(`CDP pipe write error: ${err.message}`)));
    this.pipeIn.on("error", (err) => this._failAll(new Error(`CDP pipe read error: ${err.message}`)));
    this.pipeIn.on("close", () => this._failAll(new Error("CDP pipe closed")));
    this.proc.on("error", (err) => this._failAll(new Error(`Chrome spawn error: ${err.message}`)));
    this.exitPromise = new Promise((res) => {
      this.proc.once("exit", () => {
        this.exited = true;
        this._failAll(new Error("Chrome exited unexpectedly"));
        res();
      });
    });
  }

  _failAll(err) {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
  }

  _onData(chunk) {
    this.chunks.push(chunk);
    if (!chunk.includes(0)) return;
    let buf = this.chunks.length === 1 ? this.chunks[0] : Buffer.concat(this.chunks);
    this.chunks = [];
    let offset = 0;
    let idx;
    while ((idx = buf.indexOf(0, offset)) !== -1) {
      const raw = buf.subarray(offset, idx).toString("utf8");
      offset = idx + 1;
      if (!raw) continue;
      let msg;
      try { msg = JSON.parse(raw); } catch { continue; }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve: res, reject: rej, timer } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        clearTimeout(timer);
        if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
        else res(msg.result);
      } else if (msg.method) {
        const cbs = this.listeners.get(msg.method);
        if (cbs) {
          for (const cb of [...cbs]) cb(msg.params, msg.sessionId);
        }
      }
    }
    if (offset < buf.length) {
      // Copy remainder to avoid retaining large PNG slab
      this.chunks.push(Buffer.from(buf.subarray(offset)));
    }
  }

  on(method, cb) {
    if (!this.listeners.has(method)) this.listeners.set(method, new Set());
    this.listeners.get(method).add(cb);
    return () => this.off(method, cb);
  }

  off(method, cb) {
    const s = this.listeners.get(method);
    if (s) s.delete(cb);
  }

  once(method, cb) {
    const wrapped = (p, sid) => {
      this.off(method, wrapped);
      cb(p, sid);
    };
    return this.on(method, wrapped);
  }

  send(method, params = {}, sessionId = undefined, timeoutMs = 12000) {
    if (this.exited) return Promise.reject(new Error(`Chrome already exited before ${method}`));
    const id = this.nextId++;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    return new Promise((resolveCall, rejectCall) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectCall(new Error(`CDP timeout on ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolveCall, reject: rejectCall, timer });
      try {
        this.pipeOut.write(JSON.stringify(payload) + "\0");
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        rejectCall(err);
      }
    });
  }

  async close() {
    try { if (!this.exited) await this.send("Browser.close", {}, undefined, 1500); } catch {}
    try { if (!this.exited) this.proc.kill("SIGKILL"); } catch {}
    if (this.exitPromise) {
      await Promise.race([this.exitPromise, new Promise((r) => setTimeout(r, 1000))]);
    }
    try { rmSync(this.profileDir, { recursive: true, force: true }); } catch {}
  }
}

function waitForLoad(cdp, sessionId, timeoutMs = 5000) {
  return new Promise((res) => {
    const off = cdp.on("Page.loadEventFired", (_, sid) => {
      if (sid === sessionId) {
        clearTimeout(t);
        off();
        res(true);
      }
    });
    const t = setTimeout(() => {
      off();
      res(false);
    }, timeoutMs);
  });
}

// Self-contained in-page audit function (runs inside isolated world)
const AUDIT_SCRIPT = `(async function(opts) {
  const findings = [];
  const add = (rule, severity, msg, selector = "") => findings.push({ rule, severity, msg, selector });

  try { await Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 4000))]); } catch {}
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

  const vw = document.documentElement.clientWidth || window.innerWidth;
  const vh = document.documentElement.clientHeight || window.innerHeight;
  const isRTL = getComputedStyle(document.documentElement).direction === "rtl";

  const selOf = (el) => {
    if (!el || el.nodeType !== 1) return "";
    if (el.id) return "#" + el.id;
    const cls = typeof el.className === "string" ? el.className.trim().split(/\\s+/).slice(0, 2).join(".") : "";
    return el.tagName.toLowerCase() + (cls ? "." + cls : "");
  };

  const isVisEl = (el) => {
    let cur = el;
    while (cur && cur.nodeType === 1) {
      const cs = getComputedStyle(cur);
      if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0) return false;
      cur = cur.parentElement;
    }
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };

  const activeModal = [...document.querySelectorAll("dialog[open], [role='dialog'][aria-modal='true'], [role='alertdialog']")].find(isVisEl) || null;

  // 0. Capture clean visibleNodes & session-window CLS BEFORE any probes mutate DOM/focus
  const visibleNodes = [...document.querySelectorAll("h1,h2,h3,h4,p,li,td,th,button,a,input,select,textarea,img,svg,canvas,video,table,article,main,section")].filter(el => {
    if (!isVisEl(el)) return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  }).length + ((document.body && document.body.innerText && document.body.innerText.trim().length > 0) ? 1 : 0);
  const preProbeCls = Number(window.__feClsMax || 0);

  // 1. Horizontal overflow + UNCLIP check (only when html/body uses overflow-x: hidden, NOT overflow-x: clip!)
  const sw = Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0);
  const boundedByClippingAncestor = (el) => {
    let p = el.parentElement;
    while (p && p !== document.body && p !== document.documentElement) {
      const cs = getComputedStyle(p);
      if (cs.overflowX === "auto" || cs.overflowX === "scroll" || cs.overflowX === "hidden" || cs.overflowX === "clip") {
        const pr = p.getBoundingClientRect();
        if (pr.right <= vw + 1 && pr.left >= -1) return true;
      }
      p = p.parentElement;
    }
    return false;
  };
  if (sw > vw + 1) {
    let culprit = "";
    let worst = 0;
    for (const el of document.querySelectorAll("body *")) {
      if (!isVisEl(el) || boundedByClippingAncestor(el)) continue;
      const r = el.getBoundingClientRect();
      const over = isRTL ? -r.left : (r.right - vw);
      if (over > worst + 1) { worst = over; culprit = selOf(el); }
    }
    add("layout/horizontal-overflow", "blocker", \`Document overflows viewport by \${Math.round(sw - vw)}px (scrollWidth=\${sw} > clientWidth=\${vw})\`, culprit);
  } else {
    const htmlOx = getComputedStyle(document.documentElement).overflowX;
    const bodyOx = document.body ? getComputedStyle(document.body).overflowX : "visible";
    if (htmlOx === "hidden" || bodyOx === "hidden") {
      const s = document.createElement("style");
      s.textContent = "html,body{overflow-x:visible!important;}";
      document.head.appendChild(s);
      const swUnclipped = Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0);
      s.remove();
      if (swUnclipped > vw + 2) {
        add("layout/masked-overflow-hidden", "high", \`Hidden overflow masked by html/body overflow-x:hidden (unclipped scrollWidth=\${swUnclipped} > \${vw})\`);
      }
    }
  }

  // 2. 64-bit float color math (WCAG 2.2 + APCA 0.0.98G-4g) + Canvas 2D CSS Color 4 fallback
  const lin = (c) => c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = 1;
  colorCanvas.height = 1;
  const colorCtx = colorCanvas.getContext("2d", { willReadFrequently: true });
  const colorCache = new Map();
  const parseRgba = (str) => {
    if (!str || str === "transparent") return [0, 0, 0, 0];
    if (colorCache.has(str)) return colorCache.get(str);
    let out = null;
    const num = "([+-]?(?:\\\\d+(?:\\\\.\\\\d+)?|\\\\.\\\\d+)(?:e[+-]?\\\\d+)?)";
    let m = str.match(new RegExp("^rgba?\\\\(\\\\s*" + num + "(%?)\\\\s*[,\\\\s]\\\\s*" + num + "(%?)\\\\s*[,\\\\s]\\\\s*" + num + "(%?)(?:\\\\s*[,/]\\\\s*" + num + "(%?))?\\\\s*\\\\)$", "i"));
    if (m) {
      const ch = (v, pct) => pct ? Math.max(0, Math.min(1, +v / 100)) : Math.max(0, Math.min(1, +v / 255));
      const al = m[7] === undefined ? 1 : (m[8] ? +m[7] / 100 : +m[7]);
      out = [ch(m[1], m[2]), ch(m[3], m[4]), ch(m[5], m[6]), Math.max(0, Math.min(1, al))];
    }
    if (!out) {
      m = str.match(new RegExp("^oklch\\\\(\\\\s*" + num + "(%?)\\\\s+" + num + "(%?)\\\\s+(" + num + "|none)(deg|rad|turn|grad)?(?:\\\\s*/\\\\s*" + num + "(%?))?\\\\s*\\\\)$", "i"));
      if (m) {
        const L = +m[1] / (m[2] ? 100 : 1);
        const C = +m[3] * (m[4] ? 0.004 : 1);
        let Hdeg = m[5].toLowerCase() === "none" ? 0 : +m[5];
        const unit = (m[7] || "deg").toLowerCase();
        if (unit === "rad") Hdeg = Hdeg * 180 / Math.PI;
        else if (unit === "turn") Hdeg = Hdeg * 360;
        else if (unit === "grad") Hdeg = Hdeg * 0.9;
        const H = Hdeg * Math.PI / 180;
        const a = C * Math.cos(H), b = C * Math.sin(H);
        const l = Math.pow(L + 0.3963377774*a + 0.2158037573*b, 3);
        const m_ = Math.pow(L - 0.1055613458*a - 0.0638541728*b, 3);
        const s = Math.pow(L - 0.0894841775*a - 1.2914855480*b, 3);
        const gam = (x) => { x = Math.max(0, Math.min(1, x)); return x <= 0.0031308 ? 12.92*x : 1.055*Math.pow(x, 1/2.4) - 0.055; };
        const al = m[8] === undefined ? 1 : (m[9] ? +m[8] / 100 : +m[8]);
        out = [
          gam(4.0767416621*l - 3.3077115913*m_ + 0.2309699292*s),
          gam(-1.2684380046*l + 2.6097574011*m_ - 0.3413193965*s),
          gam(-0.0041960863*l - 0.7034186147*m_ + 1.7076147010*s),
          Math.max(0, Math.min(1, al)),
        ];
      }
    }
    if (!out && colorCtx) {
      colorCtx.clearRect(0, 0, 1, 1);
      colorCtx.fillStyle = "#010203";
      colorCtx.fillStyle = str;
      if (colorCtx.fillStyle === "#010203" && str.toLowerCase() !== "#010203") {
        out = null;
      } else {
        colorCtx.fillRect(0, 0, 1, 1);
        const d = colorCtx.getImageData(0, 0, 1, 1).data;
        out = [d[0]/255, d[1]/255, d[2]/255, d[3]/255];
      }
    }
    colorCache.set(str, out);
    return out;
  };
  const compOver = (fg, bg) => {
    const outA = fg[3] + bg[3] * (1 - fg[3]);
    if (outA <= 1e-9) return [0, 0, 0, 0];
    return [
      (fg[0]*fg[3] + bg[0]*bg[3]*(1 - fg[3])) / outA,
      (fg[1]*fg[3] + bg[1]*bg[3]*(1 - fg[3])) / outA,
      (fg[2]*fg[3] + bg[2]*bg[3]*(1 - fg[3])) / outA,
      outA
    ];
  };
  const wcag = (fg, bg) => {
    const f = fg[3] < 0.999 ? compOver(fg, bg) : fg;
    const yf = 0.2126*lin(f[0]) + 0.7152*lin(f[1]) + 0.0722*lin(f[2]);
    const yb = 0.2126*lin(bg[0]) + 0.7152*lin(bg[1]) + 0.0722*lin(bg[2]);
    return (Math.max(yf, yb) + 0.05) / (Math.min(yf, yb) + 0.05);
  };
  const apca = (fg, bg) => {
    const f = fg[3] < 0.999 ? compOver(fg, bg) : fg;
    const ya = (c) => { const y = 0.2126729*Math.pow(c[0],2.4) + 0.7151522*Math.pow(c[1],2.4) + 0.0721750*Math.pow(c[2],2.4); return y < 0.022 ? y + Math.pow(0.022 - y, 1.414) : y; };
    const yt = ya(f), yb = ya(bg);
    if (Math.abs(yb - yt) < 0.0005) return 0;
    if (yb > yt) { const s = (Math.pow(yb, 0.56) - Math.pow(yt, 0.57))*1.14; return s < 0.1 ? 0 : (s - 0.027)*100; }
    const s = (Math.pow(yb, 0.65) - Math.pow(yt, 0.62))*1.14;
    return s > -0.1 ? 0 : (s + 0.027)*100;
  };

  // True root canvas: Chromium only paints dark default canvas when color-scheme includes dark
  const docScheme = (getComputedStyle(document.documentElement).colorScheme || "").toLowerCase();
  const rootCanvas = (opts.theme === "dark" && docScheme.includes("dark")) ? [0.07, 0.07, 0.09, 1] : [1, 1, 1, 1];

  // Exact isolated-group opacity compositing + sibling media/scrim detection
  const resolveFgBg = (el, fg) => {
    let fgAcc = [fg[0], fg[1], fg[2], fg[3]];
    let bgAcc = [0, 0, 0, 0];
    let hasBgImg = false;
    let cur = el;
    while (cur && cur.nodeType === 1) {
      const cs = getComputedStyle(cur);
      if (cs.backgroundImage && cs.backgroundImage !== "none") hasBgImg = true;
      const r = cur.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        for (const pseudo of ["::after", "::before"]) {
          const ps = getComputedStyle(cur, pseudo);
          const pop = parseFloat(ps.opacity);
          if (ps.content === "none" || ps.display === "none" || ps.visibility === "hidden" || !(pop > 0)) continue;
          if (ps.position !== "absolute" && ps.position !== "fixed") continue;
          const pw = parseFloat(ps.width) || 0, ph = parseFloat(ps.height) || 0;
          if (pw >= r.width * 0.85 && ph >= r.height * 0.85) {
            if (ps.backgroundImage && ps.backgroundImage !== "none") hasBgImg = true;
            const pbg = parseRgba(ps.backgroundColor);
            if (pbg && pbg[3] > 0) {
              const pc = [pbg[0], pbg[1], pbg[2], pbg[3] * Math.min(1, pop)];
              fgAcc = compOver(fgAcc, pc);
              bgAcc = compOver(bgAcc, pc);
            }
          }
        }
      }
      const bg = parseRgba(cs.backgroundColor);
      if (bg && bg[3] > 0) {
        fgAcc = compOver(fgAcc, bg);
        bgAcc = compOver(bgAcc, bg);
      }
      const op = parseFloat(cs.opacity);
      if (!isNaN(op) && op < 1) {
        fgAcc = [fgAcc[0], fgAcc[1], fgAcc[2], fgAcc[3] * op];
        bgAcc = [bgAcc[0], bgAcc[1], bgAcc[2], bgAcc[3] * op];
      }
      cur = cur.parentElement;
    }
    // Check sibling positioned media/scrim layers behind el at its center point
    const er = el.getBoundingClientRect();
    const cx = er.left + er.width / 2, cy = er.top + er.height / 2;
    if (cx >= 0 && cy >= 0 && cx <= vw && cy <= vh && document.elementsFromPoint) {
      for (const hit of document.elementsFromPoint(cx, cy)) {
        if (hit === el || el.contains(hit) || hit.contains(el)) continue;
        if (hit.matches("img, video, canvas, svg")) { hasBgImg = true; break; }
        const hcs = getComputedStyle(hit);
        if (hcs.backgroundImage && hcs.backgroundImage !== "none") { hasBgImg = true; break; }
      }
    }
    return { fg: compOver(fgAcc, rootCanvas), bg: compOver(bgAcc, rootCanvas), hasBgImg };
  };

  // Sample up to 220 visible text elements (scoped to activeModal if open)
  const textRoot = activeModal || document.body;
  const textRects = [];
  let contrastFails = 0;
  let clipFails = 0;
  const walker = document.createTreeWalker(textRoot, NodeFilter.SHOW_TEXT);
  let node, scanned = 0;
  while ((node = walker.nextNode()) && scanned < 220) {
    if (!node.nodeValue || !node.nodeValue.trim()) continue;
    const el = node.parentElement;
    if (!el || el.closest("script,style,noscript,svg,[aria-hidden='true'],[inert],.sr-only,.visually-hidden")) continue;
    if (!isVisEl(el)) continue;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) continue;
    scanned++;

    if (!el.closest(":disabled, [aria-disabled='true'], [inert]")) {
      const fgRaw = parseRgba(cs.color);
      if (fgRaw) {
        const { fg, bg, hasBgImg } = resolveFgBg(el, fgRaw);
        if (!hasBgImg) {
          const fz = parseFloat(cs.fontSize) || 16;
          const fw = parseInt(cs.fontWeight, 10) || 400;
          const isLarge = fz >= 24 || (fz >= 18.66 && fw >= 700);
          const isControl = Boolean(el.closest("button, a, [role='button'], [role='tab'], label, small, figcaption"));
          const cr = wcag(fg, bg);
          const lc = Math.abs(apca(fg, bg));
          const minCr = isLarge ? 3.0 : 4.5;
          const minLc = isLarge ? 45 : (isControl ? 60 : 75);
          if (cr < minCr && contrastFails < 8) {
            contrastFails++;
            add("a11y/rendered-contrast-wcag", "blocker", \`Contrast \${cr.toFixed(2)}:1 < \${minCr}:1 (|Lc|=\${lc.toFixed(1)}) on "\${node.nodeValue.trim().slice(0, 32)}"\`, selOf(el));
          } else if (lc < minLc && contrastFails < 8) {
            contrastFails++;
            add("a11y/rendered-contrast-apca", "high", \`Passes WCAG (\${cr.toFixed(2)}:1) but fails APCA floor (|Lc|=\${lc.toFixed(1)} < \${minLc}) on "\${node.nodeValue.trim().slice(0, 32)}"\`, selOf(el));
          }
        }
      }
    }

    if ((cs.overflowX === "hidden" || cs.overflowX === "clip") && el.scrollWidth > el.clientWidth + 2 && cs.textOverflow !== "ellipsis" && clipFails < 5) {
      clipFails++;
      add("layout/clipped-text", "high", \`Text horizontally clipped (scrollWidth=\${el.scrollWidth} > clientWidth=\${el.clientWidth}) without ellipsis\`, selOf(el));
    }

    const range = document.createRange();
    range.selectNodeContents(node);
    const lh = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) || 16) * 1.2;
    const fz = parseFloat(cs.fontSize) || 16;
    const padY = Math.min(4, Math.max(1.5, (lh - fz) / 2));
    for (const lr of range.getClientRects()) {
      if (lr.width > 4 && lr.height > 4 && lr.bottom > 0 && lr.top < vh) {
        textRects.push({
          el,
          r: { left: lr.left, right: lr.right, top: lr.top + padY, bottom: lr.bottom - padY, width: lr.width, height: Math.max(1, lr.height - 2 * padY) },
        });
      }
    }
  }

  // Non-ancestor text overlap check (with occlusion check)
  let overlaps = 0;
  for (let i = 0; i < Math.min(textRects.length, 120) && overlaps < 4; i++) {
    for (let j = i + 1; j < Math.min(textRects.length, 120); j++) {
      const a = textRects[i], b = textRects[j];
      if (a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const ix = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const iy = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (ix > 4 && iy > 4) {
        const minA = Math.min(a.r.width * a.r.height, b.r.width * b.r.height);
        if ((ix * iy) / Math.max(1, minA) > 0.18) {
          const cx = Math.max(a.r.left, b.r.left) + ix / 2;
          const cy = Math.max(a.r.top, b.r.top) + iy / 2;
          const hits = document.elementsFromPoint ? document.elementsFromPoint(cx, cy) : [];
          // Skip if one element sits behind an opaque sticky/fixed/dialog layer
          const topHit = hits[0];
          if (topHit && topHit.closest("dialog, [role='dialog'], header, nav") && !(a.el.closest("dialog, header, nav") === b.el.closest("dialog, header, nav"))) continue;
          overlaps++;
          add("layout/text-overlap", "high", \`Text overlap (\${Math.round(ix)}x\${Math.round(iy)}px) between \${selOf(a.el)} and \${selOf(b.el)}\`, selOf(a.el));
          break;
        }
      }
    }
  }

  // 3. Touch targets (WCAG 2.5.8 24x24 + 24px spacing math) & mobile text-input >=16px
  const scopeRoot = activeModal || document;
  const interactives = [...scopeRoot.querySelectorAll("a[href],button,input:not([type='hidden']),select,textarea,[role='button'],[role='tab'],[role='checkbox'],[role='switch']")].filter(el => {
    if (el.closest("[inert], [aria-hidden='true']")) return false;
    if (!isVisEl(el)) return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  });
  const boxes = interactives.map(el => ({ el, r: el.getBoundingClientRect(), cs: getComputedStyle(el) }));
  const TEXT_INPUT_TYPES = new Set(["", "text", "email", "password", "search", "tel", "url", "number", "date", "datetime-local", "month", "time", "week"]);
  let targetFails = 0;
  for (let i = 0; i < boxes.length; i++) {
    const { el, r, cs } = boxes[i];
    const isTextEntry = el.tagName === "SELECT" || el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && TEXT_INPUT_TYPES.has((el.getAttribute("type") || "").toLowerCase()));
    if ((vw <= 420 || vh <= 420) && isTextEntry) {
      const fz = parseFloat(cs.fontSize) || 16;
      if (fz < 16) add("mobile/input-auto-zoom", "high", \`Input computed font-size is \${fz.toFixed(1)}px (<16px triggers iOS Safari auto-zoom)\`, selOf(el));
    }
    if (r.width >= 24 && r.height >= 24) continue;
    if (el.tagName === "A" && cs.display === "inline") continue;
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    let collides = false;
    for (let j = 0; j < boxes.length; j++) {
      if (i === j) continue;
      const o = boxes[j].r;
      const ox = o.left + o.width / 2, oy = o.top + o.height / 2;
      // WCAG 2.5.8: two undersized targets must have centers >= 24px apart (d2 >= 576)
      if ((o.width < 24 || o.height < 24) && ((cx - ox) ** 2 + (cy - oy) ** 2) < 576) {
        collides = true;
        break;
      }
      const nx = Math.max(o.left, Math.min(cx, o.right));
      const ny = Math.max(o.top, Math.min(cy, o.bottom));
      if ((cx - nx) ** 2 + (cy - ny) ** 2 < 144) { collides = true; break; }
    }
    if (collides && targetFails < 5) {
      targetFails++;
      add("a11y/target-size-258", "high", \`Control \${Math.round(r.width)}x\${Math.round(r.height)}px < 24x24px and fails 24px spacing clearance (WCAG 2.5.8)\`, selOf(el));
    }
  }

  // 4. Images & aspect-ratio distortion (exempt off-screen loading="lazy" images!)
  const imgSrcs = new Map();
  for (const img of document.querySelectorAll("img")) {
    if (!isVisEl(img)) continue;
    const r = img.getBoundingClientRect();
    if (img.loading === "lazy" && r.top > vh * 1.5 && !img.complete) continue;
    if (!img.complete || img.naturalWidth === 0) {
      add("media/broken-image", "blocker", \`Broken image (naturalWidth=0): \${img.getAttribute("src") || "(empty)"}\`, selOf(img));
      continue;
    }
    if (r.width >= 48 && r.height >= 48) {
      imgSrcs.set(img.currentSrc, (imgSrcs.get(img.currentSrc) || 0) + 1);
      const cs = getComputedStyle(img);
      if (cs.objectFit === "fill") {
        const sx = r.width / img.naturalWidth, sy = r.height / img.naturalHeight;
        const dist = Math.max(sx / sy, sy / sx);
        if (dist > 1.15) add("media/aspect-distortion", "high", \`Image stretched (distortion=\${dist.toFixed(2)}x > 1.15) with object-fit: fill\`, selOf(img));
      }
    }
  }
  for (const [src, cnt] of imgSrcs) {
    if (cnt >= 2) add("visual/duplicate-photo", "low", \`Identical photo rendered \${cnt} times on one screen (\${src.slice(0, 60)})\`);
  }

  // 5. Webfont load status
  for (const f of document.fonts) {
    if (f.status === "error") add("font/failed-load", "high", \`Webfont failed to load: \${f.family}\`);
  }

  // 6. Snapshot unfocused focus-indicator styles for real CDP Tab walk (runs right after AUDIT_SCRIPT)
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  const focusSnap = (el) => {
    const cs = getComputedStyle(el);
    const bef = getComputedStyle(el, "::before");
    const aft = getComputedStyle(el, "::after");
    const p = el.parentElement ? getComputedStyle(el.parentElement) : null;
    return [
      cs.outlineStyle, cs.outlineWidth, cs.outlineColor, cs.boxShadow, cs.borderColor, cs.backgroundColor,
      bef.outlineWidth, bef.boxShadow, aft.outlineWidth, aft.boxShadow,
      p ? p.outlineWidth + "|" + p.boxShadow : "",
    ].join("|");
  };
  window.__feFocusSnaps = new WeakMap();
  for (const el of interactives) window.__feFocusSnaps.set(el, focusSnap(el));

  // 7. Interactive ARIA mutation + visual delta check (non-GET requests blocked by CDP Fetch during this call)
  if (!opts.skipInteractiveProbe) {
    const stateful = [...scopeRoot.querySelectorAll("[aria-expanded],[aria-pressed],[aria-checked],[aria-selected],[aria-sort]")].filter(el => {
      if (!isVisEl(el) || el.closest(":disabled,[aria-disabled='true'],[inert]")) return false;
      // Clicking an already-selected tab or checked radio is legitimately a no-op!
      if (el.getAttribute("aria-selected") === "true") return false;
      if (el.getAttribute("role") === "radio" && el.getAttribute("aria-checked") === "true") return false;
      return true;
    }).slice(0, 6);
    for (const el of stateful) {
      const attrName = ["aria-expanded","aria-pressed","aria-checked","aria-selected","aria-sort"].find(a => el.hasAttribute(a));
      const beforeAttr = el.getAttribute(attrName);
      const beforeText = (document.body.innerText || "").slice(0, 2000);
      const beforeStyle = getComputedStyle(el).backgroundColor + "|" + getComputedStyle(el).color + "|" + el.innerText;
      try { el.click(); } catch { continue; }
      await new Promise(r => requestAnimationFrame(r));
      const afterAttr = el.getAttribute(attrName);
      const afterText = (document.body.innerText || "").slice(0, 2000);
      const afterStyle = getComputedStyle(el).backgroundColor + "|" + getComputedStyle(el).color + "|" + el.innerText;
      if (beforeAttr === afterAttr && beforeText === afterText && beforeStyle === afterStyle) {
        add("ux/dead-aria-control", "high", \`Control declaring \${attrName}="\${beforeAttr}" caused zero DOM, ARIA, or visual change on click\`, selOf(el));
      }
      try { el.click(); } catch {}
    }
  }

  // 8. Visual-finish hints
  const h1 = document.querySelector("h1");
  if (h1 && vw >= 1000 && isVisEl(h1)) {
    const hr = document.createRange();
    hr.selectNodeContents(h1);
    const lines = new Set([...hr.getClientRects()].map(x => Math.round(x.top / 6))).size;
    if (lines > 2) add("visual/h1-line-overflow", "low", \`Desktop <h1> wraps to \${lines} lines (>2); tighten display copy or scale\`, selOf(h1));
  }
  for (const svg of document.querySelectorAll("svg")) {
    const sr = svg.getBoundingClientRect();
    if (sr.width < 180) continue;
    let tiny = 0;
    for (const t of svg.querySelectorAll("text")) {
      if ((parseFloat(getComputedStyle(t).fontSize) || 12) < 10.5) tiny++;
    }
    if (tiny >= 3) add("dataviz/micro-svg-labels", "medium", \`Chart/diagram <svg> has \${tiny} unreadable labels (<10.5px; floor is 12px)\`, selOf(svg));
  }

  // 9. Scoped horizontal overflow inside open dialogs, sheets, and alertdialogs
  let ovFails = 0;
  for (const ov of document.querySelectorAll("dialog[open], [role='dialog'], [role='alertdialog']")) {
    if (!isVisEl(ov)) continue;
    const ocs = getComputedStyle(ov);
    const or_ = ov.getBoundingClientRect();
    const oDiff = Math.round(ov.scrollWidth - ov.clientWidth);
    if (oDiff > 1 && ocs.overflowX !== "auto" && ocs.overflowX !== "scroll" && ovFails < 5) {
      ovFails++;
      add("layout/overlay-overflow", "high", \`Open overlay overflows internally by \${oDiff}px (scrollWidth=\${ov.scrollWidth} > clientWidth=\${ov.clientWidth})\`, selOf(ov));
    }
    for (const ctrl of ov.querySelectorAll("button, input:not([type='hidden']), select, textarea")) {
      if (!isVisEl(ctrl) || ovFails >= 5) continue;
      const cr = ctrl.getBoundingClientRect();
      const excess = Math.max(Math.round(cr.right - or_.right), Math.round(or_.left - cr.left));
      if (excess > 2) {
        ovFails++;
        add("layout/overlay-overflow", "high", \`Control \${selOf(ctrl)} clips \${excess}px past open overlay edge\`, selOf(ctrl));
      }
    }
  }

  // 10. Horizontal sibling control height parity (<=2.5px delta on same row; exempt transparent borderless ghost buttons)
  const isGhostBtn = (el, cs) => {
    if (el.tagName !== "BUTTON") return false;
    const bg = parseRgba(cs.backgroundColor);
    const bw = (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
    return (!bg || bg[3] < 0.05) && bw === 0;
  };
  const rowCtrls = boxes.filter(({ el, r, cs }) =>
    r.height >= 20 && r.height <= 64
    && el.matches("button, input:not([type='checkbox']):not([type='radio']):not([type='range']), select, [role='tab']")
    && !isGhostBtn(el, cs)
  );
  let heightFails = 0;
  const seenHeightPairs = new Set();
  for (let i = 0; i < rowCtrls.length && heightFails < 5; i++) {
    const a = rowCtrls[i];
    const cyA = a.r.top + a.r.height / 2;
    for (let j = i + 1; j < rowCtrls.length && heightFails < 5; j++) {
      const b = rowCtrls[j];
      const pa = a.el.parentElement, pb = b.el.parentElement;
      const sameGroup = pa && pb && (pa === pb || (pa.parentElement === pb.parentElement && !pa.querySelector("label") && !pb.querySelector("label") && pa.getBoundingClientRect().height <= 64 && pb.getBoundingClientRect().height <= 64));
      if (!sameGroup) continue;
      const cyB = b.r.top + b.r.height / 2;
      const gap = Math.max(b.r.left - a.r.right, a.r.left - b.r.right);
      const diff = Math.abs(a.r.height - b.r.height);
      if (Math.abs(cyA - cyB) <= 10 && gap >= -1 && gap <= 24 && diff >= 2.5) {
        const key = \`\${selOf(a.el)}|\${Math.round(a.r.height)}|\${selOf(b.el)}|\${Math.round(b.r.height)}\`;
        if (!seenHeightPairs.has(key)) {
          seenHeightPairs.add(key);
          heightFails++;
          add("layout/sibling-height-mismatch", "medium", \`Adjacent row controls differ by \${Math.round(diff)}px (\${selOf(a.el)}=\${Math.round(a.r.height)}px vs \${selOf(b.el)}=\${Math.round(b.r.height)}px)\`, selOf(a.el));
        }
      }
    }
  }

  // 11. Stacked or touching dual horizontal borders (0.5-2.5px apart, >=120px wide; exempt tables & active tab indicators)
  const hLines = [];
  for (const el of scopeRoot.querySelectorAll("*")) {
    if (!isVisEl(el)) continue;
    if (el.matches("[role='tab'], [aria-selected='true'], [aria-current]")) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 120) continue;
    const tbl = el.closest("table");
    if (tbl) {
      const tcs = getComputedStyle(tbl);
      if (tcs.borderCollapse === "collapse" || tcs.borderSpacing === "0px 0px") continue;
    }
    const cs = getComputedStyle(el);
    const tw = parseFloat(cs.borderTopWidth) || 0, bw = parseFloat(cs.borderBottomWidth) || 0;
    const tc = parseRgba(cs.borderTopColor), bc = parseRgba(cs.borderBottomColor);
    if (tw >= 0.75 && cs.borderTopStyle === "solid" && tc && tc[3] > 0.05) hLines.push({ el, l: r.left, r: r.right, y: r.top });
    if (bw >= 0.75 && cs.borderBottomStyle === "solid" && bc && bc[3] > 0.05) hLines.push({ el, l: r.left, r: r.right, y: r.bottom });
  }
  hLines.sort((a, b) => a.y - b.y);
  let dualFails = 0;
  const seenDualY = new Set();
  for (let i = 0; i < hLines.length && dualFails < 4; i++) {
    for (let j = i + 1; j < hLines.length && dualFails < 4; j++) {
      const dy = hLines[j].y - hLines[i].y;
      if (dy > 2.5) break;
      if (dy < 0.5 || hLines[i].el === hLines[j].el) continue;
      const ovW = Math.min(hLines[i].r, hLines[j].r) - Math.max(hLines[i].l, hLines[j].l);
      const yBkt = Math.round(hLines[i].y / 4);
      if (ovW >= 120 && !seenDualY.has(yBkt)) {
        seenDualY.add(yBkt);
        dualFails++;
        add("layout/dual-border", "low", \`Stacked dual horizontal hairlines \${dy.toFixed(1)}px apart (overlap \${Math.round(ovW)}px at y=\${Math.round(hLines[i].y)})\`, selOf(hLines[j].el));
      }
    }
  }

  return { vw, vh, scrollWidth: sw, visibleNodes, cls: preProbeCls, findings };
})`;

const THEME_TOGGLE_SCRIPT = `(theme) => {
  const seenSheets = new Set();
  const matches = { dotDark: false, themeDark: false, dataTheme: false, dataMode: false, dataColorScheme: false, dataBsTheme: false, dataMantine: false, bodyDark: false };
  const scanRules = (rules) => {
    for (const r of rules) {
      if (r.styleSheet && !seenSheets.has(r.styleSheet)) {
        seenSheets.add(r.styleSheet);
        try { scanRules(r.styleSheet.cssRules); } catch {}
      }
      if (r.cssRules) scanRules(r.cssRules);
      const txt = r.selectorText || "";
      if (!txt) continue;
      if (/(?:^|[\\s,])(?:html|:root)?\\.dark(?![-\\w])/.test(txt)) matches.dotDark = true;
      if (/body\\.dark(?![-\\w])/.test(txt)) matches.bodyDark = true;
      if (/\\.theme-dark(?![-\\w])/.test(txt)) matches.themeDark = true;
      if (/data-theme\\s*=\\s*['"]?dark/i.test(txt)) matches.dataTheme = true;
      if (/data-mode\\s*=\\s*['"]?dark/i.test(txt)) matches.dataMode = true;
      if (/data-color-scheme\\s*=\\s*['"]?dark/i.test(txt)) matches.dataColorScheme = true;
      if (/data-bs-theme\\s*=\\s*['"]?dark/i.test(txt)) matches.dataBsTheme = true;
      if (/data-mantine-color-scheme\\s*=\\s*['"]?dark/i.test(txt)) matches.dataMantine = true;
    }
  };
  for (const ss of document.styleSheets) {
    if (seenSheets.has(ss)) continue;
    seenSheets.add(ss);
    try { scanRules(ss.cssRules); } catch {}
  }
  const html = document.documentElement;
  const body = document.body;
  if (theme === "dark") {
    if (matches.dotDark) html.classList.add("dark");
    if (matches.bodyDark && body) body.classList.add("dark");
    if (matches.themeDark) html.classList.add("theme-dark");
    if (matches.dataTheme) html.setAttribute("data-theme", "dark");
    if (matches.dataMode) html.setAttribute("data-mode", "dark");
    if (matches.dataColorScheme) html.setAttribute("data-color-scheme", "dark");
    if (matches.dataBsTheme) html.setAttribute("data-bs-theme", "dark");
    if (matches.dataMantine) html.setAttribute("data-mantine-color-scheme", "dark");
  } else {
    html.classList.remove("dark", "theme-dark");
    if (body) body.classList.remove("dark", "theme-dark");
    if (html.getAttribute("data-theme") === "dark") html.setAttribute("data-theme", "light");
    if (html.getAttribute("data-mode") === "dark") html.setAttribute("data-mode", "light");
    if (html.getAttribute("data-color-scheme") === "dark") html.setAttribute("data-color-scheme", "light");
    if (html.getAttribute("data-bs-theme") === "dark") html.setAttribute("data-bs-theme", "light");
    if (html.getAttribute("data-mantine-color-scheme") === "dark") html.setAttribute("data-mantine-color-scheme", "light");
  }
}`;

function writeFailClosed(opts, tier, reason) {
  const payload = { tool: "verify_browser.mjs", tier, gate: "COULD_NOT_LOOK", reason };
  if (opts.out) {
    mkdirSync(opts.out, { recursive: true });
    writeFileSync(join(opts.out, "verify.json"), JSON.stringify(payload, null, 2) + "\n", "utf8");
  }
  console.log(JSON.stringify(payload, null, 2));
  process.exit(2);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.target) {
    console.error("Usage: verify_browser.mjs <url-or-html> [--viewports 1440,390] [--themes light,dark] [--deep] [--state name] [--step action] [--block pattern] [--expect-visible sel] [--states file.json] [--summary] [--out dir]");
    process.exit(2);
  }
  if (!opts.viewports.length || !opts.themes.length) {
    writeFailClosed(opts, "L1_BAD_ARGS", "No valid viewports or themes supplied");
  }

  // Validate --states BEFORE spawning Chrome or static server so nothing leaks on bad input
  let stateJobs = [{
    name: opts.state,
    path: "",
    steps: opts.steps,
    blocks: opts.blocks,
    expectVisible: opts.expectVisible,
    wait: opts.wait,
    viewports: opts.viewports,
    themes: opts.themes,
  }];
  if (opts.statesFile) {
    let rawStates;
    try {
      rawStates = JSON.parse(readFileSync(opts.statesFile, "utf8"));
    } catch (err) {
      writeFailClosed(opts, "L1_BAD_STATES", `Failed to read --states file: ${err.message}`);
    }
    if (!Array.isArray(rawStates) || !rawStates.length) {
      writeFailClosed(opts, "L1_BAD_STATES", "--states JSON must be a non-empty array of state objects");
    }
    stateJobs = rawStates.map((s, idx) => ({
      name: sanitizeStateName(s.name || `state-${idx + 1}`),
      path: s.path ? String(s.path) : "",
      steps: Array.isArray(s.steps) ? s.steps.map(String) : [],
      blocks: Array.isArray(s.block) ? s.block.map(String) : (Array.isArray(s.blocks) ? s.blocks.map(String) : []),
      expectVisible: s.expectVisible ? String(s.expectVisible) : null,
      wait: Math.min(10_000, Math.max(0, Number(s.wait) || opts.wait || 0)),
      viewports: Array.isArray(s.viewports) ? s.viewports.map(parseViewportSpec).filter(Boolean) : opts.viewports,
      themes: Array.isArray(s.themes) ? s.themes.map((t) => String(t).toLowerCase()).filter((t) => t === "light" || t === "dark") : opts.themes,
    }));
  }

  const chromePath = findChrome();
  if (!chromePath) {
    writeFailClosed(opts, "L1_NO_CHROME", "No Chromium/Chrome executable found; set CHROME_PATH or install Chrome/Playwright");
  }

  let srv = null;
  let targetUrl = opts.target;
  if (!/^https?:\/\//i.test(targetUrl)) {
    if (!existsSync(targetUrl)) {
      writeFailClosed(opts, "L1_MISSING_TARGET", `Target not found: ${targetUrl}`);
    }
    srv = await startStaticServer(targetUrl);
    targetUrl = srv.url;
  }

  const baseOrigin = new URL(targetUrl).origin;
  for (const job of stateJobs) {
    if (job.path) {
      const resolvedUrl = new URL(job.path, targetUrl);
      if (resolvedUrl.origin !== baseOrigin) {
        if (srv) srv.server.close();
        writeFailClosed(opts, "L1_CROSS_ORIGIN", `Refusing cross-origin state path '${job.path}' (expected origin ${baseOrigin})`);
      }
    }
  }

  let cdp;
  const openSession = async (extraArgs = []) => {
    const conn = new PipeCDP(chromePath, extraArgs);
    try {
      const { targetId } = await conn.send("Target.createTarget", { url: "about:blank" });
      const { sessionId } = await conn.send("Target.attachToTarget", { targetId, flatten: true });
      await conn.send("Page.enable", {}, sessionId);
      await conn.send("Runtime.enable", {}, sessionId);
      await conn.send("Network.enable", {}, sessionId);
      const probe = await conn.send("Runtime.evaluate", { expression: "1+1", returnByValue: true }, sessionId);
      if (probe?.result?.value !== 2) throw new Error("Renderer probe failed");
      return { conn, sessionId };
    } catch (err) {
      await conn.close();
      throw err;
    }
  };

  let sessionId;
  try {
    ({ conn: cdp, sessionId } = await openSession([]));
  } catch (firstErr) {
    // Nested OS sandboxes (macOS sandbox-exec, unprivileged containers) block Chromium's inner renderer sandbox; retry once with --no-sandbox.
    try {
      ({ conn: cdp, sessionId } = await openSession(["--no-sandbox", "--disable-setuid-sandbox", "--disable-crash-reporter"]));
    } catch (secondErr) {
      if (srv) srv.server.close();
      writeFailClosed(opts, "L1_LAUNCH_FAILED", String(secondErr || firstErr));
    }
  }

  const cleanupSignal = async () => {
    try { await cdp.close(); } catch {}
    if (srv) { srv.server.closeAllConnections?.(); srv.server.close(); }
    process.exit(2);
  };
  process.once("SIGINT", cleanupSignal);
  process.once("SIGTERM", cleanupSignal);

  const allFindings = [];
  const runtimeErrors = [];
  const screens = [];
  const cells = [];
  let currentCell = { state: "default", viewport: "", theme: "" };
  let activeBlockCount = 0;

  try {

    // Stamp runtime/network errors with active cell so Review Studio surfaces them accurately
    cdp.on("Runtime.exceptionThrown", (p, sid) => {
      if (sid !== sessionId) return;
      const desc = p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || "Uncaught JS exception";
      runtimeErrors.push({ rule: "runtime/pageerror", severity: "blocker", ...currentCell, msg: String(desc).split("\n")[0].slice(0, 160) });
    });
    cdp.on("Runtime.consoleAPICalled", (p, sid) => {
      if (sid !== sessionId || p.type !== "error") return;
      const txt = (p.args || []).map((a) => a.value || a.description || "").join(" ").slice(0, 140);
      if (!txt.includes("favicon.ico") && activeBlockCount === 0) {
        runtimeErrors.push({ rule: "runtime/console-error", severity: "high", ...currentCell, msg: `Console error: ${txt}` });
      }
    });
    cdp.on("Network.responseReceived", (p, sid) => {
      if (sid !== sessionId || p.response.status < 400) return;
      if (!p.response.url.endsWith("/favicon.ico") && activeBlockCount === 0) {
        runtimeErrors.push({ rule: "runtime/http-error", severity: "high", ...currentCell, msg: `HTTP ${p.response.status} on ${p.response.url.slice(0, 100)}` });
      }
    });
    cdp.on("Network.loadingFailed", (p, sid) => {
      if (sid !== sessionId || activeBlockCount > 0) return;
      if (p.blockedReason === "inspector" || p.canceled || p.errorText === "net::ERR_ABORTED") return;
      runtimeErrors.push({ rule: "runtime/network-failed", severity: "high", ...currentCell, msg: `Network load failed (${p.errorText || "unknown"})` });
    });

    // Block non-GET/HEAD/OPTIONS during interactive ARIA probes to keep localhost backends strictly read-only
    let blockNonGet = false;
    cdp.on("Fetch.requestPaused", async (p, sid) => {
      if (sid !== sessionId) return;
      const method = (p.request?.method || "GET").toUpperCase();
      if (blockNonGet && method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
        try { await cdp.send("Fetch.failRequest", { requestId: p.requestId, errorReason: "BlockedByClient" }, sessionId); } catch {}
      } else {
        try { await cdp.send("Fetch.continueRequest", { requestId: p.requestId }, sessionId); } catch {}
      }
    });

    // Google Web Vitals session-window CLS tracker (1s gap, 5s max window)
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `window.__feClsMax = 0; (() => {
        let sVal = 0, sFirst = 0, sLast = 0;
        try {
          new PerformanceObserver((list) => {
            for (const e of list.getEntries()) {
              if (e.hadRecentInput) continue;
              if (sVal > 0 && (e.startTime - sLast >= 1000 || e.startTime - sFirst >= 5000)) { sVal = 0; }
              if (sVal === 0) sFirst = e.startTime;
              sLast = e.startTime;
              sVal += e.value;
              if (sVal > window.__feClsMax) window.__feClsMax = sVal;
            }
          }).observe({ type: "layout-shift", buffered: true });
        } catch {}
      })();`,
    }, sessionId);

    for (const job of stateJobs) {
      const jobUrl = job.path ? new URL(job.path, targetUrl).toString() : targetUrl;
      activeBlockCount = job.blocks.length;
      await cdp.send("Network.setBlockedURLs", { urls: job.blocks }, sessionId);

      for (const vp of job.viewports) {
        const { width, height, label } = vp;
        for (const theme of job.themes) {
          currentCell = { state: job.name, viewport: label, theme };
          const cellFindings = [];
          await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width <= 420 || height <= 420 }, sessionId);
          await cdp.send("Emulation.setEmulatedMedia", {
            features: [
              { name: "prefers-color-scheme", value: theme },
              { name: "prefers-reduced-motion", value: "no-preference" },
              { name: "forced-colors", value: "none" },
            ],
          }, sessionId);

          const loadPromise = waitForLoad(cdp, sessionId, 5000);
          await cdp.send("Page.navigate", { url: jobUrl }, sessionId);
          await loadPromise;
          if (job.wait > 0) await new Promise((r) => setTimeout(r, job.wait));

          // Activate or reset dark-mode selectors + wait 2 rAF paint ticks
          await cdp.send("Runtime.evaluate", {
            expression: `(${THEME_TOGGLE_SCRIPT})(${JSON.stringify(theme)})`,
          }, sessionId);
          await cdp.send("Runtime.evaluate", {
            expression: "new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))",
            awaitPromise: true,
          }, sessionId);

          // Run declarative interactive steps (open hidden dialog, drawer, menu, form error, etc.)
          let stepFailed = false;
          for (const stepStr of job.steps) {
            const sr = await runInteractiveStep(cdp, sessionId, stepStr);
            if (!sr.ok) {
              stepFailed = true;
              cellFindings.push({ rule: "state/step-failed", severity: "blocker", state: job.name, viewport: label, theme, msg: `Step '${stepStr}' failed: ${sr.reason}` });
              break;
            }
          }

          let verifiedInFrame = null;
          if (!stepFailed && job.expectVisible) {
            const ev = await checkExpectVisible(cdp, sessionId, job.expectVisible);
            verifiedInFrame = Boolean(ev.ok);
            if (!ev.ok) {
              cellFindings.push({ rule: "state/expect-visible-failed", severity: "blocker", state: job.name, viewport: label, theme, msg: ev.reason });
            }
          }

          // Capture screenshot BEFORE focus/click audit probes mutate DOM
          if (opts.out) {
            const screensDir = join(opts.out, "screens");
            mkdirSync(screensDir, { recursive: true });
            const shot = await cdp.send("Page.captureScreenshot", { format: "png" }, sessionId);
            const buf = Buffer.from(shot.data, "base64");
            const prefix = stateJobs.length > 1 || job.name !== "default" ? `${job.name}__` : "";
            const fname = `${prefix}${label}-${theme}.png`;
            const fpath = join(screensDir, fname);
            writeFileSync(fpath, buf);
            screens.push({
              file: fpath,
              relFile: `screens/${fname}`,
              state: job.name,
              viewport: label,
              theme,
              verifiedInFrame,
              sha256: createHash("sha256").update(buf).digest("hex").slice(0, 16),
            });
          }

          // Enable Fetch non-GET blocker during audit interactive probes
          blockNonGet = true;
          try { await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] }, sessionId); } catch {}

          const { frameTree } = await cdp.send("Page.getFrameTree", {}, sessionId);
          const { executionContextId } = await cdp.send("Page.createIsolatedWorld", { frameId: frameTree.frame.id, worldName: "fe-verify" }, sessionId);

          const evalRes = await cdp.send("Runtime.evaluate", {
            contextId: executionContextId,
            expression: `(${AUDIT_SCRIPT})(${JSON.stringify({ theme, skipInteractiveProbe: job.steps.length > 0 })})`,
            awaitPromise: true,
            returnByValue: true,
          }, sessionId);

          blockNonGet = false;
          try { await cdp.send("Fetch.disable", {}, sessionId); } catch {}

          // Real CDP Tab walk: genuinely engages Chromium :focus-visible + tests real keyboard tab order & 9-point 2.4.11
          let invFocus = 0, obsFocus = 0;
          const visitedTabSels = new Set();
          for (let stepIdx = 0; stepIdx < 10; stepIdx++) {
            await dispatchKey(cdp, sessionId, "Tab");
            const tabCheck = await cdp.send("Runtime.evaluate", {
              contextId: executionContextId,
              expression: `(() => {
                const el = document.activeElement;
                if (!el || el === document.body || el === document.documentElement) return null;
                const sel = el.id ? "#" + el.id : el.tagName.toLowerCase();
                const cs = getComputedStyle(el);
                const bef = getComputedStyle(el, "::before");
                const aft = getComputedStyle(el, "::after");
                const p = el.parentElement ? getComputedStyle(el.parentElement) : null;
                const snapAfter = [
                  cs.outlineStyle, cs.outlineWidth, cs.outlineColor, cs.boxShadow, cs.borderColor, cs.backgroundColor,
                  bef.outlineWidth, bef.boxShadow, aft.outlineWidth, aft.boxShadow,
                  p ? p.outlineWidth + "|" + p.boxShadow : "",
                ].join("|");
                const snapBefore = window.__feFocusSnaps && window.__feFocusSnaps.get(el);
                const ow = parseFloat(cs.outlineWidth) || 0;
                const hasOutline = cs.outlineStyle !== "none" && ow > 0 && cs.outlineColor !== "rgba(0, 0, 0, 0)" && cs.outlineColor !== "transparent";
                const invisible = Boolean(snapBefore && snapBefore === snapAfter && !hasOutline);
                const vw = document.documentElement.clientWidth || window.innerWidth;
                const vh = document.documentElement.clientHeight || window.innerHeight;
                const fr = el.getBoundingClientRect();
                let obscured = false;
                if (fr.width > 4 && fr.height > 4 && fr.bottom > 0 && fr.top < vh) {
                  const top = Math.max(1, fr.top + 2), bot = Math.min(vh - 1, fr.bottom - 2);
                  const left = Math.max(1, fr.left + 2), right = Math.min(vw - 1, fr.right - 2);
                  const mx = (left + right) / 2, my = (top + bot) / 2;
                  const pts = [[left,top],[mx,top],[right,top],[left,my],[mx,my],[right,my],[left,bot],[mx,bot],[right,bot]];
                  let vis = 0;
                  for (const [px, py] of pts) {
                    const hit = document.elementFromPoint(px, py);
                    if (hit && (hit === el || el.contains(hit) || hit.contains(el))) vis++;
                  }
                  if (vis === 0) obscured = true;
                }
                return { sel, invisible, obscured, key: sel + "|" + Math.round(fr.top) + "|" + Math.round(fr.left) };
              })()`,
              returnByValue: true,
            }, sessionId);
            const tc = tabCheck?.result?.value;
            if (!tc) break;
            if (visitedTabSels.has(tc.key)) break;
            visitedTabSels.add(tc.key);
            if (tc.invisible && invFocus < 4) {
              invFocus++;
              cellFindings.push({ rule: "a11y/focus-invisible", severity: "high", state: job.name, viewport: label, theme, selector: tc.sel, msg: "No visible CSSOM focus indicator change on real keyboard Tab (:focus-visible, WCAG 2.4.7)" });
            }
            if (tc.obscured && obsFocus < 3) {
              obsFocus++;
              cellFindings.push({ rule: "a11y/focus-obscured-2411", severity: "blocker", state: job.name, viewport: label, theme, selector: tc.sel, msg: "Keyboard-focused control is 100% obscured by sticky/fixed overlay (WCAG 2.4.11)" });
            }
          }

          const val = evalRes?.result?.value || { findings: [], visibleNodes: 0, scrollWidth: width, cls: 0 };
          if (val.visibleNodes === 0) {
            cellFindings.push({
              rule: "runtime/blank-render",
              severity: "blocker",
              state: job.name,
              viewport: label,
              theme,
              msg: "Page rendered 0 visible content nodes (blank screen, crashed mount, or wrong target URL)",
            });
          }
          for (const f of val.findings || []) {
            cellFindings.push({ ...f, state: job.name, viewport: label, theme });
          }

          const cls = Number(val.cls || 0);
          if (cls > 0.1) {
            cellFindings.push({ rule: "perf/cls", severity: cls > 0.25 ? "blocker" : "high", state: job.name, viewport: label, theme, msg: `Session-window CLS ${cls.toFixed(3)} > 0.10` });
          }

          // Reduced-motion parity check on primary default desktop light (await real loadEventFired!)
          if (job === stateJobs[0] && job.steps.length === 0 && label === job.viewports[0].label && theme === "light") {
            await cdp.send("Emulation.setEmulatedMedia", {
              features: [
                { name: "prefers-color-scheme", value: "light" },
                { name: "prefers-reduced-motion", value: "reduce" },
              ],
            }, sessionId);
            // Fresh navigate back to original jobUrl (not Page.reload) in case interactive ARIA probes mutated URL query params via history.replaceState
            await cdp.send("Page.navigate", { url: "about:blank" }, sessionId);
            const reloadDone = waitForLoad(cdp, sessionId, 4000);
            await cdp.send("Page.navigate", { url: jobUrl }, sessionId);
            await reloadDone;
            await new Promise((r) => setTimeout(r, 300));
            const rmRes = await cdp.send("Runtime.evaluate", {
              expression: `[...document.querySelectorAll("h1,h2,h3,h4,p,li,td,th,button,a,input,select,textarea,img,svg,canvas,video,table,article,main,section")].filter(el => { const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); return cs.display !== "none" && cs.visibility !== "hidden" && parseFloat(cs.opacity) > 0.05 && r.width > 1 && r.height > 1; }).length + ((document.body && document.body.innerText && document.body.innerText.trim().length > 0) ? 1 : 0)`,
              returnByValue: true,
            }, sessionId);
            const rmCount = Number(rmRes?.result?.value || 0);
            if (val.visibleNodes > 0 && rmCount < val.visibleNodes * 0.75) {
              cellFindings.push({
                rule: "a11y/reduced-motion-parity-loss",
                severity: "high",
                state: job.name,
                viewport: label,
                theme,
                msg: `Content disappears under prefers-reduced-motion: reduce (visible nodes dropped ${val.visibleNodes} -> ${rmCount})`,
              });
            }

            // --deep probes: 200% font-scale reflow (WCAG 1.4.4) + forced-colors focus outline
            if (opts.deep) {
              await cdp.send("Emulation.setEmulatedMedia", {
                features: [
                  { name: "prefers-color-scheme", value: "light" },
                  { name: "prefers-reduced-motion", value: "no-preference" },
                  { name: "forced-colors", value: "active" },
                ],
              }, sessionId);
              const fcRes = await cdp.send("Runtime.evaluate", {
                expression: `(() => {
                  const prev = document.documentElement.style.fontSize;
                  document.documentElement.style.fontSize = "200%";
                  const sw200 = Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0);
                  const vw200 = document.documentElement.clientWidth || window.innerWidth;
                  document.documentElement.style.fontSize = prev;
                  return { overflow200: Math.max(0, Math.round(sw200 - vw200)) };
                })()`,
                returnByValue: true,
              }, sessionId);
              const ov200 = Number(fcRes?.result?.value?.overflow200 || 0);
              if (ov200 > 2) {
                cellFindings.push({
                  rule: "a11y/text-resize-200-overflow",
                  severity: "high",
                  state: job.name,
                  viewport: label,
                  theme,
                  msg: `200% root font-size resize causes ${ov200}px horizontal overflow (WCAG 1.4.4)`,
                });
              }
            }
          }

          for (const f of cellFindings) allFindings.push(f);
          cells.push({
            state: job.name,
            viewport: label,
            theme,
            scrollWidth: val.scrollWidth,
            cls: Number(cls.toFixed(4)),
            verifiedInFrame,
            findings: cellFindings.length,
          });
        }
      }
    }
  } finally {
    process.removeListener("SIGINT", cleanupSignal);
    process.removeListener("SIGTERM", cleanupSignal);
    await cdp.close();
    if (srv) { srv.server.closeAllConnections?.(); srv.server.close(); }
  }

  // Deduplicate runtime errors per cell
  const seenRt = new Set();
  for (const e of runtimeErrors) {
    const k = `${e.state}|${e.viewport}|${e.theme}|${e.rule}|${e.msg}`;
    if (!seenRt.has(k)) { seenRt.add(k); allFindings.push(e); }
  }

  const counts = { blocker: 0, high: 0, medium: 0, low: 0 };
  for (const f of allFindings) counts[f.severity] = (counts[f.severity] || 0) + 1;
  const gate = counts.blocker > 0 ? "BLOCKED" : (counts.high > 0 ? "NEEDS_WORK" : "READY");

  const report = {
    tool: "verify_browser.mjs",
    tier: "L2_CDP_CHROMIUM",
    target: opts.target,
    gate,
    counts,
    cells,
    screens,
    findings: allFindings,
  };

  if (opts.out) {
    mkdirSync(opts.out, { recursive: true });
    writeFileSync(join(opts.out, "verify.json"), JSON.stringify(report, null, 2) + "\n", "utf8");
  }

  if (opts.summary) {
    console.log(`VERIFY ${gate} (L2_CDP_CHROMIUM) | states=${stateJobs.length} cells=${cells.length} | blocker=${counts.blocker} high=${counts.high} medium=${counts.medium} low=${counts.low}`);
    for (const f of allFindings.slice(0, 30)) {
      const ctx = [f.state && f.state !== "default" ? f.state : "", f.viewport, f.theme, f.selector].filter(Boolean).join(" ");
      console.log(`- [${f.severity.toUpperCase()}] (${f.rule}) ${ctx ? `[${ctx}] ` : ""}${f.msg}`);
    }
    if (screens.length) console.log(`Screenshots (${screens.length}): ${screens.map((s) => s.file).join(", ")}`);
  } else {
    console.log(JSON.stringify(report, null, 2));
  }

  process.exit(gate === "BLOCKED" ? 1 : 0);
}

main().catch((err) => {
  console.log(JSON.stringify({ tool: "verify_browser.mjs", tier: "L1_ERROR", gate: "COULD_NOT_LOOK", reason: String(err) }, null, 2));
  process.exit(2);
});
