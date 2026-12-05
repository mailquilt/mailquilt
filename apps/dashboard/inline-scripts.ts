import { themeScript } from "./src/theme/theme.ts";

const HAS_SRC_ATTR = /(?:^|\s)src\s*=/iu;

/**
 * The exact inline theme script rendered by `<ScriptOnce>{themeScript}</ScriptOnce>`,
 * kept inline and allow-listed by SHA-256 in `DASHBOARD_CSP`.
 */
export const RENDERED_THEME_SCRIPT = `${themeScript};document.currentScript.remove()`;

/**
 * Rewrites inline `<script>` tags in prerendered HTML while leaving external
 * `<script src="...">` tags and `RENDERED_THEME_SCRIPT` untouched.
 */
export const rewriteInlineScripts = (
  html: string,
  onInline: (attrs: string, body: string) => string
) => {
  const lower = html.toLowerCase();
  const parts: string[] = [];
  let cursor = 0;

  while (cursor < html.length) {
    const start = lower.indexOf("<script", cursor);

    if (start === -1) {
      parts.push(html.slice(cursor));
      break;
    }

    const openEnd = html.indexOf(">", start);

    if (openEnd === -1) {
      parts.push(html.slice(cursor));
      break;
    }

    const closeStart = lower.indexOf("</script", openEnd + 1);
    const closeEnd = closeStart === -1 ? -1 : html.indexOf(">", closeStart);

    if (closeStart === -1 || closeEnd === -1) {
      parts.push(html.slice(cursor));
      break;
    }

    const attrs = html.slice(start + "<script".length, openEnd);
    const body = html.slice(openEnd + 1, closeStart);

    parts.push(html.slice(cursor, start));

    if (HAS_SRC_ATTR.test(attrs) || body === RENDERED_THEME_SCRIPT) {
      parts.push(html.slice(start, closeEnd + 1));
    } else {
      parts.push(onInline(attrs, body));
    }

    cursor = closeEnd + 1;
  }

  return parts.join("");
};
