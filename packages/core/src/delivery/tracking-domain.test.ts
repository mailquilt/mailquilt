import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";

import {
  cnameRecord,
  DnsZone,
  nsRecord,
  ScriptedDnsLive,
} from "../sending-domains/scripted-dns.ts";
import {
  checkTrackingDomainCname,
  planTrackingDomainCloudflareDns,
} from "./tracking-domain.ts";

describe(checkTrackingDomainCname, () => {
  it.effect(
    "marks verified when CNAME matches expected target regardless of case or trailing dot, and detects Cloudflare DNS host",
    () =>
      Effect.gen(function* verifyMatch() {
        const zone = yield* DnsZone;

        yield* zone.set("track.fernhill.example", [
          cnameRecord("Track.Mailquilt.App."),
        ]);
        yield* zone.set("fernhill.example", [
          nsRecord("ada.ns.cloudflare.com."),
        ]);

        const result = yield* checkTrackingDomainCname(
          "Track.Fernhill.Example.",
          "TRACK.MAILQUILT.APP."
        );

        assert.strictEqual(result.status, "verified");
        assert.isNull(result.problem);
        assert.strictEqual(result.cnameTarget, "track.mailquilt.app");
        assert.deepStrictEqual(result.foundTargets, ["track.mailquilt.app"]);
        assert.strictEqual(result.dnsHost, "cloudflare");
        assert.strictEqual(result.dnsZoneApex, "fernhill.example");
      }).pipe(Effect.provide(ScriptedDnsLive))
  );

  it.effect("reports missing when no CNAME record exists", () =>
    Effect.gen(function* verifyMissing() {
      const result = yield* checkTrackingDomainCname(
        "track.missing.example",
        "track.mailquilt.app"
      );

      assert.strictEqual(result.status, "unverified");
      assert.strictEqual(result.problem, "missing");
      assert.deepStrictEqual(result.foundTargets, []);
      assert.strictEqual(result.dnsHost, "unknown");
      assert.isNull(result.dnsZoneApex);
    }).pipe(Effect.provide(ScriptedDnsLive))
  );

  it.effect(
    "reports wrong-target with foundTargets when CNAME mismatches",
    () =>
      Effect.gen(function* verifyWrongTarget() {
        const zone = yield* DnsZone;

        yield* zone.set("track.fernhill.example", [
          cnameRecord("legacy.other-mailer.example."),
        ]);

        const result = yield* checkTrackingDomainCname(
          "track.fernhill.example",
          "track.mailquilt.app"
        );

        assert.strictEqual(result.status, "unverified");
        assert.strictEqual(result.problem, "wrong-target");
        assert.deepStrictEqual(result.foundTargets, [
          "legacy.other-mailer.example",
        ]);
      }).pipe(Effect.provide(ScriptedDnsLive))
  );

  it.effect(
    "fails with DnsLookupFailed when DNS resolution times out or errors",
    () =>
      Effect.gen(function* verifyTimeout() {
        const zone = yield* DnsZone;

        yield* zone.fail("track.timeout.example", "Timeout");

        const failure = yield* checkTrackingDomainCname(
          "track.timeout.example",
          "track.mailquilt.app"
        ).pipe(Effect.flip);

        assert.strictEqual(failure._tag, "DnsLookupFailed");
        assert.strictEqual(failure.name, "track.timeout.example");
      }).pipe(Effect.provide(ScriptedDnsLive))
  );
});

describe(planTrackingDomainCloudflareDns, () => {
  it("plans a create action when no records exist at the hostname", () => {
    const actions = planTrackingDomainCloudflareDns(
      "Track.Fernhill.Example.",
      "Track.Mailquilt.App.",
      []
    );

    assert.strictEqual(actions.length, 1);
    assert.strictEqual(actions[0]?.action, "create");
    assert.strictEqual(actions[0]?.type, "CNAME");
    assert.strictEqual(actions[0]?.name, "track.fernhill.example");
    assert.strictEqual(actions[0]?.content, "track.mailquilt.app");
    assert.isNull(actions[0]?.priority);
  });

  it("plans already-present when an identical CNAME already exists (case-insensitive, trailing dot)", () => {
    const actions = planTrackingDomainCloudflareDns(
      "track.fernhill.example",
      "track.mailquilt.app",
      [
        {
          content: "TRACK.MAILQUILT.APP.",
          id: "rec-1",
          name: "track.fernhill.example",
          type: "CNAME",
        },
      ]
    );

    assert.strictEqual(actions.length, 1);
    assert.strictEqual(actions[0]?.action, "already-present");
  });

  it("skips conflicting CNAME or A/AAAA records without overwriting", () => {
    const cnameConflict = planTrackingDomainCloudflareDns(
      "track.fernhill.example",
      "track.mailquilt.app",
      [
        {
          content: "legacy.other-mailer.example",
          id: "rec-1",
          name: "track.fernhill.example",
          type: "CNAME",
        },
      ]
    );

    assert.strictEqual(cnameConflict[0]?.action, "skip-existing-conflict");

    const aRecordConflict = planTrackingDomainCloudflareDns(
      "track.fernhill.example",
      "track.mailquilt.app",
      [
        {
          content: "203.0.113.10",
          id: "rec-2",
          name: "track.fernhill.example",
          type: "A",
        },
      ]
    );

    assert.strictEqual(aRecordConflict[0]?.action, "skip-existing-conflict");
  });
});
