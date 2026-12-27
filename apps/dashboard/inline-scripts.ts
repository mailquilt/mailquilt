import { themeScript } from "./src/theme/theme.ts";

const HAS_SRC_ATTR = /(?:^|\s)src\s*=/iu;

/**
 * The exact inline theme script rendered by `<ScriptOnce>{themeScript}</ScriptOnce>`,
 * kept inline and allow-listed by SHA-256 in `DASHBOARD_CSP`.
 */
export const RENDERED_THEME_SCRIPT = `${themeScript};document.currentScript.remove()`;

const asciiLowerAt = (text: string, index: number) => {
  const code = text.codePointAt(index);

  if (code === undefined) {
    return -1;
  }

  return code >= 65 && code <= 90 ? code + 32 : code;
};

const findAsciiTag = (text: string, tag: string, fromIndex: number) => {
  const maxStart = text.length - tag.length;
  let cursor = fromIndex;

  while (cursor <= maxStart) {
    const start = text.indexOf("<", cursor);

    if (start === -1 || start > maxStart) {
      return -1;
    }

    let matched = true;

    for (let offset = 1; offset < tag.length; offset += 1) {
      if (asciiLowerAt(text, start + offset) !== tag.codePointAt(offset)) {
        matched = false;
        break;
      }
    }

    if (matched) {
      return start;
    }

    cursor = start + 1;
  }

  return -1;
};

/**
 * Rewrites inline `<script>` tags in prerendered HTML while leaving external
 * `<script src="...">` tags and `RENDERED_THEME_SCRIPT` untouched.
 */
export const rewriteInlineScripts = (
  html: string,
  onInline: (attrs: string, body: string) => string
) => {
  const parts: string[] = [];
  let cursor = 0;

  while (cursor < html.length) {
    const start = findAsciiTag(html, "<script", cursor);

    if (start === -1) {
      parts.push(html.slice(cursor));
      break;
    }

    const openEnd = html.indexOf(">", start);

    if (openEnd === -1) {
      parts.push(html.slice(cursor));
      break;
    }

    const closeStart = findAsciiTag(html, "</script", openEnd + 1);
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
