import {
  PRICING,
  calculateAgencyMargin,
  calculateHeroCampaignCost,
  calculateSingleOrgBill,
} from "./facts.ts";
import type { ProviderKey } from "./facts.ts";

const setText = (root: ParentNode, selector: string, text: string) => {
  const el = root.querySelector<HTMLElement>(selector);

  if (el) {
    el.textContent = text;
  }
};

const setHidden = (root: ParentNode, selector: string, hidden: boolean) => {
  const el = root.querySelector<HTMLElement>(selector);

  if (el) {
    el.hidden = hidden;
  }
};

let pageAbortController: AbortController | null = null;

/** Detach any global listeners registered by `initMarketingPage`. */
export const cleanupMarketingPage = () => {
  pageAbortController?.abort();
  pageAbortController = null;
};

const initThemeToggle = (signal: AbortSignal) => {
  const buttons = [
    ...document.querySelectorAll<HTMLButtonElement>("[data-theme-toggle]"),
  ];

  if (buttons.length === 0) {
    return;
  }

  const syncLabels = () => {
    const isDark = document.documentElement.dataset.theme === "dark";

    const nextLabel = isDark ? "Switch to light theme" : "Switch to dark theme";

    for (const button of buttons) {
      button.setAttribute("aria-label", nextLabel);
    }
  };

  syncLabels();

  for (const button of buttons) {
    button.addEventListener(
      "click",
      () => {
        const nextTheme =
          document.documentElement.dataset.theme === "dark" ? "light" : "dark";

        document.documentElement.dataset.theme = nextTheme;

        try {
          localStorage.setItem("blume-theme", nextTheme);
        } catch {
          syncLabels();

          return;
        }

        syncLabels();
      },
      { signal }
    );
  }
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

    let lastFocusInDrawerControl = false;

    const setOpen = (open: boolean, returnFocus: boolean) => {
      toggle.setAttribute("aria-expanded", String(open));
      drawer.hidden = !open;
      lastFocusInDrawerControl = open
        ? document.activeElement instanceof Node &&
          (drawer.contains(document.activeElement) ||
            toggle.contains(document.activeElement))
        : false;

      if (!open && returnFocus) {
        toggle.focus();
      }
    };

    document.addEventListener(
      "focusin",
      (event) => {
        if (drawer.hidden || !(event.target instanceof Node)) {
          lastFocusInDrawerControl = false;

          return;
        }

        lastFocusInDrawerControl =
          drawer.contains(event.target) || toggle.contains(event.target);
      },
      { signal }
    );

    toggle.addEventListener(
      "click",
      () => {
        setOpen(Boolean(drawer.hidden), false);
      },
      { signal }
    );

    document.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Escape" && !drawer.hidden) {
          const focusInDrawerControl =
            document.activeElement instanceof Node &&
            (drawer.contains(document.activeElement) ||
              toggle.contains(document.activeElement));

          setOpen(false, focusInDrawerControl);
        }
      },
      { signal }
    );

    document.addEventListener(
      "click",
      (event) => {
        if (drawer.hidden || !(event.target instanceof Node)) {
          return;
        }

        if (drawer.contains(event.target) || toggle.contains(event.target)) {
          return;
        }

        setOpen(false, false);
      },
      { signal }
    );

    for (const link of drawer.querySelectorAll("a")) {
      link.addEventListener(
        "click",
        () => {
          setOpen(false, false);
        },
        { signal }
      );
    }

    const desktopMedia = window.matchMedia("not all and (max-width: 820px)");
    desktopMedia.addEventListener(
      "change",
      (event) => {
        if (event.matches && !drawer.hidden) {
          const focusInsideDrawer =
            (document.activeElement instanceof Node &&
              (drawer.contains(document.activeElement) ||
                toggle.contains(document.activeElement))) ||
            (lastFocusInDrawerControl &&
              (document.activeElement === null ||
                document.activeElement === document.body));

          setOpen(false, false);

          if (focusInsideDrawer) {
            const desktopFallback = toggle
              .closest("header")
              ?.querySelector<HTMLElement>(".mq-nav-brand");

            desktopFallback?.focus();
          }
        }
      },
      { signal }
    );
  }
};

const initScrollableCrops = (signal: AbortSignal) => {
  const wells = [
    ...document.querySelectorAll<HTMLElement>("[data-scroll-crop]"),
  ];

  if (wells.length === 0) {
    return;
  }

  const sync = () => {
    for (const well of wells) {
      const label = well.dataset.scrollCrop ?? "";
      const overflows = well.scrollWidth > well.clientWidth + 1;

      if (overflows) {
        well.setAttribute("role", "region");
        well.setAttribute("tabindex", "0");

        if (label) {
          well.setAttribute("aria-label", label);
        }
      } else {
        well.removeAttribute("role");
        well.removeAttribute("tabindex");
        well.removeAttribute("aria-label");
      }
    }
  };

  sync();

  const observer = new ResizeObserver(sync);

  for (const well of wells) {
    observer.observe(well);
  }

  signal.addEventListener("abort", () => {
    observer.disconnect();
  });
};

const initHeroSewnLabel = () => {
  const root = document.querySelector("#mq-sewn-hero");

  if (!root) {
    return;
  }

  const buttons = [...root.querySelectorAll<HTMLButtonElement>("[data-sewn]")];
  const contactsEl = root.querySelector<HTMLElement>("[data-sewn-contacts]");
  const costEl = root.querySelector<HTMLElement>("[data-sewn-cost]");

  if (!contactsEl || !costEl) {
    return;
  }

  for (const button of buttons) {
    button.addEventListener("click", () => {
      const contacts = Number(button.dataset.sewn);

      if (!Number.isFinite(contacts)) {
        return;
      }

      const result = calculateHeroCampaignCost(contacts);

      for (const candidate of buttons) {
        candidate.setAttribute("aria-pressed", String(candidate === button));
      }

      contactsEl.textContent = result.contactsFormatted;
      costEl.textContent = result.costFormatted;
    });
  }
};

const initDashboardTabs = () => {
  const tabs = [
    ...document.querySelectorAll<HTMLButtonElement>(
      "[data-stage-tabs] [data-view]"
    ),
  ];

  const panels = [
    ...document.querySelectorAll<HTMLElement>("[data-view-panel]"),
  ];

  if (tabs.length === 0 || panels.length === 0) {
    return;
  }

  const selectTab = (activeButton: HTMLButtonElement, moveFocus: boolean) => {
    const viewKey = activeButton.dataset.view;

    for (const tab of tabs) {
      const isSelected = tab === activeButton;
      tab.setAttribute("aria-selected", String(isSelected));
      tab.setAttribute("tabindex", isSelected ? "0" : "-1");
    }

    for (const panel of panels) {
      panel.hidden = panel.dataset.viewPanel !== viewKey;
    }

    if (moveFocus) {
      activeButton.focus();
    }
  };

  for (const [index, tab] of tabs.entries()) {
    tab.addEventListener("click", () => {
      selectTab(tab, false);
    });
    tab.addEventListener("keydown", (event) => {
      let nextIndex: number | null = null;

      if (event.key === "ArrowRight") {
        nextIndex = (index + 1) % tabs.length;
      } else if (event.key === "ArrowLeft") {
        nextIndex = (index - 1 + tabs.length) % tabs.length;
      } else if (event.key === "Home") {
        nextIndex = 0;
      } else if (event.key === "End") {
        nextIndex = tabs.length - 1;
      }

      if (nextIndex !== null) {
        event.preventDefault();
        const targetTab = tabs[nextIndex];

        if (targetTab) {
          selectTab(targetTab, true);
        }
      }
    });
  }
};

const SLIDER_NEAR_MIN_RATIO = 0.18;
const SLIDER_NEAR_MAX_RATIO = 0.82;

const readSliderValue = (input: HTMLInputElement, fallback: number) => {
  const value = Number(input.value);

  if (!Number.isFinite(value)) {
    return fallback;
  }

  const min = Number(input.min);
  const max = Number(input.max);

  if (Number.isFinite(min) && Number.isFinite(max) && max >= min) {
    return Math.min(max, Math.max(min, value));
  }

  return value;
};

const syncKumoSliderVisual = (
  input: HTMLInputElement,
  valueLabel: string,
  valueText: string
) => {
  const min = Number(input.min);
  const max = Number(input.max);
  const value = Number(input.value);
  const span = max - min;
  const ratio = span > 0 ? Math.min(1, Math.max(0, (value - min) / span)) : 0;
  const root = input.closest<HTMLElement>("[data-kumo-slider]");

  if (root) {
    root.style.setProperty("--slider-pct", ratio.toFixed(4));
    root.dataset.nearMin = String(ratio <= SLIDER_NEAR_MIN_RATIO);
    root.dataset.nearMax = String(ratio >= SLIDER_NEAR_MAX_RATIO);
    const badge = root.querySelector<HTMLElement>("[data-slider-badge]");

    if (badge) {
      badge.textContent = valueLabel;
    }
  }

  input.setAttribute("aria-valuetext", valueText);
};

const initHomeEconomics = (signal: AbortSignal) => {
  const root = document.querySelector<HTMLElement>("[data-econ]");

  if (!root) {
    return;
  }

  const slider = root.querySelector<HTMLInputElement>(
    '[data-slider-input="home-contacts"]'
  );

  const planLabelEl = root.querySelector<HTMLElement>("[data-e-plan-label]");
  const planFeeEl = root.querySelector<HTMLElement>("[data-e-plan-fee]");
  const legendPlanEl = root.querySelector<HTMLElement>("[data-e-legend-plan]");
  const totalEl = root.querySelector<HTMLElement>("[data-e-total]");
  const totalSmallEl = root.querySelector<HTMLElement>("[data-e-total-sm]");
  const platformEl = root.querySelector<HTMLElement>("[data-e-esp]");
  const platformSmallEl = root.querySelector<HTMLElement>("[data-e-esp-sm]");
  const saveEl = root.querySelector<HTMLElement>("[data-e-save]");
  const sesAmtEl = root.querySelector<HTMLElement>("[data-e-ses]");
  const emailsEl = root.querySelector<HTMLElement>("[data-e-emails]");
  const scaleNoteEl = root.querySelector<HTMLElement>("[data-e-scale-note]");
  const liveEl = root.querySelector<HTMLElement>("[data-e-live]");
  const barMq = root.querySelector<HTMLElement>("[data-bar-mq]");
  const barCombined = root.querySelector<HTMLElement>("[data-bar-combined]");

  const apply = (contactsK: number, announce: boolean) => {
    const bill = calculateSingleOrgBill({
      annual: false,
      campaignsPerMonth: 4,
      contactsK,
      provider: "ses",
    });

    if (slider) {
      syncKumoSliderVisual(
        slider,
        `${contactsK}k`,
        `${(contactsK * 1000).toLocaleString("en-US")} Contacts`
      );
    }

    if (planLabelEl) {
      planLabelEl.textContent = `${bill.planName} + Amazon SES (4 sends/month)`;
    }

    if (planFeeEl) {
      planFeeEl.textContent = `$${bill.planMonthly} flat fee`;
    }

    if (legendPlanEl) {
      legendPlanEl.textContent = `${bill.planName} ($${bill.planMonthly}/mo)`;
    }

    if (totalEl) {
      totalEl.textContent = `$${bill.combinedMonthly}`;
    }

    if (totalSmallEl) {
      totalSmallEl.textContent = `$${bill.combinedMonthly}/mo`;
    }

    if (platformEl) {
      platformEl.textContent = `~$${bill.typicalPlatformMonthly.toLocaleString("en-US")}`;
    }

    if (platformSmallEl) {
      platformSmallEl.textContent = `~$${bill.typicalPlatformMonthly.toLocaleString("en-US")}/mo`;
    }

    if (saveEl) {
      saveEl.textContent = `Keep ~$${bill.annualSavings.toLocaleString("en-US")} every year`;
    }

    if (sesAmtEl) {
      sesAmtEl.textContent = `$${bill.providerCost.toLocaleString("en-US")}`;
    }

    if (emailsEl) {
      emailsEl.textContent = `${bill.emailsCompactLabel} emails`;
    }

    if (scaleNoteEl) {
      scaleNoteEl.hidden =
        bill.planTier !== "scale" && bill.extraBurstBlocks === 0;
    }

    if (barMq && barCombined) {
      const mqFrac = Math.max(
        0.025,
        bill.planMonthly / bill.typicalPlatformMonthly
      );

      const combinedFrac = Math.max(
        mqFrac + 0.015,
        bill.combinedMonthly / bill.typicalPlatformMonthly
      );

      barMq.style.transform = `scaleX(${mqFrac.toFixed(4)})`;
      barCombined.style.transform = `scaleX(${combinedFrac.toFixed(4)})`;
    }

    if (liveEl && announce) {
      liveEl.textContent = `For ${contactsK}k Contacts, ${bill.planName} plus Amazon SES is $${bill.combinedMonthly} per month versus about $${bill.typicalPlatformMonthly} on a typical per-Contact platform, saving about $${bill.annualSavings.toLocaleString("en-US")} per year.`;
    }
  };

  if (slider) {
    const syncFromDom = (announce: boolean) => {
      apply(readSliderValue(slider, 100), announce);
    };

    syncFromDom(false);

    slider.addEventListener(
      "input",
      () => {
        syncFromDom(false);
      },
      { signal }
    );

    slider.addEventListener(
      "change",
      () => {
        syncFromDom(true);
      },
      { signal }
    );

    window.addEventListener(
      "pageshow",
      () => {
        syncFromDom(false);
      },
      { signal }
    );
  }
};

interface PricingCalcState {
  campaignsPerMonth: number;
  contactsK: number;
  isAnnual: boolean;
  provider: ProviderKey;
}

const initPricingCalculators = (signal: AbortSignal) => {
  const calcRoot = document.querySelector<HTMLElement>("[data-pr-calc]");

  const billingRoot = document.querySelector<HTMLElement>(
    "[data-billing-toggle]"
  );

  const state: PricingCalcState = {
    campaignsPerMonth: 4,
    contactsK: 100,
    isAnnual: false,
    provider: "ses",
  };

  const syncReceipt = (announce: boolean) => {
    if (!calcRoot) {
      return;
    }

    const bill = calculateSingleOrgBill({
      annual: state.isAnnual,
      campaignsPerMonth: state.campaignsPerMonth,
      contactsK: state.contactsK,
      provider: state.provider,
    });

    const provPrefix = bill.providerApprox ? "~$" : "$";
    const provFormatted = `${provPrefix}${bill.providerCost.toLocaleString("en-US")}`;
    const totalPrefix = bill.providerApprox ? "~$" : "$";
    const hasSavings = bill.annualSavings > 0;

    setText(calcRoot, "[data-r-emails]", bill.emailsFullLabel);
    setText(calcRoot, "[data-r-plan-name]", bill.planName);
    setText(calcRoot, "[data-r-plan-amt]", `$${bill.planMonthly}`);
    setText(
      calcRoot,
      "[data-r-plan-sub]",
      state.isAnnual
        ? `Flat fee billed annually ($${bill.planAnnualYearly.toLocaleString("en-US")}/yr)`
        : "Flat software fee"
    );
    setText(calcRoot, "[data-r-prov-name]", bill.providerName);
    setText(calcRoot, "[data-r-prov-rate]", bill.providerDescription);
    setText(calcRoot, "[data-r-prov-cost]", provFormatted);
    setText(
      calcRoot,
      "[data-r-total-val]",
      `${totalPrefix}${bill.combinedMonthly.toLocaleString("en-US")}`
    );
    setText(
      calcRoot,
      "[data-r-beta-note]",
      `${PRICING.trialDaysAtLaunch}-day free trial, no card required`
    );
    setText(
      calcRoot,
      "[data-r-esp]",
      `~$${bill.typicalPlatformMonthly.toLocaleString("en-US")}/mo`
    );
    setHidden(calcRoot, "[data-r-save]", !hasSavings);
    setHidden(calcRoot, "[data-r-no-save]", hasSavings);
    setHidden(calcRoot, "[data-r-scale-note]", bill.planTier !== "scale");
    setHidden(calcRoot, "[data-r-extra-block]", bill.extraCapacityBlocks === 0);

    if (hasSavings) {
      setText(
        calcRoot,
        "[data-r-save]",
        `Keep ~$${bill.annualSavings.toLocaleString("en-US")} every year`
      );
    }

    if (announce) {
      const savingsSummary = hasSavings
        ? `saving about $${bill.annualSavings.toLocaleString("en-US")} per year`
        : "higher than a typical per-Contact platform at this SMTP rate";

      const blockNote =
        bill.extraCapacityBlocks > 0
          ? ` Includes ${bill.extraCapacityBlocks} extra ${PRICING.scaleExtraBlockLabel} capacity block${bill.extraCapacityBlocks === 1 ? "" : "s"} (+$${PRICING.scaleExtraBlockMonthly}/mo each).`
          : "";

      setText(
        calcRoot,
        "[data-r-live]",
        `Estimated total ${totalPrefix}${bill.combinedMonthly.toLocaleString("en-US")} per month on ${bill.planName} for ${bill.emailsFullLabel}, ${savingsSummary}.${blockNote}`
      );
    }
  };

  if (calcRoot) {
    const contactsSlider = calcRoot.querySelector<HTMLInputElement>(
      '[data-slider-input="pr-contacts"]'
    );

    const freqSlider = calcRoot.querySelector<HTMLInputElement>(
      '[data-slider-input="pr-freq"]'
    );

    const provBtns = [
      ...calcRoot.querySelectorAll<HTMLButtonElement>("[data-p]"),
    ];

    const syncContactsVisual = () => {
      if (!contactsSlider) {
        return;
      }

      state.contactsK = readSliderValue(contactsSlider, state.contactsK);
      syncKumoSliderVisual(
        contactsSlider,
        `${state.contactsK}k`,
        `${(state.contactsK * 1000).toLocaleString("en-US")} Contacts`
      );
    };

    const syncFreqVisual = () => {
      if (!freqSlider) {
        return;
      }

      state.campaignsPerMonth = readSliderValue(
        freqSlider,
        state.campaignsPerMonth
      );

      const campaignWord =
        state.campaignsPerMonth === 1 ? "Campaign" : "Campaigns";

      syncKumoSliderVisual(
        freqSlider,
        `${state.campaignsPerMonth} / mo`,
        `${state.campaignsPerMonth} ${campaignWord} per month`
      );
    };

    const syncAllFromDom = () => {
      syncContactsVisual();
      syncFreqVisual();
      syncReceipt(false);
    };

    syncAllFromDom();

    if (contactsSlider) {
      contactsSlider.addEventListener(
        "input",
        () => {
          syncContactsVisual();
          syncReceipt(false);
        },
        { signal }
      );
      contactsSlider.addEventListener(
        "change",
        () => {
          syncContactsVisual();
          syncReceipt(true);
        },
        { signal }
      );
    }

    if (freqSlider) {
      freqSlider.addEventListener(
        "input",
        () => {
          syncFreqVisual();
          syncReceipt(false);
        },
        { signal }
      );
      freqSlider.addEventListener(
        "change",
        () => {
          syncFreqVisual();
          syncReceipt(true);
        },
        { signal }
      );
    }

    window.addEventListener("pageshow", syncAllFromDom, { signal });

    for (const button of provBtns) {
      button.addEventListener(
        "click",
        () => {
          const key = button.dataset.p;

          if (key !== "ses" && key !== "smtp") {
            return;
          }

          state.provider = key;

          for (const candidate of provBtns) {
            candidate.setAttribute(
              "aria-pressed",
              String(candidate === button)
            );
          }

          syncReceipt(true);
        },
        { signal }
      );
    }
  }

  if (billingRoot) {
    const buttons = [
      ...billingRoot.querySelectorAll<HTMLButtonElement>("[data-cycle]"),
    ];

    const syncPlanCards = (isAnnual: boolean) => {
      const prices: readonly (readonly [string, string])[] = [
        [
          '[data-plan-price="starter"]',
          `$${isAnnual ? PRICING.starterAnnualMonthly : PRICING.starterMonthly}`,
        ],
        [
          '[data-plan-price="pro"]',
          `$${isAnnual ? PRICING.proAnnualMonthly : PRICING.proMonthly}`,
        ],
        [
          '[data-plan-price="scale"]',
          `$${isAnnual ? PRICING.scaleAnnualMonthly : PRICING.scaleMonthly}`,
        ],
        [
          '[data-plan-price="agency"]',
          `$${isAnnual ? PRICING.agencyAnnualMonthly : PRICING.agencyMonthly}`,
        ],
      ];

      for (const [selector, text] of prices) {
        setText(document, selector, text);
      }

      for (const unit of document.querySelectorAll<HTMLElement>(
        "[data-plan-unit]"
      )) {
        unit.textContent = isAnnual ? "/ mo billed annually" : "/ mo";
      }

      setText(
        document,
        '[data-plan-sub="starter"]',
        isAnnual
          ? `$${PRICING.starterAnnualYearly}/yr (${PRICING.annualMonthsFree} months free) · ${PRICING.trialDaysAtLaunch}-day free trial`
          : `${PRICING.trialDaysAtLaunch}-day free trial · No credit card required`
      );
      setText(
        document,
        '[data-plan-sub="pro"]',
        isAnnual
          ? `$${PRICING.proAnnualYearly}/yr (${PRICING.annualMonthsFree} months free) · Includes ${PRICING.proIncludedOrgs} Orgs`
          : `${PRICING.trialDaysAtLaunch}-day free trial · Includes ${PRICING.proIncludedOrgs} Orgs`
      );
      setText(
        document,
        '[data-plan-sub="scale"]',
        isAnnual
          ? `$${PRICING.scaleAnnualYearly.toLocaleString("en-US")}/yr (${PRICING.annualMonthsFree} months free) · Priority throughput`
          : `${PRICING.trialDaysAtLaunch}-day free trial · Priority throughput`
      );
      setText(
        document,
        '[data-plan-sub="agency"]',
        isAnnual
          ? `$${PRICING.agencyAnnualYearly.toLocaleString("en-US")}/yr for ${PRICING.agencyIncludedOrgs} Orgs + $${PRICING.agencyAnnualExtraOrgYearly}/yr per extra Org`
          : `${PRICING.trialDaysAtLaunch}-day free trial · Includes ${PRICING.agencyIncludedOrgs} Orgs (+$${PRICING.agencyExtraOrgMonthly}/mo extra)`
      );
      setText(
        document,
        "[data-billing-live]",
        isAnnual
          ? `Annual billing selected: Starter $${PRICING.starterAnnualMonthly} per month ($${PRICING.starterAnnualYearly}/year), Pro $${PRICING.proAnnualMonthly} per month ($${PRICING.proAnnualYearly}/year), Agency $${PRICING.agencyAnnualMonthly} per month ($${PRICING.agencyAnnualYearly.toLocaleString("en-US")}/year for ${PRICING.agencyIncludedOrgs} Organizations), Scale $${PRICING.scaleAnnualMonthly} per month ($${PRICING.scaleAnnualYearly.toLocaleString("en-US")}/year).`
          : `Monthly billing selected: Starter $${PRICING.starterMonthly} per month, Pro $${PRICING.proMonthly} per month, Agency $${PRICING.agencyMonthly} per month for ${PRICING.agencyIncludedOrgs} Organizations, Scale $${PRICING.scaleMonthly} per month.`
      );
    };

    for (const button of buttons) {
      button.addEventListener("click", () => {
        state.isAnnual = button.dataset.cycle === "annual";

        for (const candidate of buttons) {
          candidate.setAttribute("aria-pressed", String(candidate === button));
        }

        syncPlanCards(state.isAnnual);
        syncReceipt(false);
      });
    }
  }
};

const formatAgencyFeeBreakdown = (
  agencyPlanMonthly: number,
  agencyPlanAnnualYearly: number,
  extraOrganizations: number,
  extraBurstBlocks: number,
  extraCapacityBlocks: number,
  annual: boolean
) => {
  if (annual) {
    return `$${agencyPlanMonthly}/mo Agency fee billed annually ($${agencyPlanAnnualYearly.toLocaleString("en-US")}/yr)`;
  }

  const parts: string[] = [`$${PRICING.agencyMonthly} base`];

  if (extraOrganizations > 0) {
    parts.push(
      `${extraOrganizations} extra × $${PRICING.agencyExtraOrgMonthly}`
    );
  }

  if (extraBurstBlocks > 0) {
    const burstWord = extraBurstBlocks === 1 ? "burst" : "bursts";

    parts.push(
      `${extraBurstBlocks} extra 1M ${burstWord} × $${PRICING.extraBurstMonthly}`
    );
  }

  if (extraCapacityBlocks > 0) {
    const blockWord = extraCapacityBlocks === 1 ? "block" : "blocks";

    parts.push(
      `${extraCapacityBlocks} extra 10M ${blockWord} × $${PRICING.scaleExtraBlockMonthly}`
    );
  }

  if (parts.length === 1) {
    return `$${agencyPlanMonthly} Agency base fee (up to ${PRICING.agencyIncludedOrgs} Orgs)`;
  }

  return `$${agencyPlanMonthly} Agency fee (${parts.join(" + ")})`;
};

const formatAgencyExtraBlockNote = (
  extraBurstBlocks: number,
  extraCapacityBlocks: number,
  annual: boolean
) => {
  const burstRate = annual
    ? `+$${Math.round(PRICING.extraBurstAnnualYearly / 12)}/mo ($${PRICING.extraBurstAnnualYearly}/yr)`
    : `+$${PRICING.extraBurstMonthly}/mo`;

  const capacityRate = annual
    ? `+$${Math.round(PRICING.scaleExtraBlockAnnualYearly / 12)}/mo ($${PRICING.scaleExtraBlockAnnualYearly.toLocaleString("en-US")}/yr)`
    : `+$${PRICING.scaleExtraBlockMonthly}/mo`;

  if (extraBurstBlocks > 0 && extraCapacityBlocks > 0) {
    return ` Includes ${capacityRate} per extra ${PRICING.scaleExtraBlockLabel} block and ${burstRate} per extra ${PRICING.extraBurstLabel} burst pack above ${PRICING.agencyMaxMonthlyLabel}.`;
  }

  if (extraBurstBlocks > 0) {
    return ` Includes ${burstRate} per extra ${PRICING.extraBurstLabel} burst pack above ${PRICING.agencyMaxMonthlyLabel}.`;
  }

  return ` Includes ${capacityRate} per extra ${PRICING.scaleExtraBlockLabel} block above ${PRICING.agencyMaxMonthlyLabel}.`;
};

const formatAgencyLiveSummary = ({
  annual,
  annualSavings,
  combinedMonthly,
  extraBurstBlocks,
  extraCapacityBlocks,
  organizations,
  proRate,
  showProNote,
}: {
  annual: boolean;
  annualSavings: number;
  combinedMonthly: number;
  extraBurstBlocks: number;
  extraCapacityBlocks: number;
  organizations: number;
  proRate: number;
  showProNote: boolean;
}) => {
  const orgFullWord = organizations === 1 ? "Organization" : "Organizations";

  const savingsSummary = showProNote
    ? `for 1 to 2 Organizations, Mailquilt Pro ($${proRate}/mo includes ${PRICING.proIncludedOrgs} Organizations) is lower`
    : `retaining about $${annualSavings.toLocaleString("en-US")} per year`;

  const extraBurstRate = annual
    ? Math.round(PRICING.extraBurstAnnualYearly / 12)
    : PRICING.extraBurstMonthly;

  const extraBlockRate = annual
    ? Math.round(PRICING.scaleExtraBlockAnnualYearly / 12)
    : PRICING.scaleExtraBlockMonthly;

  const addOnParts: string[] = [];

  if (extraBurstBlocks > 0) {
    const burstWord = extraBurstBlocks === 1 ? "pack" : "packs";

    addOnParts.push(
      `${extraBurstBlocks} extra ${PRICING.extraBurstLabel} burst ${burstWord} (+$${extraBurstRate}/mo each)`
    );
  }

  if (extraCapacityBlocks > 0) {
    const blockWord = extraCapacityBlocks === 1 ? "block" : "blocks";

    addOnParts.push(
      `${extraCapacityBlocks} extra ${PRICING.scaleExtraBlockLabel} capacity ${blockWord} (+$${extraBlockRate}/mo each)`
    );
  }

  const blockNote =
    addOnParts.length > 0 ? ` Includes ${addOnParts.join(" and ")}.` : "";

  return `Estimated agency total $${combinedMonthly.toLocaleString("en-US")} per month across ${organizations} ${orgFullWord}, ${savingsSummary}.${blockNote}`;
};

const initAgencyCalculator = (signal: AbortSignal) => {
  const root = document.querySelector<HTMLElement>("[data-ag-calc]");

  if (!root) {
    return;
  }

  const orgsSlider = root.querySelector<HTMLInputElement>(
    '[data-slider-input="ag-orgs"]'
  );

  const avgSlider = root.querySelector<HTMLInputElement>(
    '[data-slider-input="ag-avg"]'
  );

  const billingToggle = root.querySelector<HTMLElement>(
    "[data-ag-billing-toggle]"
  );

  const labelEl = root.querySelector<HTMLElement>("[data-ag-lbl]");
  const feeEl = root.querySelector<HTMLElement>("[data-ag-fee]");
  const perOrgEl = root.querySelector<HTMLElement>("[data-ag-per-org]");
  const totalEl = root.querySelector<HTMLElement>("[data-ag-total]");
  const sesEl = root.querySelector<HTMLElement>("[data-ag-ses]");
  const emailsEl = root.querySelector<HTMLElement>("[data-ag-emails]");
  const extraBlockEl = root.querySelector<HTMLElement>("[data-ag-extra-block]");
  const platformEl = root.querySelector<HTMLElement>("[data-ag-esp]");
  const saveEl = root.querySelector<HTMLElement>("[data-ag-save]");
  const noSaveEl = root.querySelector<HTMLElement>("[data-ag-no-save]");
  const liveEl = root.querySelector<HTMLElement>("[data-ag-live]");

  const agencyState = { annual: false, avgContactsK: 25, organizations: 10 };

  const update = (announce: boolean) => {
    const result = calculateAgencyMargin(agencyState);
    const orgWord = agencyState.organizations === 1 ? "Org" : "Orgs";

    const proRate = agencyState.annual
      ? PRICING.proAnnualMonthly
      : PRICING.proMonthly;

    if (labelEl) {
      labelEl.textContent = `Mailquilt Agency + Amazon SES (${agencyState.organizations} ${orgWord} · ${result.contactsLabel} Contacts)`;
    }

    if (feeEl) {
      feeEl.textContent = formatAgencyFeeBreakdown(
        result.agencyPlanMonthly,
        result.agencyPlanAnnualYearly,
        result.extraOrganizations,
        result.extraBurstBlocks,
        result.extraCapacityBlocks,
        agencyState.annual
      );
    }

    if (perOrgEl) {
      perOrgEl.textContent = `($${result.perOrgMonthly}/Org/mo)`;
    }

    if (totalEl) {
      totalEl.textContent = `$${result.combinedMonthly.toLocaleString("en-US")}`;
    }

    if (sesEl) {
      sesEl.textContent = `$${result.sesCost.toLocaleString("en-US")}`;
    }

    if (emailsEl) {
      emailsEl.textContent = `${result.emailsLabel} emails/month`;
    }

    if (extraBlockEl) {
      extraBlockEl.hidden =
        result.extraBurstBlocks === 0 && result.extraCapacityBlocks === 0;
      extraBlockEl.textContent = formatAgencyExtraBlockNote(
        result.extraBurstBlocks,
        result.extraCapacityBlocks,
        agencyState.annual
      );
    }

    if (platformEl) {
      platformEl.textContent = `~$${result.separatePlatformsMonthly.toLocaleString("en-US")}`;
    }

    const showProNote = result.proIsCheaper || result.annualSavings <= 0;

    if (saveEl) {
      saveEl.hidden = showProNote;

      if (!showProNote) {
        saveEl.textContent = `Retain ~$${result.annualSavings.toLocaleString("en-US")} every year`;
      }
    }

    if (noSaveEl) {
      noSaveEl.hidden = !showProNote;
      noSaveEl.textContent = `Running 1–2 Organizations? Mailquilt Pro ($${proRate}/mo includes ${PRICING.proIncludedOrgs} Organizations) fits smaller setups better than Agency.`;
    }

    if (liveEl && announce) {
      liveEl.textContent = formatAgencyLiveSummary({
        annual: agencyState.annual,
        annualSavings: result.annualSavings,
        combinedMonthly: result.combinedMonthly,
        extraBurstBlocks: result.extraBurstBlocks,
        extraCapacityBlocks: result.extraCapacityBlocks,
        organizations: agencyState.organizations,
        proRate,
        showProNote,
      });
    }
  };

  const syncOrgsVisual = () => {
    if (!orgsSlider) {
      return;
    }

    agencyState.organizations = readSliderValue(
      orgsSlider,
      agencyState.organizations
    );
    const orgWord = agencyState.organizations === 1 ? "Org" : "Orgs";

    const orgFullWord =
      agencyState.organizations === 1 ? "Organization" : "Organizations";

    syncKumoSliderVisual(
      orgsSlider,
      `${agencyState.organizations} ${orgWord}`,
      `${agencyState.organizations} ${orgFullWord}`
    );
  };

  const syncAvgVisual = () => {
    if (!avgSlider) {
      return;
    }

    agencyState.avgContactsK = readSliderValue(
      avgSlider,
      agencyState.avgContactsK
    );
    syncKumoSliderVisual(
      avgSlider,
      `${agencyState.avgContactsK}k avg`,
      `${(agencyState.avgContactsK * 1000).toLocaleString("en-US")} average Contacts per Organization`
    );
  };

  const syncAllFromDom = () => {
    syncOrgsVisual();
    syncAvgVisual();
    update(false);
  };

  syncAllFromDom();

  if (orgsSlider) {
    orgsSlider.addEventListener(
      "input",
      () => {
        syncOrgsVisual();
        update(false);
      },
      { signal }
    );
    orgsSlider.addEventListener(
      "change",
      () => {
        syncOrgsVisual();
        update(true);
      },
      { signal }
    );
  }

  if (avgSlider) {
    avgSlider.addEventListener(
      "input",
      () => {
        syncAvgVisual();
        update(false);
      },
      { signal }
    );
    avgSlider.addEventListener(
      "change",
      () => {
        syncAvgVisual();
        update(true);
      },
      { signal }
    );
  }

  if (billingToggle) {
    const buttons = [
      ...billingToggle.querySelectorAll<HTMLButtonElement>("[data-cycle]"),
    ];

    for (const button of buttons) {
      button.addEventListener(
        "click",
        () => {
          agencyState.annual = button.dataset.cycle === "annual";

          for (const candidate of buttons) {
            candidate.setAttribute(
              "aria-pressed",
              String(candidate === button)
            );
          }

          update(true);
        },
        { signal }
      );
    }
  }

  window.addEventListener("pageshow", syncAllFromDom, { signal });
};

const initRoadmapFilter = () => {
  const filterRoot = document.querySelector<HTMLElement>("[data-rm-filter]");
  const timeline = document.querySelector<HTMLElement>("[data-rm-timeline]");
  const liveEl = document.querySelector<HTMLElement>("[data-rm-live]");

  if (!filterRoot) {
    return;
  }

  const buttons = [
    ...filterRoot.querySelectorAll<HTMLButtonElement>("[data-phase]"),
  ];

  const items = [
    ...document.querySelectorAll<HTMLElement>("[data-phase-item]"),
  ];

  for (const button of buttons) {
    button.addEventListener("click", () => {
      const phase = button.dataset.phase ?? "all";

      for (const candidate of buttons) {
        candidate.setAttribute("aria-pressed", String(candidate === button));
      }

      if (timeline) {
        timeline.dataset.filtered = String(phase !== "all");
      }

      let visibleCount = 0;

      for (const item of items) {
        const isHidden = phase !== "all" && item.dataset.phaseItem !== phase;
        item.hidden = isHidden;

        if (!isHidden) {
          visibleCount += 1;
        }
      }

      if (liveEl) {
        const label = button.textContent?.trim() ?? phase;
        liveEl.textContent =
          phase === "all"
            ? `Showing all ${visibleCount} roadmap phases.`
            : `Showing ${label} (${visibleCount} phase).`;
      }
    });
  }
};

/** Initialize all interactive widgets on Mailquilt marketing pages. */
export const initMarketingPage = () => {
  cleanupMarketingPage();
  pageAbortController = new AbortController();
  const { signal } = pageAbortController;

  initThemeToggle(signal);
  initMobileDrawer(signal);
  initScrollableCrops(signal);
  initHeroSewnLabel();
  initDashboardTabs();
  initHomeEconomics(signal);
  initPricingCalculators(signal);
  initAgencyCalculator(signal);
  initRoadmapFilter();
};
