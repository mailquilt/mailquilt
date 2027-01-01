import {
  CAMPAIGN_SNAPSHOT_CHUNK_SIZE,
  Campaigns,
  CampaignSnapshotConfig,
  CredentialCipher,
} from "@repo/core";
import { Effect, Layer, Option } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import { makeCampaignCrudMethods } from "./campaigns/crud-methods.ts";
import { makeCampaignDispatchMethods } from "./campaigns/dispatch-methods.ts";
import { makeCampaignRetentionMethods } from "./campaigns/retention.ts";
import {
  makeCampaignLookups,
  requirePositiveInteger,
} from "./campaigns/shared.ts";
import { makeCampaignSnapshotMethods } from "./campaigns/snapshot.ts";

const makeCampaignsLive = (config?: { readonly snapshotChunkSize?: number }) =>
  Layer.effect(
    Campaigns,
    Effect.gen(function* campaignsRepository() {
      const db = yield* Database;
      const cipher = yield* CredentialCipher;
      const random = yield* SecureRandom.SecureRandom;

      const resolveSnapshotChunkSize = Effect.gen(function* resolveChunkSize() {
        const fromService = yield* Effect.serviceOption(CampaignSnapshotConfig);

        const resolved =
          config?.snapshotChunkSize ??
          (Option.isSome(fromService)
            ? fromService.value.chunkSize
            : CAMPAIGN_SNAPSHOT_CHUNK_SIZE);

        yield* requirePositiveInteger(resolved, "campaign snapshot chunkSize");

        return resolved;
      });

      const lookups = makeCampaignLookups(db);

      return {
        ...makeCampaignCrudMethods({ cipher, db, lookups, random }),
        ...makeCampaignDispatchMethods({ cipher, db, lookups, random }),
        ...makeCampaignSnapshotMethods({
          db,
          lookups,
          resolveSnapshotChunkSize,
        }),
        ...makeCampaignRetentionMethods(db),
      };
    })
  );

/**
 * An Organization's Campaigns in Postgres, with the Contacts each one goes
 * to and its delivery events. Every query is scoped to the
 * `CurrentOrganization`. A failed query is a defect.
 */
export const CampaignsLive = makeCampaignsLive();
