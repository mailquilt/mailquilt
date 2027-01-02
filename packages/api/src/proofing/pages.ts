import { createHash } from "node:crypto";

import type { PublicLiveReportResult, StoredProofingVersion } from "@repo/core";
import type {
  ProofingApprovalSummary,
  ProofingCommentItem,
  ProofingTargetKind,
} from "@repo/domain";
import { renderArchivedCampaignContent } from "@repo/domain";
import { DateTime } from "effect";
import { createElement as h } from "react";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { Block, page, THEME_SCRIPT } from "../public-pages/shell.ts";
import type { PublicPageFooter } from "../public-pages/shell.ts";
import { LIVE_REPORT_PAGE_CSS, PROOFING_PAGE_CSS } from "./styles.ts";

const PROOFING_SCRIPT = `(()=>{const root=document.querySelector(".proof-page");if(!root)return;const ws=document.querySelector(".proof-workspace");const stage=document.querySelector(".proof-stage");const panelComments=document.getElementById("proof-panel-comments");const panelVersions=document.getElementById("proof-panel-versions");const setPanel=(p)=>{root.setAttribute("data-phone-panel",p);if(ws)ws.setAttribute("data-phone-panel",p);if(panelComments)panelComments.hidden=p==="versions";if(panelVersions)panelVersions.hidden=p!=="versions";document.querySelectorAll("[data-phone-tab]").forEach((b)=>b.setAttribute("aria-selected",b.getAttribute("data-phone-tab")===p?"true":"false"));document.querySelectorAll("[data-desk-tab]").forEach((b)=>b.setAttribute("aria-selected",b.getAttribute("data-desk-tab")===(p==="versions"?"versions":"comments")?"true":"false"))};document.querySelectorAll("[data-phone-tab]").forEach((b)=>b.addEventListener("click",(e)=>{e.preventDefault();setPanel(b.getAttribute("data-phone-tab")||"preview")}));document.querySelectorAll("[data-desk-tab]").forEach((b)=>b.addEventListener("click",(e)=>{e.preventDefault();setPanel(b.getAttribute("data-desk-tab")||"comments")}));document.querySelectorAll("[data-device-btn]").forEach((b)=>b.addEventListener("click",()=>{const d=b.getAttribute("data-device-btn")||"desktop";if(stage)stage.setAttribute("data-device",d);document.querySelectorAll("[data-device-btn]").forEach((x)=>x.setAttribute("aria-selected",x===b?"true":"false"))}));const verSel=document.getElementById("proof-version-select");if(verSel)verSel.addEventListener("change",()=>{const url=verSel.value;if(url)location.assign(url)});const blockIdIn=document.getElementById("proof-block-id");const blockLabelIn=document.getElementById("proof-block-label");const targetTypeIn=document.getElementById("proof-target-type");const chipLabel=document.getElementById("proof-target-chip-label");const chipWrap=document.getElementById("proof-target-chip-wrap");const setTarget=(id,label)=>{if(blockIdIn)blockIdIn.value=id;if(blockLabelIn)blockLabelIn.value=label;if(targetTypeIn)targetTypeIn.value=id?"block":"email";if(chipLabel)chipLabel.textContent=id?"Commenting on "+label:"Commenting on Whole email";if(chipWrap)chipWrap.setAttribute("data-has-target",id?"true":"false");document.querySelectorAll("[data-anchor-id]").forEach((el)=>{const active=el.getAttribute("data-anchor-id")===id;el.setAttribute("aria-pressed",active?"true":"false");const badge=el.querySelector(".comment-pin-idx");if(badge)badge.classList.toggle("is-active",active)})};document.querySelectorAll("[data-anchor-id]").forEach((el)=>el.addEventListener("click",(e)=>{e.preventDefault();const id=el.getAttribute("data-anchor-id")||"";const label=el.getAttribute("data-anchor-label")||"";setTarget(id,label);setPanel("comments");const note=document.getElementById("reviewer-note");if(note)note.focus()}));const clearBtn=document.getElementById("proof-clear-target");if(clearBtn)clearBtn.addEventListener("click",(e)=>{e.preventDefault();setTarget("","")});document.querySelectorAll("[data-filter-btn]").forEach((b)=>b.addEventListener("click",()=>{const f=b.getAttribute("data-filter-btn")||"open";document.querySelectorAll("[data-filter-btn]").forEach((x)=>x.setAttribute("aria-selected",x===b?"true":"false"));document.querySelectorAll("[data-thread-state]").forEach((t)=>{t.hidden=t.getAttribute("data-thread-state")!==f})}));document.querySelectorAll("[data-reply-toggle]").forEach((b)=>b.addEventListener("click",()=>{const id=b.getAttribute("data-reply-toggle");const form=id?document.getElementById("reply-form-"+id):null;if(form){form.hidden=!form.hidden;if(!form.hidden){const ta=form.querySelector("textarea");if(ta)ta.focus()}}}));const modal=document.getElementById("proof-approve-modal");const openBtn=document.getElementById("proof-open-approve");const closeBtns=document.querySelectorAll("[data-close-approve]");const setModal=(open)=>{if(!modal)return;modal.hidden=!open;if(open){const inp=document.getElementById("approve-name")||modal.querySelector('input:not([type="hidden"])');if(inp)inp.focus()}else if(openBtn){openBtn.focus()}};if(openBtn)openBtn.addEventListener("click",()=>setModal(true));closeBtns.forEach((b)=>b.addEventListener("click",()=>setModal(false)));document.addEventListener("keydown",(e)=>{if(e.key==="Escape"&&modal&&!modal.hidden)setModal(false)})})();`;

/** SHA-256 CSP hash for `PROOFING_SCRIPT`. */
export const PROOFING_SCRIPT_HASH = `sha256-${createHash("sha256").update(PROOFING_SCRIPT, "utf-8").digest("base64")}`;

const STYLESHEET = "/public-pages.css";

const UTC_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const pad2 = (value: number) => String(value).padStart(2, "0");

const formatUtcStamp = (instant: DateTime.Utc) => {
  const d = DateTime.toDateUtc(instant);

  return `${UTC_MONTHS[d.getUTCMonth()] ?? "Jan"} ${d.getUTCDate()}, ${d.getUTCFullYear()} at ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())} UTC`;
};

const formatUtcShort = (instant: DateTime.Utc) => {
  const d = DateTime.toDateUtc(instant);

  return `${UTC_MONTHS[d.getUTCMonth()] ?? "Jan"} ${d.getUTCDate()}, ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())} UTC`;
};

const formatUtcTime = (instant: DateTime.Utc) => {
  const d = DateTime.toDateUtc(instant);

  return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())} UTC`;
};

const formatNumber = (value: number) => value.toLocaleString("en-US");

const formatPercent = (numerator: number, denominator: number, digits = 1) => {
  if (denominator <= 0) {
    return `${(0).toFixed(digits)}%`;
  }

  return `${((numerator / denominator) * 100).toFixed(digits)}%`;
};

const ShieldCheckIcon = () =>
  h(
    "svg",
    {
      "aria-hidden": true,
      fill: "none",
      height: 16,
      stroke: "currentColor",
      strokeLinecap: "round",
      strokeLinejoin: "round",
      strokeWidth: 1.9,
      viewBox: "0 0 24 24",
      width: 16,
    },
    h("path", {
      d: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z",
    }),
    h("path", { d: "M9 12l2 2 4-4" })
  );

const CheckBlock = () =>
  h(
    "span",
    { "aria-hidden": true, className: "mq-check-block" },
    h(
      "svg",
      { fill: "none", height: 12, viewBox: "0 0 16 16", width: 12 },
      h("path", {
        d: "M3.25 8.5L6.5 11.75L13 4.75",
        stroke: "currentColor",
        strokeLinecap: "round",
        strokeLinejoin: "round",
        strokeWidth: 2.2,
      })
    )
  );

const CloseSmIcon = () =>
  h(
    "svg",
    {
      "aria-hidden": true,
      fill: "none",
      height: 12,
      stroke: "currentColor",
      strokeLinecap: "round",
      strokeWidth: 2.2,
      viewBox: "0 0 24 24",
      width: 12,
    },
    h("line", { x1: 18, x2: 6, y1: 6, y2: 18 }),
    h("line", { x1: 6, x2: 18, y1: 6, y2: 18 })
  );

const QBlockSolid = ({ color }: { readonly color: string }) =>
  h("span", {
    "aria-hidden": true,
    className: "mq-qblock",
    style: { background: color },
  });

const QBlockDashed = ({ color }: { readonly color: string }) =>
  h(
    "svg",
    {
      "aria-hidden": true,
      className: "mq-qblock-svg",
      fill: "none",
      viewBox: "0 0 12 12",
    },
    h("rect", {
      fill: "none",
      height: 10.5,
      rx: 1.5,
      stroke: color,
      strokeDasharray: "2.25 1.5",
      strokeWidth: 1.5,
      width: 10.5,
      x: 0.75,
      y: 0.75,
    })
  );

const PublicFooter = ({ footer }: { readonly footer: PublicPageFooter }) =>
  h(
    "footer",
    { className: "mq-public-footer", dir: "ltr", lang: "en" },
    h(
      "span",
      null,
      "Sent with ",
      h(
        "a",
        {
          href: "https://mailquilt.com?utm_source=mailquilt_proofing&utm_medium=public_page",
          rel: "noopener noreferrer",
          target: "_blank",
        },
        "Mailquilt"
      )
    ),
    footer.showAbuseLink ? h("a", { href: "/abuse" }, "Report abuse") : null,
    h("a", { href: "/legal/terms" }, "Terms"),
    h("a", { href: "/legal/privacy" }, "Privacy"),
    h("a", { href: "/legal/acceptable-use" }, "Acceptable use"),
    footer.hosted ? h("a", { href: "/legal/dpa" }, "DPA") : null,
    footer.hosted
      ? h("a", { href: "/legal/subprocessors" }, "Subprocessors")
      : null
  );

const wideDocument = ({
  body,
  css,
  footer,
  inlineScript,
  title,
}: {
  readonly body: ReactNode;
  readonly css: string;
  readonly footer: PublicPageFooter;
  readonly inlineScript?: string | undefined;
  readonly title: string;
}) =>
  [
    '<!doctype html><html lang="en" dir="ltr" data-theme="mailquilt"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="robots" content="noindex, nofollow">',
    renderToStaticMarkup(h("title", null, title)),
    '<link rel="icon" href="/favicon.svg" type="image/svg+xml">',
    `<script>${THEME_SCRIPT}</script>`,
    `<link rel="stylesheet" href="${footer.stylesheet ?? STYLESHEET}">`,
    `<style>${css}</style></head>`,
    renderToStaticMarkup(h("body", { className: "mq-page-wide" }, body)),
    inlineScript === undefined ? "" : `<script>${inlineScript}</script>`,
    "</html>",
  ].join("");

/** Calm zero-leakage page for revoked, expired, or invalid proofing and report links. */
export const shareLinkUnavailablePage = (footer: PublicPageFooter) =>
  page({
    block: "empty",
    body: h(
      "div",
      { style: { display: "contents" } },
      h(
        "p",
        null,
        "The sender revoked this review or report link, or the link has expired. Ask the team who shared it with you for an updated link."
      ),
      h(
        "div",
        { className: "mq-notice", role: "note" },
        h(ShieldCheckIcon),
        h(
          "p",
          null,
          "No campaign content, comments, or report metrics are accessible from a revoked address."
        )
      )
    ),
    footer,
    title: "This link is no longer active",
  });

/** Calm rate-limit page for `/proof/*` and `/report/*`. */
export const shareLinkRateLimitedPage = (footer: PublicPageFooter) =>
  page({
    block: "empty",
    body: h(
      "p",
      null,
      "Too many requests from this network. Try again in a minute."
    ),
    footer,
    title: "Slow down for a moment",
  });

interface ThreadGroup {
  readonly replies: readonly ProofingCommentItem[];
  readonly root: ProofingCommentItem;
}

const groupCommentsIntoThreads = (comments: readonly ProofingCommentItem[]) => {
  const roots: ProofingCommentItem[] = [];
  const repliesByParent = new Map<string, ProofingCommentItem[]>();

  for (const comment of comments) {
    if (comment.parentCommentId === null) {
      roots.push(comment);
      continue;
    }

    const bucket = repliesByParent.get(comment.parentCommentId) ?? [];
    bucket.push(comment);
    repliesByParent.set(comment.parentCommentId, bucket);
  }

  return roots.map((root) => ({
    replies: repliesByParent.get(root.id) ?? [],
    root,
  })) satisfies readonly ThreadGroup[];
};

const renderThreadAnchor = ({
  anchorLabel,
  blockId,
  isSelected,
  pinIndex,
}: {
  readonly anchorLabel: string | null;
  readonly blockId: string | null;
  readonly isSelected: boolean;
  readonly pinIndex: number | undefined;
}) => {
  if (blockId === null) {
    return h("span", { className: "proof-anchor-label-plain" }, "Whole email");
  }

  return [
    pinIndex === undefined
      ? null
      : h(
          "span",
          {
            className: isSelected
              ? "comment-pin-idx is-active"
              : "comment-pin-idx",
            key: "pin",
          },
          String(pinIndex)
        ),
    h(
      "span",
      {
        className: "proof-anchor-label",
        key: "lbl",
      },
      anchorLabel ?? "Email block"
    ),
  ];
};

const renderThreadArticle = ({
  anchorIndexById,
  anchorLabelById,
  commentActionUrl,
  selectedTargetId,
  selectedVersionNumber,
  thread,
}: {
  readonly anchorIndexById: ReadonlyMap<string, number>;
  readonly anchorLabelById: ReadonlyMap<string, string>;
  readonly commentActionUrl: string;
  readonly selectedTargetId: string;
  readonly selectedVersionNumber: number;
  readonly thread: ThreadGroup;
}) => {
  const { replies, root } = thread;
  const isResolved = root.resolvedAt !== null;

  const pinIndex =
    root.blockId === null ? undefined : anchorIndexById.get(root.blockId);

  const isSelected =
    selectedTargetId !== "" && root.blockId === selectedTargetId;

  const anchorLabel =
    root.blockLabel ??
    (root.blockId === null
      ? null
      : (anchorLabelById.get(root.blockId) ?? "Email block"));

  return h(
    "article",
    {
      className: isSelected ? "proof-thread is-selected" : "proof-thread",
      "data-thread-state": isResolved ? "resolved" : "open",
      hidden: isResolved,
      key: root.id,
    },
    h(
      "div",
      { className: "proof-thread-meta" },
      h(
        "span",
        { className: "proof-thread-anchor" },
        renderThreadAnchor({
          anchorLabel,
          blockId: root.blockId,
          isSelected,
          pinIndex,
        })
      ),
      h("span", { className: "proof-time" }, `v${root.versionNumber}`)
    ),
    h(
      "div",
      { className: "proof-msg" },
      h(
        "div",
        { className: "proof-msg-head" },
        h(
          "span",
          { className: "proof-author-row" },
          h("span", { className: "proof-author" }, root.authorName),
          root.authorKind === "client"
            ? h("span", { className: "proof-role-muted" }, "Client")
            : null
        ),
        h("span", { className: "proof-time" }, formatUtcTime(root.createdAt))
      ),
      h("p", { className: "proof-msg-body" }, root.body)
    ),
    ...replies.map((reply) =>
      h(
        "div",
        {
          className: "proof-msg proof-msg-reply",
          key: reply.id,
        },
        h(
          "div",
          { className: "proof-msg-head" },
          h(
            "span",
            { className: "proof-author-row" },
            h("span", { className: "proof-author" }, reply.authorName),
            reply.authorKind === "client"
              ? h("span", { className: "proof-role-muted" }, "Client")
              : null
          ),
          h("span", { className: "proof-time" }, formatUtcTime(reply.createdAt))
        ),
        h("p", { className: "proof-msg-body" }, reply.body)
      )
    ),
    h(
      "div",
      { className: "thread-actions-row" },
      h(
        "button",
        {
          className: "thread-action-btn strong",
          "data-reply-toggle": root.id,
          type: "button",
        },
        "Reply"
      )
    ),
    h(
      "form",
      {
        action: commentActionUrl,
        className: "proof-reply-form",
        hidden: true,
        id: `reply-form-${root.id}`,
        method: "post",
      },
      h("input", {
        name: "parentCommentId",
        type: "hidden",
        value: root.id,
      }),
      h("input", {
        name: "versionNumber",
        type: "hidden",
        value: String(selectedVersionNumber),
      }),
      h("input", {
        "aria-label": "Your name",
        className: "input-mq",
        name: "authorName",
        placeholder: "Your name",
        required: true,
        type: "text",
      }),
      h("textarea", {
        "aria-label": "Reply",
        className: "textarea-mq",
        name: "body",
        placeholder: "Write a reply...",
        required: true,
        rows: 2,
      }),
      h(
        "button",
        {
          className: "btn-mq btn-mq-primary btn-mq-touch",
          type: "submit",
        },
        "Post reply"
      )
    )
  );
};

const renderProofingVersionRow = ({
  meta,
  selectedVersionId,
  tokenPath,
  version,
}: {
  readonly meta: {
    readonly block: React.ReactElement;
    readonly detail: string;
    readonly statusClass: string;
    readonly statusText: string;
    readonly verificationId: string | null;
  };
  readonly selectedVersionId: string;
  readonly tokenPath: string;
  readonly version: StoredProofingVersion;
}) =>
  h(
    "a",
    {
      className:
        version.id === selectedVersionId
          ? "version-row is-active"
          : "version-row",
      href: `${tokenPath}?v=${version.versionNumber}`,
      key: version.id,
    },
    h(
      "div",
      { className: "version-left" },
      h("span", { className: "version-block-align" }, meta.block),
      h(
        "div",
        { className: "version-copy" },
        h(
          "div",
          { className: "version-head" },
          h("span", { className: "version-name" }, `v${version.versionNumber}`),
          h("span", { className: meta.statusClass }, meta.statusText)
        ),
        h(
          "div",
          { className: "version-sub-stack" },
          h("span", { className: "version-detail" }, meta.detail),
          meta.verificationId === null
            ? null
            : h(
                "span",
                { className: "version-id-quiet" },
                `Verification ID ${meta.verificationId}`
              )
        )
      )
    ),
    h("span", { className: "proof-time" }, formatUtcShort(version.createdAt))
  );

const buildVersionStatusMeta = (
  version: StoredProofingVersion,
  latestVersionId: string,
  activeApproval: ProofingApprovalSummary | null
) => {
  if (activeApproval !== null && activeApproval.versionId === version.id) {
    return {
      block: h(QBlockSolid, { color: "var(--mq-block-ink)" }),
      detail: `Approved by ${activeApproval.approverName}`,
      statusClass: "version-status version-status-approved",
      statusText: "Approved",
      verificationId: activeApproval.verificationId,
    };
  }

  if (version.approval !== null && version.approval.invalidatedAt !== null) {
    return {
      block: h(QBlockSolid, { color: "var(--mq-patch-grey)" }),
      detail: `Earlier approval by ${version.approval.approverName} cleared when draft changed`,
      statusClass: "version-status version-status-invalidated",
      statusText: "Invalidated by edit",
      verificationId: null,
    };
  }

  if (version.id === latestVersionId) {
    return {
      block: h(QBlockDashed, { color: "var(--mq-warn)" }),
      detail:
        version.createdByName === null
          ? "Current draft"
          : `Updated by ${version.createdByName}`,
      statusClass: "version-status version-status-warn",
      statusText: "Awaiting sign-off",
      verificationId: null,
    };
  }

  return {
    block: h(QBlockSolid, { color: "var(--mq-patch-pale)" }),
    detail:
      version.createdByName === null
        ? "Saved draft snapshot"
        : `Created by ${version.createdByName}`,
    statusClass: "version-status version-status-invalidated",
    statusText: version.versionNumber === 1 ? "Initial draft" : "Superseded",
    verificationId: null,
  };
};

const renderSignOffNoteBlock = (
  activeApproval: ProofingApprovalSummary | null,
  isLatestApproved: boolean
) => {
  if (
    !isLatestApproved ||
    activeApproval === null ||
    activeApproval.note === null
  ) {
    return null;
  }

  return [
    h(
      "div",
      {
        className: "proof-sidebar-subhead",
        key: "note-head",
        style: {
          borderTop: "1px solid var(--color-kumo-hairline)",
        },
      },
      h("span", { className: "proof-sidebar-sublabel" }, "Sign-off note"),
      h(
        "span",
        { className: "proof-time" },
        formatUtcShort(activeApproval.approvedAt)
      )
    ),
    h(
      "div",
      { className: "proof-thread-list", key: "note-body" },
      h(
        "article",
        { className: "proof-thread" },
        h(
          "div",
          { className: "proof-msg" },
          h(
            "div",
            { className: "proof-msg-head" },
            h(
              "span",
              { className: "proof-author-row" },
              h(
                "span",
                { className: "proof-author" },
                activeApproval.approverName
              ),
              h("span", { className: "proof-role-muted" }, "Client")
            )
          ),
          h("p", { className: "proof-msg-body" }, activeApproval.note)
        )
      )
    ),
  ];
};

const wrapSanitizedPreviewSrcdoc = (sanitizedHtml: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;padding:0;background:#ffffff;color:#18181b;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;overflow-wrap:anywhere}img{max-width:100%;height:auto}</style></head><body>${sanitizedHtml}</body></html>`;

const renderProofingHeader = ({
  activeApproval,
  canApprove,
  latestVersion,
  organizationName,
  selectedVersion,
  targetTitle,
  tokenPath,
  versions,
}: {
  readonly activeApproval: ProofingApprovalSummary | null;
  readonly canApprove: boolean;
  readonly latestVersion: StoredProofingVersion;
  readonly organizationName: string;
  readonly selectedVersion: StoredProofingVersion;
  readonly targetTitle: string;
  readonly tokenPath: string;
  readonly versions: readonly StoredProofingVersion[];
}) => {
  const versionOptionLabel = (version: StoredProofingVersion) => {
    if (activeApproval !== null && activeApproval.versionId === version.id) {
      return `v${version.versionNumber} (approved)`;
    }

    if (version.approval !== null && version.approval.invalidatedAt !== null) {
      return `v${version.versionNumber} (cleared by edit)`;
    }

    if (version.id === latestVersion.id) {
      return `v${version.versionNumber} (latest)`;
    }

    return `v${version.versionNumber}`;
  };

  return h(
    "header",
    { className: "proof-header" },
    h(
      "div",
      { className: "proof-header-inner" },
      h(
        "div",
        { className: "proof-brand" },
        h(Block, { className: "proof-brand-svg", kind: "full" }),
        h(
          "div",
          { className: "proof-crumb" },
          h("span", { className: "proof-org" }, organizationName),
          h("span", { "aria-hidden": true, className: "proof-slash" }, "/"),
          h("h1", { className: "proof-title" }, targetTitle),
          h("span", { className: "mq-chip-pub" }, "Proofing")
        )
      ),
      h(
        "div",
        {
          className: canApprove
            ? "proof-actions"
            : "proof-actions proof-actions-single",
        },
        h(
          "select",
          {
            "aria-label": "Draft version",
            className: "select-mq",
            defaultValue: `${tokenPath}?v=${selectedVersion.versionNumber}`,
            id: "proof-version-select",
          },
          ...versions.map((version) =>
            h(
              "option",
              {
                key: version.id,
                value: `${tokenPath}?v=${version.versionNumber}`,
              },
              versionOptionLabel(version)
            )
          )
        ),
        h(
          "div",
          {
            "aria-label": "Preview viewport",
            className: "seg-mq proof-desktop-only",
            role: "tablist",
          },
          h(
            "button",
            {
              "aria-selected": "true",
              className: "seg-mq-btn",
              "data-device-btn": "desktop",
              role: "tab",
              type: "button",
            },
            "Desktop"
          ),
          h(
            "button",
            {
              "aria-selected": "false",
              className: "seg-mq-btn",
              "data-device-btn": "phone",
              role: "tab",
              type: "button",
            },
            "Phone"
          )
        ),
        canApprove
          ? h(
              "button",
              {
                className: "btn-mq btn-mq-primary btn-mq-touch",
                id: "proof-open-approve",
                type: "button",
              },
              `Approve v${latestVersion.versionNumber}`
            )
          : null
      )
    )
  );
};

const renderProofingStage = ({
  activeApproval,
  isLatestApproved,
  isLatestVersion,
  pinnedOnVersionCount,
  selectedTargetId,
  selectedVersion,
  srcdoc,
  tokenPath,
}: {
  readonly activeApproval: ProofingApprovalSummary | null;
  readonly isLatestApproved: boolean;
  readonly isLatestVersion: boolean;
  readonly pinnedOnVersionCount: number;
  readonly selectedTargetId: string;
  readonly selectedVersion: StoredProofingVersion;
  readonly srcdoc: string;
  readonly tokenPath: string;
}) => {
  const showApprovedCaption =
    isLatestApproved && activeApproval !== null && isLatestVersion;

  return h(
    "section",
    {
      "aria-label": "Email preview",
      className: "proof-stage",
      "data-device": "desktop",
    },
    selectedVersion.blockAnchors.length > 0
      ? h(
          "p",
          { className: "proof-stage-hint" },
          h(
            "span",
            { className: "hint-desktop" },
            "Select any numbered block below to pin a comment, or leave a comment on the whole email."
          ),
          h(
            "span",
            { className: "hint-phone" },
            "Tap any numbered block below to pin a comment, or switch to Comments."
          )
        )
      : null,
    selectedVersion.blockAnchors.length > 0
      ? h(
          "div",
          {
            "aria-label": "Email block comment anchors",
            className: "proof-anchor-rail",
          },
          ...selectedVersion.blockAnchors.map((anchor) => {
            const isActive = selectedTargetId === anchor.id;

            return h(
              "a",
              {
                "aria-pressed": isActive ? "true" : "false",
                className: "anchor-pill",
                "data-anchor-id": anchor.id,
                "data-anchor-label": anchor.label,
                href: `${tokenPath}?v=${selectedVersion.versionNumber}&panel=comments&target=${encodeURIComponent(anchor.id)}#reviewer-note`,
                key: anchor.id,
              },
              h(
                "span",
                {
                  className: isActive
                    ? "comment-pin-idx is-active"
                    : "comment-pin-idx",
                },
                String(anchor.index)
              ),
              h("span", null, anchor.label)
            );
          })
        )
      : null,
    h(
      "div",
      {
        "aria-label": "Sandboxed email preview",
        className: "email-paper",
        role: "region",
      },
      h("iframe", {
        className: "proof-email-iframe",
        sandbox: "",
        srcDoc: srcdoc,
        title: "Sandboxed email preview",
      })
    ),
    h(
      "div",
      { className: "proof-stage-caption" },
      h(
        "span",
        null,
        showApprovedCaption
          ? `Approved version v${selectedVersion.versionNumber}`
          : `Preview of v${selectedVersion.versionNumber} (saved ${formatUtcShort(selectedVersion.createdAt)})`
      ),
      h(
        "span",
        null,
        showApprovedCaption && activeApproval !== null
          ? `Signed off ${formatUtcStamp(activeApproval.approvedAt)}`
          : `${pinnedOnVersionCount} pinned ${pinnedOnVersionCount === 1 ? "comment" : "comments"} on this version`
      )
    )
  );
};

const renderProofingSidebar = ({
  activeAnchorLabel,
  activeApproval,
  anchorIndexById,
  anchorLabelById,
  commentActionUrl,
  desktopTabSelected,
  isLatestApproved,
  latestVersionId,
  openThreadsCount,
  selectedTargetId,
  selectedVersion,
  threads,
  tokenPath,
  versions,
}: {
  readonly activeAnchorLabel: string;
  readonly activeApproval: ProofingApprovalSummary | null;
  readonly anchorIndexById: ReadonlyMap<string, number>;
  readonly anchorLabelById: ReadonlyMap<string, string>;
  readonly commentActionUrl: string;
  readonly desktopTabSelected: "comments" | "versions";
  readonly isLatestApproved: boolean;
  readonly latestVersionId: string;
  readonly openThreadsCount: number;
  readonly selectedTargetId: string;
  readonly selectedVersion: StoredProofingVersion;
  readonly threads: readonly ThreadGroup[];
  readonly tokenPath: string;
  readonly versions: readonly StoredProofingVersion[];
}) =>
  h(
    "aside",
    {
      "aria-label": "Review comments and versions",
      className: "proof-sidebar",
    },
    h(
      "div",
      {
        "aria-label": "Review panel",
        className: "sidebar-tabs",
        role: "tablist",
      },
      h(
        "button",
        {
          "aria-selected": desktopTabSelected === "comments" ? "true" : "false",
          className: "sidebar-tab-btn",
          "data-desk-tab": "comments",
          role: "tab",
          type: "button",
        },
        h("span", null, "Comments"),
        h("span", { className: "sidebar-tab-count" }, `(${openThreadsCount})`)
      ),
      h(
        "button",
        {
          "aria-selected": desktopTabSelected === "versions" ? "true" : "false",
          className: "sidebar-tab-btn",
          "data-desk-tab": "versions",
          role: "tab",
          type: "button",
        },
        h("span", null, "Versions"),
        h("span", { className: "sidebar-tab-count" }, `(${versions.length})`)
      )
    ),
    h(
      "div",
      {
        className: "proof-panel",
        hidden: desktopTabSelected === "versions",
        id: "proof-panel-comments",
      },
      h(
        "div",
        { className: "proof-sidebar-subhead" },
        h(
          "span",
          { className: "proof-sidebar-sublabel" },
          `${openThreadsCount} open ${openThreadsCount === 1 ? "thread" : "threads"}`
        ),
        h(
          "div",
          {
            "aria-label": "Filter comments",
            className: "seg-mq seg-mq-sm",
            role: "tablist",
          },
          h(
            "button",
            {
              "aria-selected": "true",
              className: "seg-mq-btn",
              "data-filter-btn": "open",
              role: "tab",
              type: "button",
            },
            "Open"
          ),
          h(
            "button",
            {
              "aria-selected": "false",
              className: "seg-mq-btn",
              "data-filter-btn": "resolved",
              role: "tab",
              type: "button",
            },
            "Resolved"
          )
        )
      ),
      h(
        "div",
        { className: "proof-thread-list" },
        threads.length === 0
          ? h(
              "p",
              { className: "proof-empty-threads" },
              "No review comments yet. Leave feedback below for the campaign team."
            )
          : threads.map((thread) =>
              renderThreadArticle({
                anchorIndexById,
                anchorLabelById,
                commentActionUrl,
                selectedTargetId,
                selectedVersionNumber: selectedVersion.versionNumber,
                thread,
              })
            )
      ),
      h(
        "form",
        {
          action: commentActionUrl,
          "aria-label": "Add review comment",
          className: "proof-composer",
          method: "post",
        },
        h("input", {
          name: "versionNumber",
          type: "hidden",
          value: String(selectedVersion.versionNumber),
        }),
        h("input", {
          id: "proof-target-type",
          name: "targetType",
          type: "hidden",
          value: selectedTargetId === "" ? "email" : "block",
        }),
        h("input", {
          id: "proof-block-id",
          name: "blockId",
          type: "hidden",
          value: selectedTargetId,
        }),
        h("input", {
          id: "proof-block-label",
          name: "blockLabel",
          type: "hidden",
          value: activeAnchorLabel,
        }),
        h(
          "div",
          {
            className: "target-chip-row",
            "data-has-target": selectedTargetId === "" ? "false" : "true",
            id: "proof-target-chip-wrap",
          },
          h(
            "span",
            { className: "target-chip" },
            h(
              "span",
              { id: "proof-target-chip-label" },
              selectedTargetId === ""
                ? "Commenting on Whole email"
                : `Commenting on ${activeAnchorLabel}`
            ),
            h(
              "a",
              {
                "aria-label": "Switch target to Whole email",
                className: "target-chip-clear",
                href: `${tokenPath}?v=${selectedVersion.versionNumber}&panel=comments`,
                id: "proof-clear-target",
              },
              h(CloseSmIcon)
            )
          ),
          h("span", { className: "proof-time" }, "Clear for Whole email")
        ),
        h(
          "div",
          { className: "proof-field-group" },
          h(
            "label",
            { className: "proof-field-label", htmlFor: "reviewer-name" },
            "Your name (without an account)"
          ),
          h("input", {
            className: "input-mq",
            id: "reviewer-name",
            name: "authorName",
            placeholder: "Your name",
            required: true,
            type: "text",
          })
        ),
        h(
          "div",
          { className: "proof-field-group" },
          h(
            "label",
            { className: "proof-field-label", htmlFor: "reviewer-note" },
            `Comment on v${selectedVersion.versionNumber}`
          ),
          h("textarea", {
            className: "textarea-mq",
            id: "reviewer-note",
            name: "body",
            placeholder: "Leave feedback on this version...",
            required: true,
            rows: 2,
          })
        ),
        h(
          "div",
          { className: "proof-composer-foot" },
          h(
            "span",
            { className: "proof-time" },
            "Visible to the campaign team"
          ),
          h(
            "button",
            {
              className: "btn-mq btn-mq-primary btn-mq-touch",
              type: "submit",
            },
            "Post comment"
          )
        )
      )
    ),
    h(
      "div",
      {
        className: "proof-panel",
        hidden: desktopTabSelected !== "versions",
        id: "proof-panel-versions",
      },
      h(
        "div",
        { className: "version-list" },
        ...versions.map((version) =>
          renderProofingVersionRow({
            meta: buildVersionStatusMeta(
              version,
              latestVersionId,
              activeApproval
            ),
            selectedVersionId: selectedVersion.id,
            tokenPath,
            version,
          })
        )
      ),
      renderSignOffNoteBlock(activeApproval, isLatestApproved)
    )
  );

const renderApproveModal = ({
  approveActionUrl,
  canApprove,
  latestVersion,
  openApproveDialog,
  organizationName,
  subjectText,
  targetTitle,
}: {
  readonly approveActionUrl: string;
  readonly canApprove: boolean;
  readonly latestVersion: StoredProofingVersion;
  readonly openApproveDialog: boolean;
  readonly organizationName: string;
  readonly subjectText: string;
  readonly targetTitle: string;
}) => {
  if (!canApprove) {
    return null;
  }

  return h(
    "div",
    {
      className: "ld-scrim",
      hidden: !openApproveDialog,
      id: "proof-approve-modal",
    },
    h(
      "form",
      {
        action: approveActionUrl,
        "aria-labelledby": "approve-dialog-title",
        "aria-modal": "true",
        className: "ld-tray",
        method: "post",
        role: "dialog",
      },
      h("span", { "aria-hidden": true, className: "sheet-handle" }),
      h("input", {
        name: "versionNumber",
        type: "hidden",
        value: String(latestVersion.versionNumber),
      }),
      h("input", {
        name: "contentSha256",
        type: "hidden",
        value: latestVersion.contentSha256,
      }),
      h(
        "div",
        { className: "ld-card" },
        h(
          "div",
          { className: "ld-head" },
          h(
            "h2",
            { className: "ld-title", id: "approve-dialog-title" },
            `Approve v${latestVersion.versionNumber} for sending?`
          ),
          h(
            "p",
            { className: "ld-desc" },
            `Record your sign-off on ${targetTitle} for ${organizationName}.`
          )
        ),
        h(
          "div",
          { className: "summary-box" },
          h(
            "div",
            { className: "summary-box-row" },
            h("span", { className: "summary-box-k" }, "Subject"),
            h("span", { className: "summary-box-v" }, subjectText)
          ),
          h(
            "div",
            { className: "summary-box-row" },
            h("span", { className: "summary-box-k" }, "Version"),
            h(
              "span",
              { className: "summary-box-v" },
              `v${latestVersion.versionNumber} (saved ${formatUtcShort(latestVersion.createdAt)})`
            )
          )
        ),
        h(
          "div",
          { className: "proof-field-group" },
          h(
            "label",
            {
              className: "proof-field-label",
              htmlFor: "approve-name",
              style: {
                color: "var(--text-color-kumo-strong)",
                fontSize: "13px",
              },
            },
            "Your name"
          ),
          h("input", {
            className: "input-mq",
            id: "approve-name",
            name: "approverName",
            required: true,
            type: "text",
          })
        ),
        h(
          "div",
          { className: "proof-field-group" },
          h(
            "label",
            {
              className: "proof-field-label",
              htmlFor: "approve-email",
              style: {
                color: "var(--text-color-kumo-strong)",
                fontSize: "13px",
              },
            },
            "Email (optional)"
          ),
          h("input", {
            className: "input-mq",
            id: "approve-email",
            name: "approverEmail",
            placeholder: "clara@example.com",
            type: "email",
          })
        ),
        h(
          "div",
          { className: "proof-field-group" },
          h(
            "label",
            {
              className: "proof-field-label",
              htmlFor: "approve-note",
              style: {
                color: "var(--text-color-kumo-strong)",
                fontSize: "13px",
              },
            },
            "Sign-off note (optional)"
          ),
          h("textarea", {
            className: "textarea-mq",
            id: "approve-note",
            name: "note",
            placeholder: "Optional note for the team...",
            rows: 2,
          })
        ),
        h(
          "div",
          { className: "quiet-note-row", role: "note" },
          h(
            "span",
            { style: { flexShrink: 0, marginTop: "3px" } },
            h(QBlockDashed, { color: "var(--mq-logo-slot)" })
          ),
          h(
            "span",
            null,
            "Editing the subject, preview text, or email later automatically clears this approval."
          )
        )
      ),
      h(
        "div",
        { className: "ld-footer" },
        h(
          "button",
          {
            className: "btn-mq btn-mq-ghost btn-mq-touch",
            "data-close-approve": "true",
            type: "button",
          },
          "Cancel"
        ),
        h(
          "button",
          {
            className: "btn-mq btn-mq-primary btn-mq-touch",
            type: "submit",
          },
          `Approve v${latestVersion.versionNumber}`
        )
      )
    )
  );
};

const renderProofingTopBannersAndEnvelope = ({
  activeApproval,
  errorMessage,
  fromLine,
  isLatestApproved,
  openThreadsCount,
  phonePanel,
  selectedVersion,
  subjectText,
  targetKind,
  tokenPath,
  versionsCount,
}: {
  readonly activeApproval: ProofingApprovalSummary | null;
  readonly errorMessage: string | undefined;
  readonly fromLine: string | null;
  readonly isLatestApproved: boolean;
  readonly openThreadsCount: number;
  readonly phonePanel: "preview" | "comments" | "versions";
  readonly selectedVersion: StoredProofingVersion;
  readonly subjectText: string;
  readonly targetKind: ProofingTargetKind;
  readonly tokenPath: string;
  readonly versionsCount: number;
}) => [
  isLatestApproved && activeApproval !== null
    ? h(
        "section",
        {
          "aria-label": "Approval status",
          className: "proof-receipt-bar",
          key: "receipt",
        },
        h(
          "div",
          { className: "proof-receipt-inner" },
          h(
            "div",
            { className: "proof-receipt-main" },
            h(CheckBlock),
            h(
              "div",
              { className: "proof-receipt-copy" },
              h(
                "p",
                { className: "proof-receipt-title" },
                `Approved by ${activeApproval.approverName} on ${formatUtcStamp(activeApproval.approvedAt)}`
              ),
              h(
                "p",
                { className: "proof-receipt-sub" },
                "Editing the subject, preview text, or email automatically clears this approval."
              )
            )
          )
        )
      )
    : null,
  errorMessage === undefined
    ? null
    : h(
        "div",
        { className: "proof-banner-err", key: "err", role: "alert" },
        errorMessage
      ),
  h(
    "div",
    { className: "proof-phone-tabs", key: "phone-tabs" },
    h(
      "div",
      {
        "aria-label": "Proofing view",
        className: "seg-mq",
        role: "tablist",
      },
      h(
        "a",
        {
          "aria-selected": phonePanel === "preview" ? "true" : "false",
          className: "seg-mq-btn",
          "data-phone-tab": "preview",
          href: `${tokenPath}?v=${selectedVersion.versionNumber}&panel=preview`,
          role: "tab",
        },
        "Preview"
      ),
      h(
        "a",
        {
          "aria-selected": phonePanel === "comments" ? "true" : "false",
          className: "seg-mq-btn",
          "data-phone-tab": "comments",
          href: `${tokenPath}?v=${selectedVersion.versionNumber}&panel=comments`,
          role: "tab",
        },
        `Comments (${openThreadsCount})`
      ),
      h(
        "a",
        {
          "aria-selected": phonePanel === "versions" ? "true" : "false",
          className: "seg-mq-btn",
          "data-phone-tab": "versions",
          href: `${tokenPath}?v=${selectedVersion.versionNumber}&panel=versions`,
          role: "tab",
        },
        `Versions (${versionsCount})`
      )
    )
  ),
  h(
    "section",
    {
      "aria-label": "Email envelope details",
      className: "proof-envelope",
      key: "envelope",
    },
    h(
      "div",
      { className: "proof-envelope-inner" },
      h(
        "div",
        { className: "proof-meta-item" },
        h("span", { className: "proof-meta-label" }, "Subject"),
        h("span", { className: "proof-meta-val" }, subjectText)
      ),
      h(
        "div",
        { className: "proof-meta-item" },
        h("span", { className: "proof-meta-label" }, "Preview text"),
        h(
          "span",
          { className: "proof-meta-val sub" },
          selectedVersion.preheader ?? "None set"
        )
      ),
      h(
        "div",
        { className: "proof-meta-item" },
        h(
          "span",
          { className: "proof-meta-label" },
          targetKind === "campaign" ? "From" : "Type"
        ),
        h(
          "span",
          { className: "proof-meta-val sub" },
          fromLine ??
            (targetKind === "campaign"
              ? "Sender not set yet"
              : "Email template")
        )
      )
    )
  ),
];

/** Renders the cookieless Client Proofing review page (`/proof/:token`). */
export const publicProofingPage = ({
  activeApproval,
  comments,
  errorMessage,
  footer,
  fromLine,
  openApproveDialog = false,
  organizationName,
  phonePanel = "preview",
  publicPagesOrigin,
  selectedTargetId: rawSelectedTargetId = "",
  selectedVersion,
  targetKind,
  targetTitle,
  tokenPath,
  versions,
}: {
  readonly activeApproval: ProofingApprovalSummary | null;
  readonly comments: readonly ProofingCommentItem[];
  readonly errorMessage?: string | undefined;
  readonly footer: PublicPageFooter;
  readonly fromLine: string | null;
  readonly openApproveDialog?: boolean | undefined;
  readonly organizationName: string;
  readonly phonePanel?: "preview" | "comments" | "versions" | undefined;
  readonly publicPagesOrigin?: string | null | undefined;
  readonly selectedTargetId?: string | undefined;
  readonly selectedVersion: StoredProofingVersion;
  readonly targetKind: ProofingTargetKind;
  readonly targetTitle: string;
  readonly tokenPath: string;
  readonly versions: readonly StoredProofingVersion[];
}) => {
  const latestVersion = versions[0] ?? selectedVersion;
  const isLatestVersion = selectedVersion.id === latestVersion.id;

  const isLatestApproved =
    activeApproval !== null && activeApproval.versionId === latestVersion.id;

  const canApprove = isLatestVersion && !isLatestApproved;

  const threads = groupCommentsIntoThreads(comments);
  const openThreads = threads.filter((t) => t.root.resolvedAt === null);

  const anchorIndexById = new Map<string, number>();
  const anchorLabelById = new Map<string, string>();

  for (const anchor of selectedVersion.blockAnchors) {
    anchorIndexById.set(anchor.id, anchor.index);
    anchorLabelById.set(anchor.id, anchor.label);
  }

  const selectedTargetId = anchorLabelById.has(rawSelectedTargetId)
    ? rawSelectedTargetId
    : "";

  const activeAnchorLabel =
    selectedTargetId === ""
      ? ""
      : (anchorLabelById.get(selectedTargetId) ?? "");

  const renderedPreview = renderArchivedCampaignContent({
    html: selectedVersion.html,
    preheader: selectedVersion.preheader,
    publicPagesOrigin,
    subject: selectedVersion.subject,
  });

  const srcdoc = wrapSanitizedPreviewSrcdoc(renderedPreview.html);

  const pinnedOnVersionCount = openThreads.filter(
    (t) => t.root.versionId === selectedVersion.id && t.root.blockId !== null
  ).length;

  let desktopTabSelected: "comments" | "versions";

  if (phonePanel === "comments") {
    desktopTabSelected = "comments";
  } else if (phonePanel === "versions" || isLatestApproved) {
    desktopTabSelected = "versions";
  } else {
    desktopTabSelected = "comments";
  }

  const commentActionUrl = `${tokenPath}/comments`;
  const approveActionUrl = `${tokenPath}/approve`;

  const body = h(
    "div",
    { className: "proof-page", "data-phone-panel": phonePanel },
    renderProofingHeader({
      activeApproval,
      canApprove,
      latestVersion,
      organizationName,
      selectedVersion,
      targetTitle,
      tokenPath,
      versions,
    }),
    ...renderProofingTopBannersAndEnvelope({
      activeApproval,
      errorMessage,
      fromLine,
      isLatestApproved,
      openThreadsCount: openThreads.length,
      phonePanel,
      selectedVersion,
      subjectText: renderedPreview.subject || targetTitle,
      targetKind,
      tokenPath,
      versionsCount: versions.length,
    }),
    h(
      "main",
      {
        className: "proof-workspace",
        "data-phone-panel": phonePanel,
      },
      renderProofingStage({
        activeApproval,
        isLatestApproved,
        isLatestVersion,
        pinnedOnVersionCount,
        selectedTargetId,
        selectedVersion,
        srcdoc,
        tokenPath,
      }),
      renderProofingSidebar({
        activeAnchorLabel,
        activeApproval,
        anchorIndexById,
        anchorLabelById,
        commentActionUrl,
        desktopTabSelected,
        isLatestApproved,
        latestVersionId: latestVersion.id,
        openThreadsCount: openThreads.length,
        selectedTargetId,
        selectedVersion,
        threads,
        tokenPath,
        versions,
      })
    ),
    renderApproveModal({
      approveActionUrl,
      canApprove,
      latestVersion,
      openApproveDialog,
      organizationName,
      subjectText: renderedPreview.subject || targetTitle,
      targetTitle,
    }),
    h(PublicFooter, { footer })
  );

  return wideDocument({
    body,
    css: PROOFING_PAGE_CSS,
    footer,
    inlineScript: PROOFING_SCRIPT,
    title: `${targetTitle} - Client Proofing - ${organizationName}`,
  });
};

const normalizePublicLinkUrl = (rawUrl: string) => {
  const parsed = URL.parse(rawUrl);

  if (
    parsed !== null &&
    (parsed.protocol === "http:" || parsed.protocol === "https:") &&
    parsed.origin !== "null"
  ) {
    return `${parsed.origin}${parsed.pathname}`;
  }

  const withoutFragment = rawUrl.split("#", 1)[0] ?? "";
  const withoutQuery = withoutFragment.split("?", 1)[0] ?? "";
  const schemeIndex = withoutQuery.indexOf("://");

  if (schemeIndex !== -1) {
    const scheme = withoutQuery.slice(0, schemeIndex + 3);
    const rest = withoutQuery.slice(schemeIndex + 3);
    const slashIndex = rest.indexOf("/");
    const authority = slashIndex === -1 ? rest : rest.slice(0, slashIndex);
    const path = slashIndex === -1 ? "" : rest.slice(slashIndex);
    const atIndex = authority.lastIndexOf("@");

    const cleanAuthority =
      atIndex === -1 ? authority : authority.slice(atIndex + 1);

    return `${scheme}${cleanAuthority}${path}`;
  }

  return withoutQuery;
};

const splitDisplayUrl = (rawUrl: string) => {
  const sanitized = normalizePublicLinkUrl(rawUrl);
  const parsed = URL.parse(sanitized);

  if (parsed === null) {
    return { host: sanitized, path: "" };
  }

  const path = parsed.pathname === "/" ? "" : parsed.pathname;

  return { host: parsed.host, path };
};

const aggregateDisplayLinks = (
  links: Extract<
    PublicLiveReportResult,
    { readonly status: "ok" }
  >["report"]["links"]
) => {
  const grouped = new Map<
    string,
    {
      botClicks: number;
      humanClicks: number;
      reviewClicks: number;
      totalClicks: number;
      uniqueClicks: number;
      uniqueHumanClicks: number;
    }
  >();

  for (const link of links) {
    const normalizedUrl = normalizePublicLinkUrl(link.url);

    if (normalizedUrl.length === 0) {
      continue;
    }

    const existing = grouped.get(normalizedUrl);

    if (existing === undefined) {
      grouped.set(normalizedUrl, {
        botClicks: link.botClicks,
        humanClicks: link.humanClicks,
        reviewClicks: link.reviewClicks,
        totalClicks: link.totalClicks,
        uniqueClicks: link.uniqueClicks,
        uniqueHumanClicks: link.uniqueHumanClicks,
      });
    } else {
      existing.botClicks += link.botClicks;
      existing.humanClicks += link.humanClicks;
      existing.reviewClicks += link.reviewClicks;
      existing.totalClicks += link.totalClicks;
      existing.uniqueClicks += link.uniqueClicks;
      existing.uniqueHumanClicks += link.uniqueHumanClicks;
    }
  }

  return [...grouped.entries()]
    .map(([url, counts]) => ({ ...counts, url }))
    .toSorted(
      (a, b) =>
        b.uniqueHumanClicks - a.uniqueHumanClicks ||
        b.uniqueClicks - a.uniqueClicks ||
        b.totalClicks - a.totalClicks ||
        a.url.localeCompare(b.url)
    );
};

const ISP_LABELS = new Map<string, string>([
  ["apple", "Apple / iCloud"],
  ["gmail", "Gmail"],
  ["other", "Corporate / Other"],
  ["outlook", "Outlook / Hotmail"],
  ["yahoo", "Yahoo / AOL"],
]);

/** Renders the cookieless Signed Live Campaign Report page (`/report/:token`, strictly aggregate metrics). */
export const publicLiveReportPage = ({
  data,
  footer,
}: {
  readonly data: Extract<PublicLiveReportResult, { readonly status: "ok" }>;
  readonly footer: PublicPageFooter;
}) => {
  const { report } = data;
  const sanitizedLinks = aggregateDisplayLinks(report.links);
  const totalAttempted = Math.max(report.sent + report.failed, 0);
  const delivered = Math.max(report.delivered, 0);
  const deliveredBase = Math.max(delivered, 1);
  const bouncedDenominator = Math.max(report.sent, 1);

  const barTotal = Math.max(delivered + report.bounced + report.failed, 1);
  const deliveredPct = (delivered / barTotal) * 100;
  const bouncedPct = (report.bounced / barTotal) * 100;
  const failedPct = (report.failed / barTotal) * 100;

  const sentSummary =
    data.sentAt === null
      ? `Status: ${data.campaignStatus} (${formatNumber(data.recipientsTotal)} contacts)`
      : `Sent ${formatUtcStamp(data.sentAt)} to ${formatNumber(data.recipientsTotal)} contacts`;

  const body = h(
    "div",
    { style: { display: "contents" } },
    h(
      "main",
      { className: "report-shell" },
      h(
        "header",
        { className: "report-head" },
        h(
          "div",
          { className: "report-brand-row" },
          h(
            "div",
            { className: "report-brand-left" },
            h(Block, { className: "mq-archive-block", kind: "full" }),
            h("span", { className: "mq-archive-org" }, data.organizationName)
          ),
          h(
            "div",
            { className: "report-brand-chips" },
            h(
              "span",
              { className: "mq-chip-pub", "data-tone": "strong" },
              h(QBlockSolid, { color: "var(--mq-block-ink)" }),
              "Live report"
            ),
            h("span", { className: "mq-chip-pub" }, "Read-only")
          )
        ),
        h("h1", { className: "report-h1" }, data.campaignSubject),
        h(
          "div",
          { className: "report-sub-row" },
          h("p", { className: "report-sub" }, sentSummary),
          h(
            "span",
            { className: "report-freshness" },
            `Updated ${formatUtcShort(data.updatedAt)}`
          )
        ),
        h(
          "div",
          { className: "report-privacy-strip", role: "note" },
          h(ShieldCheckIcon),
          h(
            "span",
            null,
            "Aggregate metrics only. No subscriber personal data is included."
          )
        )
      ),
      h(
        "section",
        { "aria-label": "Summary metrics", className: "report-stat-grid" },
        h(
          "div",
          { className: "report-stat-cell" },
          h(
            "span",
            { className: "report-stat-label" },
            h(QBlockSolid, { color: "var(--mq-block-ink)" }),
            "Delivered"
          ),
          h(
            "span",
            { className: "report-stat-val" },
            formatPercent(delivered, Math.max(report.sent, 1))
          ),
          h(
            "span",
            { className: "report-stat-sub" },
            `${formatNumber(delivered)} of ${formatNumber(report.sent)} sent`
          )
        ),
        h(
          "div",
          { className: "report-stat-cell" },
          h(
            "span",
            { className: "report-stat-label" },
            h(QBlockSolid, { color: "var(--mq-accent)" }),
            "Verified human CTR"
          ),
          h(
            "span",
            { className: "report-stat-val" },
            formatPercent(report.humanClicked, deliveredBase)
          ),
          h(
            "span",
            { className: "report-stat-sub" },
            `${formatNumber(report.humanClicked)} human clicks (Raw CTR ${formatPercent(report.clicked, deliveredBase)}, ${formatNumber(report.botClicks)} bot clicks filtered)`
          )
        ),
        h(
          "div",
          { className: "report-stat-cell" },
          h(
            "span",
            { className: "report-stat-label" },
            h(QBlockSolid, { color: "var(--color-kumo-danger)" }),
            "Bounces / complaints"
          ),
          h(
            "span",
            { className: "report-stat-val" },
            formatPercent(report.bounced, bouncedDenominator)
          ),
          h(
            "span",
            { className: "report-stat-sub" },
            `${formatNumber(report.bounced)} bounced, ${formatNumber(report.complained)} complaints (${formatPercent(report.complained, bouncedDenominator, 2)})`
          )
        ),
        h(
          "div",
          { className: "report-stat-cell" },
          h(
            "span",
            { className: "report-stat-label" },
            h(QBlockSolid, { color: "var(--mq-patch-grey)" }),
            "Unsubscribes"
          ),
          h(
            "span",
            { className: "report-stat-val" },
            formatPercent(report.unsubscribed, deliveredBase)
          ),
          h(
            "span",
            { className: "report-stat-sub" },
            `${formatNumber(report.unsubscribed)} unsubscribed`
          )
        )
      ),
      h(
        "section",
        {
          "aria-label": "Delivery distribution",
          className: "report-bar-block",
        },
        h(
          "div",
          { "aria-hidden": true, className: "report-bar-track" },
          deliveredPct > 0
            ? h("div", {
                className: "report-bar-seg",
                style: {
                  background: "var(--mq-block-ink)",
                  width: `${deliveredPct.toFixed(2)}%`,
                },
              })
            : null,
          bouncedPct > 0
            ? h("div", {
                className: "report-bar-seg",
                style: {
                  background: "var(--color-kumo-danger)",
                  width: `${bouncedPct.toFixed(2)}%`,
                },
              })
            : null,
          failedPct > 0
            ? h("div", {
                className: "report-bar-seg",
                style: {
                  background: "var(--mq-patch-grey)",
                  width: `${failedPct.toFixed(2)}%`,
                },
              })
            : null
        ),
        h(
          "div",
          { className: "report-bar-legend" },
          h(
            "span",
            { className: "report-legend-item" },
            h(QBlockSolid, { color: "var(--mq-block-ink)" }),
            `${formatNumber(delivered)} delivered`
          ),
          h(
            "span",
            { className: "report-legend-item" },
            h(QBlockSolid, { color: "var(--color-kumo-danger)" }),
            `${formatNumber(report.bounced)} bounced (${formatNumber(report.hardBounced)} hard, ${formatNumber(report.softBounced)} soft)`
          ),
          h(
            "span",
            { className: "report-legend-item" },
            h(QBlockSolid, { color: "var(--mq-patch-grey)" }),
            `${formatNumber(report.failed)} failed of ${formatNumber(totalAttempted)}`
          )
        )
      ),
      h(
        "section",
        { "aria-label": "Per-link clicks", className: "report-section" },
        h(
          "div",
          { className: "report-section-head" },
          h(
            "div",
            {
              style: {
                alignItems: "baseline",
                display: "inline-flex",
                gap: "8px",
              },
            },
            h("h2", { className: "report-h2" }, "Link clicks"),
            h(
              "span",
              { className: "report-count" },
              String(sanitizedLinks.length)
            )
          ),
          h(
            "span",
            { className: "report-count" },
            "Bot and security-scanner clicks filtered from human totals"
          )
        ),
        sanitizedLinks.length === 0
          ? h(
              "p",
              { className: "report-sub" },
              "No tracked link clicks have been recorded for this campaign yet."
            )
          : h(
              "div",
              { "aria-label": "Link clicks", role: "table" },
              h(
                "div",
                { className: "links-grid-head", role: "row" },
                h("div", { role: "columnheader" }, "Link"),
                h(
                  "div",
                  { role: "columnheader", style: { textAlign: "right" } },
                  "Human unique"
                ),
                h(
                  "div",
                  { role: "columnheader", style: { textAlign: "right" } },
                  "Raw unique"
                ),
                h(
                  "div",
                  { role: "columnheader", style: { textAlign: "right" } },
                  "Raw total"
                )
              ),
              h(
                "div",
                { role: "rowgroup" },
                ...sanitizedLinks.map((link) => {
                  const parts = splitDisplayUrl(link.url);

                  return h(
                    "div",
                    { className: "links-row", key: link.url, role: "row" },
                    h(
                      "div",
                      { className: "link-dest", role: "cell" },
                      h(
                        "span",
                        { className: "link-url" },
                        parts.host,
                        parts.path === ""
                          ? null
                          : h(
                              "span",
                              { className: "link-url-path" },
                              parts.path
                            )
                      ),
                      h(
                        "span",
                        { className: "link-detail" },
                        `${formatNumber(link.humanClicks)} human total, ${formatNumber(link.botClicks)} bot clicks filtered`
                      )
                    ),
                    h(
                      "div",
                      { className: "link-num strong", role: "cell" },
                      h(
                        "span",
                        { className: "link-mobile-label" },
                        "Human unique"
                      ),
                      h("span", null, formatNumber(link.uniqueHumanClicks))
                    ),
                    h(
                      "div",
                      { className: "link-num", role: "cell" },
                      h(
                        "span",
                        { className: "link-mobile-label" },
                        "Raw unique"
                      ),
                      h("span", null, formatNumber(link.uniqueClicks))
                    ),
                    h(
                      "div",
                      { className: "link-num", role: "cell" },
                      h(
                        "span",
                        { className: "link-mobile-label" },
                        "Raw total"
                      ),
                      h("span", null, formatNumber(link.totalClicks))
                    )
                  );
                })
              )
            )
      ),
      h(
        "section",
        {
          "aria-label": "Mailbox provider breakdown",
          className: "report-section",
        },
        h(
          "div",
          { className: "report-section-head" },
          h("h2", { className: "report-h2" }, "Mailbox provider breakdown"),
          h(
            "span",
            { className: "report-count" },
            "Grouped by recipient domain"
          )
        ),
        report.ispBreakdown.length === 0
          ? h(
              "p",
              { className: "report-sub" },
              "Provider breakdown appears once delivery metrics are available."
            )
          : h(
              "div",
              { className: "isp-card" },
              h(
                "table",
                {
                  "aria-label": "Mailbox provider breakdown",
                  className: "isp-table",
                },
                h(
                  "thead",
                  null,
                  h(
                    "tr",
                    null,
                    h("th", null, "Provider"),
                    h("th", null, "Delivered"),
                    h("th", null, "Hard bounced"),
                    h("th", null, "Complained"),
                    h("th", null, "Clicked")
                  )
                ),
                h(
                  "tbody",
                  null,
                  ...report.ispBreakdown.map((isp) => {
                    const ispDelivered = Math.max(isp.delivered, 0);
                    const ispSentBase = Math.max(isp.sent, 1);
                    const ispDeliveredBase = Math.max(ispDelivered, 1);

                    return h(
                      "tr",
                      { key: isp.provider },
                      h(
                        "td",
                        null,
                        h(
                          "span",
                          { className: "isp-provider-cell" },
                          h(QBlockSolid, { color: "var(--mq-block-ink)" }),
                          ISP_LABELS.get(isp.provider) ?? isp.provider
                        )
                      ),
                      h(
                        "td",
                        null,
                        h(
                          "span",
                          { className: "isp-mobile-label" },
                          "Delivered"
                        ),
                        h("strong", null, formatNumber(ispDelivered)),
                        h(
                          "span",
                          { className: "isp-rate" },
                          formatPercent(ispDelivered, ispSentBase)
                        )
                      ),
                      h(
                        "td",
                        null,
                        h(
                          "span",
                          { className: "isp-mobile-label" },
                          "Hard bounced"
                        ),
                        formatNumber(isp.hardBounced),
                        h(
                          "span",
                          { className: "isp-rate" },
                          formatPercent(isp.hardBounced, ispSentBase, 2)
                        )
                      ),
                      h(
                        "td",
                        null,
                        h(
                          "span",
                          { className: "isp-mobile-label" },
                          "Complained"
                        ),
                        formatNumber(isp.complained),
                        h(
                          "span",
                          { className: "isp-rate" },
                          formatPercent(isp.complained, ispSentBase, 2)
                        )
                      ),
                      h(
                        "td",
                        null,
                        h("span", { className: "isp-mobile-label" }, "Clicked"),
                        formatNumber(isp.clicked),
                        h(
                          "span",
                          { className: "isp-rate" },
                          formatPercent(isp.clicked, ispDeliveredBase)
                        )
                      )
                    );
                  })
                )
              )
            )
      )
    ),
    h(PublicFooter, { footer })
  );

  return wideDocument({
    body,
    css: LIVE_REPORT_PAGE_CSS,
    footer,
    title: `${data.campaignSubject} - Live Report - ${data.organizationName}`,
  });
};
