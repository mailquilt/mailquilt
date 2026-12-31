import { calculateCompareSliderState } from "./compare/calculator.ts";
import {
  PRICING,
  calculateSingleOrgBill,
  estimateTypicalPlatformMonthly,
} from "./facts.ts";
import {
  GMAIL_CLIP_BYTES,
  analyzeEmailHtml,
  buildClippedSampleHtml,
  buildHealthySampleHtml,
  formatKb,
} from "./tools/clip-checker.ts";
import type { ClipVerdict } from "./tools/clip-checker.ts";
import { calculateEmailCostBreakdown } from "./tools/cost-calculator.ts";
import type { CostProviderKey } from "./tools/cost-calculator.ts";
import {
  buildFailingDnsSample,
  buildHealthyDnsSample,
  inspectDomainDns,
  normalizeDomainInput,
  normalizeSelectorInput,
} from "./tools/dns-checker.ts";
import type { DnsDeliverabilityReport } from "./tools/dns-checker.ts";

const setText = (root: ParentNode, selector: string, text: string) => {
  const el = root.querySelector<HTMLElement>(selector);

  if (el) {
    el.textContent = text;
  }
};

const syncSliderPct = (input: HTMLInputElement) => {
  const box = input.closest<HTMLElement>("[data-slider-box]");

  if (!box) {
    return;
  }

  const min = Number(input.min || "0");
  const max = Number(input.max || "100");
  const val = Number(input.value || String(min));

  const pct =
    max > min ? Math.min(1, Math.max(0, (val - min) / (max - min))) : 0;

  box.style.setProperty("--pct", pct.toFixed(4));
};

let pageAbortController: AbortController | null = null;

/** Detach any global listeners registered by `initMarketingPage`. */
export const cleanupMarketingPage = () => {
  pageAbortController?.abort();
  pageAbortController = null;
};

const initMobileDrawer = (signal: AbortSignal) => {
  const toggles = [
    ...document.querySelectorAll<HTMLButtonElement>("[data-mob-toggle]"),
  ];

  for (const toggle of toggles) {
    const drawerId = toggle.getAttribute("aria-controls");

    const drawer = drawerId
      ? document.querySelector<HTMLElement>(`#${CSS.escape(drawerId)}`)
      : null;

    if (!drawer) {
      continue;
    }

    const setOpen = (open: boolean, returnFocus: boolean) => {
      toggle.setAttribute("aria-expanded", String(open));
      toggle.setAttribute("aria-label", open ? "Close menu" : "Open menu");
      drawer.hidden = !open;

      if (!open && returnFocus) {
        toggle.focus();
      }
    };

    toggle.addEventListener(
      "click",
      () => {
        setOpen(Boolean(drawer.hidden), false);
      },
      { signal }
    );

    drawer.addEventListener(
      "click",
      (event) => {
        if (event.target instanceof Element && event.target.closest("a")) {
          setOpen(false, false);
        }
      },
      { signal }
    );

    document.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Escape" && !drawer.hidden) {
          setOpen(false, true);
        }
      },
      { signal }
    );
  }
};

const formatPlanCapacityLabel = (
  tier: "pro" | "scale" | "starter",
  extraBurstBlocks: number,
  extraCapacityBlocks: number
) => {
  if (tier === "starter") {
    return "up to 100,000 emails";
  }

  if (tier === "pro") {
    if (extraBurstBlocks > 0) {
      return `up to ${1 + extraBurstBlocks},000,000 emails`;
    }

    return "up to 1,000,000 emails";
  }

  const totalM = 10 * (1 + extraCapacityBlocks);

  return `up to ${totalM}M emails`;
};

const initHomeBill = (signal: AbortSignal) => {
  const section = document.querySelector<HTMLElement>("[data-home-bill]");

  if (!section) {
    return;
  }

  const slider = section.querySelector<HTMLInputElement>(
    "[data-home-contacts]"
  );

  if (!slider) {
    return;
  }

  const render = () => {
    const contactsK = Math.max(10, Number(slider.value) || 100);
    const contacts = contactsK * 1000;
    const emails = contacts * 4;

    slider.setAttribute(
      "aria-valuetext",
      `${contacts.toLocaleString("en-US")} subscribers`
    );
    syncSliderPct(slider);

    const bill = calculateSingleOrgBill({
      annual: false,
      campaignsPerMonth: 4,
      contactsK,
      provider: "ses",
    });

    const typical = estimateTypicalPlatformMonthly(contactsK);

    setText(section, "[data-hb-subs]", contacts.toLocaleString("en-US"));
    setText(section, "[data-hb-plan]", bill.planName);
    setText(section, "[data-hb-plan-price]", `$${bill.planMonthly}.00`);
    setText(
      section,
      "[data-hb-plan-cap]",
      formatPlanCapacityLabel(
        bill.planTier,
        bill.extraBurstBlocks,
        bill.extraCapacityBlocks
      )
    );
    setText(section, "[data-hb-ses]", `$${bill.providerCost.toFixed(2)}`);
    setText(
      section,
      "[data-hb-ses-sub]",
      `${emails.toLocaleString("en-US")} × $0.10/1k à-la-carte, paid to AWS (Essentials $0.16/1k)`
    );
    setText(
      section,
      "[data-hb-subs-row]",
      `Subscribers ×${contacts.toLocaleString("en-US")}`
    );
    setText(
      section,
      "[data-hb-total]",
      `$${bill.combinedMonthly.toLocaleString("en-US")}`
    );
    setText(
      section,
      "[data-hb-thanks]",
      `Same price at ${(contacts + 1).toLocaleString("en-US")} subscribers`
    );
    setText(
      section,
      "[data-hb-typ-tier]",
      `Plan tier, ${contacts.toLocaleString("en-US")} contacts`
    );
    setText(
      section,
      "[data-hb-typ-cost]",
      `≈ $${typical.toLocaleString("en-US")}`
    );
    setText(
      section,
      "[data-hb-typ-total]",
      `≈ $${typical.toLocaleString("en-US")}`
    );

    const growthSteps = [50, 100, 150, 200, 300];

    for (const [index, deltaK] of growthSteps.entries()) {
      const nextCount = (contactsK + deltaK) * 1000;

      setText(
        section,
        `[data-hb-grow="${index}"]`,
        `At ${nextCount.toLocaleString("en-US")} contacts`
      );
    }

    setText(
      section,
      "[data-hb-live]",
      `${contacts.toLocaleString("en-US")} subscribers emailed weekly: $${bill.combinedMonthly} a month with Mailquilt and Amazon SES, compared to roughly $${typical} on a per-contact plan.`
    );
  };

  render();

  slider.addEventListener("input", render, { signal });
  slider.addEventListener("change", render, { signal });
  window.addEventListener("pageshow", render, { signal });
};

const initCodeTabs = (signal: AbortSignal) => {
  const roots = [...document.querySelectorAll<HTMLElement>("[data-code-tabs]")];

  for (const root of roots) {
    const tabs = [
      ...root.querySelectorAll<HTMLButtonElement>("[data-code-tab]"),
    ];

    const panels = [...root.querySelectorAll<HTMLElement>("[data-code-panel]")];

    const activate = (key: string) => {
      for (const tab of tabs) {
        const active = tab.dataset.codeTab === key;

        tab.classList.toggle("on", active);
        tab.setAttribute("aria-selected", String(active));
        tab.tabIndex = active ? 0 : -1;
      }

      for (const panel of panels) {
        panel.hidden = panel.dataset.codePanel !== key;
      }
    };

    for (const tab of tabs) {
      tab.addEventListener(
        "click",
        () => {
          const key = tab.dataset.codeTab;

          if (key) {
            activate(key);
          }
        },
        { signal }
      );

      tab.addEventListener(
        "keydown",
        (event) => {
          let next: HTMLButtonElement | undefined;

          if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
            const idx = tabs.indexOf(tab);
            const dir = event.key === "ArrowRight" ? 1 : -1;

            next = tabs[(idx + dir + tabs.length) % tabs.length];
          } else if (event.key === "Home") {
            const [firstTab] = tabs;

            next = firstTab;
          } else if (event.key === "End") {
            next = tabs.at(-1);
          } else {
            return;
          }

          event.preventDefault();

          if (next?.dataset.codeTab) {
            activate(next.dataset.codeTab);
            next.focus();
          }
        },
        { signal }
      );
    }
  }
};

interface PricingProviderMeta {
  readonly billedTo: string;
  readonly name: string;
  readonly ratePerThousand: number | null;
}

const DEFAULT_PRICING_PROVIDER: PricingProviderMeta = {
  billedTo: "paid to AWS",
  name: "Amazon SES",
  ratePerThousand: 0.1,
};

const PRICING_PROVIDERS = new Map<string, PricingProviderMeta>([
  [
    "lettermint",
    {
      billedTo: "billed directly by Lettermint",
      name: "Lettermint",
      ratePerThousand: null,
    },
  ],
  [
    "mailgun",
    {
      billedTo: "billed directly by Mailgun",
      name: "Mailgun",
      ratePerThousand: null,
    },
  ],
  [
    "postmark",
    {
      billedTo: "billed directly by Postmark",
      name: "Postmark",
      ratePerThousand: null,
    },
  ],
  [
    "sendgrid",
    {
      billedTo: "billed directly by SendGrid",
      name: "SendGrid",
      ratePerThousand: null,
    },
  ],
  ["ses", DEFAULT_PRICING_PROVIDER],
  [
    "smtp",
    {
      billedTo: "billed by your SMTP relay",
      name: "SMTP relay",
      ratePerThousand: null,
    },
  ],
]);

const initPricingPage = (signal: AbortSignal) => {
  const plansRoot = document.querySelector<HTMLElement>("[data-pricing-plans]");
  const builder = document.querySelector<HTMLElement>("[data-pricing-builder]");

  if (!(plansRoot || builder)) {
    return;
  }

  const state = {
    annual: false,
    freq: 4,
    providerId: "ses",
  };

  const renderPlans = () => {
    if (!plansRoot) {
      return;
    }

    const cycleButtons = [
      ...plansRoot.querySelectorAll<HTMLButtonElement>(
        "[data-billing-toggle] [data-cycle]"
      ),
    ];

    for (const button of cycleButtons) {
      const isSelected = (button.dataset.cycle === "annual") === state.annual;

      button.classList.toggle("on", isSelected);
      button.setAttribute("aria-pressed", String(isSelected));
    }

    setText(
      plansRoot,
      '[data-plan-price="starter"]',
      String(
        state.annual ? PRICING.starterAnnualMonthly : PRICING.starterMonthly
      )
    );
    setText(
      plansRoot,
      '[data-plan-price="pro"]',
      String(state.annual ? PRICING.proAnnualMonthly : PRICING.proMonthly)
    );
    setText(
      plansRoot,
      '[data-plan-price="agency"]',
      String(state.annual ? PRICING.agencyAnnualMonthly : PRICING.agencyMonthly)
    );
    setText(
      plansRoot,
      '[data-plan-price="scale"]',
      String(state.annual ? PRICING.scaleAnnualMonthly : PRICING.scaleMonthly)
    );

    const periodLabel = state.annual ? "a month, billed yearly" : "a month";

    for (const periodEl of plansRoot.querySelectorAll<HTMLElement>(
      "[data-plan-period]"
    )) {
      periodEl.textContent = periodLabel;
    }

    setText(
      plansRoot,
      '[data-plan-yearly="starter"]',
      state.annual
        ? `$${PRICING.starterAnnualYearly} billed once a year`
        : `$${PRICING.starterAnnualYearly} a year if paid yearly`
    );
    setText(
      plansRoot,
      '[data-plan-yearly="pro"]',
      state.annual
        ? `$${PRICING.proAnnualYearly} billed once a year`
        : `$${PRICING.proAnnualYearly} a year if paid yearly`
    );
    setText(
      plansRoot,
      '[data-plan-yearly="agency"]',
      state.annual
        ? `$${PRICING.agencyAnnualYearly.toLocaleString("en-US")} billed once a year`
        : `$${PRICING.agencyAnnualYearly.toLocaleString("en-US")} a year if paid yearly`
    );
    setText(
      plansRoot,
      '[data-plan-yearly="scale"]',
      state.annual
        ? `$${PRICING.scaleAnnualYearly.toLocaleString("en-US")} billed once a year`
        : `$${PRICING.scaleAnnualYearly.toLocaleString("en-US")} a year if paid yearly`
    );

    setText(
      plansRoot,
      "[data-billing-live]",
      state.annual
        ? "Showing yearly billing prices with 2 months free."
        : "Showing monthly billing prices."
    );
  };

  const renderBuilder = () => {
    if (!builder) {
      return;
    }

    const slider =
      builder.querySelector<HTMLInputElement>("[data-pb-contacts]");

    const contactsK = Math.max(10, Number(slider?.value) || 100);
    const contacts = contactsK * 1000;
    const emails = contacts * state.freq;

    if (slider) {
      slider.setAttribute(
        "aria-valuetext",
        `${contacts.toLocaleString("en-US")} subscribers`
      );
      syncSliderPct(slider);
    }

    const bill = calculateSingleOrgBill({
      annual: state.annual,
      campaignsPerMonth: state.freq,
      contactsK,
      provider: "ses",
    });

    const provider =
      PRICING_PROVIDERS.get(state.providerId) ?? DEFAULT_PRICING_PROVIDER;

    setText(
      builder,
      "[data-pb-statement]",
      state.annual
        ? "Estimated monthly statement (billed yearly)"
        : "Estimated monthly statement"
    );
    setText(builder, "[data-pb-subs]", contacts.toLocaleString("en-US"));
    setText(builder, "[data-pb-plan]", bill.planName);
    setText(builder, "[data-pb-plan-price]", `$${bill.planMonthly}.00`);
    setText(
      builder,
      "[data-pb-plan-cap]",
      `fits ${formatPlanCapacityLabel(
        bill.planTier,
        bill.extraBurstBlocks,
        bill.extraCapacityBlocks
      )}`
    );
    setText(builder, "[data-pb-prov-name]", provider.name);

    if (provider.ratePerThousand === null) {
      setText(builder, "[data-pb-prov-cost]", "At cost");
      setText(
        builder,
        "[data-pb-prov-sub]",
        `${emails.toLocaleString("en-US")} emails, ${provider.billedTo}`
      );
      setText(builder, "[data-pb-total]", `$${bill.planMonthly} + relay`);
      setText(
        builder,
        "[data-pb-live]",
        `${contacts.toLocaleString("en-US")} subscribers, ${state.freq} emails a month via ${provider.name}: $${bill.planMonthly} to Mailquilt plus your ${provider.name} rate.`
      );
    } else {
      const providerCost = (emails / 1000) * provider.ratePerThousand;
      const combined = Math.round(bill.planMonthly + providerCost);

      setText(builder, "[data-pb-prov-cost]", `$${providerCost.toFixed(2)}`);
      setText(
        builder,
        "[data-pb-prov-sub]",
        `${emails.toLocaleString("en-US")} × $0.10/1k, ${provider.billedTo}`
      );
      setText(
        builder,
        "[data-pb-total]",
        `$${combined.toLocaleString("en-US")}`
      );
      setText(
        builder,
        "[data-pb-live]",
        `${contacts.toLocaleString("en-US")} subscribers, ${state.freq} emails a month via ${provider.name}: $${combined} total a month.`
      );
    }

    setText(
      builder,
      "[data-pb-subs-row]",
      `Subscribers ×${contacts.toLocaleString("en-US")}`
    );
    setText(
      builder,
      "[data-pb-typical]",
      `≈ $${bill.typicalPlatformMonthly.toLocaleString("en-US")}`
    );
  };

  if (plansRoot) {
    for (const button of plansRoot.querySelectorAll<HTMLButtonElement>(
      "[data-billing-toggle] [data-cycle]"
    )) {
      button.addEventListener(
        "click",
        () => {
          state.annual = button.dataset.cycle === "annual";
          renderPlans();
          renderBuilder();
        },
        { signal }
      );
    }
  }

  if (builder) {
    const slider =
      builder.querySelector<HTMLInputElement>("[data-pb-contacts]");

    if (slider) {
      slider.addEventListener("input", renderBuilder, { signal });
      slider.addEventListener("change", renderBuilder, { signal });
    }

    const freqButtons = [
      ...builder.querySelectorAll<HTMLButtonElement>("[data-pb-freq]"),
    ];

    for (const button of freqButtons) {
      button.addEventListener(
        "click",
        () => {
          state.freq = Number(button.dataset.pbFreq) || 4;

          for (const candidate of freqButtons) {
            const active = candidate === button;

            candidate.classList.toggle("on", active);
            candidate.setAttribute("aria-pressed", String(active));
          }

          renderBuilder();
        },
        { signal }
      );
    }

    const provButtons = [
      ...builder.querySelectorAll<HTMLButtonElement>("[data-pb-prov]"),
    ];

    for (const button of provButtons) {
      button.addEventListener(
        "click",
        () => {
          state.providerId = button.dataset.pbProv ?? "ses";

          for (const candidate of provButtons) {
            const active = candidate === button;

            candidate.classList.toggle("on", active);
            candidate.setAttribute("aria-pressed", String(active));
          }

          renderBuilder();
        },
        { signal }
      );
    }
  }

  renderPlans();
  renderBuilder();
  window.addEventListener("pageshow", renderBuilder, { signal });
};

const initAgencyMargin = (signal: AbortSignal) => {
  const section = document.querySelector<HTMLElement>("[data-agency-margin]");

  if (!section) {
    return;
  }

  const orgsSlider = section.querySelector<HTMLInputElement>("[data-ag-orgs]");

  const retainerSlider =
    section.querySelector<HTMLInputElement>("[data-ag-retainer]");

  if (!(orgsSlider && retainerSlider)) {
    return;
  }

  const render = () => {
    const orgs = Math.max(1, Number(orgsSlider.value) || 10);
    const retainer = Math.max(50, Number(retainerSlider.value) || 250);
    const clientNoun = orgs === 1 ? "client" : "clients";

    orgsSlider.setAttribute("aria-valuetext", `${orgs} ${clientNoun}`);
    retainerSlider.setAttribute("aria-valuetext", `$${retainer} per client`);
    syncSliderPct(orgsSlider);
    syncSliderPct(retainerSlider);

    const extraOrgs = Math.max(0, orgs - PRICING.agencyIncludedOrgs);
    const extraCost = extraOrgs * PRICING.agencyExtraOrgMonthly;
    const retainerTotal = orgs * retainer;
    const mailquiltCost = PRICING.agencyMonthly + extraCost;
    const keep = retainerTotal - mailquiltCost;

    setText(section, "[data-ag-orgs-val]", String(orgs));
    setText(section, "[data-ag-retainer-val]", `$${retainer}`);
    setText(section, "[data-ag-retainers-label]", `Client retainers ×${orgs}`);
    setText(
      section,
      "[data-ag-retainers-val]",
      `$${retainerTotal.toLocaleString("en-US")}.00`
    );

    const extraRow = section.querySelector<HTMLElement>("[data-ag-extra-row]");

    if (extraRow) {
      extraRow.hidden = extraOrgs === 0;
    }

    setText(section, "[data-ag-extra-label]", `Extra workspaces ×${extraOrgs}`);
    setText(section, "[data-ag-extra-val]", `−$${extraCost}.00`);

    const formattedKeep =
      keep < 0
        ? `−$${Math.abs(keep).toLocaleString("en-US")}`
        : `$${keep.toLocaleString("en-US")}`;

    const agencyNote =
      orgs <= 2
        ? `Running ${orgs} ${clientNoun}? Mailquilt Pro ($${PRICING.proMonthly} a month) already includes ${PRICING.proIncludedOrgs} isolated workspaces and up to 1M emails.`
        : `Compared with roughly $${(orgs * 210).toLocaleString("en-US")} a month across ${orgs} separate per-contact SaaS plans (assuming 25,000 subscribers each).`;

    setText(section, "[data-ag-keep]", formattedKeep);
    setText(section, "[data-ag-note]", agencyNote);
    setText(
      section,
      "[data-ag-live]",
      `${orgs} ${clientNoun} at $${retainer} a month: Mailquilt costs $${mailquiltCost} a month and you keep ${formattedKeep}.`
    );
  };

  render();

  orgsSlider.addEventListener("input", render, { signal });
  orgsSlider.addEventListener("change", render, { signal });
  retainerSlider.addEventListener("input", render, { signal });
  retainerSlider.addEventListener("change", render, { signal });
  window.addEventListener("pageshow", render, { signal });
};

const readBlogUrlPage = () => {
  const raw = Number(new URLSearchParams(window.location.search).get("page"));

  return Number.isInteger(raw) && raw >= 1 ? raw : 1;
};

const initBlogFilters = (signal: AbortSignal) => {
  const root = document.querySelector<HTMLElement>("[data-blog-index]");

  if (!root) {
    return;
  }

  const buttons = [
    ...root.querySelectorAll<HTMLButtonElement>("[data-blog-cat]"),
  ];

  const cards = [...root.querySelectorAll<HTMLElement>("[data-post-cat]")];
  const pager = root.querySelector<HTMLElement>("[data-blog-pager]");
  const prevBtn = root.querySelector<HTMLButtonElement>("[data-blog-prev]");
  const nextBtn = root.querySelector<HTMLButtonElement>("[data-blog-next]");
  const pagesBox = root.querySelector<HTMLElement>("[data-blog-pages]");
  const statusEl = root.querySelector<HTMLElement>("[data-blog-status]");
  const rawPageSize = Number(root.dataset.pageSize);

  const pageSize =
    Number.isFinite(rawPageSize) && rawPageSize >= 1 ? rawPageSize : 10;

  const state = {
    activeCategory: "All",
    currentPage: pager ? readBlogUrlPage() : 1,
  };

  const syncPageUrl = (page: number) => {
    if (!pager) {
      return;
    }

    const url = new URL(window.location.href);

    if (page <= 1) {
      url.searchParams.delete("page");
    } else {
      url.searchParams.set("page", String(page));
    }

    window.history.replaceState(
      null,
      "",
      `${url.pathname}${url.search}${url.hash}`
    );
  };

  const renderPageButtons = (totalPages: number) => {
    if (!pagesBox) {
      return;
    }

    pagesBox.textContent = "";

    for (let page = 1; page <= totalPages; page += 1) {
      const btn = document.createElement("button");

      btn.type = "button";
      btn.dataset.blogPage = String(page);
      btn.textContent = String(page);

      if (page === state.currentPage) {
        btn.classList.add("on");
        btn.setAttribute("aria-current", "page");
      }

      btn.addEventListener(
        "click",
        () => {
          goToPage(page, true);
        },
        { signal }
      );

      pagesBox.append(btn);
    }
  };

  const render = (shouldScroll: boolean) => {
    const matching = cards.filter(
      (card) =>
        state.activeCategory === "All" ||
        card.dataset.postCat === state.activeCategory
    );

    const totalPages = pager
      ? Math.max(1, Math.ceil(matching.length / pageSize))
      : 1;

    state.currentPage = Math.min(Math.max(1, state.currentPage), totalPages);

    const start = pager ? (state.currentPage - 1) * pageSize : 0;
    const end = pager ? start + pageSize : matching.length;
    const visibleSet = new Set(matching.slice(start, end));

    for (const card of cards) {
      card.hidden = !visibleSet.has(card);
    }

    if (pager) {
      pager.hidden = totalPages <= 1;

      if (prevBtn) {
        prevBtn.disabled = state.currentPage <= 1;
      }

      if (nextBtn) {
        nextBtn.disabled = state.currentPage >= totalPages;
      }

      renderPageButtons(totalPages);

      if (statusEl) {
        const noun = matching.length === 1 ? "letter" : "letters";

        statusEl.textContent = `Page ${state.currentPage} of ${totalPages} · ${matching.length} ${noun}`;
      }

      syncPageUrl(state.currentPage);
    }

    if (shouldScroll) {
      const reducedMotion = window.matchMedia?.(
        "(prefers-reduced-motion: reduce)"
      ).matches;

      root.scrollIntoView?.({
        behavior: reducedMotion ? "auto" : "smooth",
        block: "start",
      });
    }
  };

  const goToPage = (page: number, shouldScroll: boolean) => {
    state.currentPage = page;
    render(shouldScroll);
  };

  for (const button of buttons) {
    button.addEventListener(
      "click",
      () => {
        state.activeCategory = button.dataset.blogCat ?? "All";
        state.currentPage = 1;

        for (const candidate of buttons) {
          const active = candidate === button;

          candidate.classList.toggle("on", active);
          candidate.setAttribute("aria-pressed", String(active));
        }

        render(false);
      },
      { signal }
    );
  }

  prevBtn?.addEventListener(
    "click",
    () => {
      goToPage(state.currentPage - 1, true);
    },
    { signal }
  );

  nextBtn?.addEventListener(
    "click",
    () => {
      goToPage(state.currentPage + 1, true);
    },
    { signal }
  );

  render(false);
};

const initCompareFilters = (signal: AbortSignal) => {
  const bar = document.querySelector<HTMLElement>("[data-compare-filters]");

  if (!bar) {
    return;
  }

  const buttons = [
    ...bar.querySelectorAll<HTMLButtonElement>("[data-compare-filter]"),
  ];

  const sections = [
    ...document.querySelectorAll<HTMLElement>("[data-compare-section]"),
  ];

  for (const button of buttons) {
    button.addEventListener(
      "click",
      () => {
        const selected = button.dataset.compareFilter ?? "all";

        for (const candidate of buttons) {
          const active = candidate === button;

          candidate.classList.toggle("on", active);
          candidate.setAttribute("aria-pressed", String(active));
        }

        for (const section of sections) {
          section.hidden =
            selected !== "all" && section.dataset.compareSection !== selected;
        }
      },
      { signal }
    );
  }
};

const initCompareReceipt = (signal: AbortSignal) => {
  const section = document.querySelector<HTMLElement>("[data-cmp-receipt]");

  if (!section) {
    return;
  }

  const slider = section.querySelector<HTMLInputElement>("[data-cmp-slider]");
  const slug = section.dataset.cmpSlug;
  const noteEl = section.querySelector<HTMLElement>("[data-cmp-note]");

  if (slider && slug) {
    const renderSlider = () => {
      const state = calculateCompareSliderState(slug, Number(slider.value));

      if (!state) {
        return;
      }

      slider.setAttribute("aria-valuetext", state.activeLabel);
      syncSliderPct(slider);
      setText(section, "[data-cmp-active-label]", state.activeLabel);
      setText(section, "[data-cmp-mq-subheading]", state.mqSubheading);
      setText(section, "[data-cmp-mq-plan]", state.mqPlanName);
      setText(section, "[data-cmp-mq-plan-cost]", state.mqPlanCost);
      setText(section, "[data-cmp-mq-plan-cap]", state.mqPlanCap);
      setText(section, "[data-cmp-mq-ses-cost]", state.mqSesCost);
      setText(section, "[data-cmp-mq-ses-sub]", state.mqSesSub);
      setText(section, "[data-cmp-mq-total]", state.mqTotal);
      setText(section, "[data-cmp-mq-footer]", state.mqFooter);
      setText(section, "[data-cmp-other-label]", state.otherLineLabel);
      setText(section, "[data-cmp-other-price]", state.otherPriceDisplay);
      setText(section, "[data-cmp-other-sub]", state.otherSub);
      setText(section, "[data-cmp-other-total]", state.otherPriceDisplay);

      if (noteEl) {
        noteEl.textContent = state.note;
        noteEl.classList.toggle("rc-note-alt", state.altWins);
        noteEl.classList.toggle("rc-note-mq", !state.altWins);
      }
    };

    renderSlider();
    slider.addEventListener("input", renderSlider, { signal });
    slider.addEventListener("change", renderSlider, { signal });
    window.addEventListener("pageshow", renderSlider, { signal });

    return;
  }

  const presets = [
    ...section.querySelectorAll<HTMLButtonElement>("[data-cmp-preset]"),
  ];

  if (presets.length === 0) {
    return;
  }

  const applyIndex = (rawIndex: number) => {
    const clamped = Math.min(presets.length - 1, Math.max(0, rawIndex));
    const chosen = presets[clamped];

    if (!chosen) {
      return;
    }

    const { dataset } = chosen;

    setText(section, "[data-cmp-mq-subheading]", dataset.mqSubheading ?? "");
    setText(section, "[data-cmp-mq-plan]", dataset.mqPlan ?? "");
    setText(section, "[data-cmp-mq-plan-cost]", dataset.mqPlanCost ?? "");
    setText(section, "[data-cmp-mq-plan-cap]", dataset.mqPlanCap ?? "");
    setText(section, "[data-cmp-mq-ses-cost]", dataset.mqSesCost ?? "");
    setText(section, "[data-cmp-mq-ses-sub]", dataset.mqSesSub ?? "");
    setText(section, "[data-cmp-mq-total]", dataset.mqTotal ?? "");
    setText(section, "[data-cmp-mq-footer]", dataset.mqFooter ?? "");
    setText(section, "[data-cmp-other-label]", dataset.otherLabel ?? "");
    setText(section, "[data-cmp-other-price]", dataset.otherPrice ?? "");
    setText(section, "[data-cmp-other-sub]", dataset.otherSub ?? "");
    setText(section, "[data-cmp-other-total]", dataset.otherPrice ?? "");

    if (noteEl) {
      const altWins = dataset.altWins === "true";

      noteEl.textContent = dataset.note ?? "";
      noteEl.classList.toggle("rc-note-alt", altWins);
      noteEl.classList.toggle("rc-note-mq", !altWins);
    }

    for (const [idx, btn] of presets.entries()) {
      const active = idx === clamped;

      btn.classList.toggle("on", active);
      btn.setAttribute("aria-pressed", String(active));
    }
  };

  for (const [idx, btn] of presets.entries()) {
    btn.addEventListener(
      "click",
      () => {
        applyIndex(idx);
      },
      { signal }
    );
  }
};

const initBlogToc = (signal: AbortSignal) => {
  const toc = document.querySelector<HTMLElement>(".toc");

  if (!toc) {
    return;
  }

  const items = [...toc.querySelectorAll<HTMLLIElement>("li")];

  const entries = items.flatMap((li) => {
    const link = li.querySelector<HTMLAnchorElement>("a[href^='#']");
    const id = link?.getAttribute("href")?.slice(1);

    const heading = id
      ? document.querySelector<HTMLElement>(`#${CSS.escape(id)}`)
      : null;

    return heading && link ? [{ heading, li, link }] : [];
  });

  if (entries.length < 2) {
    return;
  }

  const setActive = (target: HTMLLIElement) => {
    for (const { li, link } of entries) {
      const active = li === target;

      li.classList.toggle("on", active);

      if (active) {
        link.setAttribute("aria-current", "location");
      } else {
        link.removeAttribute("aria-current");
      }
    }
  };

  let rafId = 0;

  const updateActive = () => {
    rafId = 0;

    const nearBottom =
      window.innerHeight + window.scrollY >=
      document.documentElement.scrollHeight - 48;

    if (nearBottom) {
      const last = entries.at(-1);

      if (last) {
        setActive(last.li);
      }

      return;
    }

    const threshold = 132;
    let [activeEntry] = entries;

    for (const entry of entries) {
      if (entry.heading.getBoundingClientRect().top <= threshold) {
        activeEntry = entry;
      }
    }

    if (activeEntry) {
      setActive(activeEntry.li);
    }
  };

  const scheduleUpdate = () => {
    if (!rafId) {
      rafId = window.requestAnimationFrame(updateActive);
    }
  };

  for (const entry of entries) {
    entry.link.addEventListener(
      "click",
      () => {
        setActive(entry.li);
      },
      { signal }
    );
  }

  updateActive();
  window.addEventListener("scroll", scheduleUpdate, { passive: true, signal });
  window.addEventListener("resize", scheduleUpdate, { passive: true, signal });
  signal.addEventListener(
    "abort",
    () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
      }
    },
    { once: true }
  );
};

const CODE_LANGUAGE_LABELS = new Map<string, string>([
  ["bash", "BASH"],
  ["css", "CSS"],
  ["dockerfile", "DOCKERFILE"],
  ["env", "ENV"],
  ["html", "HTML"],
  ["http", "HTTP"],
  ["javascript", "JS"],
  ["js", "JS"],
  ["json", "JSON"],
  ["md", "MD"],
  ["mdx", "MDX"],
  ["plaintext", "TEXT"],
  ["sh", "SHELL"],
  ["shell", "SHELL"],
  ["sql", "SQL"],
  ["text", "TEXT"],
  ["toml", "TOML"],
  ["ts", "TS"],
  ["tsx", "TSX"],
  ["typescript", "TS"],
  ["xml", "XML"],
  ["yaml", "YAML"],
  ["yml", "YAML"],
]);

const COPY_SVG_NS = "http://www.w3.org/2000/svg";

const createCopyIcon = (copied: boolean) => {
  const svg = document.createElementNS(COPY_SVG_NS, "svg");

  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("viewBox", "0 0 16 16");

  if (copied) {
    const check = document.createElementNS(COPY_SVG_NS, "path");

    check.setAttribute("d", "M3.25 8.5 6.5 11.75 12.75 4.5");
    svg.append(check);

    return svg;
  }

  const front = document.createElementNS(COPY_SVG_NS, "rect");

  front.setAttribute("height", "9");
  front.setAttribute("rx", "1.5");
  front.setAttribute("width", "8");
  front.setAttribute("x", "5.5");
  front.setAttribute("y", "5");

  const back = document.createElementNS(COPY_SVG_NS, "path");

  back.setAttribute(
    "d",
    "M3.5 11H3a1.5 1.5 0 0 1-1.5-1.5v-7A1.5 1.5 0 0 1 3 1h5.5A1.5 1.5 0 0 1 10 2.5V3"
  );
  svg.append(front, back);

  return svg;
};

const setCopyButtonState = (
  button: HTMLButtonElement,
  state: "copied" | "error" | "idle",
  liveRegion: HTMLElement | null
) => {
  if (state === "copied") {
    button.dataset.copied = "true";
    button.setAttribute("aria-label", "Copied code");
  } else if (state === "error") {
    button.dataset.copied = "error";
    button.setAttribute("aria-label", "Copy failed");
  } else {
    button.dataset.copied = "false";
    button.setAttribute("aria-label", "Copy code");
  }

  const label = document.createElement("span");

  if (state === "copied") {
    label.textContent = "Copied";
  } else if (state === "error") {
    label.textContent = "Copy failed";
  } else {
    label.textContent = "Copy";
  }

  button.replaceChildren(createCopyIcon(state === "copied"), label);

  if (liveRegion) {
    if (state === "copied") {
      liveRegion.textContent = "Copied to clipboard";
    } else if (state === "error") {
      liveRegion.textContent = "Unable to copy code";
    } else {
      liveRegion.textContent = "";
    }
  }
};

const copyViaSelection = (text: string) => {
  const area = document.createElement("textarea");

  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  area.style.pointerEvents = "none";
  document.body.append(area);
  area.select();

  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
  }
};

const copyTextToClipboard = async (text: string) => {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);

      return true;
    } catch {
      return copyViaSelection(text);
    }
  }

  return copyViaSelection(text);
};

const formatCodeLanguage = (raw: string | undefined) => {
  const key = (raw ?? "").trim().toLowerCase();

  return CODE_LANGUAGE_LABELS.get(key) ?? (key ? key.toUpperCase() : "CODE");
};

const ensureBlogCodeWrapper = (pre: HTMLPreElement) => {
  const existing = pre.closest<HTMLElement>(".mq-codeblock");

  if (existing) {
    return {
      button: existing.querySelector<HTMLButtonElement>(".mq-codeblock-copy"),
      liveRegion: existing.querySelector<HTMLElement>(".mq-codeblock-live"),
    };
  }

  const wrapper = document.createElement("div");

  wrapper.className = "mq-codeblock";

  const bar = document.createElement("div");

  bar.className = "mq-codeblock-bar";

  const lang = document.createElement("span");

  lang.className = "mq-codeblock-lang";
  lang.textContent = formatCodeLanguage(pre.dataset.language);

  const liveRegion = document.createElement("span");

  liveRegion.className = "sr-only mq-codeblock-live";
  liveRegion.setAttribute("aria-live", "polite");

  const button = document.createElement("button");

  button.className = "mq-codeblock-copy";
  button.type = "button";
  setCopyButtonState(button, "idle", null);

  bar.append(lang, liveRegion, button);
  pre.before(wrapper);
  wrapper.append(bar, pre);

  return { button, liveRegion };
};

const initBlogCodeBlocks = (signal: AbortSignal) => {
  const blocks = [...document.querySelectorAll<HTMLPreElement>(".prose pre")];

  for (const pre of blocks) {
    const { button, liveRegion } = ensureBlogCodeWrapper(pre);

    if (!button) {
      continue;
    }

    let resetTimer: number | undefined;

    button.addEventListener(
      "click",
      async () => {
        const text = (
          pre.querySelector("code")?.textContent ??
          pre.textContent ??
          ""
        ).replace(/\n$/u, "");

        if (!text) {
          return;
        }

        const ok = await copyTextToClipboard(text);

        setCopyButtonState(button, ok ? "copied" : "error", liveRegion);

        if (resetTimer !== undefined) {
          window.clearTimeout(resetTimer);
        }

        resetTimer = window.setTimeout(() => {
          setCopyButtonState(button, "idle", liveRegion);
          resetTimer = undefined;
        }, 1800);
      },
      { signal }
    );

    signal.addEventListener(
      "abort",
      () => {
        if (resetTimer !== undefined) {
          window.clearTimeout(resetTimer);
        }
      },
      { once: true }
    );
  }
};

const initBlogTables = () => {
  const tables = [
    ...document.querySelectorAll<HTMLTableElement>(".prose table"),
  ];

  for (const table of tables) {
    if (table.closest(".mq-table-wrap")) {
      continue;
    }

    const wrap = document.createElement("div");

    wrap.className = "mq-table-wrap";
    table.before(wrap);
    wrap.append(table);

    const hint = document.createElement("p");

    hint.className = "exhibit-swipe";
    hint.textContent = "Swipe sideways to read all columns.";
    wrap.after(hint);
  }
};

const ACQUISITION_SESSION_KEY = "mailquilt.attribution.v1";
const MAX_HANDOFF_PATH_LENGTH = 200;
const MAX_HANDOFF_HOST_LENGTH = 120;
const MAX_HANDOFF_UTM_TAG_LENGTH = 80;
const MAX_HANDOFF_UTM_CAMPAIGN_LENGTH = 120;
const SAFE_HANDOFF_PATH_RE = /^\/[^\s?#\p{Cc}]*$/u;
const SAFE_HANDOFF_HOST_RE = /^[a-z0-9.-]+$/u;

interface SessionAttribution {
  readonly landingPath: string | null;
  readonly referrerHost: string | null;
  readonly utmCampaign: string | null;
  readonly utmMedium: string | null;
  readonly utmSource: string | null;
}

const cleanHandoffText = (raw: string | null, maxLength: number) => {
  const cleaned = (raw ?? "")
    .replaceAll("\0", "")
    .trim()
    .slice(0, maxLength)
    .trim();

  return cleaned.length > 0 ? cleaned : null;
};

const cleanHandoffPath = (raw: string | null) => {
  const trimmed = (raw ?? "").trim();

  if (!trimmed.startsWith("/")) {
    return null;
  }

  const [beforeQuery] = trimmed.split(/[?#]/u);
  const cleaned = (beforeQuery ?? "").slice(0, MAX_HANDOFF_PATH_LENGTH);

  return SAFE_HANDOFF_PATH_RE.test(cleaned) ? cleaned : null;
};

const cleanHandoffHost = (raw: string | null) => {
  const trimmed = (raw ?? "").trim().toLowerCase();

  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_HANDOFF_HOST_LENGTH ||
    !trimmed.includes(".") ||
    !SAFE_HANDOFF_HOST_RE.test(trimmed)
  ) {
    return null;
  }

  return trimmed;
};

const stripOptionalWww = (host: string) =>
  host.startsWith("www.") ? host.slice(4) : host;

const extractExternalMarketingReferrer = (
  rawReferrer: string,
  currentHostname: string
) => {
  const parsed = URL.parse(rawReferrer);

  if (parsed === null) {
    return null;
  }

  const host = cleanHandoffHost(parsed.hostname);
  const current = stripOptionalWww(currentHostname.toLowerCase());

  if (
    host === null ||
    host === current ||
    host.endsWith(`.${current}`) ||
    current.endsWith(`.${host}`)
  ) {
    return null;
  }

  return host;
};

const readStoredSessionAttribution = () => {
  try {
    const raw = sessionStorage.getItem(ACQUISITION_SESSION_KEY);

    if (raw === null) {
      return null;
    }

    const params = new URLSearchParams(raw);
    const landingPath = cleanHandoffPath(params.get("mq_lp"));
    const referrerHost = cleanHandoffHost(params.get("mq_ref"));

    const utmSource = cleanHandoffText(
      params.get("utm_source"),
      MAX_HANDOFF_UTM_TAG_LENGTH
    );

    const utmMedium = cleanHandoffText(
      params.get("utm_medium"),
      MAX_HANDOFF_UTM_TAG_LENGTH
    );

    const utmCampaign = cleanHandoffText(
      params.get("utm_campaign"),
      MAX_HANDOFF_UTM_CAMPAIGN_LENGTH
    );

    if (
      landingPath === null &&
      referrerHost === null &&
      utmSource === null &&
      utmMedium === null &&
      utmCampaign === null
    ) {
      return null;
    }

    return {
      landingPath,
      referrerHost,
      utmCampaign,
      utmMedium,
      utmSource,
    } satisfies SessionAttribution;
  } catch {
    return null;
  }
};

const serializeSessionAttribution = (record: SessionAttribution) => {
  const params = new URLSearchParams();

  if (record.landingPath !== null) {
    params.set("mq_lp", record.landingPath);
  }

  if (record.referrerHost !== null) {
    params.set("mq_ref", record.referrerHost);
  }

  if (record.utmSource !== null) {
    params.set("utm_source", record.utmSource);
  }

  if (record.utmMedium !== null) {
    params.set("utm_medium", record.utmMedium);
  }

  if (record.utmCampaign !== null) {
    params.set("utm_campaign", record.utmCampaign);
  }

  return params.toString();
};

const captureSessionAttribution = () => {
  const existing = readStoredSessionAttribution();

  if (existing !== null) {
    return existing;
  }

  const currentUrl = URL.parse(window.location.href);

  if (currentUrl === null) {
    return null;
  }

  const params = currentUrl.searchParams;
  const landingPath = cleanHandoffPath(currentUrl.pathname);

  const referrerHost = extractExternalMarketingReferrer(
    document.referrer,
    currentUrl.hostname
  );

  const utmSource = cleanHandoffText(
    params.get("utm_source"),
    MAX_HANDOFF_UTM_TAG_LENGTH
  );

  const utmMedium = cleanHandoffText(
    params.get("utm_medium"),
    MAX_HANDOFF_UTM_TAG_LENGTH
  );

  const utmCampaign = cleanHandoffText(
    params.get("utm_campaign"),
    MAX_HANDOFF_UTM_CAMPAIGN_LENGTH
  );

  if (
    landingPath === null &&
    referrerHost === null &&
    utmSource === null &&
    utmMedium === null &&
    utmCampaign === null
  ) {
    return null;
  }

  const record: SessionAttribution = {
    landingPath,
    referrerHost,
    utmCampaign,
    utmMedium,
    utmSource,
  };

  try {
    sessionStorage.setItem(
      ACQUISITION_SESSION_KEY,
      serializeSessionAttribution(record)
    );
  } catch {
    return record;
  }

  return record;
};

const stripTrailingSlashes = (value: string) => {
  let end = value.length;

  while (end > 0 && value[end - 1] === "/") {
    end -= 1;
  }

  return value.slice(0, end);
};

const isMailquiltAuthLink = (
  parsed: URL,
  configuredAppOrigin: string | null
) => {
  if (parsed.protocol !== "https:") {
    return false;
  }

  const pathname = stripTrailingSlashes(parsed.pathname);

  if (pathname !== "/sign-up" && pathname !== "/sign-in") {
    return false;
  }

  if (configuredAppOrigin !== null) {
    return parsed.origin === configuredAppOrigin;
  }

  return parsed.hostname === "app.mailquilt.com";
};

const appendMissingParam = (
  params: URLSearchParams,
  key: string,
  value: string | null
) => {
  if (value !== null && !params.has(key)) {
    params.set(key, value);

    return true;
  }

  return false;
};

const initAcquisitionHandoff = () => {
  const attribution = captureSessionAttribution();

  if (attribution === null) {
    return;
  }

  const rawAppOrigin =
    document.querySelector<HTMLElement>(".mq-page-root")?.dataset.appOrigin;

  const configuredAppOrigin = rawAppOrigin
    ? (URL.parse(rawAppOrigin)?.origin ?? null)
    : null;

  const anchors = [...document.querySelectorAll<HTMLAnchorElement>("a[href]")];

  for (const anchor of anchors) {
    const parsed = URL.parse(anchor.href);

    if (parsed === null || !isMailquiltAuthLink(parsed, configuredAppOrigin)) {
      continue;
    }

    let changed = false;

    if (
      appendMissingParam(parsed.searchParams, "mq_lp", attribution.landingPath)
    ) {
      changed = true;
    }

    if (
      appendMissingParam(
        parsed.searchParams,
        "mq_ref",
        attribution.referrerHost
      )
    ) {
      changed = true;
    }

    if (
      appendMissingParam(
        parsed.searchParams,
        "utm_source",
        attribution.utmSource
      )
    ) {
      changed = true;
    }

    if (
      appendMissingParam(
        parsed.searchParams,
        "utm_medium",
        attribution.utmMedium
      )
    ) {
      changed = true;
    }

    if (
      appendMissingParam(
        parsed.searchParams,
        "utm_campaign",
        attribution.utmCampaign
      )
    ) {
      changed = true;
    }

    if (changed) {
      anchor.href = parsed.toString();
    }
  }
};

const initNotFoundRoute = () => {
  const pathEl = document.querySelector<HTMLElement>("[data-nf-path]");

  if (!pathEl) {
    return;
  }

  const currentPath = window.location.pathname;

  if (currentPath && currentPath !== "/404" && currentPath !== "/404.html") {
    pathEl.textContent = `PATH: ${currentPath}`;
  }
};

const initWorkspaceTabs = (signal: AbortSignal) => {
  const roots = [
    ...document.querySelectorAll<HTMLElement>("[data-workspace-tabs]"),
  ];

  for (const root of roots) {
    const tabs = [...root.querySelectorAll<HTMLButtonElement>("[data-ws-tab]")];

    const panels = [...root.querySelectorAll<HTMLElement>("[data-ws-panel]")];

    const activate = (key: string) => {
      for (const tab of tabs) {
        const active = tab.dataset.wsTab === key;

        tab.classList.toggle("on", active);
        tab.setAttribute("aria-selected", String(active));
        tab.tabIndex = active ? 0 : -1;
      }

      for (const panel of panels) {
        panel.hidden = panel.dataset.wsPanel !== key;
      }
    };

    for (const tab of tabs) {
      tab.addEventListener(
        "click",
        () => {
          const key = tab.dataset.wsTab;

          if (key) {
            activate(key);
          }
        },
        { signal }
      );

      tab.addEventListener(
        "keydown",
        (event) => {
          let next: HTMLButtonElement | undefined;

          if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
            const idx = tabs.indexOf(tab);
            const dir = event.key === "ArrowRight" ? 1 : -1;

            next = tabs[(idx + dir + tabs.length) % tabs.length];
          } else if (event.key === "Home") {
            const [firstTab] = tabs;

            next = firstTab;
          } else if (event.key === "End") {
            next = tabs.at(-1);
          } else {
            return;
          }

          event.preventDefault();

          if (next?.dataset.wsTab) {
            activate(next.dataset.wsTab);
            next.focus();
          }
        },
        { signal }
      );
    }
  }
};

const initSecurityPacket = (signal: AbortSignal) => {
  const root = document.querySelector<HTMLElement>("[data-security-packet]");

  if (!root) {
    return;
  }

  const printBtn = root.querySelector<HTMLButtonElement>("[data-packet-print]");
  const copyBtn = root.querySelector<HTMLButtonElement>("[data-packet-copy]");
  const statusEl = root.querySelector<HTMLElement>("[data-packet-status]");
  let resetTimer: number | undefined;

  printBtn?.addEventListener(
    "click",
    () => {
      window.print();
    },
    { signal }
  );

  copyBtn?.addEventListener(
    "click",
    async () => {
      const targetUrl =
        copyBtn.dataset.copyUrl ??
        "https://mailquilt.com/security#cfo-dpo-packet";

      const ok = await copyTextToClipboard(targetUrl);

      if (statusEl) {
        statusEl.textContent = ok
          ? "Summary link copied."
          : "Could not copy link. Copy the address bar URL instead.";
      }

      if (resetTimer !== undefined) {
        window.clearTimeout(resetTimer);
      }

      resetTimer = window.setTimeout(() => {
        if (statusEl) {
          statusEl.textContent = "";
        }

        resetTimer = undefined;
      }, 2800);
    },
    { signal }
  );

  signal.addEventListener(
    "abort",
    () => {
      if (resetTimer !== undefined) {
        window.clearTimeout(resetTimer);
      }
    },
    { once: true }
  );
};

const CLIP_VERDICT_LABELS: Record<ClipVerdict, string> = {
  clip: "WILL CLIP",
  empty: "WAITING",
  safe: "SAFE TO SEND",
  warning: "NEAR LIMIT",
};

const formatDriverSummary = (count: number, unit: string) =>
  `${count} ${count === 1 ? unit : `${unit}s`}`;

const initClipChecker = (signal: AbortSignal) => {
  const root = document.querySelector<HTMLElement>("[data-clip-checker]");

  if (!root) {
    return;
  }

  const textarea = root.querySelector<HTMLTextAreaElement>("[data-clip-input]");

  const trackingToggle = root.querySelector<HTMLInputElement>(
    "[data-clip-tracking]"
  );

  const healthyBtn = root.querySelector<HTMLButtonElement>(
    "[data-clip-sample-healthy]"
  );

  const clippedBtn = root.querySelector<HTMLButtonElement>(
    "[data-clip-sample-clipped]"
  );

  const clearBtn = root.querySelector<HTMLButtonElement>("[data-clip-clear]");
  const barFill = root.querySelector<HTMLElement>("[data-clip-bar-fill]");
  const markEl = root.querySelector<HTMLElement>("[data-clip-mark]");
  const driversEl = root.querySelector<HTMLElement>("[data-clip-drivers]");
  const headroomRow = root.querySelector<HTMLElement>("[data-clip-headroom]");
  const stateClasses = ["is-empty", "is-safe", "is-warning", "is-clip"];

  if (!textarea) {
    return;
  }

  const renderDrivers = (
    drivers: ReturnType<typeof analyzeEmailHtml>["drivers"],
    isEmpty: boolean
  ) => {
    if (!driversEl) {
      return;
    }

    driversEl.textContent = "";

    if (isEmpty) {
      const li = document.createElement("li");

      li.className = "clip-driver-empty";
      li.textContent =
        "Paste HTML or load a sample to see which blocks add the most weight.";
      driversEl.append(li);

      return;
    }

    if (drivers.length === 0) {
      const li = document.createElement("li");

      li.className = "clip-driver-empty";
      li.textContent =
        "No large style blocks, MSO comments, or inline assets detected.";
      driversEl.append(li);

      return;
    }

    for (const driver of drivers) {
      const li = document.createElement("li");
      const nameWrap = document.createElement("span");
      const title = document.createElement("span");
      const hint = document.createElement("small");
      const value = document.createElement("span");

      title.textContent = driver.label;
      hint.textContent = `${formatDriverSummary(driver.count, "block")}. ${driver.hint}`;
      nameWrap.append(title, hint);

      value.className = "num clip-driver-kb";
      value.textContent = formatKb(driver.bytes);

      li.append(nameWrap, value);
      driversEl.append(li);
    }
  };

  const render = () => {
    const includeTracking = Boolean(trackingToggle?.checked);
    const result = analyzeEmailHtml(textarea.value, includeTracking);
    const stateClass = `is-${result.verdict}`;
    const barPct = Math.min(100, Math.max(0, result.percentOfLimit));

    setText(
      root,
      "[data-clip-delivered]",
      `${formatKb(result.deliveredBytes)} / ${formatKb(GMAIL_CLIP_BYTES)}`
    );
    setText(root, "[data-clip-raw]", formatKb(result.rawBytes));
    setText(
      root,
      "[data-clip-delta]",
      includeTracking && result.rawBytes > 0
        ? `+${formatKb(result.trackingDeltaBytes)}`
        : "0.0 KB"
    );

    if (headroomRow) {
      headroomRow.textContent =
        result.headroomBytes >= 0
          ? `${formatKb(result.headroomBytes)} left`
          : `${formatKb(Math.abs(result.headroomBytes))} over limit`;
      headroomRow.classList.toggle("is-over", result.headroomBytes < 0);
    }

    setText(
      root,
      "[data-clip-telemetry]",
      `${result.charCount.toLocaleString("en-US")} chars, ${result.linkCount} ${result.linkCount === 1 ? "link" : "links"}, ${result.base64Count} base64`
    );

    if (barFill) {
      barFill.style.width = `${barPct.toFixed(1)}%`;
      barFill.classList.remove(...stateClasses);
      barFill.classList.add(stateClass);
    }

    if (markEl) {
      markEl.textContent = CLIP_VERDICT_LABELS[result.verdict];
      markEl.classList.remove(...stateClasses);
      markEl.classList.add(stateClass);
    }

    setText(
      root,
      "[data-clip-pct]",
      `${result.percentOfLimit.toFixed(1)}% of Gmail limit`
    );

    renderDrivers(result.drivers, result.verdict === "empty");
  };

  textarea.addEventListener("input", render, { signal });
  trackingToggle?.addEventListener("change", render, { signal });

  healthyBtn?.addEventListener(
    "click",
    () => {
      textarea.value = buildHealthySampleHtml();
      render();
      textarea.focus();
    },
    { signal }
  );

  clippedBtn?.addEventListener(
    "click",
    () => {
      textarea.value = buildClippedSampleHtml();
      render();
      textarea.focus();
    },
    { signal }
  );

  clearBtn?.addEventListener(
    "click",
    () => {
      textarea.value = "";
      render();
      textarea.focus();
    },
    { signal }
  );

  textarea.addEventListener(
    "dragover",
    (event) => {
      event.preventDefault();
      textarea.classList.add("is-dragover");
    },
    { signal }
  );

  textarea.addEventListener(
    "dragleave",
    () => {
      textarea.classList.remove("is-dragover");
    },
    { signal }
  );

  textarea.addEventListener(
    "drop",
    async (event) => {
      textarea.classList.remove("is-dragover");

      const file = event.dataTransfer?.files[0];

      if (!file) {
        return;
      }

      event.preventDefault();

      if (file.size > 5 * 1024 * 1024) {
        return;
      }

      const content = await file.text().catch(() => null);

      if (content === null) {
        return;
      }

      textarea.value = content;
      render();
    },
    { signal }
  );

  render();
};

const COST_PROVIDER_MAP = new Map<string, CostProviderKey>([
  ["ses", "ses"],
  ["lettermint", "lettermint"],
  ["postmark", "postmark"],
  ["mailgun", "mailgun"],
  ["sendgrid", "sendgrid"],
  ["smtp", "smtp"],
]);

interface CostCalcState {
  freq: number;
  orgs: number;
  provider: CostProviderKey;
}

const formatMoney2 = (amount: number) =>
  `$${amount.toLocaleString("en-US", {
    maximumFractionDigits: 2,
    minimumFractionDigits: 2,
  })}`;

const initCostCalculator = (signal: AbortSignal) => {
  const root = document.querySelector<HTMLElement>("[data-cost-calc]");

  if (!root) {
    return;
  }

  const slider = root.querySelector<HTMLInputElement>("[data-cc-subscribers]");

  const freqButtons = [
    ...root.querySelectorAll<HTMLButtonElement>("[data-cc-freq]"),
  ];

  const orgButtons = [
    ...root.querySelectorAll<HTMLButtonElement>("[data-cc-orgs]"),
  ];

  const provButtons = [
    ...root.querySelectorAll<HTMLButtonElement>("[data-cc-prov]"),
  ];

  const tariffList = root.querySelector<HTMLElement>("[data-cc-tariff-rows]");

  const state: CostCalcState = {
    freq: 4,
    orgs: 1,
    provider: "ses",
  };

  const renderTariffRows = (
    rows: ReturnType<typeof calculateEmailCostBreakdown>["comparisons"]
  ) => {
    if (!tariffList) {
      return;
    }

    tariffList.textContent = "";

    for (const row of rows) {
      const div = document.createElement("div");

      div.className = "fwd-row";

      if (row.highlight !== "none") {
        div.classList.add(row.highlight === "cloud" ? "is-mq" : "is-mq-sh");
      }

      const box = document.createElement("span");

      box.setAttribute("aria-hidden", "true");
      box.className = row.highlight === "none" ? "box box-alt" : "box box-mq";

      const labelWrap = document.createElement("span");
      const link = document.createElement("a");

      link.className = "cc-row-link";
      link.href = row.href;
      link.textContent = row.name;

      const sub = document.createElement("small");

      sub.textContent = row.detail;
      labelWrap.append(link, sub);

      const price = document.createElement("span");

      price.className = row.highlight === "none" ? "v v-alt num" : "v num";
      price.textContent = row.priceDisplay;

      div.append(box, labelWrap, price);
      tariffList.append(div);
    }
  };

  const render = () => {
    const subscribers = Math.max(1000, Number(slider?.value) || 50_000);

    if (slider) {
      slider.setAttribute(
        "aria-valuetext",
        `${subscribers.toLocaleString("en-US")} subscribers`
      );
      syncSliderPct(slider);
    }

    const result = calculateEmailCostBreakdown({
      emailsPerSubPerMonth: state.freq,
      provider: state.provider,
      subscribers,
      workspaces: state.orgs,
    });

    setText(root, "[data-cc-subs-val]", subscribers.toLocaleString("en-US"));
    setText(
      root,
      "[data-cc-volume-label]",
      `${result.monthlyEmails.toLocaleString("en-US")} emails/mo`
    );
    setText(root, "[data-cc-plan-name]", result.plan.name);
    setText(
      root,
      "[data-cc-plan-price]",
      formatMoney2(result.plan.baseMonthly)
    );
    setText(
      root,
      "[data-cc-plan-cap]",
      `${result.plan.capacityLabel}, ${state.orgs} ${state.orgs === 1 ? "workspace" : "workspaces"}`
    );

    const extraOrgRow = root.querySelector<HTMLElement>(
      "[data-cc-extra-org-row]"
    );

    if (extraOrgRow) {
      extraOrgRow.hidden = result.plan.extraOrgs === 0;
    }

    setText(
      root,
      "[data-cc-extra-org-label]",
      `Extra workspaces ×${result.plan.extraOrgs}`
    );
    setText(
      root,
      "[data-cc-extra-org-price]",
      formatMoney2(result.plan.extraOrgsMonthly)
    );

    const volumeAddOnRow = root.querySelector<HTMLElement>(
      "[data-cc-addon-row]"
    );

    if (volumeAddOnRow) {
      volumeAddOnRow.hidden = result.plan.volumeAddOnMonthly === 0;
    }

    setText(
      root,
      "[data-cc-addon-price]",
      formatMoney2(result.plan.volumeAddOnMonthly)
    );
    setText(root, "[data-cc-prov-name]", result.provider.name);
    setText(root, "[data-cc-prov-price]", result.providerCostFormatted);
    setText(root, "[data-cc-prov-sub]", result.providerSub);
    setText(
      root,
      "[data-cc-subs-row]",
      `Subscribers ×${subscribers.toLocaleString("en-US")}`
    );
    setText(root, "[data-cc-total]", result.cloudTotalFormatted);
    setText(
      root,
      "[data-cc-benchmark]",
      `≈ ${formatMoney2(result.typicalBenchmarkMonthly)}`
    );
    setText(root, "[data-cc-selfhost-total]", result.selfHostedTotalFormatted);

    const noteEl = root.querySelector<HTMLElement>("[data-cc-small-note]");

    if (noteEl) {
      noteEl.hidden = result.smallListNote === null;
      noteEl.textContent = result.smallListNote ?? "";
    }

    setText(
      root,
      "[data-cc-live]",
      `${subscribers.toLocaleString("en-US")} subscribers, ${result.monthlyEmails.toLocaleString("en-US")} emails a month across ${state.orgs} ${state.orgs === 1 ? "workspace" : "workspaces"}: ${result.cloudTotalFormatted} on Mailquilt Cloud.`
    );

    setText(
      root,
      "[data-cc-tariff-sub]",
      `${subscribers.toLocaleString("en-US")} SUBS, ${result.monthlyEmails.toLocaleString("en-US")} EMAILS/MO`
    );

    renderTariffRows(result.comparisons);
  };

  slider?.addEventListener("input", render, { signal });
  slider?.addEventListener("change", render, { signal });

  for (const button of freqButtons) {
    button.addEventListener(
      "click",
      () => {
        state.freq = Number(button.dataset.ccFreq) || 4;

        for (const candidate of freqButtons) {
          const active = candidate === button;

          candidate.classList.toggle("on", active);
          candidate.setAttribute("aria-pressed", String(active));
        }

        render();
      },
      { signal }
    );
  }

  for (const button of orgButtons) {
    button.addEventListener(
      "click",
      () => {
        state.orgs = Number(button.dataset.ccOrgs) || 1;

        for (const candidate of orgButtons) {
          const active = candidate === button;

          candidate.classList.toggle("on", active);
          candidate.setAttribute("aria-pressed", String(active));
        }

        render();
      },
      { signal }
    );
  }

  for (const button of provButtons) {
    button.addEventListener(
      "click",
      () => {
        const rawKey = button.dataset.ccProv ?? "ses";
        const resolvedProvider = COST_PROVIDER_MAP.get(rawKey);

        if (resolvedProvider) {
          state.provider = resolvedProvider;
        }

        for (const candidate of provButtons) {
          const active = candidate === button;

          candidate.classList.toggle("on", active);
          candidate.setAttribute("aria-pressed", String(active));
        }

        render();
      },
      { signal }
    );
  }

  render();
  window.addEventListener("pageshow", render, { signal });
};

const DNS_VERDICT_CLASSES = ["is-empty", "is-safe", "is-warning", "is-clip"];

const DNS_TAG_CLASS_MAP = {
  fail: "is-fail",
  muted: "is-muted",
  pass: "is-pass",
  warn: "is-warn",
} as const;

const DNS_VERDICT_CLASS_MAP = {
  attention: "is-warning",
  blocked: "is-clip",
  ready: "is-safe",
} as const;

const buildDnsDefaultChecks = (tagText: string) => {
  const items = [
    {
      detail:
        "Checks for a single valid v=spf1 record, qualifier (~all or -all), and recursive include lookup count.",
      name: "SPF",
      subtitle: "TXT lookup & 10-lookup ceiling",
    },
    {
      detail:
        "Verifies v=DMARC1 policy (p=none, quarantine, or reject) required by Gmail, Yahoo, and Outlook bulk-sender rules.",
      name: "DMARC",
      subtitle: "_dmarc TXT policy",
    },
    {
      detail:
        "Probes common provider selectors or checks the exact selector you enter above.",
      name: "DKIM",
      subtitle: "Auto-detect + custom selector",
    },
    {
      detail:
        "Confirms active mail exchangers and reports optional BIMI brand-indicator status.",
      name: "MX & BIMI",
      subtitle: "Routing + optional logo",
    },
  ];

  const fragment = document.createDocumentFragment();

  for (const item of items) {
    const li = document.createElement("li");

    li.className = "dns-check-row";

    const top = document.createElement("div");

    top.className = "dns-check-top";

    const name = document.createElement("span");

    name.className = "dns-check-name";
    name.textContent = `${item.name} `;

    const small = document.createElement("small");

    small.textContent = item.subtitle;
    name.append(small);

    const tag = document.createElement("span");

    tag.className = "dns-tag is-muted";
    tag.textContent = tagText;

    top.append(name, tag);

    const detail = document.createElement("div");

    detail.className = "dns-check-detail";
    detail.textContent = item.detail;

    li.append(top, detail);
    fragment.append(li);
  }

  return fragment;
};

const buildDnsDefaultRightPanel = () => {
  const fragment = document.createDocumentFragment();
  const heading = document.createElement("div");

  heading.className = "clip-drivers-h dns-sub-heading";
  heading.textContent = "HOW THIS CHECKER WORKS";

  const cardOne = document.createElement("div");

  cardOne.className = "dns-fix-card";

  const topOne = document.createElement("div");

  topOne.className = "dns-fix-top";

  const titleOne = document.createElement("b");

  titleOne.textContent = "100% client-side DNS-over-HTTPS";
  topOne.append(titleOne);

  const bodyOne = document.createElement("p");

  bodyOne.textContent =
    "Your browser queries Cloudflare 1.1.1.1 directly (with Google 8.8.8.8 fallback). No domain names are logged on Mailquilt servers and no email address is required.";
  cardOne.append(topOne, bodyOne);

  const cardTwo = document.createElement("div");

  cardTwo.className = "dns-fix-card";

  const topTwo = document.createElement("div");

  topTwo.className = "dns-fix-top";

  const titleTwo = document.createElement("b");

  titleTwo.textContent = "Using Amazon SES or custom DKIM?";
  topTwo.append(titleTwo);

  const bodyTwo = document.createElement("p");

  bodyTwo.textContent =
    "Providers like Amazon SES generate unique random CNAME selectors per domain. Paste any selector into the optional field above to inspect its exact key record.";
  cardTwo.append(topTwo, bodyTwo);

  fragment.append(heading, cardOne, cardTwo);

  return fragment;
};

const bindInlineCopyButton = (
  button: HTMLButtonElement,
  getValue: () => string,
  idleLabel: string,
  signal: AbortSignal,
  announce?: (message: string) => void
) => {
  let resetTimer: number | undefined;

  button.addEventListener(
    "click",
    async () => {
      const value = getValue();

      if (!value) {
        return;
      }

      const ok = await copyTextToClipboard(value);

      button.textContent = ok ? "Copied" : "Copy failed";
      announce?.(ok ? "Copied to clipboard." : "Could not copy to clipboard.");

      if (resetTimer !== undefined) {
        window.clearTimeout(resetTimer);
      }

      resetTimer = window.setTimeout(() => {
        button.textContent = idleLabel;
        resetTimer = undefined;
      }, 1800);
    },
    { signal }
  );

  signal.addEventListener(
    "abort",
    () => {
      if (resetTimer !== undefined) {
        window.clearTimeout(resetTimer);
      }
    },
    { once: true }
  );
};

const buildDnsRuleList = (
  rows: readonly {
    readonly label: string;
    readonly status?: "fail" | "neutral" | "pass" | "warn";
    readonly value: string;
  }[]
) => {
  const list = document.createElement("ul");

  list.className = "dns-rule-list";

  for (const row of rows) {
    const li = document.createElement("li");
    const label = document.createElement("span");

    label.textContent = row.label;

    const val = document.createElement("b");

    val.className = "num";

    if (row.status && row.status !== "neutral") {
      val.classList.add(`is-${row.status}`);
    }

    val.textContent = row.value;
    li.append(label, val);
    list.append(li);
  }

  return list;
};

const buildDnsReportRightPanel = (
  report: DnsDeliverabilityReport,
  signal: AbortSignal,
  announce?: (message: string) => void
) => {
  const fragment = document.createDocumentFragment();
  const sectionHeading = document.createElement("div");

  sectionHeading.className = "clip-drivers-h dns-sub-heading";
  sectionHeading.textContent = report.sectionHeading;
  fragment.append(sectionHeading);

  if (report.verdict === "ready") {
    fragment.append(buildDnsRuleList(report.complianceRows));

    const snapHeading = document.createElement("div");

    snapHeading.className = "clip-drivers-h dns-sub-heading-gap";
    snapHeading.textContent = "INSPECTED SNAPSHOT";
    fragment.append(snapHeading, buildDnsRuleList(report.snapshotRows));
  }

  for (const card of report.fixCards) {
    const cardEl = document.createElement("div");

    cardEl.className = "dns-fix-card";

    const top = document.createElement("div");

    top.className = "dns-fix-top";

    const title = document.createElement("b");

    title.textContent = card.title;
    top.append(title);

    if (card.copyValue && card.copyLabel) {
      const copyBtn = document.createElement("button");

      copyBtn.className = "dns-copy-btn";
      copyBtn.type = "button";
      copyBtn.textContent = card.copyLabel;

      if (card.copyAriaLabel) {
        copyBtn.setAttribute("aria-label", card.copyAriaLabel);
      }

      const { copyValue } = card;
      const idleLabel = card.copyLabel;

      bindInlineCopyButton(
        copyBtn,
        () => copyValue,
        idleLabel,
        signal,
        announce
      );
      top.append(copyBtn);
    }

    const desc = document.createElement("p");

    desc.textContent = card.description;
    cardEl.append(top, desc);

    if (card.raw) {
      const raw = document.createElement("div");

      raw.className = "dns-raw";
      raw.textContent = card.raw;
      cardEl.append(raw);
    }

    fragment.append(cardEl);
  }

  if (report.verdict === "attention") {
    const complianceHeading = document.createElement("div");

    complianceHeading.className = "clip-drivers-h dns-sub-heading-gap";
    complianceHeading.textContent = "BULK-SENDER COMPLIANCE";
    fragment.append(complianceHeading, buildDnsRuleList(report.complianceRows));
  }

  return fragment;
};

const renderDnsChecks = (
  container: HTMLElement,
  report: DnsDeliverabilityReport
) => {
  container.textContent = "";

  for (const check of report.checks) {
    const li = document.createElement("li");

    li.className = "dns-check-row";

    const top = document.createElement("div");

    top.className = "dns-check-top";

    const name = document.createElement("span");

    name.className = "dns-check-name";
    name.textContent = `${check.name} `;

    const small = document.createElement("small");

    small.textContent = check.subtitle;
    name.append(small);

    const tag = document.createElement("span");

    tag.className = `dns-tag ${DNS_TAG_CLASS_MAP[check.status]}`;
    tag.textContent = check.badge;

    top.append(name, tag);

    const detail = document.createElement("div");

    detail.className = "dns-check-detail";
    detail.textContent = check.detail;

    li.append(top, detail);

    if (check.raw) {
      const raw = document.createElement("div");

      raw.className = "dns-raw";
      raw.textContent = check.raw;
      li.append(raw);
    }

    container.append(li);
  }
};

const buildDnsShareUrl = (domain: string, selector: string | null) => {
  const url = new URL(
    "/tools/dns-deliverability-check",
    window.location.origin
  );

  url.searchParams.set("domain", domain);

  if (selector) {
    url.searchParams.set("selector", selector);
  }

  return url.toString();
};

const setDnsInputInvalid = (
  input: HTMLInputElement | null,
  invalid: boolean
) => {
  if (!input) {
    return;
  }

  input.classList.toggle("is-invalid", invalid);

  if (invalid) {
    input.setAttribute("aria-invalid", "true");
    input.setAttribute("aria-describedby", "dns-error");
  } else {
    input.removeAttribute("aria-invalid");
    input.removeAttribute("aria-describedby");
  }
};

const initDnsChecker = (signal: AbortSignal) => {
  const root = document.querySelector<HTMLElement>("[data-dns-checker]");

  if (!root) {
    return;
  }

  const form = root.querySelector<HTMLFormElement>("[data-dns-form]");
  const domainInput = root.querySelector<HTMLInputElement>("[data-dns-domain]");

  const selectorInput = root.querySelector<HTMLInputElement>(
    "[data-dns-selector]"
  );

  const submitBtn = root.querySelector<HTMLButtonElement>("[data-dns-submit]");

  const healthyBtn = root.querySelector<HTMLButtonElement>(
    "[data-dns-sample-healthy]"
  );

  const failingBtn = root.querySelector<HTMLButtonElement>(
    "[data-dns-sample-failing]"
  );

  const clearBtn = root.querySelector<HTMLButtonElement>("[data-dns-clear]");
  const errorEl = root.querySelector<HTMLElement>("[data-dns-error]");
  const statusEl = root.querySelector<HTMLElement>("[data-dns-status]");
  const announceEl = root.querySelector<HTMLElement>("[data-dns-announce]");
  const checksEl = root.querySelector<HTMLElement>("[data-dns-checks]");
  const verdictEl = root.querySelector<HTMLElement>("[data-dns-verdict]");

  const rightTitleEl = root.querySelector<HTMLElement>(
    "[data-dns-right-title]"
  );

  const rightSubEl = root.querySelector<HTMLElement>("[data-dns-right-sub]");
  const rightBodyEl = root.querySelector<HTMLElement>("[data-dns-right-body]");
  const metaEl = root.querySelector<HTMLElement>("[data-dns-meta]");
  const footNoteEl = root.querySelector<HTMLElement>("[data-dns-foot-note]");
  const shareBtn = root.querySelector<HTMLButtonElement>("[data-dns-share]");

  if (!(form && domainInput && checksEl && verdictEl && rightBodyEl)) {
    return;
  }

  let activeRequestId = 0;
  let isLookupBusy = false;
  let shareState: { domain: string; selector: string | null } | null = null;
  let cardCopyController: AbortController | null = null;
  let lookupController: AbortController | null = null;

  const cancelActiveLookup = () => {
    activeRequestId += 1;
    lookupController?.abort();
    lookupController = null;
  };

  signal.addEventListener(
    "abort",
    () => {
      cancelActiveLookup();
      cardCopyController?.abort();
      cardCopyController = null;
    },
    { once: true }
  );

  const announce = (message: string) => {
    if (!announceEl) {
      return;
    }

    announceEl.textContent = "";
    announceEl.textContent = message;
  };

  const resetCardCopyController = () => {
    cardCopyController?.abort();
    cardCopyController = new AbortController();

    return cardCopyController.signal;
  };

  const clearFeedback = () => {
    setDnsInputInvalid(domainInput, false);
    setDnsInputInvalid(selectorInput, false);

    if (errorEl) {
      errorEl.hidden = true;
      errorEl.textContent = "";
    }

    if (statusEl) {
      statusEl.hidden = true;
      statusEl.textContent = "";
    }
  };

  const showError = (
    message: string,
    targetInput: HTMLInputElement | null = domainInput
  ) => {
    setDnsInputInvalid(domainInput, targetInput === domainInput);
    setDnsInputInvalid(selectorInput, targetInput === selectorInput);

    if (statusEl) {
      statusEl.hidden = true;
      statusEl.textContent = "";
    }

    if (errorEl) {
      errorEl.hidden = false;
      errorEl.textContent = message;
    }
  };

  const setBusy = (busy: boolean) => {
    isLookupBusy = busy;

    if (submitBtn) {
      submitBtn.setAttribute("aria-busy", String(busy));
      submitBtn.textContent = busy ? "Checking…" : "Check domain";
    }
  };

  const renderIdle = (tagText: "CHECKING" | "READY") => {
    resetCardCopyController();
    checksEl.textContent = "";
    checksEl.append(buildDnsDefaultChecks(tagText));

    verdictEl.classList.remove(...DNS_VERDICT_CLASSES);
    verdictEl.classList.add("is-empty");
    verdictEl.textContent = tagText === "CHECKING" ? "CHECKING…" : "WAITING";

    if (rightTitleEl) {
      rightTitleEl.textContent = "COMPLIANCE & NOTES";
    }

    if (rightSubEl) {
      rightSubEl.textContent =
        tagText === "CHECKING" ? "QUERYING DOH" : "CLIENT-SIDE DOH";
    }

    rightBodyEl.textContent = "";
    rightBodyEl.append(buildDnsDefaultRightPanel());

    if (metaEl) {
      metaEl.textContent =
        tagText === "CHECKING"
          ? "Querying Cloudflare 1.1.1.1 DoH…"
          : "Cloudflare 1.1.1.1 DoH";
    }

    if (footNoteEl) {
      footNoteEl.hidden = false;
    }

    if (shareBtn) {
      shareBtn.hidden = true;
    }

    shareState = null;
  };

  const renderReport = (
    report: DnsDeliverabilityReport,
    selectorUsed: string | null
  ) => {
    const cardSignal = resetCardCopyController();

    renderDnsChecks(checksEl, report);

    verdictEl.classList.remove(...DNS_VERDICT_CLASSES);
    verdictEl.classList.add(DNS_VERDICT_CLASS_MAP[report.verdict]);
    verdictEl.textContent = report.verdictLabel;

    if (rightTitleEl) {
      rightTitleEl.textContent = report.rightHeading;
    }

    if (rightSubEl) {
      rightSubEl.textContent = report.rightSubtitle;
    }

    rightBodyEl.textContent = "";
    rightBodyEl.append(buildDnsReportRightPanel(report, cardSignal, announce));

    if (metaEl) {
      metaEl.textContent = `${report.resolver}, ${report.elapsedMs} ms`;
    }

    if (footNoteEl) {
      footNoteEl.hidden = true;
    }

    shareState = { domain: report.domain, selector: selectorUsed };

    if (shareBtn) {
      shareBtn.hidden = false;
      shareBtn.textContent = "Copy share link";
    }
  };

  if (shareBtn) {
    bindInlineCopyButton(
      shareBtn,
      () =>
        shareState
          ? buildDnsShareUrl(shareState.domain, shareState.selector)
          : "",
      "Copy share link",
      signal,
      announce
    );
  }

  const runLiveLookup = async (rawDomain: string, rawSelector: string) => {
    clearFeedback();

    const domainCheck = normalizeDomainInput(rawDomain);

    if (!domainCheck.ok) {
      cancelActiveLookup();
      setBusy(false);
      showError(domainCheck.error, domainInput);
      domainInput.focus();

      return;
    }

    const selectorCheck = normalizeSelectorInput(rawSelector);

    if (!selectorCheck.ok) {
      cancelActiveLookup();
      setBusy(false);
      showError(selectorCheck.error, selectorInput);
      selectorInput?.focus();

      return;
    }

    cancelActiveLookup();
    const requestId = activeRequestId;
    const currentController = new AbortController();

    lookupController = currentController;

    domainInput.value = domainCheck.domain;

    if (selectorInput) {
      selectorInput.value = selectorCheck.selector ?? "";
    }

    setBusy(true);
    renderIdle("CHECKING");

    if (statusEl) {
      statusEl.hidden = false;
      statusEl.textContent =
        selectorCheck.selector === null
          ? "Querying Cloudflare 1.1.1.1 DNS-over-HTTPS for SPF, DMARC, MX, BIMI, and 10 common DKIM selectors…"
          : `Querying Cloudflare 1.1.1.1 DNS-over-HTTPS for SPF, DMARC, MX, BIMI, and selector ${selectorCheck.selector}…`;
    }

    const outcome = await inspectDomainDns(
      domainCheck.domain,
      selectorCheck.selector,
      { signal: currentController.signal }
    );

    if (
      requestId !== activeRequestId ||
      signal.aborted ||
      currentController.signal.aborted
    ) {
      return;
    }

    lookupController = null;
    setBusy(false);

    if (statusEl) {
      statusEl.hidden = true;
      statusEl.textContent = "";
    }

    if (!outcome.ok) {
      if (outcome.kind === "aborted") {
        return;
      }

      renderIdle("READY");
      showError(
        outcome.message,
        outcome.kind === "network" ? null : domainInput
      );

      return;
    }

    renderReport(outcome.report, selectorCheck.selector);
  };

  form.addEventListener(
    "submit",
    (event) => {
      event.preventDefault();

      if (isLookupBusy) {
        return;
      }

      runLiveLookup(domainInput.value, selectorInput?.value ?? "");
    },
    { signal }
  );

  healthyBtn?.addEventListener(
    "click",
    () => {
      cancelActiveLookup();
      setBusy(false);
      clearFeedback();
      const sample = buildHealthyDnsSample();

      domainInput.value = sample.report.domain;

      if (selectorInput) {
        selectorInput.value = sample.selector;
      }

      renderReport(sample.report, sample.selector);
    },
    { signal }
  );

  failingBtn?.addEventListener(
    "click",
    () => {
      cancelActiveLookup();
      setBusy(false);
      clearFeedback();
      const sample = buildFailingDnsSample();

      domainInput.value = sample.report.domain;

      if (selectorInput) {
        selectorInput.value = sample.selector;
      }

      renderReport(sample.report, null);
    },
    { signal }
  );

  clearBtn?.addEventListener(
    "click",
    () => {
      cancelActiveLookup();
      setBusy(false);
      clearFeedback();
      domainInput.value = "";

      if (selectorInput) {
        selectorInput.value = "";
      }

      renderIdle("READY");
      domainInput.focus();
    },
    { signal }
  );

  const params = new URLSearchParams(window.location.search);
  const queryDomain = params.get("domain");
  const querySelector = params.get("selector") ?? "";

  if (queryDomain && queryDomain.trim().length > 0) {
    domainInput.value = queryDomain;

    if (selectorInput) {
      selectorInput.value = querySelector;
    }

    runLiveLookup(queryDomain, querySelector);
  }
};

/** Initialize all interactive widgets on the active marketing page. */
export const initMarketingPage = () => {
  cleanupMarketingPage();
  pageAbortController = new AbortController();
  const { signal } = pageAbortController;

  initMobileDrawer(signal);
  initHomeBill(signal);
  initCodeTabs(signal);
  initWorkspaceTabs(signal);
  initSecurityPacket(signal);
  initClipChecker(signal);
  initCostCalculator(signal);
  initDnsChecker(signal);
  initPricingPage(signal);
  initAgencyMargin(signal);
  initBlogFilters(signal);
  initBlogToc(signal);
  initBlogCodeBlocks(signal);
  initBlogTables();
  initCompareFilters(signal);
  initCompareReceipt(signal);
  initAcquisitionHandoff();
  initNotFoundRoute();
};
