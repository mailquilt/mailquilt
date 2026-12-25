/**
 * Self-contained browser DOM and pixel-geometry audit function.
 * Safe to pass directly to Playwright `page.evaluate(auditDomInPage)` or
 * evaluate over Chrome DevTools Protocol via `AUDIT_DOM_EXPRESSION`.
 */
export const auditDomInPage = () => {
  const vw = window.innerWidth;
  const sw = document.documentElement.scrollWidth;
  const overflowPx = Math.max(0, Math.round(sw - vw));
  const isTouchViewport =
    Math.min(vw, window.innerHeight) < 700 ||
    window.matchMedia("(pointer: coarse)").matches;

  // Normalize any CSS Color 4 color (oklch, color-mix, color(srgb ...), rgba, % alpha)
  // into sRGBA via a 1x1 Canvas 2D context.
  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = 1;
  colorCanvas.height = 1;
  const colorCtx = colorCanvas.getContext("2d", { willReadFrequently: true });
  const colorCache = new Map();

  const parseColor = (str) => {
    if (!str || str === "transparent" || str === "rgba(0, 0, 0, 0)") {
      return [0, 0, 0, 0];
    }

    if (colorCache.has(str)) {
      return colorCache.get(str);
    }

    let result = null;

    if (colorCtx) {
      colorCtx.clearRect(0, 0, 1, 1);
      colorCtx.fillStyle = "rgba(0, 0, 0, 0)";
      colorCtx.fillStyle = str;
      colorCtx.fillRect(0, 0, 1, 1);
      const data = colorCtx.getImageData(0, 0, 1, 1).data;

      result = [data[0], data[1], data[2], data[3] / 255];
    }

    colorCache.set(str, result);

    return result;
  };

  const composite = (fg, bg) => {
    const a = fg[3];

    if (a >= 0.999) {
      return [fg[0], fg[1], fg[2], 1];
    }

    return [
      fg[0] * a + bg[0] * (1 - a),
      fg[1] * a + bg[1] * (1 - a),
      fg[2] * a + bg[2] * (1 - a),
      1,
    ];
  };

  const luminance = ([r, g, b]) => {
    const channel = (v) => {
      const s = v / 255;

      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };

    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  };

  const contrastRatio = (c1, c2) => {
    const l1 = luminance(c1);
    const l2 = luminance(c2);

    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };

  const effectiveBg = (element) => {
    const chain = [];
    let current = element;

    while (current && current.nodeType === 1) {
      const style = getComputedStyle(current);
      const parsed = parseColor(style.backgroundColor);

      if (parsed && parsed[3] > 0) {
        chain.push(parsed);

        if (parsed[3] >= 0.999) {
          break;
        }
      }

      current = current.parentElement;
    }

    const isDark = document.documentElement.getAttribute("data-mode") === "dark";
    let base = isDark ? [24, 24, 27, 1] : [255, 255, 255, 1];

    for (let index = chain.length - 1; index >= 0; index -= 1) {
      base = composite(chain[index], base);
    }

    return base;
  };

  const isVisible = (element) => {
    const rect = element.getBoundingClientRect();

    if (rect.width <= 0 || rect.height <= 0) {
      return false;
    }

    let current = element;

    while (current && current.nodeType === 1) {
      const style = getComputedStyle(current);

      if (
        style.display === "none" ||
        style.visibility === "hidden" ||
        Number(style.opacity) === 0
      ) {
        return false;
      }

      current = current.parentElement;
    }

    return true;
  };

  const isDisabledOrInert = (element) =>
    element.matches(":disabled, [aria-disabled='true']") ||
    Boolean(element.closest("[inert], [aria-hidden='true'], .sr-only"));

  const contrastIssues = [];
  const smallTargets = [];
  const smallInputs = [];
  const pillBadges = [];
  const slopSignals = [];
  const heightMismatches = [];
  const dualBorders = [];

  const allElements = [...document.querySelectorAll("body *")];

  for (const element of allElements) {
    if (!isVisible(element) || isDisabledOrInert(element)) {
      continue;
    }

    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    const tag = element.tagName.toLowerCase();

    // 1. Direct text node contrast check (WCAG 2.2 AA)
    let directText = "";

    for (const node of element.childNodes) {
      if (node.nodeType === 3) {
        directText += node.textContent ?? "";
      }
    }

    const trimmed = directText.trim();

    if (trimmed.length > 0 && rect.width >= 8 && rect.height >= 8) {
      const fg = parseColor(style.color);

      if (fg && fg[3] > 0) {
        const bg = effectiveBg(element);
        const effFg = composite(fg, bg);
        const ratio = contrastRatio(effFg, bg);
        const fontSize = Number.parseFloat(style.fontSize);
        const fontWeight = Number.parseInt(style.fontWeight, 10) || 400;
        const isLarge = fontSize >= 24 || (fontSize >= 18.66 && fontWeight >= 700);
        const threshold = isLarge ? 3.0 : 4.5;

        if (ratio < threshold - 0.05 && contrastIssues.length < 30) {
          contrastIssues.push({
            bg: `rgb(${Math.round(bg[0])},${Math.round(bg[1])},${Math.round(bg[2])})`,
            fg: `rgb(${Math.round(effFg[0])},${Math.round(effFg[1])},${Math.round(effFg[2])})`,
            ratio: Number(ratio.toFixed(2)),
            tag,
            text: trimmed.slice(0, 50),
            threshold,
          });
        }
      }
    }

    // 2. Touch input >= 16px on phones (portrait & landscape, prevents iOS Safari auto-zoom)
    if (
      isTouchViewport &&
      (tag === "input" || tag === "textarea" || tag === "select") &&
      !["checkbox", "radio", "hidden", "file", "range", "color"].includes(
        element.getAttribute("type") ?? ""
      )
    ) {
      const fontSize = Number.parseFloat(style.fontSize);

      if (fontSize < 15.9) {
        smallInputs.push({
          fontSize: Number(fontSize.toFixed(1)),
          name:
            element.getAttribute("name") ||
            element.getAttribute("aria-label") ||
            element.getAttribute("placeholder") ||
            tag,
          tag,
        });
      }
    }

    // 3. Interactive target >= 24px (WCAG 2.2 AA 2.5.8)
    if (
      element.matches(
        "button, a[href], [role='button'], [role='tab'], [role='menuitem'], summary"
      ) &&
      (rect.width < 23.5 || rect.height < 23.5) &&
      smallTargets.length < 20
    ) {
      smallTargets.push({
        h: Math.round(rect.height),
        role: element.getAttribute("role") ?? "",
        tag,
        text: (
          element.getAttribute("aria-label") ||
          element.textContent ||
          ""
        )
          .trim()
          .slice(0, 40),
        w: Math.round(rect.width),
      });
    }

    // 4. Stray rounded-full pill badges (including badges whose text sits in a child span)
    const radius = Number.parseFloat(style.borderTopLeftRadius) || 0;
    const pillText = (element.textContent ?? "").trim();

    if (
      radius >= 90 &&
      rect.height >= 16 &&
      rect.height <= 30 &&
      rect.width > rect.height + 10 &&
      rect.width <= 260 &&
      !element.matches(
        "button, a, input, [role='switch'], [role='radio'], [role='checkbox']"
      ) &&
      !element.querySelector("button, a, input") &&
      pillText.length > 0 &&
      pillText.length <= 48 &&
      pillBadges.length < 20
    ) {
      pillBadges.push({
        tag,
        text: pillText.slice(0, 40),
      });
    }

    // 5. AI-slop DOM signals: 3px+ left selection stripes and bold headings
    const leftBorder = Number.parseFloat(style.borderLeftWidth) || 0;

    if (
      leftBorder >= 3 &&
      style.borderLeftStyle === "solid" &&
      rect.height >= 28 &&
      rect.width >= 120 &&
      slopSignals.length < 20
    ) {
      slopSignals.push({
        kind: "left-border-stripe",
        tag,
        text: pillText.slice(0, 40),
      });
    }

    if (
      /^h[1-6]$/u.test(tag) &&
      (Number.parseInt(style.fontWeight, 10) || 400) >= 700 &&
      slopSignals.length < 20
    ) {
      slopSignals.push({
        kind: "font-bold-heading",
        tag,
        text: trimmed.slice(0, 40),
      });
    }
  }

  // 6. Horizontal sibling/cousin control height parity (<= 2px delta on same row)
  const controlSelector =
    "button, input:not([type='checkbox']):not([type='radio']):not([type='hidden']), select, [data-slot='input-group'], [role='tablist'], .mq-consent-seg, .mq-auto-tabs";
  const controls = [...document.querySelectorAll(controlSelector)].filter(
    (el) => {
      if (!isVisible(el) || isDisabledOrInert(el)) {
        return false;
      }

      if (
        el.closest("[role='tablist'], .mq-consent-seg, .mq-auto-tabs") &&
        !el.matches("[role='tablist'], .mq-consent-seg, .mq-auto-tabs")
      ) {
        return false;
      }

      if (
        el.closest("[data-slot='input-group']") &&
        !el.matches("[data-slot='input-group']")
      ) {
        return false;
      }

      const rect = el.getBoundingClientRect();

      return rect.height >= 26 && rect.height <= 56 && rect.width >= 26;
    }
  );

  const outerRingSpread = (element) => {
    const raw = getComputedStyle(element).boxShadow;

    if (!raw || raw === "none") {
      return 0;
    }

    let maxSpread = 0;
    let depth = 0;
    let start = 0;
    const layers = [];

    for (let i = 0; i <= raw.length; i += 1) {
      const ch = raw[i];

      if (ch === "(") {
        depth += 1;
      } else if (ch === ")") {
        depth = Math.max(0, depth - 1);
      } else if ((ch === "," || i === raw.length) && depth === 0) {
        layers.push(raw.slice(start, i).trim());
        start = i + 1;
      }
    }

    for (const layer of layers) {
      if (/\binset\b/u.test(layer)) {
        continue;
      }

      const lengths = layer.match(/-?\d+(?:\.\d+)?px/gu);

      if (lengths && lengths.length >= 4) {
        const ox = Number.parseFloat(lengths[0]);
        const oy = Number.parseFloat(lengths[1]);
        const blur = Number.parseFloat(lengths[2]);
        const spread = Number.parseFloat(lengths[3]);

        if (ox === 0 && oy === 0 && blur === 0 && spread > maxSpread) {
          maxSpread = spread;
        }
      }
    }

    return maxSpread;
  };

  const paintedHeight = (element, rect) =>
    rect.height + outerRingSpread(element) * 2;

  const seenHeightPairs = new Set();

  for (let i = 0; i < controls.length; i += 1) {
    const a = controls[i];
    const ra = a.getBoundingClientRect();
    const ha = paintedHeight(a, ra);
    const cyA = ra.top + ra.height / 2;

    for (let j = i + 1; j < controls.length; j += 1) {
      const b = controls[j];

      if (a.contains(b) || b.contains(a)) {
        continue;
      }

      const pa = a.parentElement;
      const pb = b.parentElement;
      const directOrUncle =
        pa === pb || pa?.parentElement === pb || pa === pb?.parentElement;
      const compactCousins =
        pa &&
        pb &&
        pa.parentElement === pb.parentElement &&
        pa.getBoundingClientRect().height <= 64 &&
        pb.getBoundingClientRect().height <= 64;

      if (!(directOrUncle || compactCousins)) {
        continue;
      }

      const rb = b.getBoundingClientRect();
      const hb = paintedHeight(b, rb);
      const cyB = rb.top + rb.height / 2;
      const horizontalGap = Math.max(rb.left - ra.right, ra.left - rb.right);
      const heightDiff = Math.abs(ha - hb);

      if (
        Math.abs(cyA - cyB) <= 10 &&
        horizontalGap >= -1 &&
        horizontalGap <= 24 &&
        heightDiff >= 2
      ) {
        const labelA = (
          a.getAttribute("aria-label") ||
          a.getAttribute("placeholder") ||
          a.textContent ||
          a.tagName
        )
          .trim()
          .slice(0, 28);
        const labelB = (
          b.getAttribute("aria-label") ||
          b.getAttribute("placeholder") ||
          b.textContent ||
          b.tagName
        )
          .trim()
          .slice(0, 28);
        const pairKey = `${labelA}|${Math.round(ha)}|${labelB}|${Math.round(hb)}`;

        if (!seenHeightPairs.has(pairKey) && heightMismatches.length < 15) {
          seenHeightPairs.add(pairKey);
          heightMismatches.push({
            a: `${labelA} (${Math.round(ha)}px)`,
            b: `${labelB} (${Math.round(hb)}px)`,
            diffPx: Math.round(heightDiff),
          });
        }
      }
    }
  }

  // 7. Stacked or touching dual horizontal borders separated by 0-2.5px
  const horizontalLines = [];

  for (const element of allElements) {
    if (!isVisible(element) || isDisabledOrInert(element)) {
      continue;
    }

    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();

    if (rect.width < 120) {
      continue;
    }

    if (
      element.closest("table") &&
      getComputedStyle(element.closest("table")).borderCollapse === "collapse"
    ) {
      continue;
    }

    const topW = Number.parseFloat(style.borderTopWidth) || 0;
    const botW = Number.parseFloat(style.borderBottomWidth) || 0;
    const topColor = parseColor(style.borderTopColor);
    const botColor = parseColor(style.borderBottomColor);

    if (
      topW >= 0.75 &&
      style.borderTopStyle === "solid" &&
      topColor &&
      topColor[3] > 0.05
    ) {
      horizontalLines.push({
        el: element,
        left: rect.left,
        right: rect.right,
        side: "top",
        y: rect.top,
      });
    }

    if (
      botW >= 0.75 &&
      style.borderBottomStyle === "solid" &&
      botColor &&
      botColor[3] > 0.05
    ) {
      horizontalLines.push({
        el: element,
        left: rect.left,
        right: rect.right,
        side: "bottom",
        y: rect.bottom,
      });
    }
  }

  horizontalLines.sort((a, b) => a.y - b.y);
  const seenDualY = new Set();

  for (let i = 0; i < horizontalLines.length; i += 1) {
    const l1 = horizontalLines[i];

    for (let j = i + 1; j < horizontalLines.length; j += 1) {
      const l2 = horizontalLines[j];
      const dy = l2.y - l1.y;

      if (dy > 2.5) {
        break;
      }

      if (l1.el === l2.el) {
        continue;
      }

      const overlapW = Math.min(l1.right, l2.right) - Math.max(l1.left, l2.left);
      const yBucket = Math.round(l1.y / 4);

      if (
        dy >= 0 &&
        overlapW >= 120 &&
        !seenDualY.has(yBucket) &&
        dualBorders.length < 12
      ) {
        seenDualY.add(yBucket);
        dualBorders.push({
          gapPx: Number(dy.toFixed(1)),
          overlapPx: Math.round(overlapW),
          y: Math.round(l1.y),
        });
      }
    }
  }

  return {
    contrastIssues,
    dualBorders,
    heightMismatches,
    overflowPx,
    pillBadges,
    slopSignals,
    smallInputs,
    smallTargets,
    sw,
    vw,
  };
};

export const AUDIT_DOM_EXPRESSION = `(${auditDomInPage.toString()})()`;
