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
      const rect = current.getBoundingClientRect();

      if (rect.width > 0 && rect.height > 0) {
        let coveredByPseudo = false;

        for (const pseudo of ["::after", "::before"]) {
          const pseudoStyle = getComputedStyle(current, pseudo);
          const pseudoOpacity = Number.parseFloat(pseudoStyle.opacity);

          if (
            pseudoStyle.content === "none" ||
            pseudoStyle.display === "none" ||
            pseudoStyle.visibility === "hidden" ||
            !(pseudoOpacity > 0) ||
            (pseudoStyle.position !== "absolute" &&
              pseudoStyle.position !== "fixed")
          ) {
            continue;
          }

          const pseudoW = Number.parseFloat(pseudoStyle.width) || 0;
          const pseudoH = Number.parseFloat(pseudoStyle.height) || 0;

          if (pseudoW < rect.width * 0.85 || pseudoH < rect.height * 0.85) {
            continue;
          }

          const parsedPseudo = parseColor(pseudoStyle.backgroundColor);

          if (parsedPseudo && parsedPseudo[3] > 0) {
            const effectiveAlpha = parsedPseudo[3] * Math.min(1, pseudoOpacity);

            chain.push([
              parsedPseudo[0],
              parsedPseudo[1],
              parsedPseudo[2],
              effectiveAlpha,
            ]);

            if (effectiveAlpha >= 0.999) {
              coveredByPseudo = true;
              break;
            }
          }
        }

        if (coveredByPseudo) {
          break;
        }
      }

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
  const smallTouchButtons = [];
  const tableHeaderIssues = [];
  const rowWidthGaps = [];
  const pillBadges = [];
  const slopSignals = [];
  const heightMismatches = [];
  const dualBorders = [];
  const overlayOverflows = [];
  const iconRowMisalignments = [];

  const visibleTextOf = (node) => {
    if (node.nodeType === 3) {
      return node.textContent ?? "";
    }

    if (node.nodeType !== 1) {
      return "";
    }

    const el = node;

    if (
      el.tagName.toLowerCase() === "svg" ||
      el.matches(".sr-only, [aria-hidden='true']")
    ) {
      return "";
    }

    const cs = getComputedStyle(el);

    if (
      cs.display === "none" ||
      cs.visibility === "hidden" ||
      Number(cs.opacity) === 0
    ) {
      return "";
    }

    let out = "";

    for (const child of el.childNodes) {
      out += visibleTextOf(child);
    }

    return out;
  };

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

    // 3b. Touch buttons (>= 40px tall) must keep fontSize >= 14px (prevents unscaled 12px size="sm" text inside 44px touch targets)
    if (
      isTouchViewport &&
      element.matches(
        "button, [role='button'], [data-kumo-component='Button'], [data-kumo-component='LinkButton']"
      ) &&
      rect.height >= 39.5 &&
      rect.height <= 56 &&
      smallTouchButtons.length < 20
    ) {
      const btnText = visibleTextOf(element).trim();

      if (btnText.length > 0) {
        const fontSize = Number.parseFloat(style.fontSize);

        if (fontSize < 13.9) {
          smallTouchButtons.push({
            fontSize: Number(fontSize.toFixed(1)),
            h: Math.round(rect.height),
            tag,
            text: btnText.slice(0, 40),
          });
        }
      }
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

      const tokens = [];
      let tokDepth = 0;
      let tokStart = 0;

      for (let i = 0; i <= layer.length; i += 1) {
        const ch = layer[i];

        if (ch === "(") {
          tokDepth += 1;
        } else if (ch === ")") {
          tokDepth = Math.max(0, tokDepth - 1);
        } else if (
          (ch === " " || ch === "\t" || i === layer.length) &&
          tokDepth === 0
        ) {
          const tok = layer.slice(tokStart, i).trim();

          if (tok) {
            tokens.push(tok);
          }

          tokStart = i + 1;
        }
      }

      const colorTokens = tokens.filter(
        (tok) => tok !== "inset" && !/^-?\d+(?:\.\d+)?px$/u.test(tok)
      );

      if (colorTokens.length > 0) {
        const parsedLayerColor = parseColor(colorTokens.join(" "));

        if (!parsedLayerColor || parsedLayerColor[3] <= 0.001) {
          continue;
        }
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

  // 8. Table headers (thead th, [role="columnheader"]) must use consistent Mailquilt header font size (<= 14px)
  const headersByTable = new Map();

  for (const header of document.querySelectorAll(
    "thead th, [role='columnheader']"
  )) {
    if (!isVisible(header) || isDisabledOrInert(header)) {
      continue;
    }

    const text = visibleTextOf(header).trim();

    if (text.length === 0) {
      continue;
    }

    const fontSize = Number.parseFloat(getComputedStyle(header).fontSize);
    const tableEl = header.closest("table, [role='table']") ?? document.body;

    if (fontSize > 14.1 && tableHeaderIssues.length < 20) {
      tableHeaderIssues.push({
        fontSize: Number(fontSize.toFixed(1)),
        reason: "exceeds-14px",
        text: text.slice(0, 40),
      });
    }

    const list = headersByTable.get(tableEl) ?? [];

    list.push({ fontSize, text });
    headersByTable.set(tableEl, list);
  }

  for (const headers of headersByTable.values()) {
    if (headers.length < 2) {
      continue;
    }

    const sizes = headers.map((item) => item.fontSize);
    const minSize = Math.min(...sizes);
    const maxSize = Math.max(...sizes);

    if (maxSize - minSize > 0.5 && tableHeaderIssues.length < 20) {
      tableHeaderIssues.push({
        fontSize: Number(maxSize.toFixed(1)),
        minFontSize: Number(minSize.toFixed(1)),
        reason: "inconsistent-sizes",
        text: headers
          .map((item) => item.text)
          .slice(0, 3)
          .join(", ")
          .slice(0, 50),
      });
    }
  }

  // 9. Virtualized/scrollable table rows ([role="row"] inside [role="rowgroup"]) must span full scroll container inner width without a right-edge scrollbar-gutter gap (>= 8px shortfall)
  const seenGapContainers = new Set();

  for (const row of document.querySelectorAll(
    "[role='rowgroup'] [role='row']"
  )) {
    if (
      row.tagName.toLowerCase() === "tr" ||
      !isVisible(row) ||
      isDisabledOrInert(row)
    ) {
      continue;
    }

    const container = row.closest(".mq-vlist, [role='table']");

    if (!container || seenGapContainers.has(container)) {
      continue;
    }

    const containerStyle = getComputedStyle(container);
    const padL = Number.parseFloat(containerStyle.paddingLeft) || 0;
    const padR = Number.parseFloat(containerStyle.paddingRight) || 0;
    const innerWidth = container.clientWidth - padL - padR;
    const rowWidth = row.getBoundingClientRect().width;
    const shortfallPx = Math.round(innerWidth - rowWidth);

    if (shortfallPx >= 8 && rowWidthGaps.length < 15) {
      seenGapContainers.add(container);
      rowWidthGaps.push({
        containerWidth: Math.round(innerWidth),
        rowWidth: Math.round(rowWidth),
        shortfallPx,
      });
    }
  }

  // 10. Scoped horizontal overflow inside open dialogs, sheets, and inspectors
  const isInsideHorizontalScroller = (element, stopAt) => {
    let current = element.parentElement;

    while (current && current !== stopAt && current.nodeType === 1) {
      const cs = getComputedStyle(current);

      if (cs.overflowX === "auto" || cs.overflowX === "scroll") {
        return true;
      }

      current = current.parentElement;
    }

    return false;
  };

  const seenOverlayIssues = new Set();
  const overlayContainers = [
    ...document.querySelectorAll(
      "[role='dialog'], [role='alertdialog'], .mq-dialog-body, .mq-auto-inspector"
    ),
  ].filter((el) => isVisible(el) && !isDisabledOrInert(el));

  for (const container of overlayContainers) {
    const cRect = container.getBoundingClientRect();
    const cs = getComputedStyle(container);
    const label = (
      container.getAttribute("aria-label") ||
      container.querySelector("h1, h2, h3")?.textContent ||
      container.className ||
      container.getAttribute("role") ||
      container.tagName
    )
      .toString()
      .trim()
      .slice(0, 40);

    const containerOverflow = Math.round(container.scrollWidth - container.clientWidth);

    if (
      containerOverflow > 1 &&
      cs.overflowX !== "auto" &&
      cs.overflowX !== "scroll"
    ) {
      const key = `container|${label}|${containerOverflow}`;

      if (!seenOverlayIssues.has(key) && overlayOverflows.length < 15) {
        seenOverlayIssues.add(key);
        overlayOverflows.push({
          container: label,
          overflowPx: containerOverflow,
          target: container.matches(".mq-dialog-body") ? ".mq-dialog-body" : container.tagName.toLowerCase(),
        });
      }
    }

    if (container.matches(".mq-dialog-body")) {
      const dialogAncestor = container.closest("[role='dialog'], [role='alertdialog']");

      if (dialogAncestor && isVisible(dialogAncestor)) {
        const dRect = dialogAncestor.getBoundingClientRect();
        const clipRight = Math.round(cRect.right - dRect.right);

        if (clipRight > 1) {
          const key = `dialog-body|${label}|${clipRight}`;

          if (!seenOverlayIssues.has(key) && overlayOverflows.length < 15) {
            seenOverlayIssues.add(key);
            overlayOverflows.push({
              container: label,
              overflowPx: clipRight,
              target: ".mq-dialog-body",
            });
          }
        }
      }
    }

    for (const ctrl of container.querySelectorAll(
      "button, input:not([type='hidden']), select, textarea"
    )) {
      if (
        !isVisible(ctrl) ||
        isDisabledOrInert(ctrl) ||
        isInsideHorizontalScroller(ctrl, container)
      ) {
        continue;
      }

      const r = ctrl.getBoundingClientRect();
      const overRight = Math.round(r.right - cRect.right);
      const overLeft = Math.round(cRect.left - r.left);
      const excess = Math.max(overRight, overLeft);

      if (excess > 1.5) {
        const ctrlLabel = (
          ctrl.getAttribute("aria-label") ||
          ctrl.getAttribute("placeholder") ||
          visibleTextOf(ctrl) ||
          ctrl.tagName
        )
          .trim()
          .slice(0, 32);
        const key = `ctrl|${label}|${ctrlLabel}`;

        if (!seenOverlayIssues.has(key) && overlayOverflows.length < 15) {
          seenOverlayIssues.add(key);
          overlayOverflows.push({
            container: label,
            overflowPx: excess,
            target: `${ctrl.tagName.toLowerCase()} "${ctrlLabel}"`,
          });
        }
      }
    }
  }

  // 11. Icon-only action buttons (e.g. row remove '×') vertically misaligned or height-mismatched beside inputs/selects
  const formFields = [
    ...document.querySelectorAll(
      "input:not([type='checkbox']):not([type='radio']):not([type='hidden']):not([type='file']), select, [role='combobox']"
    ),
  ].filter((el) => {
    if (!isVisible(el) || isDisabledOrInert(el)) {
      return false;
    }

    const r = el.getBoundingClientRect();

    return r.height >= 28 && r.height <= 56 && r.width >= 48;
  });

  const iconButtons = [...document.querySelectorAll("button")].filter((btn) => {
    if (
      !isVisible(btn) ||
      isDisabledOrInert(btn) ||
      btn.closest("thead, nav, header, [role='tablist'], [data-slot='input-group']")
    ) {
      return false;
    }

    if (visibleTextOf(btn).trim().length > 0 || !btn.querySelector("svg")) {
      return false;
    }

    const r = btn.getBoundingClientRect();

    return r.width >= 20 && r.width <= 48 && r.height >= 20 && r.height <= 48;
  });

  const seenIconPairs = new Set();

  for (const btn of iconButtons) {
    const rb = btn.getBoundingClientRect();
    const hb = paintedHeight(btn, rb);
    const cyB = rb.top + rb.height / 2;
    const btnParent = btn.parentElement;

    for (const field of formFields) {
      if (btn.contains(field) || field.contains(btn)) {
        continue;
      }

      const rf = field.getBoundingClientRect();
      const fieldParent = field.parentElement;
      const sameRowContainer =
        btnParent === fieldParent ||
        (btnParent &&
          fieldParent &&
          btnParent.parentElement === fieldParent.parentElement &&
          (btnParent.parentElement?.getBoundingClientRect().height ?? 999) <= 84);

      if (!sameRowContainer) {
        continue;
      }

      const horizontalGap = Math.max(rb.left - rf.right, rf.left - rb.right);
      const verticalOverlap =
        Math.min(rb.bottom, rf.bottom) - Math.max(rb.top, rf.top);

      if (horizontalGap < -1 || horizontalGap > 32 || verticalOverlap < 12) {
        continue;
      }

      const hf = paintedHeight(field, rf);
      const cyF = rf.top + rf.height / 2;
      const centerDelta = Math.abs(cyB - cyF);
      const heightDelta = Math.abs(hb - hf);

      if (centerDelta > 3.5 || heightDelta >= 3) {
        const btnLabel = (
          btn.getAttribute("aria-label") ||
          btn.getAttribute("title") ||
          "icon-button"
        )
          .trim()
          .slice(0, 32);
        const fieldLabel = (
          field.getAttribute("aria-label") ||
          field.getAttribute("placeholder") ||
          field.tagName
        )
          .trim()
          .slice(0, 28);
        const key = `${btnLabel}|${fieldLabel}`;

        if (!seenIconPairs.has(key) && iconRowMisalignments.length < 15) {
          seenIconPairs.add(key);
          iconRowMisalignments.push({
            button: `${btnLabel} (${Math.round(hb)}px)`,
            centerDeltaPx: Number(centerDelta.toFixed(1)),
            field: `${fieldLabel} (${Math.round(hf)}px)`,
            heightDeltaPx: Math.round(heightDelta),
          });
        }
      }
    }
  }

  return {
    contrastIssues,
    dualBorders,
    heightMismatches,
    iconRowMisalignments,
    overflowPx,
    overlayOverflows,
    pillBadges,
    rowWidthGaps,
    slopSignals,
    smallInputs,
    smallTargets,
    smallTouchButtons,
    sw,
    tableHeaderIssues,
    vw,
  };
};

export const AUDIT_DOM_EXPRESSION = `(${auditDomInPage.toString()})()`;
