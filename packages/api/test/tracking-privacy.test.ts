import { assert, layer } from "@effect/vitest";
import { Effect } from "effect";

import {
  clientWithCookie,
  inviteAndJoin,
  signedInAccount,
} from "./accounts.ts";
import { TestApp } from "./harness.ts";

layer(TestApp, { timeout: 60_000 })("tracking privacy (Postgres)", (test) => {
  test.effect(
    "updates org tracking privacy profile, audits contact overrides in GDPR export, and filters segments effectively",
    () =>
      Effect.gen(function* testTrackingPrivacyFlow() {
        const ownerAccount = yield* signedInAccount;
        const ownerClient = yield* clientWithCookie(ownerAccount.cookie);

        const org = yield* ownerClient.organizations.create({
          payload: { name: "Quebec Editions" },
        });

        assert.strictEqual(org.trackingPrivacyProfile, "standard");

        const memberUser = yield* inviteAndJoin(ownerClient, org.id, "member");
        const memberClient = yield* clientWithCookie(memberUser.cookie);

        const memberFailure = yield* memberClient.organizations
          .updateTrackingPrivacyProfile({
            params: { organizationId: org.id },
            payload: { trackingPrivacyProfile: "strict_default_off" },
          })
          .pipe(Effect.flip);

        assert.strictEqual(memberFailure._tag, "InsufficientRole");

        const updatedOrg =
          yield* ownerClient.organizations.updateTrackingPrivacyProfile({
            params: { organizationId: org.id },
            payload: { trackingPrivacyProfile: "strict_default_off" },
          });

        assert.strictEqual(
          updatedOrg.trackingPrivacyProfile,
          "strict_default_off"
        );

        const inheritedContact = yield* ownerClient.contacts.create({
          params: { organizationId: org.id },
          payload: { email: "inherit@example.ca" },
        });

        const optedInContact = yield* ownerClient.contacts.create({
          params: { organizationId: org.id },
          payload: {
            clickProfilingAllowed: true,
            email: "optin@example.ca",
            openPixelAllowed: true,
          },
        });

        assert.isNull(inheritedContact.openPixelAllowed);
        assert.isNull(inheritedContact.clickProfilingAllowed);
        assert.isTrue(optedInContact.openPixelAllowed);
        assert.isTrue(optedInContact.clickProfilingAllowed);

        const gdprExport = yield* ownerClient.contacts.exportContact({
          params: {
            contactId: optedInContact.id,
            organizationId: org.id,
          },
        });

        const trackingEvent = gdprExport.body.consentEvents.find(
          (event) => event.action === "tracking_consent_updated"
        );

        assert.isDefined(trackingEvent);
        assert.isNotNull(trackingEvent.metadata);
        assert.isTrue("openPixelAllowed" in trackingEvent.metadata);

        if ("openPixelAllowed" in trackingEvent.metadata) {
          assert.strictEqual(trackingEvent.metadata.openPixelAllowed, true);
          assert.strictEqual(
            trackingEvent.metadata.clickProfilingAllowed,
            true
          );
        }

        const allowedSegment = yield* ownerClient.segments.preview({
          params: { organizationId: org.id },
          payload: {
            definition: {
              match: "all",
              rules: [
                {
                  kind: "open_pixel_allowed",
                  operator: "eq",
                  value: true,
                },
              ],
            },
          },
          query: {},
        });

        assert.strictEqual(allowedSegment.total, 1);
        assert.strictEqual(
          allowedSegment.contacts[0]?.email,
          "optin@example.ca"
        );

        const defaultOffSegment = yield* ownerClient.segments.preview({
          params: { organizationId: org.id },
          payload: {
            definition: {
              match: "all",
              rules: [
                {
                  kind: "click_profiling_allowed",
                  operator: "eq",
                  value: false,
                },
              ],
            },
          },
          query: {},
        });

        assert.strictEqual(defaultOffSegment.total, 1);
        assert.strictEqual(
          defaultOffSegment.contacts[0]?.email,
          "inherit@example.ca"
        );
      })
  );
});
