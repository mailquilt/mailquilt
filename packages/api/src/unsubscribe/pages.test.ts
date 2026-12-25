import { assert, describe, it } from "@effect/vitest";

import {
  confirmOptOutPage,
  confirmPage,
  noActiveListsPage,
  stoppedAllPage,
  unsubscribedPage,
} from "./pages.ts";

const HOSTILE = {
  email: `"><img src=x onerror=alert(1)>@example.com`,
  listNames: ["<script>alert(1)</script>", "Tom & Jerry's"],
  optOutOnUnsubscribe: false,
  optedOut: false,
  organizationName: `Acme </title><script>alert(1)</script>`,
  preferencesPath: "/preferences?token=t",
  subscribed: true,
};

const WITHOUT_BREAKS = /<wbr\/>/gu;

const textOf = (html: string) => html.replaceAll(WITHOUT_BREAKS, "");

const pages = [
  [
    "confirm",
    textOf(
      confirmPage(HOSTILE, "/unsubscribe?token=t", "/unsubscribe/all?token=t")
    ),
  ],
  [
    "confirm opt-out",
    textOf(
      confirmOptOutPage(
        { ...HOSTILE, listNames: [], optOutOnUnsubscribe: true },
        "/unsubscribe?token=t"
      )
    ),
  ],
  [
    "unsubscribed",
    textOf(unsubscribedPage(HOSTILE, "/unsubscribe/all?token=t")),
  ],
  [
    "no active lists",
    textOf(
      noActiveListsPage(
        { ...HOSTILE, listNames: [] },
        "/unsubscribe/all?token=t"
      )
    ),
  ],
  ["stopped all", textOf(stoppedAllPage(HOSTILE))],
] as const;

describe("unsubscribe pages", () => {
  it.each(pages)(
    "shows names and addresses as text on the %s page, never as markup",
    (_, html) => {
      assert.notInclude(html, "<script>alert(1)</script>");
      assert.notInclude(html, "<img src=x");
      assert.include(
        html,
        "Acme &lt;/title&gt;&lt;script&gt;alert(1)&lt;/script&gt;"
      );
      assert.include(
        html,
        "&quot;&gt;&lt;img src=x onerror=alert(1)&gt;@example.com"
      );
    }
  );

  it("shows every List the Campaign targeted, escaped", () => {
    assert.include(
      confirmPage(HOSTILE, "/unsubscribe?token=t", "/unsubscribe/all?token=t"),
      "&lt;script&gt;alert(1)&lt;/script&gt; and Tom &amp; Jerry&#x27;s"
    );
  });

  it("offers Manage preferences and Stop all marketing email on step 1 and caps heading list names", () => {
    const manyLists = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"] as const;

    const html = confirmPage(
      { ...HOSTILE, listNames: manyLists },
      "/unsubscribe?token=t",
      "/unsubscribe/all?token=t"
    );

    assert.include(
      html,
      "<h1>Unsubscribe from Alpha, Beta, Gamma, and 2 more?</h1>"
    );
    assert.include(html, "Alpha, Beta, Gamma, Delta and Epsilon");
    assert.include(html, 'href="/preferences?token=t"');
    assert.include(html, "Manage preferences");
    assert.include(html, 'action="/unsubscribe/all?token=t"');
    assert.include(html, "Stop all marketing email");
  });

  it("shows organization-wide opt-out copy even when listNames is non-empty", () => {
    const html = confirmOptOutPage(
      {
        ...HOSTILE,
        listNames: ["Weekly picks"],
        optOutOnUnsubscribe: true,
        organizationName: "Acme",
      },
      "/unsubscribe?token=t"
    );

    assert.include(html, "<h1>Unsubscribe from Acme?</h1>");
    assert.include(html, "Acme will stop sending marketing email to ");
    assert.notInclude(html, "Weekly picks");
    assert.notInclude(html, "Stop all marketing email");
    assert.include(html, 'href="/preferences?token=t"');
  });
});
