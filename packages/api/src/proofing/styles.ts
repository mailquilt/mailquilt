const PROOFING_AND_REPORT_SHARED_CSS = `
:root[data-theme="mailquilt"]{--mq-logo-slot:#71717a;--mq-patch-grey:#71717a;--mq-patch-pale:#a1a1aa;--mq-warn:#b45309;--mq-warning-bg:#fffbeb;--mq-warning-border:rgb(180 83 9/.28);--mq-warning-text:#92400e;--mq-danger-bg:#fef2f2;--mq-danger-text:#991b1b;--mq-scrim:rgb(9 9 11/.44);--mq-sheet-shadow:0 24px 60px -12px rgb(9 9 11/.28),0 0 0 1px rgb(17 17 19/.08);--font-mono:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace}
:root[data-theme="mailquilt"][data-mode="dark"]{--mq-logo-slot:#8b949e;--mq-patch-grey:#8b949e;--mq-patch-pale:#57575f;--mq-warn:#fbbf24;--mq-warning-bg:rgb(251 191 36/.12);--mq-warning-border:rgb(251 191 36/.32);--mq-warning-text:#fde68a;--mq-danger-bg:rgb(239 68 68/.14);--mq-danger-text:#fca5a5;--mq-scrim:rgb(0 0 0/.64);--mq-sheet-shadow:0 32px 64px -16px rgb(0 0 0/.78),0 0 0 1px rgb(255 255 255/.08)}
body.mq-page-wide{padding:0;text-align:start;background:var(--color-kumo-base);color:var(--text-color-kumo-default)}
.mq-public-footer{text-align:center}
.mq-qblock{display:inline-block;width:12px;height:12px;border-radius:2px;flex-shrink:0}
.mq-qblock-svg{width:12px;height:12px;flex-shrink:0}
.mq-check-block{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:3px;background:var(--mq-block-ink);color:var(--text-color-kumo-inverse);flex-shrink:0}
.mq-chip-pub{display:inline-flex;min-height:24px;max-width:100%;flex-shrink:0;align-items:center;gap:5px;border-radius:4px;border:1px solid var(--color-kumo-hairline);background:var(--color-kumo-elevated);padding:2px 8px;font-size:12px;line-height:1.25;font-weight:500;color:var(--text-color-kumo-default);white-space:nowrap}
.mq-chip-pub[data-tone="strong"]{border-color:var(--mq-control-border);background:var(--color-kumo-tint);color:var(--text-color-kumo-strong)}
`.trim();

/** Page-specific CSS for `/proof/:token` matching the approved v4 proofing mockups. */
export const PROOFING_PAGE_CSS = `
${PROOFING_AND_REPORT_SHARED_CSS}
.btn-mq{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:36px;padding:0 12px;border-radius:8px;font-family:var(--font-sans);font-size:14px;font-weight:500;line-height:1;white-space:nowrap;cursor:pointer;border:1px solid var(--mq-control-border);background:var(--color-kumo-base);color:var(--text-color-kumo-strong);flex-shrink:0;text-decoration:none}
.btn-mq-ghost{border-color:transparent;background:transparent;color:var(--text-color-kumo-default)}
.btn-mq-primary{background:var(--color-kumo-brand);border-color:var(--color-kumo-brand);color:var(--text-color-kumo-inverse)}
.btn-mq-primary:hover{background:var(--color-kumo-brand-hover);border-color:var(--color-kumo-brand-hover)}
.btn-mq:focus-visible,.select-mq:focus-visible,.input-mq:focus-visible,.textarea-mq:focus-visible,.seg-mq-btn:focus-visible,.sidebar-tab-btn:focus-visible,.anchor-pill:focus-visible,.thread-action-btn:focus-visible,.target-chip-clear:focus-visible{outline:2px solid var(--color-kumo-focus);outline-offset:2px}
.select-mq{height:36px;padding:0 28px 0 10px;border-radius:8px;border:1px solid var(--mq-control-border);background:var(--color-kumo-base);color:var(--text-color-kumo-strong);font-family:var(--font-sans);font-size:14px;font-weight:500;appearance:none;background-image:linear-gradient(45deg,transparent 50%,currentColor 50%),linear-gradient(135deg,currentColor 50%,transparent 50%);background-position:calc(100% - 14px) 50%,calc(100% - 9px) 50%;background-size:5px 5px,5px 5px;background-repeat:no-repeat;cursor:pointer}
.seg-mq{display:inline-flex;align-items:center;height:36px;padding:3px;gap:2px;border-radius:8px;border:1px solid var(--color-kumo-hairline);background:var(--color-kumo-recessed);flex-shrink:0}
.seg-mq-sm{height:32px;padding:2px}
.seg-mq-btn{display:inline-flex;align-items:center;justify-content:center;height:100%;min-width:28px;padding:0 10px;border-radius:6px;border:0;background:transparent;color:var(--text-color-kumo-subtle);font-size:13px;font-weight:500;cursor:pointer;white-space:nowrap;text-decoration:none}
.seg-mq-btn[aria-selected="true"],.seg-mq-btn[aria-pressed="true"]{background:var(--color-kumo-base);color:var(--text-color-kumo-strong);box-shadow:0 1px 2px rgb(17 17 19/.08),inset 0 0 0 1px var(--color-kumo-hairline)}
[data-mode="dark"] .seg-mq-btn[aria-selected="true"],[data-mode="dark"] .seg-mq-btn[aria-pressed="true"]{background:var(--color-kumo-tint);color:var(--text-color-kumo-strong);box-shadow:inset 0 0 0 1px var(--color-kumo-line)}
.input-mq,.textarea-mq{width:100%;border-radius:8px;border:1px solid var(--mq-control-border);background:var(--color-kumo-base);color:var(--text-color-kumo-strong);font-family:var(--font-sans);font-size:14px;line-height:1.45;padding:0 11px}
.input-mq{height:36px}
.textarea-mq{padding:8px 11px;resize:vertical}
.proof-page{display:flex;flex-direction:column;min-height:100vh}
.proof-header{position:sticky;top:0;z-index:20;background:var(--color-kumo-base);border-bottom:1px solid var(--color-kumo-hairline)}
.proof-header-inner{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 24px;max-width:1440px;margin:0 auto}
.proof-brand{display:flex;align-items:center;gap:10px;min-width:0}
.proof-brand-svg{width:24px;height:24px;color:var(--mq-block-ink);flex-shrink:0}
.proof-crumb{display:flex;align-items:center;gap:8px;min-width:0}
.proof-org{font-size:14px;font-weight:500;color:var(--text-color-kumo-subtle);white-space:nowrap}
.proof-slash{color:var(--text-color-kumo-subtle);font-size:14px}
.proof-title{margin:0;font-family:var(--font-display);font-size:16px;font-weight:600;letter-spacing:-.02em;color:var(--text-color-kumo-strong);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.proof-actions{display:flex;align-items:center;gap:8px;flex-shrink:0}
.proof-receipt-bar{background:var(--color-kumo-elevated);border-bottom:1px solid var(--color-kumo-hairline)}
.proof-receipt-inner{max-width:1440px;margin:0 auto;padding:12px 24px;display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap}
.proof-receipt-main{display:flex;align-items:flex-start;gap:10px;min-width:0}
.proof-receipt-copy{display:flex;flex-direction:column;gap:2px;min-width:0}
.proof-receipt-title{margin:0;font-size:14px;font-weight:600;color:var(--text-color-kumo-strong)}
.proof-receipt-sub{margin:0;font-size:13px;color:var(--text-color-kumo-subtle)}
.proof-banner-err{background:var(--mq-danger-bg);color:var(--mq-danger-text);border-bottom:1px solid var(--color-kumo-hairline);padding:10px 24px;font-size:13px;font-weight:500}
.proof-envelope{background:var(--color-kumo-base);border-bottom:1px solid var(--color-kumo-hairline)}
.proof-envelope-inner{max-width:1440px;margin:0 auto;padding:10px 24px;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px 24px}
.proof-meta-item{display:flex;flex-direction:column;gap:2px;min-width:0}
.proof-meta-label{font-size:12px;font-weight:500;color:var(--text-color-kumo-subtle)}
.proof-meta-val{font-size:14px;font-weight:500;color:var(--text-color-kumo-strong);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.proof-meta-val.sub{font-weight:400;color:var(--text-color-kumo-default)}
.proof-workspace{display:grid;grid-template-columns:minmax(0,1fr) 392px;flex:1;min-height:720px;max-width:1440px;width:100%;margin:0 auto}
.proof-stage{background:var(--color-kumo-recessed);padding:24px 32px 36px;display:flex;flex-direction:column;align-items:center;gap:12px;min-width:0}
.proof-stage-hint{width:100%;max-width:616px;font-size:13px;color:var(--text-color-kumo-subtle);margin:0}
.hint-phone{display:none}
.proof-anchor-rail{width:100%;max-width:616px;display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.anchor-pill{display:inline-flex;align-items:center;gap:6px;min-height:28px;padding:3px 9px 3px 5px;border-radius:6px;border:1px solid var(--color-kumo-line);background:var(--color-kumo-base);color:var(--text-color-kumo-default);font-size:12px;font-weight:500;cursor:pointer;text-decoration:none}
.anchor-pill[aria-pressed="true"]{border-color:var(--mq-accent);background:var(--color-kumo-tint);color:var(--text-color-kumo-strong)}
.email-paper{width:100%;max-width:616px;background:#ffffff;color:#18181b;border:1px solid var(--color-kumo-line);border-radius:10px;overflow:hidden;box-shadow:0 1px 3px rgb(17 17 19/.06);transition:max-width 150ms ease}
.proof-stage[data-device="phone"] .email-paper{max-width:375px}
.proof-email-iframe{display:block;width:100%;min-height:620px;border:0;background:#ffffff}
.proof-stage-caption{width:100%;max-width:616px;display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:12px;color:var(--text-color-kumo-subtle)}
.proof-sidebar{background:var(--color-kumo-base);border-left:1px solid var(--color-kumo-hairline);display:flex;flex-direction:column;min-width:0}
.sidebar-tabs{display:flex;align-items:stretch;gap:16px;padding:0 18px;border-bottom:1px solid var(--color-kumo-hairline);background:var(--color-kumo-base)}
.sidebar-tab-btn{position:relative;display:inline-flex;align-items:center;gap:6px;height:44px;padding:0 2px;border:0;background:transparent;font-family:var(--font-sans);font-size:14px;font-weight:500;color:var(--text-color-kumo-subtle);cursor:pointer;white-space:nowrap;text-decoration:none}
.sidebar-tab-btn[aria-selected="true"]{color:var(--text-color-kumo-strong)}
.sidebar-tab-btn[aria-selected="true"]::after{content:"";position:absolute;left:0;right:0;bottom:0;height:2px;background:var(--color-kumo-brand)}
.sidebar-tab-count{font-size:12px;color:var(--text-color-kumo-subtle);font-variant-numeric:tabular-nums}
.proof-panel[hidden]{display:none}
.proof-sidebar-subhead{padding:10px 18px;border-bottom:1px solid var(--color-kumo-hairline);display:flex;align-items:center;justify-content:space-between;gap:8px}
.proof-sidebar-sublabel{font-size:13px;font-weight:500;color:var(--text-color-kumo-subtle)}
.proof-thread-list{display:flex;flex-direction:column;flex:1}
.proof-thread{padding:14px 18px;border-bottom:1px solid var(--color-kumo-hairline);display:flex;flex-direction:column;gap:10px}
.proof-thread:last-child{border-bottom:0}
.proof-thread.is-selected{background:var(--color-kumo-tint)}
.proof-thread-meta{display:flex;align-items:center;justify-content:space-between;gap:8px}
.proof-thread-anchor{display:inline-flex;align-items:center;gap:7px;font-size:12px;color:var(--text-color-kumo-subtle)}
.comment-pin-idx{display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:4px;background:var(--mq-block-ink);color:var(--text-color-kumo-inverse);font-family:var(--font-display);font-size:11px;font-weight:600;line-height:1;font-variant-numeric:tabular-nums;flex-shrink:0}
.comment-pin-idx.is-active{background:var(--mq-accent);color:#ffffff}
.proof-anchor-label{font-size:12px;font-weight:500;color:var(--text-color-kumo-subtle)}
.proof-anchor-label-plain{font-size:12px;font-weight:400;color:var(--text-color-kumo-subtle)}
.proof-msg{display:flex;flex-direction:column;gap:4px}
.proof-msg-reply{padding-left:12px;border-left:1px solid var(--color-kumo-line)}
.proof-msg-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.proof-author-row{display:inline-flex;align-items:baseline;gap:6px}
.proof-author{font-size:13px;font-weight:600;color:var(--text-color-kumo-strong)}
.proof-role-muted{font-size:12px;font-weight:400;color:var(--text-color-kumo-subtle)}
.proof-time{font-size:12px;color:var(--text-color-kumo-subtle);font-variant-numeric:tabular-nums;white-space:nowrap}
.proof-msg-body{margin:0;font-size:14px;line-height:1.45;color:var(--text-color-kumo-default);white-space:pre-wrap;overflow-wrap:anywhere}
.thread-actions-row{display:flex;align-items:center;gap:8px}
.thread-action-btn{display:inline-flex;align-items:center;min-height:26px;padding:0 8px;border-radius:5px;border:1px solid transparent;background:transparent;color:var(--text-color-kumo-subtle);font-size:12px;font-weight:500;cursor:pointer}
.thread-action-btn.strong{color:var(--text-color-kumo-strong);padding-left:0}
.proof-reply-form{display:flex;flex-direction:column;gap:8px;padding-top:6px}
.proof-reply-form[hidden]{display:none}
.proof-empty-threads{padding:28px 18px;font-size:13px;color:var(--text-color-kumo-subtle)}
.proof-composer{padding:14px 18px 18px;border-top:1px solid var(--color-kumo-hairline);background:var(--color-kumo-elevated);display:flex;flex-direction:column;gap:10px}
.target-chip-row{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.target-chip{display:inline-flex;align-items:center;gap:4px;min-height:28px;border-radius:4px;border:1px solid var(--mq-control-border);background:var(--color-kumo-tint);padding:0 2px 0 8px;font-size:12px;font-weight:500;color:var(--text-color-kumo-strong)}
.target-chip-clear{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:3px;border:0;background:transparent;color:var(--text-color-kumo-subtle);cursor:pointer;text-decoration:none}
.proof-field-group{display:flex;flex-direction:column;gap:5px}
.proof-field-label{font-size:12px;font-weight:500;color:var(--text-color-kumo-subtle)}
.proof-composer-foot{display:flex;align-items:center;justify-content:space-between;gap:10px}
.version-list{display:flex;flex-direction:column}
.version-row{padding:14px 18px;border-bottom:1px solid var(--color-kumo-hairline);display:flex;align-items:flex-start;justify-content:space-between;gap:12px;text-decoration:none}
.version-row:last-child{border-bottom:0}
.version-row.is-active{background:var(--color-kumo-tint)}
.version-left{display:flex;align-items:flex-start;gap:10px;min-width:0}
.version-block-align{display:inline-flex;align-items:center;height:20px;flex-shrink:0}
.version-copy{display:flex;flex-direction:column;gap:6px;min-width:0}
.version-sub-stack{display:flex;flex-direction:column;gap:3px}
.version-head{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}
.version-name{font-size:14px;font-weight:600;line-height:1.35;color:var(--text-color-kumo-strong);font-variant-numeric:tabular-nums}
.version-status{font-size:13px;font-weight:500;line-height:1.35;color:var(--text-color-kumo-default)}
.version-status-approved{color:var(--text-color-kumo-strong)}
.version-status-warn{color:var(--mq-warning-text)}
.version-status-invalidated{color:var(--text-color-kumo-subtle)}
.version-detail{font-size:12px;color:var(--text-color-kumo-subtle);line-height:1.45}
.version-id-quiet{font-family:var(--font-mono);font-size:11.5px;color:var(--text-color-kumo-subtle)}
.proof-phone-tabs{display:none}
.proof-desktop-only{display:inline-flex}
.ld-scrim{position:fixed;inset:0;z-index:60;background:var(--mq-scrim);display:flex;align-items:center;justify-content:center;padding:24px}
.ld-scrim[hidden]{display:none}
.ld-tray{width:100%;max-width:496px;border-radius:12px;background:var(--color-kumo-elevated);padding:6px;border:1px solid var(--color-kumo-hairline);box-shadow:var(--mq-sheet-shadow);display:flex;flex-direction:column}
.ld-card{border-radius:8px;background:var(--color-kumo-base);border:1px solid var(--color-kumo-fill);padding:18px 20px 20px;display:flex;flex-direction:column;gap:16px}
.ld-head{display:flex;flex-direction:column;gap:4px}
.ld-title{margin:0;font-family:var(--font-display);font-size:20px;line-height:1.28;font-weight:600;color:var(--text-color-kumo-strong)}
.ld-desc{margin:0;font-size:14px;line-height:1.48;color:var(--text-color-kumo-subtle)}
.ld-footer{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 4px 2px}
.sheet-handle{display:none}
.summary-box{display:flex;flex-direction:column;gap:6px;padding:10px 12px;border-radius:8px;background:var(--color-kumo-recessed);border:1px solid var(--color-kumo-hairline);font-size:13px}
.summary-box-row{display:flex;align-items:baseline;justify-content:space-between;gap:12px}
.summary-box-k{color:var(--text-color-kumo-subtle);flex-shrink:0}
.summary-box-v{color:var(--text-color-kumo-strong);font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.quiet-note-row{display:flex;align-items:flex-start;gap:9px;padding:10px 12px;border-radius:8px;background:var(--color-kumo-recessed);font-size:13px;line-height:1.45;color:var(--text-color-kumo-subtle)}
@media(max-width:39.999rem){
.btn-mq-touch{height:44px;font-size:14px}
.select-mq,.input-mq{height:44px;font-size:16px}
.textarea-mq{font-size:16px}
.proof-header-inner{padding:10px 16px;flex-direction:column;align-items:stretch;gap:10px}
.proof-org,.proof-slash,.proof-desktop-only,.sidebar-tabs{display:none}
.proof-actions{width:100%;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px}
.proof-actions.proof-actions-single{grid-template-columns:minmax(0,1fr)}
.proof-actions .select-mq,.proof-actions .btn-mq{width:100%;height:44px;justify-content:center}
.proof-phone-tabs{display:flex;padding:8px 16px;background:var(--color-kumo-elevated);border-bottom:1px solid var(--color-kumo-hairline)}
.proof-phone-tabs .seg-mq{width:100%;height:44px}
.proof-phone-tabs .seg-mq-btn{flex:1 1 auto;padding:0 8px;font-size:14px}
.proof-receipt-inner{padding:12px 16px}
.proof-page[data-phone-panel="comments"] .proof-envelope,.proof-page[data-phone-panel="versions"] .proof-envelope{display:none}
.proof-envelope-inner{padding:10px 16px;grid-template-columns:minmax(0,1fr);gap:8px}
.proof-meta-val{white-space:normal}
.proof-workspace{grid-template-columns:minmax(0,1fr);min-height:auto}
.proof-workspace[data-phone-panel="preview"] .proof-sidebar{display:none}
.proof-workspace[data-phone-panel="comments"] .proof-stage,.proof-workspace[data-phone-panel="versions"] .proof-stage{display:none}
.proof-stage{padding:16px}
.hint-desktop{display:none}
.hint-phone{display:inline}
.proof-stage-caption{flex-direction:column;align-items:flex-start;gap:4px}
.proof-sidebar{border-left:0}
.proof-sidebar-subhead,.proof-thread,.proof-composer,.version-row{padding-left:16px;padding-right:16px}
.proof-composer-foot{flex-direction:column;align-items:stretch}
.proof-composer-foot .btn-mq{width:100%;height:44px}
.ld-scrim{align-items:flex-end;padding:40px 0 0}
.ld-tray{max-width:100%;border-radius:16px 16px 0 0;border:0;padding:0;background:var(--color-kumo-base);max-height:calc(100svh - 40px);overflow:hidden}
.sheet-handle{display:block;width:36px;height:4px;border-radius:999px;background:var(--color-kumo-line);margin:8px auto 0;flex-shrink:0}
.ld-card{border:0;border-radius:0;padding:14px 16px 16px;gap:14px;overflow-y:auto;min-height:0}
.ld-footer{flex-direction:column-reverse;align-items:stretch;padding:12px 16px 16px;border-top:1px solid var(--color-kumo-hairline);gap:8px}
.ld-footer .btn-mq{width:100%;height:44px;font-size:14px;border-color:var(--mq-control-border);background:var(--color-kumo-base)}
.ld-footer .btn-mq-primary{background:var(--color-kumo-brand);border-color:var(--color-kumo-brand);color:var(--text-color-kumo-inverse)}
}
`.trim();

/** Page-specific CSS for `/report/:token` matching the approved v4 live report mockups. */
export const LIVE_REPORT_PAGE_CSS = `
${PROOFING_AND_REPORT_SHARED_CSS}
.report-shell{width:100%;max-width:58rem;margin:0 auto;padding:40px 24px 48px;display:flex;flex-direction:column;gap:28px}
.report-head{display:flex;flex-direction:column;gap:12px}
.report-brand-row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.report-brand-left{display:flex;align-items:center;gap:10px}
.report-brand-chips{display:flex;align-items:center;gap:6px}
.report-h1{margin:0;font-family:var(--font-display);font-size:32px;line-height:1.12;font-weight:600;letter-spacing:-.025em;color:var(--text-color-kumo-strong);overflow-wrap:anywhere}
.report-sub-row{display:flex;align-items:baseline;justify-content:space-between;gap:8px 16px;flex-wrap:wrap}
.report-sub{margin:0;font-size:14px;color:var(--text-color-kumo-subtle)}
.report-freshness{font-size:12px;font-weight:500;color:var(--text-color-kumo-subtle);font-variant-numeric:tabular-nums}
.report-privacy-strip{display:flex;align-items:center;gap:10px;padding:10px 14px;border-radius:8px;background:var(--color-kumo-tint);color:var(--text-color-kumo-strong);font-size:13px;font-weight:500}
.report-stat-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));border-top:1px solid var(--color-kumo-hairline);border-bottom:1px solid var(--color-kumo-hairline)}
.report-stat-cell{display:flex;flex-direction:column;gap:4px;padding:16px 18px 16px 0;min-width:0}
.report-stat-cell+.report-stat-cell{border-left:1px solid var(--color-kumo-hairline);padding-left:18px}
.report-stat-cell:last-child{padding-right:0}
.report-stat-label{display:inline-flex;align-items:center;gap:7px;font-size:13px;font-weight:500;color:var(--text-color-kumo-subtle)}
.report-stat-val{font-family:var(--font-display);font-size:28px;line-height:1.15;font-weight:600;font-variant-numeric:tabular-nums;color:var(--text-color-kumo-strong)}
.report-stat-sub{font-size:12px;line-height:1.4;color:var(--text-color-kumo-subtle);font-variant-numeric:tabular-nums}
.report-bar-block{display:flex;flex-direction:column;gap:8px}
.report-bar-track{display:flex;height:12px;width:100%;overflow:hidden;border-radius:4px;gap:2px;background:var(--color-kumo-recessed)}
.report-bar-seg{height:100%;border-radius:2px}
.report-bar-legend{display:flex;flex-wrap:wrap;gap:8px 18px;font-size:12px;color:var(--text-color-kumo-subtle);font-variant-numeric:tabular-nums}
.report-legend-item{display:inline-flex;align-items:center;gap:6px}
.report-section{display:flex;flex-direction:column;gap:12px}
.report-section-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;flex-wrap:wrap}
.report-h2{margin:0;font-family:var(--font-display);font-size:16px;font-weight:600;color:var(--text-color-kumo-strong)}
.report-count{font-size:13px;color:var(--text-color-kumo-subtle);font-variant-numeric:tabular-nums}
.links-grid-head{display:grid;grid-template-columns:minmax(0,1fr) 108px 92px 84px;gap:16px;padding-bottom:8px;font-size:12px;font-weight:500;color:var(--text-color-kumo-subtle);border-bottom:1px solid var(--color-kumo-hairline)}
.links-row{display:grid;grid-template-columns:minmax(0,1fr) 108px 92px 84px;gap:16px;align-items:baseline;padding:12px 0;border-bottom:1px solid var(--color-kumo-hairline);font-size:14px}
.links-row:last-child{border-bottom:0}
.link-dest{display:flex;flex-direction:column;gap:2px;min-width:0}
.link-url{font-weight:500;color:var(--text-color-kumo-strong);overflow-wrap:anywhere}
.link-url-path{font-weight:400;color:var(--text-color-kumo-subtle)}
.link-detail{font-size:12px;color:var(--text-color-kumo-subtle);font-variant-numeric:tabular-nums}
.link-num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;color:var(--text-color-kumo-subtle)}
.link-num.strong{font-weight:600;color:var(--text-color-kumo-strong)}
.link-mobile-label,.isp-mobile-label{display:none;font-size:12px;font-weight:400;color:var(--text-color-kumo-subtle)}
.isp-card{border:1px solid var(--color-kumo-line);border-radius:10px;overflow:hidden;background:var(--color-kumo-base)}
.isp-table{width:100%;border-collapse:collapse;font-size:14px}
.isp-table thead th{padding:10px 14px;font-size:13px;font-weight:500;color:var(--text-color-kumo-subtle);background:var(--color-kumo-elevated);border-bottom:1px solid var(--color-kumo-hairline);text-align:right;white-space:nowrap}
.isp-table thead th:first-child{text-align:left}
.isp-table tbody td{padding:12px 14px;border-bottom:1px solid var(--color-kumo-hairline);text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums;color:var(--text-color-kumo-default)}
.isp-table tbody tr:last-child td{border-bottom:0}
.isp-table tbody td:first-child{text-align:left;font-weight:500;color:var(--text-color-kumo-strong)}
.isp-provider-cell{display:inline-flex;align-items:center;gap:8px}
.isp-rate{display:inline-block;min-width:44px;margin-left:8px;font-size:12px;color:var(--text-color-kumo-subtle)}
@media(max-width:39.999rem){
.report-shell{padding:24px 16px 32px;gap:22px}
.report-h1{font-size:26px}
.report-stat-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
.report-stat-cell{padding:14px 12px 14px 0}
.report-stat-cell:nth-child(2n){border-left:1px solid var(--color-kumo-hairline);padding-left:12px;padding-right:0}
.report-stat-cell:nth-child(odd){border-left:0;padding-left:0}
.report-stat-cell:nth-child(n+3){border-top:1px solid var(--color-kumo-hairline)}
.report-stat-val{font-size:24px}
.links-grid-head{display:none}
.links-row{grid-template-columns:repeat(3,minmax(0,1fr));gap:8px 10px}
.link-dest{grid-column:1/-1}
.link-num{text-align:left;display:flex;flex-direction:column;gap:2px}
.link-mobile-label,.isp-mobile-label{display:block}
.isp-table thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.isp-table tbody tr{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 12px;padding:12px 14px;border-bottom:1px solid var(--color-kumo-hairline)}
.isp-table tbody tr:last-child{border-bottom:0}
.isp-table tbody td{padding:0;border:0;text-align:left}
.isp-table tbody td:first-child{grid-column:1/-1}
.isp-mobile-label{margin-bottom:2px}
.isp-rate{min-width:auto;margin-left:6px}
}
`.trim();
