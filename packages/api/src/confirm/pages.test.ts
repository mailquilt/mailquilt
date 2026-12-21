import { assert, describe, it } from "@effect/vitest";

import {
  brokenConfirmationLinkPage,
  confirmedPage,
  confirmSubscriptionPage,
  unsubscribedConfirmationPage,
} from "./pages.ts";

const HOSTILE = {
  email: `"><img src=x onerror=alert(1)>@example.com`,
  listName: "<script>alert(1)</script> & News",
  optedOut: false,
  organizationName: `Acme </title><script>alert(2)</script>`,
  preferencesPath: "/preferences?token=t",
  status: "pending",
} as const;

const WITHOUT_BREAKS = /<wbr\/>/gu;

const textOf = (html: string) => html.replaceAll(WITHOUT_BREAKS, "");

const pages = [
  ["confirm", textOf(confirmSubscriptionPage(HOSTILE, "/confirm?token=t"))],
  ["confirmed", textOf(confirmedPage({ ...HOSTILE, status: "subscribed" }))],
  [
    "unsubscribed",
    textOf(
      unsubscribedConfirmationPage({ ...HOSTILE, status: "unsubscribed" })
    ),
  ],
] as const;

describe("confirmation pages", () => {
  it.each(pages)(
    "shows names and addresses as text on the %s page, never as markup",
    (_, html) => {
      assert.notInclude(html, "<script>alert");
      assert.notInclude(html, "<img src=x");
      assert.include(
        html,
        "Acme &lt;/title&gt;&lt;script&gt;alert(2)&lt;/script&gt;"
      );
      assert.include(html, "&lt;script&gt;alert(1)&lt;/script&gt; &amp; News");
      assert.include(
        html,
        "&quot;&gt;&lt;img src=x onerror=alert(1)&gt;@example.com"
      );
    }
  );

  it("discloses an active Opt-out before confirming and omits the notice otherwise", () => {
    const withoutOptOut = textOf(
      confirmSubscriptionPage(HOSTILE, "/confirm?token=t")
    );

    assert.notInclude(
      withoutOptOut,
      "You previously stopped all marketing email"
    );

    const withOptOut = textOf(
      confirmSubscriptionPage(
        { ...HOSTILE, optedOut: true },
        "/confirm?token=t"
      )
    );

    assert.include(
      withOptOut,
      "You previously stopped all marketing email from Acme &lt;/title&gt;&lt;script&gt;alert(2)&lt;/script&gt;. Confirming resumes &lt;script&gt;alert(1)&lt;/script&gt; &amp; News only; other lists stay off."
    );
    assert.isBelow(
      withOptOut.indexOf("You previously stopped all marketing email"),
      withOptOut.indexOf("Confirm subscription")
    );
  });

  it("mentions the 7-day expiry window and re-signup path on broken confirmation links", () => {
    const html = brokenConfirmationLinkPage();

    assert.include(html, "This confirmation link doesn’t work");
    assert.include(html, "expire after 7 days");
    assert.include(html, "Sign up again");
  });
});
