import { afterEach, describe, expect, it, vi } from "vitest";

import { trapMobileInspectorTab } from "./focus-trap.ts";
import { MAX_BELOW_XL_QUERY } from "./virtual-list.tsx";

describe(trapMobileInspectorTab, () => {
  const originalFontSize = document.documentElement.style.fontSize;

  afterEach(() => {
    vi.restoreAllMocks();
    document.documentElement.style.fontSize = originalFontSize;
    window.happyDOM?.setViewport({ height: 768, width: 1024 });
    document.body.innerHTML = "";
  });

  it("cycles Tab and Shift+Tab inside the drawer when MAX_BELOW_XL_QUERY matches without (max-width: 1279px)", () => {
    document.documentElement.style.fontSize = "20px";
    window.happyDOM?.setViewport({ height: 844, width: 1280 });

    const spy = vi.spyOn(window, "matchMedia");
    const container = document.createElement("aside");
    const first = document.createElement("button");
    first.textContent = "First";
    const last = document.createElement("button");
    last.textContent = "Last";
    container.append(first, last);
    document.body.append(container);

    last.focus();

    const forward = new KeyboardEvent("keydown", {
      cancelable: true,
      key: "Tab",
    });

    trapMobileInspectorTab(forward, container);

    expect({
      active: document.activeElement,
      legacyMatches: window.matchMedia("(max-width: 1279px)").matches,
      prevented: forward.defaultPrevented,
      remMatches: window.matchMedia(MAX_BELOW_XL_QUERY).matches,
    }).toStrictEqual({
      active: first,
      legacyMatches: false,
      prevented: true,
      remMatches: true,
    });

    const backward = new KeyboardEvent("keydown", {
      cancelable: true,
      key: "Tab",
      shiftKey: true,
    });

    trapMobileInspectorTab(backward, container);

    expect({
      active: document.activeElement,
      prevented: backward.defaultPrevented,
      queries: spy.mock.calls.slice(0, 1).map(([query]) => query),
    }).toStrictEqual({
      active: last,
      prevented: true,
      queries: [MAX_BELOW_XL_QUERY],
    });
  });

  it("does not trap Tab when MAX_BELOW_XL_QUERY does not match", () => {
    document.documentElement.style.fontSize = "16px";
    window.happyDOM?.setViewport({ height: 844, width: 1280 });

    const container = document.createElement("aside");
    const only = document.createElement("button");
    only.textContent = "Only";
    container.append(only);
    document.body.append(container);

    only.focus();

    const event = new KeyboardEvent("keydown", {
      cancelable: true,
      key: "Tab",
    });

    trapMobileInspectorTab(event, container);

    expect(event.defaultPrevented).toBeFalsy();
  });
});
