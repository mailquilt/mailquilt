import { afterEach, describe, expect, it } from "vitest";

import { cleanupMarketingPage, initMarketingPage } from "./marketing-client.ts";

describe("marketing DOM widgets", () => {
  afterEach(() => {
    cleanupMarketingPage();
    localStorage.clear();
    document.body.innerHTML = "";
    delete document.documentElement.dataset.theme;
  });

  it("toggles theme and syncs theme button aria-label", () => {
    document.documentElement.dataset.theme = "light";
    document.body.innerHTML = `<button data-theme-toggle type="button">Theme</button>`;

    initMarketingPage();

    const button = document.querySelector<HTMLButtonElement>(
      "[data-theme-toggle]"
    );

    expect(button?.getAttribute("aria-label")).toBe("Switch to dark theme");

    button?.click();

    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem("blume-theme")).toBe("dark");
    expect(button?.getAttribute("aria-label")).toBe("Switch to light theme");
  });

  it("closes mobile drawer on Escape while keeping focus on toggle", () => {
    document.body.innerHTML = `
      <header>
        <a class="mq-nav-brand" href="/">Mailquilt</a>
        <button aria-controls="home-drawer" aria-expanded="false" data-mob-toggle type="button">Menu</button>
        <div hidden id="home-drawer"><a href="/pricing">Pricing</a></div>
      </header>
    `;

    initMarketingPage();

    const toggle =
      document.querySelector<HTMLButtonElement>("[data-mob-toggle]");

    const drawer = document.querySelector<HTMLElement>("#home-drawer");

    toggle?.focus();
    toggle?.click();
    expect(drawer?.hidden).toBeFalsy();

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));

    expect(drawer?.hidden).toBeTruthy();
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(toggle);
  });

  it("syncs restored homepage slider value on init and pageshow and hides colliding end labels", () => {
    document.body.innerHTML = `
      <section data-econ>
        <div data-e-live></div>
        <div data-kumo-slider="home-contacts" data-near-max="false" data-near-min="false" style="--slider-pct:0.1837">
          <input data-slider-input="home-contacts" max="500" min="10" step="10" type="range" value="20" />
          <span data-slider-badge="home-contacts">100k</span>
        </div>
        <span data-e-total>$79</span>
        <span data-e-save>Keep ~$5,652 every year</span>
      </section>
    `;

    initMarketingPage();

    const sliderRoot = document.querySelector<HTMLElement>(
      '[data-kumo-slider="home-contacts"]'
    );

    const slider = document.querySelector<HTMLInputElement>(
      '[data-slider-input="home-contacts"]'
    );

    expect({
      badge: document.querySelector('[data-slider-badge="home-contacts"]')
        ?.textContent,
      nearMax: sliderRoot?.dataset.nearMax,
      nearMin: sliderRoot?.dataset.nearMin,
      total: document.querySelector("[data-e-total]")?.textContent,
    }).toStrictEqual({
      badge: "20k",
      nearMax: "false",
      nearMin: "true",
      total: "$47",
    });

    if (slider) {
      slider.value = "490";
      window.dispatchEvent(new Event("pageshow"));
    }

    expect({
      badge: document.querySelector('[data-slider-badge="home-contacts"]')
        ?.textContent,
      nearMax: sliderRoot?.dataset.nearMax,
      nearMin: sliderRoot?.dataset.nearMin,
    }).toStrictEqual({
      badge: "490k",
      nearMax: "true",
      nearMin: "false",
    });
  });

  it("reveals the homepage Scale threshold note when contacts exceed 1M emails/month", () => {
    document.body.innerHTML = `
      <section data-econ>
        <div data-kumo-slider="home-contacts" style="--slider-pct:0.1837">
          <input data-slider-input="home-contacts" max="500" min="10" step="10" type="range" value="100" />
          <span data-slider-badge="home-contacts">100k</span>
        </div>
        <p data-e-scale-note hidden>Scale note</p>
      </section>
    `;

    initMarketingPage();

    const slider = document.querySelector<HTMLInputElement>(
      '[data-slider-input="home-contacts"]'
    );

    const scaleNote = document.querySelector<HTMLElement>(
      "[data-e-scale-note]"
    );

    expect(scaleNote?.hidden).toBeTruthy();

    if (slider) {
      slider.value = "260";
      slider.dispatchEvent(new Event("input"));
    }

    expect(scaleNote?.hidden).toBeFalsy();
  });

  it("updates pricing billing toggle without double-announcing receipt", () => {
    document.body.innerHTML = `
      <div data-billing-live></div>
      <div data-billing-toggle>
        <button aria-pressed="true" data-cycle="monthly" type="button">Monthly</button>
        <button aria-pressed="false" data-cycle="annual" type="button">Annual</button>
      </div>
      <span data-plan-price="pro">$39</span>
      <span data-plan-price="scale">$149</span>
      <span data-plan-price="agency">$99</span>
      <section data-pr-calc>
        <div data-r-live></div>
        <span data-r-total-val>$79</span>
      </section>
    `;

    initMarketingPage();

    document.querySelector<HTMLButtonElement>('[data-cycle="annual"]')?.click();

    expect({
      agency: document.querySelector('[data-plan-price="agency"]')?.textContent,
      pro: document.querySelector('[data-plan-price="pro"]')?.textContent,
      receiptLive: document.querySelector("[data-r-live]")?.textContent,
      receiptTotal: document.querySelector("[data-r-total-val]")?.textContent,
      scale: document.querySelector('[data-plan-price="scale"]')?.textContent,
    }).toStrictEqual({
      agency: "$83",
      pro: "$33",
      receiptLive: "",
      receiptTotal: "$73",
      scale: "$124",
    });
    expect(
      document.querySelector("[data-billing-live]")?.textContent
    ).toContain("Annual billing selected");
  });

  it("switches calculator receipt to Scale above 1M emails and hides zero-savings pill on high-volume SMTP", () => {
    document.body.innerHTML = `
      <section data-pr-calc>
        <div data-kumo-slider="pr-contacts" style="--slider-pct:0.1837">
          <input data-slider-input="pr-contacts" max="500" min="10" step="10" type="range" value="100" />
          <span data-slider-badge="pr-contacts">100k</span>
        </div>
        <div data-kumo-slider="pr-freq" style="--slider-pct:0.2727">
          <input data-slider-input="pr-freq" max="12" min="1" step="1" type="range" value="4" />
          <span data-slider-badge="pr-freq">4 / mo</span>
        </div>
        <button aria-pressed="true" data-p="ses" type="button">SES</button>
        <button aria-pressed="false" data-p="smtp" type="button">SMTP</button>
        <div data-r-live></div>
        <strong data-r-plan-name>Mailquilt Pro</strong>
        <span data-r-plan-amt>$39</span>
        <span data-r-emails>400,000 emails / mo</span>
        <div data-r-save>Keep ~$5,652 every year</div>
        <p data-r-no-save hidden>SMTP note</p>
        <p data-r-scale-note hidden>Scale note</p>
        <p data-r-extra-block hidden>Extra block note</p>
      </section>
    `;

    initMarketingPage();

    const contactsSlider = document.querySelector<HTMLInputElement>(
      '[data-slider-input="pr-contacts"]'
    );

    const freqSlider = document.querySelector<HTMLInputElement>(
      '[data-slider-input="pr-freq"]'
    );

    if (contactsSlider && freqSlider) {
      contactsSlider.value = "500";
      contactsSlider.dispatchEvent(new Event("input"));
      freqSlider.value = "12";
      freqSlider.dispatchEvent(new Event("change"));
    }

    expect({
      emails: document.querySelector("[data-r-emails]")?.textContent,
      extraBlockHidden: document.querySelector<HTMLElement>(
        "[data-r-extra-block]"
      )?.hidden,
      planAmt: document.querySelector("[data-r-plan-amt]")?.textContent,
      planName: document.querySelector("[data-r-plan-name]")?.textContent,
      scaleNoteHidden: document.querySelector<HTMLElement>(
        "[data-r-scale-note]"
      )?.hidden,
    }).toStrictEqual({
      emails: "6M emails / mo",
      extraBlockHidden: true,
      planAmt: "$149",
      planName: "Mailquilt Scale",
      scaleNoteHidden: false,
    });
    expect(document.querySelector("[data-r-live]")?.textContent).toContain(
      "Mailquilt Scale"
    );

    document.querySelector<HTMLButtonElement>('[data-p="smtp"]')?.click();

    expect({
      noSaveHidden:
        document.querySelector<HTMLElement>("[data-r-no-save]")?.hidden,
      saveHidden: document.querySelector<HTMLElement>("[data-r-save]")?.hidden,
    }).toStrictEqual({
      noSaveHidden: false,
      saveHidden: true,
    });
    expect(document.querySelector("[data-r-live]")?.textContent).toContain(
      "higher than a typical per-Contact platform"
    );
  });

  it("updates agency extra 10M capacity block above 10M emails and single-Org neutral note", () => {
    document.body.innerHTML = `
      <section data-ag-calc>
        <div data-ag-live></div>
        <div data-kumo-slider="ag-orgs" style="--slider-pct:0.3103">
          <input data-slider-input="ag-orgs" max="30" min="1" step="1" type="range" value="10" />
          <span data-slider-badge="ag-orgs">10 Orgs</span>
        </div>
        <div data-kumo-slider="ag-avg" style="--slider-pct:0.2105">
          <input data-slider-input="ag-avg" max="100" min="5" step="5" type="range" value="25" />
          <span data-slider-badge="ag-avg">25k avg</span>
        </div>
        <strong data-ag-fee>$174</strong>
        <span data-ag-extra-block hidden>Extra block</span>
        <div data-ag-save>Retain ~$21,912 every year</div>
        <p data-ag-no-save hidden>Try Pro</p>
      </section>
    `;

    initMarketingPage();

    const orgsSlider = document.querySelector<HTMLInputElement>(
      '[data-slider-input="ag-orgs"]'
    );

    const avgSlider = document.querySelector<HTMLInputElement>(
      '[data-slider-input="ag-avg"]'
    );

    if (orgsSlider && avgSlider) {
      orgsSlider.value = "30";
      orgsSlider.dispatchEvent(new Event("input"));
      avgSlider.value = "100";
      avgSlider.dispatchEvent(new Event("change"));
    }

    expect({
      badge: document.querySelector('[data-slider-badge="ag-orgs"]')
        ?.textContent,
      extraBlockHidden: document.querySelector<HTMLElement>(
        "[data-ag-extra-block]"
      )?.hidden,
      fee: document.querySelector("[data-ag-fee]")?.textContent,
    }).toStrictEqual({
      badge: "30 Orgs",
      extraBlockHidden: false,
      fee: "$624 Agency fee ($99 base + 25 extra × $15 + 1 extra 10M block × $150)",
    });

    if (orgsSlider && avgSlider) {
      orgsSlider.value = "1";
      orgsSlider.dispatchEvent(new Event("input"));
      avgSlider.value = "5";
      avgSlider.dispatchEvent(new Event("change"));
    }

    expect({
      noSaveHidden:
        document.querySelector<HTMLElement>("[data-ag-no-save]")?.hidden,
      saveHidden: document.querySelector<HTMLElement>("[data-ag-save]")?.hidden,
    }).toStrictEqual({
      noSaveHidden: false,
      saveHidden: true,
    });
    expect(document.querySelector("[data-ag-live]")?.textContent).toContain(
      "Mailquilt Pro"
    );
  });

  it("shows the Pro-is-cheaper note for 1–2 Orgs even when Agency beats typical platforms, and updates per-Org cost on Annual toggle", () => {
    document.body.innerHTML = `
      <section data-ag-calc>
        <div data-ag-live></div>
        <div data-ag-billing-toggle>
          <button aria-pressed="true" data-cycle="monthly" type="button">Monthly</button>
          <button aria-pressed="false" data-cycle="annual" type="button">Annual</button>
        </div>
        <div data-kumo-slider="ag-orgs" style="--slider-pct:0.3103">
          <input data-slider-input="ag-orgs" max="30" min="1" step="1" type="range" value="10" />
          <span data-slider-badge="ag-orgs">10 Orgs</span>
        </div>
        <div data-kumo-slider="ag-avg" style="--slider-pct:0.2105">
          <input data-slider-input="ag-avg" max="100" min="5" step="5" type="range" value="25" />
          <span data-slider-badge="ag-avg">25k avg</span>
        </div>
        <strong data-ag-fee>$174</strong>
        <span data-ag-per-org>($17/Org/mo)</span>
        <span data-ag-total>$274</span>
        <span data-ag-extra-block hidden>Extra block</span>
        <div data-ag-save>Retain ~$21,912 every year</div>
        <p data-ag-no-save hidden>Try Pro</p>
      </section>
    `;

    initMarketingPage();

    document.querySelector<HTMLButtonElement>('[data-cycle="annual"]')?.click();

    expect({
      fee: document.querySelector("[data-ag-fee]")?.textContent,
      perOrg: document.querySelector("[data-ag-per-org]")?.textContent,
      total: document.querySelector("[data-ag-total]")?.textContent,
    }).toStrictEqual({
      fee: "$145/mo Agency fee billed annually ($1,740/yr)",
      perOrg: "($15/Org/mo)",
      total: "$245",
    });

    const orgsSlider = document.querySelector<HTMLInputElement>(
      '[data-slider-input="ag-orgs"]'
    );

    const avgSlider = document.querySelector<HTMLInputElement>(
      '[data-slider-input="ag-avg"]'
    );

    if (orgsSlider && avgSlider) {
      orgsSlider.value = "30";
      orgsSlider.dispatchEvent(new Event("input"));
      avgSlider.value = "100";
      avgSlider.dispatchEvent(new Event("change"));
    }

    expect({
      extraBlockHidden: document.querySelector<HTMLElement>(
        "[data-ag-extra-block]"
      )?.hidden,
      extraBlockText: document.querySelector("[data-ag-extra-block]")
        ?.textContent,
      liveText: document.querySelector("[data-ag-live]")?.textContent,
    }).toStrictEqual({
      extraBlockHidden: false,
      extraBlockText: expect.stringContaining("+$125/mo ($1,500/yr)"),
      liveText: expect.stringContaining("+$125/mo"),
    });

    if (orgsSlider && avgSlider) {
      orgsSlider.value = "1";
      orgsSlider.dispatchEvent(new Event("input"));
      avgSlider.value = "25";
      avgSlider.dispatchEvent(new Event("change"));
    }

    expect({
      noSaveHidden:
        document.querySelector<HTMLElement>("[data-ag-no-save]")?.hidden,
      noSaveText: document.querySelector("[data-ag-no-save]")?.textContent,
      saveHidden: document.querySelector<HTMLElement>("[data-ag-save]")?.hidden,
    }).toStrictEqual({
      noSaveHidden: false,
      noSaveText: expect.stringContaining("$33/mo per Organization"),
      saveHidden: true,
    });
  });

  it("filters roadmap phases and resets back to all phases", () => {
    document.body.innerHTML = `
      <div data-rm-live></div>
      <div data-rm-filter>
        <button aria-pressed="true" data-phase="all" type="button">All phases</button>
        <button aria-pressed="false" data-phase="p2" type="button">Phase 2 · Next</button>
      </div>
      <ol data-rm-timeline>
        <li data-phase-item="p1">Phase 1</li>
        <li data-phase-item="p2">Phase 2</li>
      </ol>
    `;

    initMarketingPage();

    const allBtn =
      document.querySelector<HTMLButtonElement>('[data-phase="all"]');

    const p2Btn =
      document.querySelector<HTMLButtonElement>('[data-phase="p2"]');

    const timeline = document.querySelector<HTMLElement>("[data-rm-timeline]");
    const p1 = document.querySelector<HTMLElement>('[data-phase-item="p1"]');
    const p2 = document.querySelector<HTMLElement>('[data-phase-item="p2"]');

    p2Btn?.click();

    expect({
      allPressed: allBtn?.getAttribute("aria-pressed"),
      filtered: timeline?.dataset.filtered,
      live: document.querySelector("[data-rm-live]")?.textContent,
      p1Hidden: p1?.hidden,
      p2Hidden: p2?.hidden,
    }).toStrictEqual({
      allPressed: "false",
      filtered: "true",
      live: "Showing Phase 2 · Next (1 phase).",
      p1Hidden: true,
      p2Hidden: false,
    });

    allBtn?.click();

    expect({
      filtered: timeline?.dataset.filtered,
      live: document.querySelector("[data-rm-live]")?.textContent,
      p1Hidden: p1?.hidden,
      p2Hidden: p2?.hidden,
    }).toStrictEqual({
      filtered: "false",
      live: "Showing all 2 roadmap phases.",
      p1Hidden: false,
      p2Hidden: false,
    });
  });
});
