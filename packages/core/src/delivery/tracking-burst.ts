import {
  CLICK_BURST_MIN_DISTINCT_LINKS,
  CLICK_BURST_WINDOW_MS,
} from "@repo/domain";
import { DateTime } from "effect";

import type { ClickTrackingTarget, TrackingEventInput } from "./tracking.ts";

const DEFAULT_MAX_BURST_BUCKETS = 50_000;
const MAX_ENTRIES_PER_BUCKET = 32;
const EMPTY_BURST_ENTRIES: readonly ClickBurstEntry[] = [];

/** One click arrival tracked in the short burst-evaluation window. */
export interface ClickBurstEntry {
  readonly canary: boolean;
  readonly linkIndex: number | undefined;
  readonly receivedAtMs: number;
  readonly url: string;
}

interface ClickBurstSummary {
  readonly canaryCorrelated: boolean;
  readonly recentDistinctLinkCount: number;
  readonly sequentialDomOrder: boolean;
}

/** Stable bucket key grouping clicks for one `(organization, message, contact)` delivery. */
export const clickBurstBucketKey = (target: ClickTrackingTarget) =>
  "campaignId" in target
    ? `${target.organizationId}:c:${target.campaignId}:${target.contactId}`
    : `${target.organizationId}:a:${target.automationRunId}:${target.automationStepId}:${target.contactId}`;

const hasSequentialDomRun = (entries: readonly ClickBurstEntry[]) => {
  const seenUrls = new Set<string>();
  const orderedIndices: number[] = [];

  for (const entry of entries) {
    if (entry.canary || entry.linkIndex === undefined) {
      continue;
    }

    if (seenUrls.has(entry.url)) {
      continue;
    }

    seenUrls.add(entry.url);
    orderedIndices.push(entry.linkIndex);
  }

  if (orderedIndices.length < CLICK_BURST_MIN_DISTINCT_LINKS) {
    return false;
  }

  let runLength = 1;

  for (let index = 1; index < orderedIndices.length; index += 1) {
    const prev = orderedIndices[index - 1];
    const curr = orderedIndices[index];

    if (prev !== undefined && curr !== undefined && curr > prev) {
      runLength += 1;

      if (runLength >= CLICK_BURST_MIN_DISTINCT_LINKS) {
        return true;
      }
    } else {
      runLength = 1;
    }
  }

  return false;
};

/** Summarizes burst and canary correlation metrics for one click against a bucket snapshot. */
export const summarizeClickBurst = (
  entries: readonly ClickBurstEntry[],
  referenceMs: number,
  currentIsCanary: boolean
) => {
  const windowEntries = entries.filter(
    (entry) =>
      Math.abs(referenceMs - entry.receivedAtMs) <= CLICK_BURST_WINDOW_MS
  );

  const distinctUrls = new Set<string>();
  let canaryHitInWindow = false;

  for (const entry of windowEntries) {
    if (entry.canary) {
      canaryHitInWindow = true;
    } else {
      distinctUrls.add(entry.url);
    }
  }

  const recentDistinctLinkCount = Math.max(1, distinctUrls.size);

  return {
    canaryCorrelated: !currentIsCanary && canaryHitInWindow,
    recentDistinctLinkCount,
    sequentialDomOrder:
      recentDistinctLinkCount >= CLICK_BURST_MIN_DISTINCT_LINKS &&
      hasSequentialDomRun(windowEntries),
  } satisfies ClickBurstSummary;
};

/**
 * Bounded in-memory LRU sliding-window tracker that evaluates rapid multi-link
 * scanner bursts and canary correlation per `(organization, message, contact)`
 * without issuing synchronous SQL queries on `GET /t/c`.
 */
export const makeClickBurstTracker = (options?: {
  readonly maxBuckets?: number;
}) => {
  const maxBuckets = Math.max(
    1,
    options?.maxBuckets ?? DEFAULT_MAX_BURST_BUCKETS
  );

  const buckets = new Map<string, ClickBurstEntry[]>();

  const commitBucketSnapshot = (
    key: string,
    snapshot: readonly ClickBurstEntry[]
  ) => {
    if (snapshot.length === 0) {
      return EMPTY_BURST_ENTRIES;
    }

    let maxReceivedAtMs = snapshot[0]?.receivedAtMs ?? 0;

    for (const item of snapshot) {
      if (item.receivedAtMs > maxReceivedAtMs) {
        maxReceivedAtMs = item.receivedAtMs;
      }
    }

    const cutoffMs = maxReceivedAtMs - CLICK_BURST_WINDOW_MS;
    const kept: ClickBurstEntry[] = [];

    for (const item of snapshot) {
      if (item.receivedAtMs >= cutoffMs) {
        kept.push(item);
      }
    }

    if (buckets.has(key)) {
      buckets.delete(key);
    } else if (buckets.size >= maxBuckets) {
      const oldestKey = buckets.keys().next().value;

      if (oldestKey !== undefined) {
        buckets.delete(oldestKey);
      }
    }

    if (kept.length > MAX_ENTRIES_PER_BUCKET) {
      kept.splice(0, kept.length - MAX_ENTRIES_PER_BUCKET);
    }

    buckets.set(key, kept);

    return kept;
  };

  const pruneAndAppend = (key: string, entry: ClickBurstEntry) => {
    const existing = buckets.get(key);
    const snapshot = existing === undefined ? [entry] : [...existing, entry];

    return commitBucketSnapshot(key, snapshot);
  };

  const record = (target: ClickTrackingTarget, receivedAt: DateTime.Utc) => {
    const receivedAtMs = DateTime.toEpochMillis(receivedAt);
    const key = clickBurstBucketKey(target);

    const entries = pruneAndAppend(key, {
      canary: target.canary === true,
      linkIndex: target.linkIndex,
      receivedAtMs,
      url: target.url,
    });

    return summarizeClickBurst(entries, receivedAtMs, target.canary === true);
  };

  const getBucketEntries = (key: string) =>
    buckets.get(key) ?? EMPTY_BURST_ENTRIES;

  const prepareBatch = (events: readonly TrackingEventInput[]) => {
    const batchSnapshots = new Map<string, ClickBurstEntry[]>();

    for (const event of events) {
      if (event.kind !== "click") {
        continue;
      }

      const key = clickBurstBucketKey(event.target);
      let snapshot = batchSnapshots.get(key);

      if (snapshot === undefined) {
        const existing = buckets.get(key);

        snapshot = existing === undefined ? [] : [...existing];
        batchSnapshots.set(key, snapshot);
      }

      snapshot.push({
        canary: event.target.canary === true,
        linkIndex: event.target.linkIndex,
        receivedAtMs: DateTime.toEpochMillis(event.receivedAt),
        url: event.target.url,
      });
    }

    const annotated = events.map((event) => {
      if (event.kind !== "click") {
        return event;
      }

      const key = clickBurstBucketKey(event.target);
      const entries = batchSnapshots.get(key) ?? buckets.get(key) ?? [];

      const summary = summarizeClickBurst(
        entries,
        DateTime.toEpochMillis(event.receivedAt),
        event.target.canary === true
      );

      return {
        ...event,
        canaryCorrelated:
          event.canaryCorrelated === true || summary.canaryCorrelated,
        recentDistinctLinkCount: Math.max(
          event.recentDistinctLinkCount ?? 1,
          summary.recentDistinctLinkCount
        ),
        sequentialDomOrder:
          event.sequentialDomOrder === true || summary.sequentialDomOrder,
      } satisfies TrackingEventInput;
    });

    const commit = () => {
      for (const [key, snapshot] of batchSnapshots) {
        commitBucketSnapshot(key, snapshot);
      }
    };

    return { annotated, commit };
  };

  const annotateBatch = (events: readonly TrackingEventInput[]) => {
    const { annotated, commit } = prepareBatch(events);

    commit();

    return annotated;
  };

  return { annotateBatch, getBucketEntries, prepareBatch, record };
};
