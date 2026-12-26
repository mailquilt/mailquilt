import { assert, describe, it } from "@effect/vitest";

import {
  checkMarketingTransactionalDomainOverlap,
  formatMarketingListId,
} from "./list-id.ts";

describe("RFC 2919 marketing List-Id header", () => {
  it("formats a deterministic List-Id scoped to list, organization, and From domain", () => {
    const header = formatMarketingListId({
      displayName: "Weekly Roast",
      fromEmail: "news@mail.fernhillcoffee.com",
      organizationId: "org_01h455vb4pex5vsknk084sn02q",
      scopeId: "lst_01h455vb4pex5vsknk084sn02r",
    });

    assert.strictEqual(
      header,
      '"Weekly Roast" <lst-01h455vb4pex5vsknk084sn02r.org-01h455vb4pex5vsknk084sn02q.mail.fernhillcoffee.com>'
    );

    assert.strictEqual(
      formatMarketingListId({
        displayName: "Weekly Roast",
        fromEmail: "NEWS@MAIL.FERNHILLCOFFEE.COM",
        organizationId: "org_01h455vb4pex5vsknk084sn02q",
        scopeId: "lst_01h455vb4pex5vsknk084sn02r",
      }),
      header
    );
  });

  it("strips header injection characters and non-ASCII display names cleanly", () => {
    const injected = formatMarketingListId({
      displayName: 'VIP\r\nBcc: evil@attacker.test "Drop" <hack>',
      fromEmail: "news@acme.example",
      organizationId: "org_01h455vb4pex5vsknk084sn02q",
      scopeId: "aut_01h455vb4pex5vsknk084sn02s",
    });

    assert.notInclude(injected, "\r");
    assert.notInclude(injected, "\n");
    assert.strictEqual(
      injected,
      '"VIP Bcc evil@attacker.test Drop hack" <aut-01h455vb4pex5vsknk084sn02s.org-01h455vb4pex5vsknk084sn02q.acme.example>'
    );

    const nonAsciiOnly = formatMarketingListId({
      displayName: "ニュースレター",
      fromEmail: "news@acme.example",
      organizationId: "org_01h455vb4pex5vsknk084sn02q",
      scopeId: null,
    });

    assert.strictEqual(
      nonAsciiOnly,
      "<marketing.org-01h455vb4pex5vsknk084sn02q.acme.example>"
    );
  });
});

describe("marketing and transactional domain overlap check", () => {
  it("flags identical addresses and identical domains while allowing dedicated subdomains", () => {
    assert.deepStrictEqual(
      checkMarketingTransactionalDomainOverlap({
        campaignFromEmail: "hello@fernhillcoffee.com",
        transactionalFromEmail: "HELLO@FERNHILLCOFFEE.COM",
      }),
      {
        domain: "fernhillcoffee.com",
        email: "hello@fernhillcoffee.com",
        kind: "same-address",
      }
    );

    assert.deepStrictEqual(
      checkMarketingTransactionalDomainOverlap({
        campaignFromEmail: "news@fernhillcoffee.com",
        transactionalFromEmail: "receipts@fernhillcoffee.com",
      }),
      {
        domain: "fernhillcoffee.com",
        email: "news@fernhillcoffee.com",
        kind: "same-domain",
      }
    );

    assert.isNull(
      checkMarketingTransactionalDomainOverlap({
        campaignFromEmail: "news@mail.fernhillcoffee.com",
        transactionalFromEmail: "receipts@fernhillcoffee.com",
      })
    );

    assert.isNull(
      checkMarketingTransactionalDomainOverlap({
        campaignFromEmail: "news@mail.fernhillcoffee.com",
        transactionalFromEmail: "receipts@tx.fernhillcoffee.com",
      })
    );
  });
});
