import { textDirectionOf } from "@repo/domain";
import type { RecipientLocale } from "@repo/domain";
import { useEffect, useMemo, useRef } from "react";

// WARNING: the frame may read its own document (allow-same-origin) so the page can size it to the email and stop its links, but it never runs the email's scripts, submits its forms or navigates the page (docs/security.md).
const SANDBOX = "allow-same-origin";

const XLINK_NS = "http://www.w3.org/1999/xlink";

// WARNING: a click in the frame comes from the frame's own window, whose Element isn't this page's, so it's checked against the frame's.
const stopLinksIn =
  (frame: Window & typeof globalThis) => (event: MouseEvent) => {
    if (
      event.target instanceof frame.Element &&
      event.target.closest("a[href], a[xlink\\:href], area[href]") !== null
    ) {
      event.preventDefault();
    }
  };

// WARNING: the frame is shrunk to nothing before it's measured, or an email whose page is set to 100% height would keep whatever height it had; it happens within one task, so it's never drawn shrunk.
const fitToContent = (frame: HTMLIFrameElement) => {
  const page = frame.contentDocument?.documentElement;

  if (page === undefined) {
    return;
  }

  frame.style.height = "0px";
  frame.style.height = `${page.scrollHeight}px`;
};

const DARK_PREVIEW_CSS =
  ":root{color-scheme:dark}html,body{background-color:#18181b!important;color:#f4f4f5!important}a{color:#93c5fd}";

// WARNING: links inside srcDoc can be activated before the iframe's load event fires (while images are still loading), so href/target, <base>, and <meta http-equiv="refresh"> are neutralized in the HTML before the frame parses it, keeping sandbox="allow-same-origin" intact.
const preparePreviewHtml = (
  html: string,
  dark: boolean,
  locale?: RecipientLocale
) => {
  const doc = new DOMParser().parseFromString(html, "text/html");

  if (locale !== undefined) {
    doc.documentElement.setAttribute("lang", locale);
    doc.documentElement.setAttribute("dir", textDirectionOf(locale));
  }

  if (dark) {
    const style = doc.createElement("style");
    style.textContent = DARK_PREVIEW_CSS;
    doc.head.prepend(style);
  }

  for (const meta of doc.querySelectorAll("meta[http-equiv]")) {
    if (meta.getAttribute("http-equiv")?.trim().toLowerCase() === "refresh") {
      meta.remove();
    }
  }

  for (const base of doc.querySelectorAll("base[href], base[target]")) {
    base.removeAttribute("href");
    base.removeAttribute("target");
  }

  for (const link of doc.querySelectorAll("a, area")) {
    const hasHref = link.hasAttribute("href");
    const hasXlinkHref = link.hasAttribute("xlink:href");
    const hasXlinkNsHref = link.hasAttributeNS(XLINK_NS, "href");

    if (hasHref || hasXlinkHref || hasXlinkNsHref) {
      if (hasXlinkHref) {
        link.removeAttribute("xlink:href");
      }

      if (hasXlinkNsHref) {
        link.removeAttributeNS(XLINK_NS, "href");
      }

      link.setAttribute("href", "#");
      link.removeAttribute("target");
    }
  }

  const doctype = doc.doctype ? `<!DOCTYPE ${doc.doctype.name}>` : "";

  return `${doctype}${doc.documentElement.outerHTML}`;
};

/**
 * The email as it arrives, in a frame that runs none of its scripts, on the
 * recessed fill. It keeps its own colours in dark mode, as an inbox shows it,
 * and its links don't open. With `fit`, the frame is as tall as the email and
 * follows its width; otherwise it has the given height and scrolls inside.
 * Pass `bare` when an outer preview frame already supplies the border and
 * padding, and `dark` to preview with a dark `color-scheme` inside the iframe.
 */
export const EmailPreview = ({
  bare = false,
  className = "",
  dark = false,
  fit = false,
  html,
  locale,
}: {
  bare?: boolean;
  className?: string;
  dark?: boolean;
  fit?: boolean;
  html: string;
  locale?: RecipientLocale | undefined;
}) => {
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const element = frame.current;

    if (!fit || element === null) {
      return;
    }

    let width = element.clientWidth;

    // WARNING: only a change of width reflows the email; fitting changes the height, which must not fit it again.
    const resized = new ResizeObserver(() => {
      if (element.clientWidth !== width) {
        width = element.clientWidth;
        fitToContent(element);
      }
    });

    resized.observe(element);

    return () => resized.disconnect();
  }, [fit]);

  const srcDoc = useMemo(
    () => preparePreviewHtml(html, dark, locale),
    [dark, html, locale]
  );

  const iframe = (
    <iframe
      className={`block w-full ${dark ? "mq-preview-frame-dark" : "bg-white"} ${className}`}
      onLoad={(event) => {
        const loaded = event.currentTarget;

        // SAFETY: a frame's window has the same globals as this page's, its own Element among them.
        const window = loaded.contentWindow as
          | (Window & typeof globalThis)
          | null;

        if (window !== null) {
          window.document.addEventListener("click", stopLinksIn(window));
        }

        if (fit) {
          fitToContent(loaded);
        }
      }}
      ref={frame}
      sandbox={SANDBOX}
      srcDoc={srcDoc}
      title="Preview of the email"
    />
  );

  if (bare) {
    return iframe;
  }

  return (
    <div className="overflow-hidden rounded-xl border border-kumo-line bg-white">
      {iframe}
    </div>
  );
};
