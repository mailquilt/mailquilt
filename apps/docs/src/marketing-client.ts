import { calculateCompareSliderState } from "./compare/calculator.ts";
import {
  PRICING,
  calculateSingleOrgBill,
  estimateTypicalPlatformMonthly,
} from "./facts.ts";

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
      `${emails.toLocaleString("en-US")} × $0.10/1k, paid to AWS`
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

/** Initialize all interactive widgets on the active marketing page. */
export const initMarketingPage = () => {
  cleanupMarketingPage();
  pageAbortController = new AbortController();
  const { signal } = pageAbortController;

  initMobileDrawer(signal);
  initHomeBill(signal);
  initCodeTabs(signal);
  initPricingPage(signal);
  initAgencyMargin(signal);
  initBlogFilters(signal);
  initBlogToc(signal);
  initCompareFilters(signal);
  initCompareReceipt(signal);
  initNotFoundRoute();
};
