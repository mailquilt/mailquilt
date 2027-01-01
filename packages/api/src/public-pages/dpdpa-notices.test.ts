import { assert, describe, it } from "@effect/vitest";
import { ListIdSchema, OrganizationIdSchema } from "@repo/domain";

import { noListsPage, preferencesPage } from "../preferences/pages.ts";
import { signupFormPage } from "../signup/pages.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");

describe("DPDPA privacy notice and grievance officer public-page footers", () => {
  it("renders localized privacy notice and grievance officer links on signup and preference pages", () => {
    const signupHtml = signupFormPage({
      action: "/subscribe/newsletter",
      challenge: { fieldName: "website", kind: "honeypot" },
      form: {
        addressCheckSettings: {
          disposableImport: "flag",
          disposableSignup: "block",
          mx: "block",
          role: "flag",
        },
        buttonLabel: "Subscribe",
        description: null,
        doubleOptIn: true,
        grievanceOfficerContact: "mailto:grievance@acme.example",
        heading: "Newsletter",
        listId: LIST_ID,
        listName: "Newsletter",
        organizationId: ORG_ID,
        organizationName: "Acme India",
        privacyNoticeUrl: "https://acme.example/privacy",
        recipientLocale: "hi",
        slug: "newsletter",
        successMessage: null,
      },
    });

    assert.isTrue(signupHtml.includes("गोपनीयता सूचना"));
    assert.isTrue(signupHtml.includes("शिकायत अधिकारी"));
    assert.isTrue(signupHtml.includes("mailto:grievance@acme.example"));

    const prefHtml = preferencesPage(
      {
        email: "ada@acme.example",
        grievanceOfficerContact: "Officer <unsafe> & Team",
        lists: [{ id: LIST_ID, name: "Digest", status: "subscribed" }],
        optedOut: false,
        organizationName: "Acme France",
        privacyNoticeUrl: "https://acme.example/confidentialite",
        recipientLocale: "fr",
      },
      {
        stopAll: "/preferences/all?token=t",
        subscribe: "/preferences/subscribe?token=t",
        unsubscribe: "/preferences/unsubscribe?token=t",
      }
    );

    assert.isTrue(prefHtml.includes("Avis de confidentialité"));
    assert.isTrue(prefHtml.includes("Responsable des réclamations"));
    assert.isFalse(prefHtml.includes("<unsafe>"));
    assert.isTrue(prefHtml.includes("&lt;unsafe&gt;"));

    const noListsHtml = noListsPage(
      {
        email: "ada@acme.example",
        grievanceOfficerContact: "https://acme.example/grievance",
        lists: [],
        optedOut: false,
        organizationName: "Acme Urdu",
        privacyNoticeUrl: "https://acme.example/privacy-ur",
        recipientLocale: "ur",
      },
      {
        stopAll: "/preferences/all?token=t",
        subscribe: "/preferences/subscribe?token=t",
        unsubscribe: "/preferences/unsubscribe?token=t",
      }
    );

    assert.isTrue(noListsHtml.includes("رازداری کا نوٹس"));
    assert.isTrue(noListsHtml.includes("شکایات افسر"));
  });
});
