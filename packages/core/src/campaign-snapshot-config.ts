import { Context } from "effect";

/**
 * Maximum recipients snapshotted inline in `startSending`, and the keyset
 * chunk size committed per `PrepareCampaignSnapshot` transaction for larger
 * Campaigns.
 */
export const CAMPAIGN_SNAPSHOT_CHUNK_SIZE = 20_000;

/** Optional override for the Campaign snapshot inline threshold and chunk size. */
export class CampaignSnapshotConfig extends Context.Service<
  CampaignSnapshotConfig,
  {
    readonly chunkSize: number;
  }
>()("@repo/core/CampaignSnapshotConfig") {}
