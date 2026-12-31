/**
 * Pure, zero-dependency email HTML analyzer for Gmail's 102 KB message clip threshold.
 * Runs linearly in the browser with no external requests or Regex backtracking risk.
 */

export const GMAIL_CLIP_BYTES = 102 * 1024;
export const GMAIL_WARN_BYTES = 90 * 1024;

export const TRACKING_REWRITE_BYTES_PER_LINK = 112;
export const TRACKING_PIXEL_AND_FOOTER_BYTES = 640;

export type ClipVerdict = "clip" | "empty" | "safe" | "warning";

export type ClipDriverId =
  | "embedded-assets"
  | "inline-style"
  | "mso-comments"
  | "style-blocks";

export interface ClipDriver {
  readonly bytes: number;
  readonly count: number;
  readonly hint: string;
  readonly id: ClipDriverId;
  readonly label: string;
}

export interface ClipAnalysis {
  readonly base64Count: number;
  readonly charCount: number;
  readonly deliveredBytes: number;
  readonly drivers: readonly ClipDriver[];
  readonly headroomBytes: number;
  readonly linkCount: number;
  readonly percentOfLimit: number;
  readonly rawBytes: number;
  readonly svgCount: number;
  readonly trackingDeltaBytes: number;
  readonly verdict: ClipVerdict;
}

const utf8Encoder = new TextEncoder();

const byteLength = (value: string) => utf8Encoder.encode(value).length;

const LINK_HREF_RE = /<a\b[^>]{0,2000}\bhref\s*=/giu;
const STYLE_ATTR_RE = /\bstyle\s*=\s*(?:"[^"]*"|'[^']*')/giu;

const DATA_URI_BASE64_RE =
  /data:[a-zA-Z0-9.+/-]{1,80};base64,[A-Za-z0-9+/=]+/giu;

const measureDelimitedBlocks = (
  source: string,
  openToken: string,
  closeToken: string
) => {
  const lower = source.toLowerCase();
  const open = openToken.toLowerCase();
  const close = closeToken.toLowerCase();
  let bytes = 0;
  let count = 0;
  let cursor = 0;

  while (cursor < lower.length) {
    const start = lower.indexOf(open, cursor);

    if (start === -1) {
      break;
    }

    const endSearch = lower.indexOf(close, start + open.length);

    if (endSearch === -1) {
      const tail = source.slice(start);

      bytes += byteLength(tail);
      count += 1;
      break;
    }

    const end = endSearch + close.length;
    const block = source.slice(start, end);

    bytes += byteLength(block);
    count += 1;
    cursor = end;
  }

  return { bytes, count };
};

const measureRegexMatches = (source: string, pattern: RegExp) => {
  pattern.lastIndex = 0;
  let bytes = 0;
  let count = 0;

  for (const match of source.matchAll(pattern)) {
    bytes += byteLength(match[0]);
    count += 1;
  }

  return { bytes, count };
};

const resolveVerdict = (deliveredBytes: number) => {
  if (deliveredBytes === 0) {
    return "empty" satisfies ClipVerdict;
  }

  if (deliveredBytes > GMAIL_CLIP_BYTES) {
    return "clip" satisfies ClipVerdict;
  }

  if (deliveredBytes >= GMAIL_WARN_BYTES) {
    return "warning" satisfies ClipVerdict;
  }

  return "safe" satisfies ClipVerdict;
};

/** Format a byte count in binary KB (1,024 bytes per KB) to match Gmail's 102 KiB threshold. */
export const formatKb = (bytes: number) => {
  const kb = bytes / 1024;
  const sign = kb < 0 ? "-" : "";

  return `${sign}${Math.abs(kb).toFixed(1)} KB`;
};

/** Analyze email HTML for exact UTF-8 byte weight, tracking overhead, and top bloat drivers. */
export const analyzeEmailHtml = (html: string, includeTracking = true) => {
  const rawBytes = byteLength(html);
  const linkCount = measureRegexMatches(html, LINK_HREF_RE).count;

  const trackingDeltaBytes =
    includeTracking && rawBytes > 0
      ? linkCount * TRACKING_REWRITE_BYTES_PER_LINK +
        TRACKING_PIXEL_AND_FOOTER_BYTES
      : 0;

  const deliveredBytes = rawBytes + trackingDeltaBytes;
  const headroomBytes = GMAIL_CLIP_BYTES - deliveredBytes;

  const percentOfLimit =
    Math.round((deliveredBytes / GMAIL_CLIP_BYTES) * 1000) / 10;

  const styleAttrs = measureRegexMatches(html, STYLE_ATTR_RE);
  const styleBlocks = measureDelimitedBlocks(html, "<style", "</style>");
  const msoComments = measureDelimitedBlocks(html, "<!--[if", "<![endif]-->");
  const base64Assets = measureRegexMatches(html, DATA_URI_BASE64_RE);
  const inlineSvgs = measureDelimitedBlocks(html, "<svg", "</svg>");

  const embeddedBytes = base64Assets.bytes + inlineSvgs.bytes;
  const embeddedCount = base64Assets.count + inlineSvgs.count;

  const candidates: ClipDriver[] = [
    {
      bytes: styleAttrs.bytes,
      count: styleAttrs.count,
      hint: "Collapse repeated font, spacing, and reset declarations into shared rules.",
      id: "inline-style",
      label: "Inline style attributes",
    },
    {
      bytes: styleBlocks.bytes,
      count: styleBlocks.count,
      hint: "Strip unused CSS reset rules and duplicate media queries.",
      id: "style-blocks",
      label: "<style> CSS blocks",
    },
    {
      bytes: msoComments.bytes,
      count: msoComments.count,
      hint: "Remove redundant Outlook VML buttons and nested ghost tables.",
      id: "mso-comments",
      label: "Outlook MSO conditionals",
    },
    {
      bytes: embeddedBytes,
      count: embeddedCount,
      hint: "Host images and logos over HTTPS instead of inline data URIs or SVGs.",
      id: "embedded-assets",
      label: "Base64 images & inline SVG",
    },
  ];

  const drivers = candidates
    .filter((driver) => driver.bytes > 0)
    .toSorted((a, b) => b.bytes - a.bytes);

  return {
    base64Count: base64Assets.count,
    charCount: html.length,
    deliveredBytes,
    drivers,
    headroomBytes,
    linkCount,
    percentOfLimit,
    rawBytes,
    svgCount: inlineSvgs.count,
    trackingDeltaBytes,
    verdict: resolveVerdict(deliveredBytes),
  } satisfies ClipAnalysis;
};

const repeatRow = (count: number, rowBuilder: (index: number) => string) => {
  const rows: string[] = [];

  for (let index = 0; index < count; index += 1) {
    rows.push(rowBuilder(index));
  }

  return rows.join("\n");
};

const SAMPLE_HEAD = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Spring Single-Origin Harvest</title>
<style>
  body { margin: 0; padding: 0; background: #f6f5f1; font-family: Arial, sans-serif; color: #111113; }
  table { border-collapse: collapse; }
  .wrap { width: 100%; max-width: 600px; margin: 0 auto; background: #ffffff; }
  .pad { padding: 24px 32px; }
  .btn { display: inline-block; background: #d4380f; color: #ffffff; text-decoration: none; padding: 12px 20px; border-radius: 4px; font-weight: bold; }
  @media only screen and (max-width: 620px) { .pad { padding: 18px 16px !important; } .wrap { width: 100% !important; } }
</style>
</head>
<body>
<table role="presentation" class="wrap" width="600" cellpadding="0" cellspacing="0">
  <tr>
    <td class="pad" style="border-bottom:2px solid #111113;font-family:Arial,sans-serif;font-size:18px;font-weight:700;color:#111113;">
      Fernhill Coffee Dispatch
    </td>
  </tr>
  <tr>
    <td class="pad" style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#27272a;">
      <p style="margin:0 0 16px 0;">Fresh lots arrived at the roastery on Tuesday morning. Here is what went onto the schedule this week.</p>
      <a class="btn" href="https://fernhill.coffee/spring-harvest" style="display:inline-block;background:#d4380f;color:#ffffff;padding:12px 20px;text-decoration:none;border-radius:4px;">Browse spring lots</a>
    </td>
  </tr>`;

const SAMPLE_FOOT = `  <tr>
    <td class="pad" style="border-top:1px solid #e4e4e7;font-size:12px;color:#52525b;font-family:Arial,sans-serif;">
      Fernhill Coffee, 14 Mill Lane, Bristol BS1 4TR.
      <a href="https://fernhill.coffee/unsubscribe" style="color:#111113;">Unsubscribe</a> |
      <a href="https://fernhill.coffee/preferences" style="color:#111113;">Manage preferences</a>
    </td>
  </tr>
</table>
</body>
</html>`;

/** Generate a realistic ~42 KB newsletter sample that passes Gmail's 102 KB limit. */
export const buildHealthySampleHtml = () => {
  const sections = repeatRow(
    48,
    (index) => `  <tr>
    <td style="padding:14px 32px;border-bottom:1px solid #efeee9;font-family:Arial,sans-serif;font-size:14px;line-height:1.5;color:#27272a;">
      <strong style="color:#111113;font-size:15px;display:block;margin-bottom:4px;">Lot #${String(index + 101)} - Washed Seasonal Roast</strong>
      Notes of red currant, toasted almond, and cane sugar. Roasted in small batches every Thursday morning.
      ${index % 4 === 0 ? `<a href="https://fernhill.coffee/lots/${index + 101}" style="color:#1d3fbf;text-decoration:underline;font-weight:600;">View tasting card</a>` : ""}
    </td>
  </tr>`
  );

  return `${SAMPLE_HEAD}\n${sections}\n${SAMPLE_FOOT}`;
};

/** Generate a realistic ~128 KB bloated HTML campaign that exceeds Gmail's 102 KB clip ceiling. */
export const buildClippedSampleHtml = () => {
  const extraStyles = repeatRow(
    180,
    (index) =>
      `  .mq-unused-rule-${index} { font-family: Arial, Helvetica, sans-serif; line-height: 1.5; margin: 0; padding: 0; color: #27272a; }`
  );

  const verboseMsoBlocks = repeatRow(
    95,
    (index) => `  <!--[if mso]>
  <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" align="center" style="width:600px;border-collapse:collapse;mso-table-lspace:0pt;mso-table-rspace:0pt;">
    <tr>
      <td align="left" valign="top" style="padding:12px 24px;font-family:Arial,sans-serif;font-size:14px;line-height:20px;color:#111113;mso-line-height-rule:exactly;">
        <v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" href="https://fernhill.coffee/promo/${index}" style="height:40px;v-text-anchor:middle;width:220px;" arcsize="10%" stroke="f" fillcolor="#d4380f"><v:textbox><center style="color:#ffffff;font-family:Arial,sans-serif;font-size:14px;font-weight:bold;">Fallback Button ${index}</center></v:textbox></v:roundrect>
      </td>
    </tr>
  </table>
  <![endif]-->`
  );

  const inlineRows = repeatRow(
    80,
    (index) => `  <tr>
    <td align="left" valign="top" style="padding:16px 28px 16px 28px;margin:0;border-bottom:1px solid #e4e4e7;background-color:#ffffff;font-family:Arial,Helvetica,sans-serif;font-size:14px;font-weight:400;line-height:22px;letter-spacing:0;color:#27272a;mso-line-height-rule:exactly;">
      <span style="display:block;font-family:Arial,Helvetica,sans-serif;font-size:16px;font-weight:700;line-height:24px;color:#111113;margin-bottom:4px;">Featured Roastery Release #${index + 1}</span>
      <span style="display:block;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:21px;color:#3f3f46;">Heavy inline style attributes repeated per row quickly push HTML past Gmail's clipping threshold.</span>
      ${index % 5 === 0 ? `<a href="https://fernhill.coffee/releases/${index + 1}" style="display:inline-block;margin-top:8px;color:#1d3fbf;font-family:Arial,Helvetica,sans-serif;font-size:13px;font-weight:600;text-decoration:underline;">Read release notes</a>` : ""}
    </td>
  </tr>`
  );

  const sampleDataUri = `data:image/png;base64,${"iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB".repeat(120)}`;

  return `${SAMPLE_HEAD.replace("</style>", `${extraStyles}\n</style>`)}
  <tr><td style="padding:16px 32px;"><img alt="" src="${sampleDataUri}" width="1" height="1" /></td></tr>
${verboseMsoBlocks}
${inlineRows}
${SAMPLE_FOOT}`;
};
