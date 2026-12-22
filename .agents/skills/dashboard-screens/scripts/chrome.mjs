// oxlint-disable no-await-in-loop -- Chrome starts once per screenshot, and steps on a page run in order.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

export { setTimeout as sleep } from "node:timers/promises";

/** Where the app runs; `MAILQUILT_URL`, or the local server. */
export const BASE_URL = process.env.MAILQUILT_URL ?? "http://localhost:3000";

const CHROME =
  process.env.CHROME_PATH ??
  (process.platform === "darwin"
    ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    : "google-chrome");

const SESSION_COOKIE = "__Secure-mailquilt.session_token";

const PHONE_BELOW = 700;

// WARNING: a popup starts its opening animation a frame or two after the click, so settling needs this many frames in a row with nothing animating.
const CALM_FRAMES = 6;

/** Reads `--name value`, `--name=value`, and valueless boolean `--flag` arguments. */
export const readArgs = (argv) => {
  const args = {};

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];

    if (!token.startsWith("--")) {
      continue;
    }

    const eqIndex = token.indexOf("=");
    let key;
    let value;

    if (eqIndex !== -1) {
      key = token.slice(2, eqIndex);
      value = token.slice(eqIndex + 1);
    } else {
      key = token.slice(2);
      const next = argv[index + 1];

      if (next === undefined || next.startsWith("--")) {
        value = "true";
      } else {
        value = next;
        index += 1;
      }
    }

    args[key] = args[key] === undefined ? value : [args[key], value].flat();
  }

  return args;
};

// WARNING: Chrome picks its own debugging port, read back from its profile, so the scripts only talk to the Chrome they started.
const startChrome = async () => {
  const profile = mkdtempSync(path.join(tmpdir(), "mailquilt-screens-"));

  const chrome = spawn(
    CHROME,
    [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "--hide-scrollbars",
      "about:blank",
    ],
    { stdio: "ignore" }
  );

  let launchError;

  chrome.once("error", (error) => {
    launchError = error;
  });
  chrome.once("exit", (code) => {
    launchError ??= new Error(`Chrome exited with code ${code}`);
  });

  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (launchError !== undefined) {
      break;
    }

    try {
      const [port] = readFileSync(
        path.join(profile, "DevToolsActivePort"),
        "utf-8"
      ).split("\n");

      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = await response.json();
      const page = targets.find(
        (target) =>
          target.type === "page" &&
          typeof target.webSocketDebuggerUrl === "string"
      );

      if (page !== undefined) {
        return {
          chrome,
          page,
          profile,
        };
      }
    } catch {
      // DevToolsActivePort or the debugger endpoint isn't ready yet.
    }

    await sleep(100);
  }

  chrome.kill();
  rmSync(profile, { force: true, recursive: true });

  throw new Error(
    `Chrome didn't start (${launchError?.message ?? "no answer in 10 seconds"}). Set CHROME_PATH (tried ${CHROME}).`
  );
};

/** Opens a page at `width` (and optional `height`) in `theme`, signed in when `MAILQUILT_SESSION` is set. */
export const openPage = async ({ width, height, theme }) => {
  const { chrome, page, profile } = await startChrome();
  let openSocket;

  const close = async () => {
    try {
      openSocket?.close();

      if (chrome.exitCode === null && chrome.signalCode === null) {
        const exited = once(chrome, "exit");

        chrome.kill();
        await exited;
      }
    } finally {
      rmSync(profile, { force: true, recursive: true });
    }
  };

  try {
    const socket = new WebSocket(page.webSocketDebuggerUrl);

    openSocket = socket;
    await once(socket, "open");

    let nextId = 0;
    const pending = new Map();
    const listeners = new Set();

    socket.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);

      pending.get(message.id)?.(message);
      pending.delete(message.id);

      for (const listener of listeners) {
        listener(message);
      }
    });

    const send = (method, params = {}) => {
      const reply = Promise.withResolvers();

      nextId += 1;
      pending.set(nextId, reply.resolve);
      socket.send(JSON.stringify({ id: nextId, method, params }));

      return reply.promise;
    };

    const evaluate = async (expression) => {
      const reply = await send("Runtime.evaluate", {
        awaitPromise: true,
        expression,
        returnByValue: true,
      });

      return reply.result?.result?.value;
    };

    const inFlight = new Set();
    let lastActivity = Date.now();

    listeners.add(({ method, params }) => {
      if (method === "Network.requestWillBeSent") {
        inFlight.add(params.requestId);
        lastActivity = Date.now();
      } else if (
        method === "Network.loadingFinished" ||
        method === "Network.loadingFailed"
      ) {
        inFlight.delete(params.requestId);
        lastActivity = Date.now();
      }
    });

    const settle = async ({ quiet = 400, max = 10_000 } = {}) => {
      const deadline = Date.now() + max;

      lastActivity = Date.now();

      while (
        Date.now() < deadline &&
        (inFlight.size > 0 || Date.now() - lastActivity < quiet)
      ) {
        await sleep(50);
      }

      await evaluate(`Promise.race([
      new Promise((resolve) => setTimeout(resolve, ${Math.max(deadline - Date.now(), 0)})),
      (async () => {
        await document.fonts.ready;
        const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
        const running = () => document.getAnimations().filter((animation) =>
          animation.playState === "running" &&
          Number.isFinite(animation.effect?.getComputedTiming().endTime));
        for (let calmFrames = 0; calmFrames < ${CALM_FRAMES}; ) {
          await frame();
          const animations = running();
          if (animations.length === 0) {
            calmFrames += 1;
          } else {
            calmFrames = 0;
            await Promise.all(animations.map((animation) => animation.finished.catch(() => {})));
          }
        }
      })(),
    ])`);
    };

    await send("Network.enable");

    const session = process.env.MAILQUILT_SESSION;

    if (session) {
      await send("Network.setCookie", {
        domain: new URL(BASE_URL).hostname,
        httpOnly: true,
        name: SESSION_COOKIE,
        path: "/",
        sameSite: "Lax",
        secure: true,
        value: session,
      });
    }

    const viewportHeight = height ?? (width < PHONE_BELOW ? 844 : 900);
    const isMobile = Math.min(width, viewportHeight) < PHONE_BELOW;

    await send("Emulation.setDeviceMetricsOverride", {
      deviceScaleFactor: 1,
      height: viewportHeight,
      mobile: isMobile,
      width,
    });
    await send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value: theme }],
    });

    return {
      close,
      evaluate,
      onMessage: (listener) => listeners.add(listener),
      send,
      settle,
    };
  } catch (error) {
    await close();
    throw error;
  }
};

/**
 * Clicks the element `target` names with a real mouse click at its centre,
 * as a person would, so focus moves as it does for them. `target` is a CSS
 * selector, or `text=Label` for the last button, link or menu item whose
 * text starts with that. Sign out and destructive actions are refused, so a
 * screenshot run can't end the session or delete data.
 */
export const clickTarget = async (page, target) => {
  const found = await page.evaluate(`(() => {
    const target = ${JSON.stringify(target)};
    const element = target.startsWith("text=")
      ? [...document.querySelectorAll("button, a, [role=menuitem], [role=menuitemradio], [role=option], [role=tab]")]
          .filter((candidate) => candidate.textContent.trim().startsWith(target.slice(5)))
          .at(-1)
      : document.querySelector(target);
    if (!element) return null;
    if (/^(sign out|delete|remove|revoke)/iu.test(element.textContent.trim())) return "refused";
    element.scrollIntoView({ block: "center" });
    const box = element.getBoundingClientRect();
    return JSON.stringify({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
  })()`);

  if (found === null || found === "refused") {
    return found ?? "missing";
  }

  const { x, y } = JSON.parse(found);

  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
    await page.send("Input.dispatchMouseEvent", {
      button: "left",
      clickCount: 1,
      type,
      x,
      y,
    });
  }

  return "clicked";
};

/** Types into whatever has focus, as a keyboard would. */
export const typeText = (page, text) => page.send("Input.insertText", { text });

const KEYS = {
  Enter: { code: "Enter", text: "\r", windowsVirtualKeyCode: 13 },
  Escape: { code: "Escape", windowsVirtualKeyCode: 27 },
  Tab: { code: "Tab", windowsVirtualKeyCode: 9 },
};

/**
 * Presses a key as a keyboard would. Enter carries "\r" as its text, which
 * Chrome needs before it submits a form.
 */
export const pressKey = async (page, key) => {
  const details = KEYS[key];

  if (!details) {
    throw new Error(`Unknown key ${key}. Known: ${Object.keys(KEYS).join(", ")}`);
  }

  await page.send("Input.dispatchKeyEvent", { key, type: "keyDown", ...details });
  await page.send("Input.dispatchKeyEvent", { key, type: "keyUp", ...details });
};

/** Opens `url`, and fails instead of capturing Chrome's error page when it can't load. */
export const navigate = async (page, url) => {
  const reply = await page.send("Page.navigate", { url });
  const errorText = reply.error?.message ?? reply.result?.errorText;

  if (errorText) {
    throw new Error(`Couldn't load ${url}: ${errorText}. Is the app running?`);
  }
};

/** Renders an HTML contact sheet, all of it, to PNG bytes. */
export const renderSheet = async (htmlPath, width) => {
  const page = await openPage({ theme: "light", width });

  try {
    await navigate(page, `file://${htmlPath}`);
    await page.evaluate(
      "Promise.all([...document.images].map((image) => image.decode()))"
    );

    const height = await page.evaluate("document.documentElement.scrollHeight");

    await page.send("Emulation.setDeviceMetricsOverride", {
      deviceScaleFactor: 1,
      height,
      mobile: false,
      width,
    });

    const shot = await page.send("Page.captureScreenshot", { format: "png" });

    return Buffer.from(shot.result.data, "base64");
  } finally {
    await page.close();
  }
};
