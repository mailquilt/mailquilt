import { afterEach, describe, expect, it, vi } from "vitest";

import { cleanupMarketingPage, initMarketingPage } from "./marketing-client.ts";

const setRangeInput = (
  selector: string,
  value: string,
  event: "change" | "input"
) => {
  const input = document.querySelector<HTMLInputElement>(selector);

  if (input) {
    input.value = value;
    input.dispatchEvent(new Event(event));
  }
};

const buildDnsTestDom = () => {
  document.body.innerHTML = `
    <section data-dns-checker>
      <button data-dns-sample-healthy type="button">Healthy sample</button>
      <button data-dns-sample-failing type="button">Failing sample</button>
      <button data-dns-clear type="button">Clear</button>
      <form data-dns-form novalidate>
        <input data-dns-domain id="dns-domain" type="text" />
        <input data-dns-selector id="dns-selector" type="text" />
        <button data-dns-submit type="submit">Check domain</button>
        <div data-dns-error hidden id="dns-error" role="alert"></div>
        <div data-dns-status hidden role="status"></div>
      </form>
      <ul data-dns-checks></ul>
      <span data-dns-verdict>WAITING</span>
      <b data-dns-right-title></b>
      <span data-dns-right-sub></span>
      <div data-dns-right-body></div>
      <span data-dns-meta></span>
      <span data-dns-foot-note></span>
      <button data-dns-share hidden type="button">Copy share link</button>
    </section>
  `;
};

describe("marketing DOM widgets", () => {
  afterEach(() => {
    cleanupMarketingPage();
    localStorage.clear();
    sessionStorage.clear();
    document.body.innerHTML = "";
    delete document.documentElement.dataset.theme;
  });

  it("closes mobile drawer on Escape and returns focus to toggle", () => {
    document.body.innerHTML = `
      <header>
        <button aria-controls="home-drawer" aria-expanded="false" data-mob-toggle type="button">Menu</button>
        <nav hidden id="home-drawer"><a href="/pricing">Pricing</a></nav>
      </header>
    `;

    initMarketingPage();

    const toggle =
      document.querySelector<HTMLButtonElement>("[data-mob-toggle]");

    const drawer = document.querySelector<HTMLElement>("#home-drawer");

    toggle?.focus();
    toggle?.click();
    expect({
      hidden: drawer?.hidden,
      label: toggle?.getAttribute("aria-label"),
    }).toStrictEqual({
      hidden: false,
      label: "Close menu",
    });

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));

    expect({
      activeIsToggle: document.activeElement === toggle,
      expanded: toggle?.getAttribute("aria-expanded"),
      hidden: drawer?.hidden,
      label: toggle?.getAttribute("aria-label"),
    }).toStrictEqual({
      activeIsToggle: true,
      expanded: "false",
      hidden: true,
      label: "Open menu",
    });
  });

  it("updates homepage itemised receipt and estimate when subscriber slider changes", () => {
    document.body.innerHTML = `
      <section data-home-bill>
        <div data-slider-box="home-contacts">
          <b data-hb-subs>100,000</b>
          <input data-home-contacts max="500" min="10" step="10" type="range" value="20" />
        </div>
        <div data-hb-live></div>
        <span data-hb-plan></span>
        <span data-hb-plan-price></span>
        <span data-hb-plan-cap></span>
        <span data-hb-ses></span>
        <span data-hb-ses-sub></span>
        <span data-hb-subs-row></span>
        <span data-hb-total></span>
        <span data-hb-thanks></span>
        <span data-hb-typ-tier></span>
        <span data-hb-typ-cost></span>
        <span data-hb-typ-total></span>
        <span data-hb-grow="0"></span>
      </section>
    `;

    initMarketingPage();

    expect({
      grow0: document.querySelector('[data-hb-grow="0"]')?.textContent,
      plan: document.querySelector("[data-hb-plan]")?.textContent,
      ses: document.querySelector("[data-hb-ses]")?.textContent,
      subs: document.querySelector("[data-hb-subs]")?.textContent,
      thanks: document.querySelector("[data-hb-thanks]")?.textContent,
      total: document.querySelector("[data-hb-total]")?.textContent,
    }).toStrictEqual({
      grow0: "At 70,000 contacts",
      plan: "Mailquilt Starter",
      ses: "$8.00",
      subs: "20,000",
      thanks: "Same price at 20,001 subscribers",
      total: "$27",
    });

    setRangeInput("[data-home-contacts]", "200", "input");

    expect({
      grow0: document.querySelector('[data-hb-grow="0"]')?.textContent,
      plan: document.querySelector("[data-hb-plan]")?.textContent,
      total: document.querySelector("[data-hb-total]")?.textContent,
      typical: document.querySelector("[data-hb-typ-total]")?.textContent,
    }).toStrictEqual({
      grow0: "At 250,000 contacts",
      plan: "Mailquilt Pro",
      total: "$129",
      typical: "≈ $950",
    });
  });

  it("switches developer shipping label code tabs by click and arrow keys", () => {
    document.body.innerHTML = `
      <div data-code-tabs>
        <div role="tablist">
          <button aria-selected="true" class="on" data-code-tab="ts" type="button">TypeScript</button>
          <button aria-selected="false" data-code-tab="curl" type="button">cURL</button>
        </div>
        <pre data-code-panel="ts">ts code</pre>
        <pre data-code-panel="curl" hidden>curl code</pre>
      </div>
    `;

    initMarketingPage();

    const tsTab = document.querySelector<HTMLButtonElement>(
      '[data-code-tab="ts"]'
    );

    const curlTab = document.querySelector<HTMLButtonElement>(
      '[data-code-tab="curl"]'
    );

    const tsPanel = document.querySelector<HTMLElement>(
      '[data-code-panel="ts"]'
    );

    const curlPanel = document.querySelector<HTMLElement>(
      '[data-code-panel="curl"]'
    );

    curlTab?.click();

    expect({
      curlHidden: curlPanel?.hidden,
      curlSelected: curlTab?.getAttribute("aria-selected"),
      curlTabIndex: curlTab?.tabIndex,
      tsHidden: tsPanel?.hidden,
      tsTabIndex: tsTab?.tabIndex,
    }).toStrictEqual({
      curlHidden: false,
      curlSelected: "true",
      curlTabIndex: 0,
      tsHidden: true,
      tsTabIndex: -1,
    });

    curlTab?.dispatchEvent(new KeyboardEvent("keydown", { key: "Home" }));

    expect({
      activeIsTs: document.activeElement === tsTab,
      curlHidden: curlPanel?.hidden,
      tsHidden: tsPanel?.hidden,
    }).toStrictEqual({
      activeIsTs: true,
      curlHidden: true,
      tsHidden: false,
    });
  });

  it("toggles pricing plans between monthly and yearly and recalculates receipt builder", () => {
    document.body.innerHTML = `
      <div data-pricing-plans>
        <div data-billing-toggle>
          <button aria-pressed="true" data-cycle="monthly" type="button">Monthly</button>
          <button aria-pressed="false" data-cycle="annual" type="button">Yearly</button>
        </div>
        <div data-billing-live></div>
        <span data-plan-price="starter">19</span>
        <span data-plan-price="pro">49</span>
        <span data-plan-price="agency">149</span>
        <span data-plan-price="scale">249</span>
        <span data-plan-period>a month</span>
        <span data-plan-yearly="starter"></span>
        <span data-plan-yearly="pro"></span>
        <span data-plan-yearly="agency"></span>
        <span data-plan-yearly="scale"></span>
      </div>
      <section data-pricing-builder>
        <div data-slider-box="pr-contacts">
          <b data-pb-subs></b>
          <input data-pb-contacts max="500" min="10" step="10" type="range" value="100" />
        </div>
        <button aria-pressed="true" data-pb-freq="4" type="button">4</button>
        <button aria-pressed="false" data-pb-freq="8" type="button">8</button>
        <button aria-pressed="true" data-pb-prov="ses" type="button">Amazon SES</button>
        <button aria-pressed="false" data-pb-prov="lettermint" type="button">Lettermint</button>
        <div data-pb-live></div>
        <span data-pb-statement></span>
        <span data-pb-plan></span>
        <span data-pb-plan-price></span>
        <span data-pb-plan-cap></span>
        <span data-pb-prov-name></span>
        <span data-pb-prov-cost></span>
        <span data-pb-prov-sub></span>
        <span data-pb-subs-row></span>
        <span data-pb-total></span>
        <span data-pb-typical></span>
      </section>
    `;

    initMarketingPage();

    expect(document.querySelector("[data-pb-total]")?.textContent).toBe("$89");

    document.querySelector<HTMLButtonElement>('[data-cycle="annual"]')?.click();

    expect({
      proPrice: document.querySelector('[data-plan-price="pro"]')?.textContent,
      statement: document.querySelector("[data-pb-statement]")?.textContent,
      total: document.querySelector("[data-pb-total]")?.textContent,
    }).toStrictEqual({
      proPrice: "41",
      statement: "Estimated monthly statement (billed yearly)",
      total: "$81",
    });

    document.querySelector<HTMLButtonElement>('[data-pb-freq="8"]')?.click();
    expect(document.querySelector("[data-pb-prov-cost]")?.textContent).toBe(
      "$80.00"
    );

    document
      .querySelector<HTMLButtonElement>('[data-pb-prov="lettermint"]')
      ?.click();

    expect({
      provCost: document.querySelector("[data-pb-prov-cost]")?.textContent,
      total: document.querySelector("[data-pb-total]")?.textContent,
    }).toStrictEqual({
      provCost: "At cost",
      total: "$41 + relay",
    });
  });

  it("computes agency margin receipt and hides extra workspace line at 5 or fewer clients", () => {
    document.body.innerHTML = `
      <section data-agency-margin>
        <div data-slider-box="ag-orgs">
          <b data-ag-orgs-val></b>
          <input data-ag-orgs max="30" min="1" step="1" type="range" value="10" />
        </div>
        <div data-slider-box="ag-retainer">
          <b data-ag-retainer-val></b>
          <input data-ag-retainer max="500" min="50" step="10" type="range" value="250" />
        </div>
        <p data-ag-note></p>
        <div data-ag-live></div>
        <span data-ag-retainers-label></span>
        <span data-ag-retainers-val></span>
        <div data-ag-extra-row>
          <span data-ag-extra-label></span>
          <span data-ag-extra-val></span>
        </div>
        <span data-ag-keep></span>
      </section>
    `;

    initMarketingPage();

    expect(document.querySelector("[data-ag-keep]")?.textContent).toBe(
      "$2,276"
    );
    expect(document.querySelector("[data-ag-note]")?.textContent).toContain(
      "$2,100 a month across 10 separate"
    );
    expect(
      document.querySelector<HTMLElement>("[data-ag-extra-row]")?.hidden
    ).toBeFalsy();

    setRangeInput("[data-ag-orgs]", "1", "input");
    setRangeInput("[data-ag-retainer]", "50", "input");

    expect({
      extraHidden: document.querySelector<HTMLElement>("[data-ag-extra-row]")
        ?.hidden,
      keep: document.querySelector("[data-ag-keep]")?.textContent,
      live: document.querySelector("[data-ag-live]")?.textContent,
      note: document.querySelector("[data-ag-note]")?.textContent,
      orgsValueText: document
        .querySelector("[data-ag-orgs]")
        ?.getAttribute("aria-valuetext"),
      retainerValueText: document
        .querySelector("[data-ag-retainer]")
        ?.getAttribute("aria-valuetext"),
    }).toStrictEqual({
      extraHidden: true,
      keep: "−$99",
      live: "1 client at $50 a month: Mailquilt costs $149 a month and you keep −$99.",
      note: "Running 1 client? Mailquilt Pro ($49 a month) already includes 2 isolated workspaces and up to 1M emails.",
      orgsValueText: "1 client",
      retainerValueText: "$50 per client",
    });
  });

  it("filters blog envelopes by category", () => {
    document.body.innerHTML = `
      <div data-blog-index>
        <button aria-pressed="true" class="on" data-blog-cat="All" type="button">All</button>
        <button aria-pressed="false" data-blog-cat="Deliverability" type="button">Deliverability</button>
        <a data-post-cat="Deliverability" href="/blog/a">Post A</a>
        <a data-post-cat="Engineering" href="/blog/b">Post B</a>
      </div>
    `;

    initMarketingPage();

    document
      .querySelector<HTMLButtonElement>('[data-blog-cat="Deliverability"]')
      ?.click();

    expect(
      document.querySelector<HTMLElement>('[data-post-cat="Deliverability"]')
        ?.hidden
    ).toBeFalsy();
    expect(
      document.querySelector<HTMLElement>('[data-post-cat="Engineering"]')
        ?.hidden
    ).toBeTruthy();
  });

  it("paginates blog envelopes and resets to page 1 when filtering categories", () => {
    document.body.innerHTML = `
      <div data-blog-index data-page-size="2">
        <button aria-pressed="true" class="on" data-blog-cat="All" type="button">All</button>
        <button aria-pressed="false" data-blog-cat="Engineering" type="button">Engineering</button>
        <a data-post-cat="Product updates" href="/blog/1">Post 1</a>
        <a data-post-cat="Engineering" href="/blog/2">Post 2</a>
        <a data-post-cat="Deliverability" href="/blog/3">Post 3</a>
        <nav data-blog-pager>
          <button data-blog-prev type="button">Previous</button>
          <div data-blog-pages></div>
          <button data-blog-next type="button">Next</button>
          <span data-blog-status></span>
        </nav>
      </div>
    `;

    initMarketingPage();

    const cards = [
      ...document.querySelectorAll<HTMLElement>("[data-post-cat]"),
    ];

    const pager = document.querySelector<HTMLElement>("[data-blog-pager]");

    expect({
      hidden: cards.map((card) => card.hidden),
      status: document.querySelector("[data-blog-status]")?.textContent,
    }).toStrictEqual({
      hidden: [false, false, true],
      status: "Page 1 of 2 · 3 letters",
    });

    document.querySelector<HTMLButtonElement>("[data-blog-next]")?.click();

    expect({
      hidden: cards.map((card) => card.hidden),
      status: document.querySelector("[data-blog-status]")?.textContent,
    }).toStrictEqual({
      hidden: [true, true, false],
      status: "Page 2 of 2 · 3 letters",
    });

    document
      .querySelector<HTMLButtonElement>('[data-blog-cat="Engineering"]')
      ?.click();

    expect({
      hidden: cards.map((card) => card.hidden),
      pagerHidden: pager?.hidden,
    }).toStrictEqual({
      hidden: [true, false, true],
      pagerHidden: true,
    });
  });

  it("filters compare tariff sections by category", () => {
    document.body.innerHTML = `
      <div data-compare-filters>
        <button aria-pressed="true" class="on" data-compare-filter="all" type="button">All</button>
        <button aria-pressed="false" data-compare-filter="open-source" type="button">Open source</button>
      </div>
      <div data-compare-section="open-source">Plunk</div>
      <div data-compare-section="marketing">Mailchimp</div>
    `;

    initMarketingPage();

    document
      .querySelector<HTMLButtonElement>('[data-compare-filter="open-source"]')
      ?.click();

    expect(
      document.querySelector<HTMLElement>(
        '[data-compare-section="open-source"]'
      )?.hidden
    ).toBeFalsy();
    expect(
      document.querySelector<HTMLElement>('[data-compare-section="marketing"]')
        ?.hidden
    ).toBeTruthy();
  });

  it("updates compare dual receipts smoothly on slider input and binary preset click", () => {
    document.body.innerHTML = `
      <section data-cmp-receipt data-cmp-slug="plunk">
        <div data-slider-box>
          <b data-cmp-active-label>1,000,000</b>
          <input data-cmp-slider max="1000000" min="5000" step="5000" type="range" value="1000000" />
        </div>
        <div class="rc-note rc-note-mq" data-cmp-note></div>
        <span data-cmp-mq-subheading></span>
        <span data-cmp-mq-plan></span>
        <span data-cmp-mq-plan-cost></span>
        <span data-cmp-mq-plan-cap></span>
        <span data-cmp-mq-ses-cost></span>
        <span data-cmp-mq-ses-sub></span>
        <span data-cmp-mq-total></span>
        <span data-cmp-mq-footer></span>
        <span data-cmp-other-label></span>
        <span data-cmp-other-price></span>
        <span data-cmp-other-sub></span>
        <span data-cmp-other-total></span>
      </section>
    `;

    initMarketingPage();

    setRangeInput("[data-cmp-slider]", "5000", "input");

    expect({
      activeLabel: document.querySelector("[data-cmp-active-label]")
        ?.textContent,
      mqTotal: document.querySelector("[data-cmp-mq-total]")?.textContent,
      otherTotal: document.querySelector("[data-cmp-other-total]")?.textContent,
      valueText: document
        .querySelector("[data-cmp-slider]")
        ?.getAttribute("aria-valuetext"),
    }).toStrictEqual({
      activeLabel: "5,000",
      mqTotal: "$19.50",
      otherTotal: "≈ €5",
      valueText: "5,000",
    });

    setRangeInput("[data-cmp-slider]", "250000", "input");

    expect({
      activeLabel: document.querySelector("[data-cmp-active-label]")
        ?.textContent,
      mqTotal: document.querySelector("[data-cmp-mq-total]")?.textContent,
      otherTotal: document.querySelector("[data-cmp-other-total]")?.textContent,
    }).toStrictEqual({
      activeLabel: "250,000",
      mqTotal: "$74",
      otherTotal: "≈ €250",
    });
  });

  it("switches self-hosted vs cloud receipts on binary preset click", () => {
    document.body.innerHTML = `
      <section data-cmp-receipt>
        <button
          aria-pressed="true"
          class="on"
          data-alt-wins="true"
          data-cmp-preset="0"
          data-label="Self-hosted (400k)"
          data-mq-footer="Plus your own Docker + Postgres server"
          data-mq-plan="Self-hosted core"
          data-mq-plan-cap="AGPL-3.0, unlimited workspaces"
          data-mq-plan-cost="$0.00"
          data-mq-ses-cost="$40.00"
          data-mq-ses-sub="400,000 × $0.10/1k, paid to AWS"
          data-mq-subheading="Self-hosted estimate"
          data-mq-total="$40"
          data-note="Self-hosted costs $0 software."
          data-other-label="Amazon SES"
          data-other-price="$40"
          data-other-sub="Plus your own VPS server"
          type="button"
        >Self-hosted (400k)</button>
        <button
          aria-pressed="false"
          data-alt-wins="false"
          data-cmp-preset="1"
          data-label="Managed Cloud (400k)"
          data-mq-footer="Or $0 self-hosted (AGPL-3.0)"
          data-mq-plan="Mailquilt Pro"
          data-mq-plan-cap="fits up to 1,000,000 emails"
          data-mq-plan-cost="$49.00"
          data-mq-ses-cost="$40.00"
          data-mq-ses-sub="400,000 × $0.10/1k, paid to AWS"
          data-mq-subheading="Monthly Cloud statement"
          data-mq-total="$89"
          data-note="Managed Cloud handles backups."
          data-other-label="Managed cloud"
          data-other-price="DIY VPS"
          data-other-sub="Self-managed server + $40 SES"
          type="button"
        >Managed Cloud (400k)</button>
        <div class="rc-note rc-note-alt" data-cmp-note></div>
        <span data-cmp-mq-subheading></span>
        <span data-cmp-mq-plan></span>
        <span data-cmp-mq-plan-cost></span>
        <span data-cmp-mq-plan-cap></span>
        <span data-cmp-mq-ses-cost></span>
        <span data-cmp-mq-ses-sub></span>
        <span data-cmp-mq-total></span>
        <span data-cmp-mq-footer></span>
        <span data-cmp-other-label></span>
        <span data-cmp-other-price></span>
        <span data-cmp-other-sub></span>
        <span data-cmp-other-total></span>
      </section>
    `;

    initMarketingPage();

    document.querySelector<HTMLButtonElement>('[data-cmp-preset="1"]')?.click();

    expect({
      mqFooter: document.querySelector("[data-cmp-mq-footer]")?.textContent,
      mqSubheading: document.querySelector("[data-cmp-mq-subheading]")
        ?.textContent,
      mqTotal: document.querySelector("[data-cmp-mq-total]")?.textContent,
      otherTotal: document.querySelector("[data-cmp-other-total]")?.textContent,
      preset1Pressed: document
        .querySelector('[data-cmp-preset="1"]')
        ?.getAttribute("aria-pressed"),
    }).toStrictEqual({
      mqFooter: "Or $0 self-hosted (AGPL-3.0)",
      mqSubheading: "Monthly Cloud statement",
      mqTotal: "$89",
      otherTotal: "DIY VPS",
      preset1Pressed: "true",
    });
  });

  it("adds language header and copy button to blog prose code blocks idempotently", () => {
    document.body.innerHTML = `
      <article class="prose">
        <pre class="astro-code" data-language="bash"><code>bun install\nbun lint\n</code></pre>
        <pre class="astro-code" data-language="typescript"><code>const ok = true;\n</code></pre>
      </article>
    `;

    initMarketingPage();
    initMarketingPage();

    const wrappers = document.querySelectorAll(".mq-codeblock");

    const langs = [...document.querySelectorAll(".mq-codeblock-lang")].map(
      (el) => el.textContent
    );

    const buttons = [
      ...document.querySelectorAll<HTMLButtonElement>(".mq-codeblock-copy"),
    ];

    expect({
      ariaLabels: buttons.map((btn) => btn.getAttribute("aria-label")),
      buttonTexts: buttons.map((btn) => btn.textContent),
      copiedStates: buttons.map((btn) => btn.dataset.copied),
      langs,
      liveRegions: document.querySelectorAll(".mq-codeblock-live").length,
      wrapperCount: wrappers.length,
    }).toStrictEqual({
      ariaLabels: ["Copy code", "Copy code"],
      buttonTexts: ["Copy", "Copy"],
      copiedStates: ["false", "false"],
      langs: ["BASH", "TS"],
      liveRegions: 2,
      wrapperCount: 2,
    });
  });

  it("wraps blog prose tables in scroll frames with swipe hint idempotently", () => {
    document.body.innerHTML = `
      <article class="prose">
        <table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>
      </article>
    `;

    initMarketingPage();
    initMarketingPage();

    expect({
      hints: document.querySelectorAll(".exhibit-swipe").length,
      wrappers: document.querySelectorAll(".mq-table-wrap").length,
    }).toStrictEqual({
      hints: 1,
      wrappers: 1,
    });
  });

  it("captures first-touch attribution and decorates only Mailquilt sign-up CTAs", () => {
    const originalReferrer = Object.getOwnPropertyDescriptor(
      Document.prototype,
      "referrer"
    );

    window.history.replaceState(
      null,
      "",
      "/compare/klaviyo?utm_source=chatgpt.com&utm_medium=organic&utm_campaign=compare"
    );

    Object.defineProperty(document, "referrer", {
      configurable: true,
      get: () => "https://chatgpt.com/c/example",
    });

    try {
      document.body.innerHTML = `
        <div class="mq-page-root" data-app-origin="https://app.mailquilt.com">
          <a data-cta="mailquilt" href="https://app.mailquilt.com/sign-up">Start trial</a>
          <a data-cta="sign-in" href="https://app.mailquilt.com/sign-in">Sign in</a>
          <a data-cta="existing" href="https://app.mailquilt.com/sign-up?utm_source=preset">Preset</a>
          <a data-cta="third-party" href="https://other.example/sign-up">Third party</a>
          <a data-cta="internal" href="/pricing">Pricing</a>
        </div>
      `;

      initMarketingPage();

      window.history.replaceState(null, "", "/pricing");
      initMarketingPage();

      const mailquiltHref = document
        .querySelector<HTMLAnchorElement>('[data-cta="mailquilt"]')
        ?.getAttribute("href");

      const signInHref = document
        .querySelector<HTMLAnchorElement>('[data-cta="sign-in"]')
        ?.getAttribute("href");

      const existingHref = document
        .querySelector<HTMLAnchorElement>('[data-cta="existing"]')
        ?.getAttribute("href");

      const thirdPartyHref = document
        .querySelector<HTMLAnchorElement>('[data-cta="third-party"]')
        ?.getAttribute("href");

      const mailquiltUrl = mailquiltHref ? new URL(mailquiltHref) : null;
      const signInUrl = signInHref ? new URL(signInHref) : null;
      const existingUrl = existingHref ? new URL(existingHref) : null;
      const thirdPartyUrl = thirdPartyHref ? new URL(thirdPartyHref) : null;

      expect({
        existingSource: existingUrl?.searchParams.get("utm_source"),
        landingPath: mailquiltUrl?.searchParams.get("mq_lp"),
        referrerHost: mailquiltUrl?.searchParams.get("mq_ref"),
        signInLandingPath: signInUrl?.searchParams.get("mq_lp"),
        signInSource: signInUrl?.searchParams.get("utm_source"),
        thirdPartyParams: thirdPartyUrl?.search ?? "",
        utmCampaign: mailquiltUrl?.searchParams.get("utm_campaign"),
        utmMedium: mailquiltUrl?.searchParams.get("utm_medium"),
        utmSource: mailquiltUrl?.searchParams.get("utm_source"),
      }).toStrictEqual({
        existingSource: "preset",
        landingPath: "/compare/klaviyo",
        referrerHost: "chatgpt.com",
        signInLandingPath: "/compare/klaviyo",
        signInSource: "chatgpt.com",
        thirdPartyParams: "",
        utmCampaign: "compare",
        utmMedium: "organic",
        utmSource: "chatgpt.com",
      });
    } finally {
      if (originalReferrer) {
        Object.defineProperty(document, "referrer", originalReferrer);
      } else {
        Reflect.deleteProperty(document, "referrer");
      }

      window.history.replaceState(null, "", "/");
    }
  });

  it("ignores same-site subdomain referrers during marketing attribution handoff", () => {
    const originalReferrer = Object.getOwnPropertyDescriptor(
      Document.prototype,
      "referrer"
    );

    const subdomainHost = `app.${window.location.hostname}`;

    window.history.replaceState(null, "", "/pricing");

    Object.defineProperty(document, "referrer", {
      configurable: true,
      get: () => `https://${subdomainHost}/`,
    });

    try {
      document.body.innerHTML = `
        <div class="mq-page-root" data-app-origin="https://app.mailquilt.com">
          <a data-cta="mailquilt" href="https://app.mailquilt.com/sign-up">Start trial</a>
        </div>
      `;

      initMarketingPage();

      const href = document
        .querySelector<HTMLAnchorElement>('[data-cta="mailquilt"]')
        ?.getAttribute("href");

      const parsed = href ? new URL(href) : null;

      expect({
        landingPath: parsed?.searchParams.get("mq_lp"),
        referrerHost: parsed?.searchParams.get("mq_ref"),
      }).toStrictEqual({
        landingPath: "/pricing",
        referrerHost: null,
      });
    } finally {
      if (originalReferrer) {
        Object.defineProperty(document, "referrer", originalReferrer);
      } else {
        Reflect.deleteProperty(document, "referrer");
      }

      window.history.replaceState(null, "", "/");
    }
  });

  it("switches workspace preview tabs via click and arrow/Home/End keys", () => {
    document.body.innerHTML = `
      <section data-workspace-tabs>
        <div role="tablist">
          <button aria-selected="true" data-ws-tab="report" role="tab" tabindex="0" type="button">Report</button>
          <button aria-selected="false" data-ws-tab="auto" role="tab" tabindex="-1" type="button">Auto</button>
          <button aria-selected="false" data-ws-tab="tx" role="tab" tabindex="-1" type="button">TX</button>
        </div>
        <div data-ws-panel="report" role="tabpanel"></div>
        <div data-ws-panel="auto" hidden role="tabpanel"></div>
        <div data-ws-panel="tx" hidden role="tabpanel"></div>
      </section>
    `;

    initMarketingPage();

    const reportTab = document.querySelector<HTMLButtonElement>(
      '[data-ws-tab="report"]'
    );

    const autoTab = document.querySelector<HTMLButtonElement>(
      '[data-ws-tab="auto"]'
    );

    const txTab =
      document.querySelector<HTMLButtonElement>('[data-ws-tab="tx"]');

    reportTab?.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "ArrowRight" })
    );

    expect({
      activeIsAuto: document.activeElement === autoTab,
      autoHidden: document.querySelector<HTMLElement>('[data-ws-panel="auto"]')
        ?.hidden,
      reportHidden: document.querySelector<HTMLElement>(
        '[data-ws-panel="report"]'
      )?.hidden,
    }).toStrictEqual({
      activeIsAuto: true,
      autoHidden: false,
      reportHidden: true,
    });

    autoTab?.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "End" })
    );

    expect({
      activeIsTx: document.activeElement === txTab,
      txSelected: txTab?.getAttribute("aria-selected"),
    }).toStrictEqual({
      activeIsTx: true,
      txSelected: "true",
    });

    reportTab?.click();

    expect(
      document.querySelector<HTMLElement>('[data-ws-panel="report"]')?.hidden
    ).toBeFalsy();
  });

  it("loads samples, toggles tracking overhead, and updates verdict on clip checker", () => {
    document.body.innerHTML = `
      <section data-clip-checker>
        <button data-clip-sample-healthy type="button">42 KB</button>
        <button data-clip-sample-clipped type="button">128 KB</button>
        <button data-clip-clear type="button">Clear</button>
        <textarea data-clip-input></textarea>
        <input checked data-clip-tracking type="checkbox" />
        <span data-clip-telemetry></span>
        <b data-clip-delivered></b>
        <span data-clip-bar-fill></span>
        <span data-clip-pct></span>
        <span data-clip-raw></span>
        <span data-clip-delta></span>
        <span data-clip-headroom></span>
        <ul data-clip-drivers></ul>
        <span data-clip-mark></span>
      </section>
    `;

    initMarketingPage();

    document
      .querySelector<HTMLButtonElement>("[data-clip-sample-healthy]")
      ?.click();

    const healthyMark = document.querySelector("[data-clip-mark]")?.textContent;

    document
      .querySelector<HTMLButtonElement>("[data-clip-sample-clipped]")
      ?.click();

    const clippedMark = document.querySelector("[data-clip-mark]")?.textContent;

    const driversCount = document.querySelectorAll(
      "[data-clip-drivers] li"
    ).length;

    document.querySelector<HTMLButtonElement>("[data-clip-clear]")?.click();

    expect({
      clearedMark: document.querySelector("[data-clip-mark]")?.textContent,
      clippedMark,
      driversCountPositive: driversCount >= 3,
      healthyMark,
    }).toStrictEqual({
      clearedMark: "WAITING",
      clippedMark: "WILL CLIP",
      driversCountPositive: true,
      healthyMark: "SAFE TO SEND",
    });
  });

  it("updates cost calculator receipt, workspace add-ons, small-list note, and tariff sheet live", () => {
    document.body.innerHTML = `
      <div data-cost-calc>
        <div data-slider-box="cc-subscribers">
          <b data-cc-subs-val></b>
          <input data-cc-subscribers max="250000" min="1000" step="1000" type="range" value="50000" />
        </div>
        <p data-cc-volume-label></p>
        <button data-cc-freq="4" type="button">4</button>
        <button data-cc-orgs="1" type="button">1</button>
        <button data-cc-orgs="5" type="button">5</button>
        <button data-cc-prov="ses" type="button">SES</button>
        <button data-cc-prov="postmark" type="button">Postmark</button>
        <div data-cc-live></div>
        <span data-cc-plan-name></span>
        <span data-cc-plan-price></span>
        <span data-cc-plan-cap></span>
        <div data-cc-extra-org-row hidden>
          <span data-cc-extra-org-label></span>
          <span data-cc-extra-org-price></span>
        </div>
        <div data-cc-addon-row hidden>
          <span data-cc-addon-price></span>
        </div>
        <span data-cc-prov-name></span>
        <span data-cc-prov-price></span>
        <span data-cc-prov-sub></span>
        <span data-cc-subs-row></span>
        <span data-cc-total></span>
        <span data-cc-selfhost-total></span>
        <span data-cc-benchmark></span>
        <p data-cc-small-note hidden></p>
        <span data-cc-tariff-sub></span>
        <div data-cc-tariff-rows></div>
      </div>
    `;

    initMarketingPage();

    const defaultTotal = document.querySelector("[data-cc-total]")?.textContent;

    const initialTariffCount = document.querySelectorAll(
      "[data-cc-tariff-rows] .fwd-row"
    ).length;

    document.querySelector<HTMLButtonElement>('[data-cc-orgs="5"]')?.click();

    const fiveOrgTotal = document.querySelector("[data-cc-total]")?.textContent;

    const extraOrgHidden = document.querySelector<HTMLElement>(
      "[data-cc-extra-org-row]"
    )?.hidden;

    setRangeInput("[data-cc-subscribers]", "3000", "input");

    const smallNote = document.querySelector<HTMLElement>(
      "[data-cc-small-note]"
    );

    document
      .querySelector<HTMLButtonElement>('[data-cc-prov="postmark"]')
      ?.click();

    expect({
      defaultTotal,
      extraOrgHidden,
      fiveOrgTotal,
      initialTariffCount,
      postmarkTotal: document.querySelector("[data-cc-total]")?.textContent,
      smallNoteHidden: smallNote?.hidden,
    }).toStrictEqual({
      defaultTotal: "$69.00",
      extraOrgHidden: false,
      fiveOrgTotal: "$114.00",
      initialTariffCount: 7,
      postmarkTotal: "$94.00 + relay",
      smallNoteHidden: false,
    });
  });

  it("updates live status region when security packet copy button is clicked", async () => {
    document.body.innerHTML = `
      <section data-security-packet>
        <button data-packet-print type="button">Print</button>
        <button data-copy-url="https://mailquilt.com/security#cfo-dpo-packet" data-packet-copy type="button">Copy</button>
        <div data-packet-status role="status"></div>
      </section>
    `;

    initMarketingPage();
    document.querySelector<HTMLButtonElement>("[data-packet-copy]")?.click();

    await vi.waitFor(() => {
      const statusText =
        document.querySelector("[data-packet-status]")?.textContent ?? "";

      expect(
        statusText === "Summary link copied." ||
          statusText ===
            "Could not copy link. Copy the address bar URL instead."
      ).toBeTruthy();
    });
  });

  it("loads healthy/failing samples, validates domains, guards XSS in TXT records, and auto-runs query params", async () => {
    buildDnsTestDom();
    initMarketingPage();

    document
      .querySelector<HTMLButtonElement>("[data-dns-sample-healthy]")
      ?.click();

    const healthyVerdict =
      document.querySelector("[data-dns-verdict]")?.textContent;

    document
      .querySelector<HTMLButtonElement>("[data-dns-sample-failing]")
      ?.click();

    const failingVerdict =
      document.querySelector("[data-dns-verdict]")?.textContent;

    const domainInput =
      document.querySelector<HTMLInputElement>("[data-dns-domain]");

    if (domainInput) {
      domainInput.value = "not a domain!!";
    }

    document
      .querySelector<HTMLFormElement>("[data-dns-form]")
      ?.dispatchEvent(new Event("submit", { cancelable: true }));

    const invalidAttr = domainInput?.getAttribute("aria-invalid");

    const alertText =
      document.querySelector("[data-dns-error]")?.textContent ?? "";

    expect({
      alertText,
      alertVisible:
        !document.querySelector<HTMLElement>("[data-dns-error]")?.hidden,
      failingVerdict,
      healthyVerdict,
      invalidAttr,
    }).toStrictEqual({
      alertText:
        "Enter a valid domain hostname such as fernhillcoffee.com (no spaces, protocol, port, or path).",
      alertVisible: true,
      failingVerdict: "FIX REQUIRED",
      healthyVerdict: "BULK READY",
      invalidAttr: "true",
    });

    const originalFetch = globalThis.fetch;
    const xssPayload = "<img src=x onerror=alert(1)>";

    // oxlint-disable-next-line landmines-testing/no-test-doubles -- apps/docs has no msw dependency; stubbing fetch tests offline DoH XSS rendering safely.
    const mockFetch: typeof globalThis.fetch = (input) => {
      const parsed = new URL(String(input));
      const qname = parsed.searchParams.get("name") ?? "";
      const recordType = parsed.searchParams.get("type") ?? "";

      if (qname === "xss.example" && recordType === "TXT") {
        return Promise.resolve(
          Response.json(
            {
              Answer: [
                {
                  data: `"v=spf1 ~all ${xssPayload}"`,
                  name: qname,
                  type: 16,
                },
              ],
              Status: 0,
            },
            { status: 200 }
          )
        );
      }

      if (qname === "_dmarc.xss.example" && recordType === "TXT") {
        return Promise.resolve(
          Response.json(
            {
              Answer: [
                {
                  data: `"v=DMARC1; p=quarantine; rua=mailto:dmarc@xss.example"`,
                  name: qname,
                  type: 16,
                },
              ],
              Status: 0,
            },
            { status: 200 }
          )
        );
      }

      if (qname === "xss.example" && recordType === "MX") {
        return Promise.resolve(
          Response.json(
            {
              Answer: [{ data: "10 mail.xss.example.", name: qname, type: 15 }],
              Status: 0,
            },
            { status: 200 }
          )
        );
      }

      return Promise.resolve(
        Response.json({ Answer: [], Status: 3 }, { status: 200 })
      );
    };

    // oxlint-disable-next-line landmines-testing/no-test-doubles -- apps/docs has no msw dependency; stubbing fetch tests offline DoH XSS rendering safely.
    vi.stubGlobal("fetch", mockFetch);
    window.history.replaceState(
      null,
      "",
      "/tools/dns-deliverability-check?domain=xss.example"
    );

    try {
      cleanupMarketingPage();
      buildDnsTestDom();
      initMarketingPage();

      await vi.waitFor(() => {
        expect(
          document.querySelector("[data-dns-checks]")?.textContent
        ).toContain(xssPayload);
      });

      const shareBtn =
        document.querySelector<HTMLButtonElement>("[data-dns-share]");

      const rightText =
        document.querySelector("[data-dns-right-body]")?.textContent ?? "";

      expect({
        domainValue:
          document.querySelector<HTMLInputElement>("[data-dns-domain]")?.value,
        hasComplianceOnAttention: rightText.includes("BULK-SENDER COMPLIANCE"),
        injectedImages: document.querySelectorAll("[data-dns-checker] img")
          .length,
        shareHidden: shareBtn?.hidden,
      }).toStrictEqual({
        domainValue: "xss.example",
        hasComplianceOnAttention: true,
        injectedImages: 0,
        shareHidden: false,
      });
    } finally {
      // oxlint-disable-next-line landmines-testing/no-test-doubles -- restores globalThis.fetch after the offline DoH XSS test.
      vi.stubGlobal("fetch", originalFetch);
      window.history.replaceState(null, "", "/");
    }
  });
});
