import { Buffer } from "node:buffer";

import { LiveContactImporter, OutboundGuard } from "@repo/core";
import type { LiveContactPullPayload } from "@repo/core";
import type {
  LiveImportListsRequest,
  LiveImportPullRequest,
} from "@repo/domain";
import {
  InvalidCsvFile,
  LiveImportFailed,
  LiveImportSource,
  MAX_CSV_IMPORT_BYTES,
  MAX_CSV_IMPORT_CELL_LENGTH,
  MAX_CSV_IMPORT_COLUMNS,
  MAX_CSV_IMPORT_ROWS,
  normalizeLiveImportSourceName,
  parseKitApiKey,
  parseListmonkBaseUrl,
  parseMailchimpApiKey,
} from "@repo/domain";
import { Effect, Layer, Option, Predicate, Redacted, Schema } from "effect";
import { HttpClient } from "effect/http";

import {
  buildLiveImportFilename,
  fetchOfficialApiText,
  fetchPinnedHttpsText,
  formatQuotedTags,
  LIVE_IMPORT_PULL_TIMEOUT,
  MAX_LIVE_IMPORT_LIST_PAGES,
  MAX_LIVE_IMPORT_PAGES,
  nodePinnedHttpsRequest,
  serializeLiveImportCsv,
} from "./live-import-http.ts";
import type { PinnedHttpsRequest } from "./live-import-http.ts";

const KIT_API_HOST = "api.kit.com";
const MAILCHIMP_LIST_PAGE_SIZE = 100;
const MAILCHIMP_MEMBER_PAGE_SIZE = 1000;
const KIT_LIST_PAGE_SIZE = 100;
const KIT_SUBSCRIBER_PAGE_SIZE = 1000;
const LISTMONK_LIST_PAGE_SIZE = 100;
const LISTMONK_SUBSCRIBER_PAGE_SIZE = 500;

const RemoteScalarSchema = Schema.Union([
  Schema.String,
  Schema.Number,
  Schema.Boolean,
  Schema.Null,
]);

const RemoteFieldValueSchema = Schema.Union([
  RemoteScalarSchema,
  Schema.Record(Schema.String, RemoteScalarSchema),
  Schema.Array(RemoteScalarSchema),
]);

type RemoteFieldValue = typeof RemoteFieldValueSchema.Type;

const RemoteFieldMapSchema = Schema.Record(
  Schema.String,
  RemoteFieldValueSchema
);

type RemoteFieldMap = typeof RemoteFieldMapSchema.Type;

const MailchimpListsResponseSchema = Schema.Struct({
  lists: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      name: Schema.String,
      stats: Schema.optionalKey(
        Schema.Struct({
          cleaned_count: Schema.optionalKey(Schema.Number),
          member_count: Schema.optionalKey(Schema.Number),
          unsubscribe_count: Schema.optionalKey(Schema.Number),
        })
      ),
    })
  ),
  total_items: Schema.optionalKey(Schema.Number),
});

const MailchimpMembersResponseSchema = Schema.Struct({
  members: Schema.Array(
    Schema.Struct({
      email_address: Schema.String,
      merge_fields: Schema.optionalKey(Schema.NullOr(RemoteFieldMapSchema)),
      status: Schema.String,
      tags: Schema.optionalKey(
        Schema.NullOr(
          Schema.Array(
            Schema.Struct({
              name: Schema.String,
            })
          )
        )
      ),
    })
  ),
  total_items: Schema.optionalKey(Schema.Number),
});

const KitPaginationSchema = Schema.optionalKey(
  Schema.Struct({
    end_cursor: Schema.optionalKey(Schema.NullOr(Schema.String)),
    has_next_page: Schema.optionalKey(Schema.Boolean),
  })
);

const KitFormsResponseSchema = Schema.Struct({
  forms: Schema.Array(
    Schema.Struct({
      id: Schema.Union([Schema.Number, Schema.String]),
      name: Schema.String,
    })
  ),
  pagination: KitPaginationSchema,
});

const KitTagsResponseSchema = Schema.Struct({
  pagination: KitPaginationSchema,
  tags: Schema.Array(
    Schema.Struct({
      id: Schema.Union([Schema.Number, Schema.String]),
      name: Schema.String,
    })
  ),
});

const KitTagItemSchema = Schema.Union([
  Schema.String,
  Schema.Struct({ name: Schema.String }),
]);

const KitSubscribersResponseSchema = Schema.Struct({
  pagination: KitPaginationSchema,
  subscribers: Schema.Array(
    Schema.Struct({
      email_address: Schema.String,
      fields: Schema.optionalKey(Schema.NullOr(RemoteFieldMapSchema)),
      first_name: Schema.optionalKey(Schema.NullOr(Schema.String)),
      state: Schema.optionalKey(Schema.NullOr(Schema.String)),
      tags: Schema.optionalKey(Schema.NullOr(Schema.Array(KitTagItemSchema))),
    })
  ),
});

const ListmonkListsResponseSchema = Schema.Struct({
  data: Schema.Struct({
    results: Schema.Array(
      Schema.Struct({
        id: Schema.Union([Schema.Number, Schema.String]),
        name: Schema.String,
        subscriber_count: Schema.optionalKey(Schema.NullOr(Schema.Number)),
      })
    ),
    total: Schema.optionalKey(Schema.Number),
  }),
});

const ListmonkSubscribersResponseSchema = Schema.Struct({
  data: Schema.Struct({
    results: Schema.Array(
      Schema.Struct({
        attribs: Schema.optionalKey(Schema.NullOr(RemoteFieldMapSchema)),
        email: Schema.String,
        lists: Schema.optionalKey(
          Schema.NullOr(
            Schema.Array(
              Schema.Struct({
                id: Schema.Union([Schema.Number, Schema.String]),
                subscription_status: Schema.optionalKey(
                  Schema.NullOr(Schema.String)
                ),
              })
            )
          )
        ),
        name: Schema.optionalKey(Schema.NullOr(Schema.String)),
        status: Schema.optionalKey(Schema.NullOr(Schema.String)),
      })
    ),
    total: Schema.optionalKey(Schema.Number),
  }),
});

const decodeMailchimpLists = Schema.decodeUnknownOption(
  Schema.fromJsonString(MailchimpListsResponseSchema)
);

const decodeMailchimpMembers = Schema.decodeUnknownOption(
  Schema.fromJsonString(MailchimpMembersResponseSchema)
);

const decodeKitForms = Schema.decodeUnknownOption(
  Schema.fromJsonString(KitFormsResponseSchema)
);

const decodeKitTags = Schema.decodeUnknownOption(
  Schema.fromJsonString(KitTagsResponseSchema)
);

const decodeKitSubscribers = Schema.decodeUnknownOption(
  Schema.fromJsonString(KitSubscribersResponseSchema)
);

const decodeListmonkLists = Schema.decodeUnknownOption(
  Schema.fromJsonString(ListmonkListsResponseSchema)
);

const decodeListmonkSubscribers = Schema.decodeUnknownOption(
  Schema.fromJsonString(ListmonkSubscribersResponseSchema)
);

const basicAuthHeader = (username: string, password: string) =>
  `Basic ${Buffer.from(`${username}:${password}`, "utf-8").toString("base64")}`;

const nonNegativeIntOrNull = (value: number | null | undefined) =>
  value !== undefined && value !== null && Number.isFinite(value) && value >= 0
    ? Math.trunc(value)
    : null;

const stringifyScalarOrAddress = (value: RemoteFieldValue | undefined) => {
  if (value === null || value === undefined) {
    return "";
  }

  if (Predicate.isString(value)) {
    return value.trim();
  }

  if (Predicate.isNumber(value) || Predicate.isBoolean(value)) {
    return String(value);
  }

  if (!Array.isArray(value)) {
    const parts: string[] = [];

    for (const part of Object.values(value)) {
      if (Predicate.isString(part) && part.trim() !== "") {
        parts.push(part.trim());
      } else if (Predicate.isNumber(part)) {
        parts.push(String(part));
      }
    }

    return parts.join(", ");
  }

  return "";
};

const FORBIDDEN_REMOTE_FIELD_KEYS = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

const collectRemoteFields = (
  rawFields: RemoteFieldMap | null | undefined,
  reservedLower: ReadonlySet<string>,
  orderedKeys: string[],
  seenKeys: Set<string>,
  maxKeys: number
) => {
  const mapped = new Map<string, string>();
  let addedBytes = 0;

  if (rawFields === null || rawFields === undefined) {
    return { addedBytes, mapped };
  }

  for (const [rawKey, rawValue] of Object.entries(rawFields)) {
    const key = rawKey.trim();
    const lower = key.toLowerCase();

    if (
      key === "" ||
      FORBIDDEN_REMOTE_FIELD_KEYS.has(key) ||
      reservedLower.has(lower)
    ) {
      continue;
    }

    if (!seenKeys.has(key) && orderedKeys.length < maxKeys) {
      seenKeys.add(key);
      orderedKeys.push(key);
    }

    if (seenKeys.has(key)) {
      const formatted = stringifyScalarOrAddress(rawValue);

      if (formatted !== "") {
        mapped.set(key, formatted);
        addedBytes += formatted.length + 1;
      }
    }
  }

  return { addedBytes, mapped };
};

const normalizeMailchimpApiStatus = (raw: string) => {
  const status = raw.trim().toLowerCase();

  if (status === "subscribed") {
    return "subscribed";
  }

  if (status === "unsubscribed") {
    return "unsubscribed";
  }

  if (status === "cleaned") {
    return "cleaned";
  }

  return "non-subscribed";
};

const normalizeKitApiState = (raw: string | null | undefined) => {
  const state = (raw ?? "").trim().toLowerCase();

  if (state === "active" || state === "subscribed") {
    return "active";
  }

  if (
    state === "cancelled" ||
    state === "canceled" ||
    state === "unsubscribed"
  ) {
    return "unsubscribed";
  }

  if (
    state === "bounced" ||
    state === "hard_bounced" ||
    state === "hard-bounce"
  ) {
    return "bounced";
  }

  if (state === "complained" || state === "complaint" || state === "spam") {
    return "complained";
  }

  return "non-subscribed";
};

const resolveListmonkSubscriberStatus = (
  globalStatus: string | null | undefined,
  lists:
    | readonly {
        readonly id: number | string;
        readonly subscription_status?: string | null | undefined;
      }[]
    | null
    | undefined,
  sourceId: string
) => {
  const normalizedGlobal = (globalStatus ?? "").trim().toLowerCase();

  if (normalizedGlobal !== "enabled") {
    if (
      normalizedGlobal === "blocklisted" ||
      normalizedGlobal === "blocked" ||
      normalizedGlobal === "blacklisted"
    ) {
      return "blocklisted";
    }

    if (
      normalizedGlobal === "disabled" ||
      normalizedGlobal === "unsubscribed"
    ) {
      return "disabled";
    }

    return "non-subscribed";
  }

  if (sourceId !== "all") {
    const matched = lists?.find((entry) => String(entry.id) === sourceId);
    const subStatus = matched?.subscription_status?.trim().toLowerCase();

    if (subStatus === "unsubscribed") {
      return "unsubscribed";
    }

    if (subStatus === "confirmed") {
      return "enabled";
    }

    return "non-subscribed";
  }

  if (lists === null || lists === undefined || lists.length === 0) {
    return "non-subscribed";
  }

  const hasConfirmed = lists.some(
    (entry) => entry.subscription_status?.trim().toLowerCase() === "confirmed"
  );

  if (!hasConfirmed) {
    const hasUnsubscribed = lists.some(
      (entry) =>
        entry.subscription_status?.trim().toLowerCase() === "unsubscribed"
    );

    return hasUnsubscribed ? "unsubscribed" : "non-subscribed";
  }

  return "enabled";
};

const serializeListmonkAttribsCell = (
  attribs: RemoteFieldMap | null | undefined
) => {
  if (attribs === null || attribs === undefined) {
    return "";
  }

  const entries = Object.entries(attribs).filter(
    ([key, value]) =>
      !FORBIDDEN_REMOTE_FIELD_KEYS.has(key) &&
      value !== null &&
      value !== undefined
  );

  if (entries.length === 0) {
    return "";
  }

  const full = JSON.stringify(Object.fromEntries(entries));

  if (full.length <= MAX_CSV_IMPORT_CELL_LENGTH) {
    return full;
  }

  const kept: Record<string, RemoteFieldValue> = {};

  for (const [key, value] of entries) {
    const candidate = JSON.stringify({ ...kept, [key]: value });

    if (candidate.length <= MAX_CSV_IMPORT_CELL_LENGTH) {
      kept[key] = value;
    }
  }

  return Object.keys(kept).length === 0 ? "" : JSON.stringify(kept);
};

const checkPullRowAndByteCap = (rowCount: number, estimatedBytes: number) => {
  if (rowCount > MAX_CSV_IMPORT_ROWS) {
    return Effect.fail(
      new InvalidCsvFile({
        detail: `Import exceeds the maximum of ${MAX_CSV_IMPORT_ROWS} rows. Narrow your source list or export a CSV file.`,
      })
    );
  }

  if (estimatedBytes > MAX_CSV_IMPORT_BYTES) {
    return Effect.fail(
      new InvalidCsvFile({
        detail:
          "Pulled contacts exceed the 10 MB import size limit. Narrow your source list or split the import.",
      })
    );
  }

  return Effect.void;
};

const nextKitCursorOf = (
  pagination:
    | {
        readonly end_cursor?: string | null | undefined;
        readonly has_next_page?: boolean | undefined;
      }
    | undefined,
  seenCursors: Set<string>
) => {
  if (pagination?.has_next_page !== true) {
    return { kind: "end" as const };
  }

  const nextCursor = pagination.end_cursor?.trim() ?? "";

  if (nextCursor === "") {
    return { kind: "missing" as const };
  }

  if (seenCursors.has(nextCursor)) {
    return { kind: "repeated" as const };
  }

  seenCursors.add(nextCursor);

  return { cursor: nextCursor, kind: "next" as const };
};

const listMailchimpSources = (
  http: HttpClient.HttpClient,
  guard: OutboundGuard["Service"],
  rawApiKey: Redacted.Redacted<string>
) =>
  Effect.gen(function* discoverMailchimpAudiences() {
    const parsedKey = parseMailchimpApiKey(Redacted.value(rawApiKey));

    if (parsedKey === null) {
      return yield* new LiveImportFailed({
        detail:
          "Enter a valid Mailchimp API key ending in its datacenter suffix (for example -us14).",
        reason: "auth",
      });
    }

    const headers = {
      authorization: basicAuthHeader("anystring", parsedKey.apiKey),
    };

    const sources: LiveImportSource[] = [];
    let offset = 0;

    for (let page = 0; page < MAX_LIVE_IMPORT_LIST_PAGES; page += 1) {
      const url = `https://${parsedKey.host}/3.0/lists?count=${MAILCHIMP_LIST_PAGE_SIZE}&offset=${offset}&fields=lists.id,lists.name,lists.stats.member_count,lists.stats.unsubscribe_count,lists.stats.cleaned_count,total_items`;

      const text = yield* fetchOfficialApiText(http, guard, {
        headers,
        host: parsedKey.host,
        url,
        vendorLabel: "Mailchimp",
      });

      const decoded = decodeMailchimpLists(text);

      if (Option.isNone(decoded)) {
        return yield* new LiveImportFailed({
          detail: "Mailchimp returned an unexpected audiences response.",
          reason: "failed",
        });
      }

      const { lists, total_items } = decoded.value;

      for (const list of lists) {
        const subscribed = list.stats?.member_count ?? 0;
        const unsubscribed = list.stats?.unsubscribe_count ?? 0;
        const cleaned = list.stats?.cleaned_count ?? 0;

        const totalMembers =
          list.stats === undefined
            ? null
            : nonNegativeIntOrNull(subscribed + unsubscribed + cleaned);

        sources.push(
          new LiveImportSource({
            id: list.id,
            kind: "audience",
            memberCount: totalMembers,
            name: normalizeLiveImportSourceName(list.name),
          })
        );
      }

      offset += lists.length;

      if (
        lists.length === 0 ||
        lists.length < MAILCHIMP_LIST_PAGE_SIZE ||
        (total_items !== undefined && offset >= total_items)
      ) {
        break;
      }
    }

    return sources;
  });

const pullMailchimpContacts = (
  http: HttpClient.HttpClient,
  guard: OutboundGuard["Service"],
  input: Extract<LiveImportPullRequest, { readonly platform: "mailchimp" }>
) =>
  Effect.gen(function* fetchMailchimpAudience() {
    const parsedKey = parseMailchimpApiKey(Redacted.value(input.apiKey));

    if (parsedKey === null) {
      return yield* new LiveImportFailed({
        detail:
          "Enter a valid Mailchimp API key ending in its datacenter suffix (for example -us14).",
        reason: "auth",
      });
    }

    const headers = {
      authorization: basicAuthHeader("anystring", parsedKey.apiKey),
    };

    const reservedLower = new Set([
      "email address",
      "email",
      "status",
      "tag",
      "tags",
    ]);

    const mergeFieldKeys: string[] = [];
    const seenMergeFieldKeys = new Set<string>();
    const maxMergeFields = MAX_CSV_IMPORT_COLUMNS - 3;

    const extractedRows: {
      readonly email: string;
      readonly mergeFields: ReadonlyMap<string, string>;
      readonly status: string;
      readonly tags: string;
    }[] = [];

    let hasAnyTags = false;
    let offset = 0;
    let estimatedBytes = 0;
    let reachedEnd = false;

    for (let page = 0; page < MAX_LIVE_IMPORT_PAGES; page += 1) {
      const url = `https://${parsedKey.host}/3.0/lists/${encodeURIComponent(input.sourceId)}/members?count=${MAILCHIMP_MEMBER_PAGE_SIZE}&offset=${offset}&fields=members.email_address,members.status,members.merge_fields,members.tags,total_items`;

      const text = yield* fetchOfficialApiText(http, guard, {
        headers,
        host: parsedKey.host,
        url,
        vendorLabel: "Mailchimp",
      });

      const decoded = decodeMailchimpMembers(text);

      if (Option.isNone(decoded)) {
        return yield* new LiveImportFailed({
          detail: "Mailchimp returned an unexpected members response.",
          reason: "failed",
        });
      }

      const { members, total_items } = decoded.value;

      for (const member of members) {
        const email = member.email_address.trim();
        const status = normalizeMailchimpApiStatus(member.status);

        const tags = formatQuotedTags(
          (member.tags ?? []).map((tag) => tag.name)
        );

        if (tags !== "") {
          hasAnyTags = true;
        }

        const { addedBytes, mapped } = collectRemoteFields(
          member.merge_fields,
          reservedLower,
          mergeFieldKeys,
          seenMergeFieldKeys,
          maxMergeFields
        );

        estimatedBytes +=
          email.length + status.length + tags.length + addedBytes + 4;

        extractedRows.push({
          email,
          mergeFields: mapped,
          status,
          tags,
        });

        yield* checkPullRowAndByteCap(extractedRows.length, estimatedBytes);
      }

      offset += members.length;

      if (
        members.length === 0 ||
        members.length < MAILCHIMP_MEMBER_PAGE_SIZE ||
        (total_items !== undefined && offset >= total_items)
      ) {
        reachedEnd = true;
        break;
      }
    }

    if (!reachedEnd) {
      return yield* new InvalidCsvFile({
        detail:
          "This Mailchimp audience has more pages than Mailquilt can pull in one live import. Narrow your source list or upload a CSV export instead.",
      });
    }

    const csvHeaders = [
      "Email Address",
      "status",
      ...mergeFieldKeys,
      ...(hasAnyTags ? ["TAGS"] : []),
    ];

    const csvRows = extractedRows.map((row) => [
      row.email,
      row.status,
      ...mergeFieldKeys.map((key) => row.mergeFields.get(key) ?? ""),
      ...(hasAnyTags ? [row.tags] : []),
    ]);

    const csvBytes = yield* serializeLiveImportCsv(csvHeaders, csvRows);

    return {
      csvBytes,
      filename: buildLiveImportFilename(
        "mailchimp",
        input.sourceName,
        input.sourceId
      ),
    } satisfies LiveContactPullPayload;
  });

const listKitCollection = (
  http: HttpClient.HttpClient,
  guard: OutboundGuard["Service"],
  headers: Readonly<Record<string, string>>,
  kind: "form" | "tag"
) =>
  Effect.gen(function* fetchKitCollection() {
    const sources: LiveImportSource[] = [];
    const seenCursors = new Set<string>();
    let after: string | null = null;
    const endpoint = kind === "form" ? "/v4/forms" : "/v4/tags";

    for (let page = 0; page < MAX_LIVE_IMPORT_LIST_PAGES; page += 1) {
      const query =
        after === null
          ? `per_page=${KIT_LIST_PAGE_SIZE}`
          : `per_page=${KIT_LIST_PAGE_SIZE}&after=${encodeURIComponent(after)}`;

      const text = yield* fetchOfficialApiText(http, guard, {
        headers,
        host: KIT_API_HOST,
        url: `https://${KIT_API_HOST}${endpoint}?${query}`,
        vendorLabel: "Kit",
      });

      const parsed =
        kind === "form"
          ? Option.map(decodeKitForms(text), (body) => ({
              items: body.forms,
              pagination: body.pagination,
            }))
          : Option.map(decodeKitTags(text), (body) => ({
              items: body.tags,
              pagination: body.pagination,
            }));

      if (Option.isNone(parsed)) {
        return yield* new LiveImportFailed({
          detail: `Kit returned an unexpected ${kind}s response.`,
          reason: "failed",
        });
      }

      for (const item of parsed.value.items) {
        sources.push(
          new LiveImportSource({
            id: `${kind}:${String(item.id)}`,
            kind,
            memberCount: null,
            name: normalizeLiveImportSourceName(item.name),
          })
        );
      }

      const next = nextKitCursorOf(parsed.value.pagination, seenCursors);

      if (next.kind === "missing") {
        return yield* new LiveImportFailed({
          detail: `Kit indicated more ${kind}s pages without providing an end_cursor.`,
          reason: "failed",
        });
      }

      if (next.kind === "repeated") {
        return yield* new LiveImportFailed({
          detail: `Kit returned the same ${kind}s pagination cursor twice.`,
          reason: "failed",
        });
      }

      if (next.kind === "end") {
        break;
      }

      after = next.cursor;
    }

    return sources;
  });

const listKitSources = (
  http: HttpClient.HttpClient,
  guard: OutboundGuard["Service"],
  rawApiKey: Redacted.Redacted<string>
) =>
  Effect.gen(function* discoverKitSources() {
    const apiKey = parseKitApiKey(Redacted.value(rawApiKey));

    if (apiKey === null) {
      return yield* new LiveImportFailed({
        detail: "Enter a valid Kit v4 API key.",
        reason: "auth",
      });
    }

    const headers = { "x-kit-api-key": apiKey };
    const forms = yield* listKitCollection(http, guard, headers, "form");
    const tags = yield* listKitCollection(http, guard, headers, "tag");

    return [
      new LiveImportSource({
        id: "all",
        kind: "all",
        memberCount: null,
        name: "All subscribers",
      }),
      ...forms,
      ...tags,
    ];
  });

const kitSubscribersPathFor = (sourceId: string) => {
  if (sourceId === "all") {
    return "/v4/subscribers";
  }

  if (sourceId.startsWith("form:")) {
    return `/v4/forms/${encodeURIComponent(sourceId.slice(5))}/subscribers`;
  }

  if (sourceId.startsWith("tag:")) {
    return `/v4/tags/${encodeURIComponent(sourceId.slice(4))}/subscribers`;
  }

  return null;
};

const resolveScopedKitTag = (
  sourceId: string,
  sourceName: string | undefined
) =>
  sourceId.startsWith("tag:") &&
  sourceName !== undefined &&
  sourceName.trim() !== ""
    ? sourceName.trim()
    : undefined;

const pullKitContacts = (
  http: HttpClient.HttpClient,
  guard: OutboundGuard["Service"],
  input: Extract<LiveImportPullRequest, { readonly platform: "kit" }>
) =>
  Effect.gen(function* fetchKitSubscribers() {
    const apiKey = parseKitApiKey(Redacted.value(input.apiKey));

    if (apiKey === null) {
      return yield* new LiveImportFailed({
        detail: "Enter a valid Kit v4 API key.",
        reason: "auth",
      });
    }

    const basePath = kitSubscribersPathFor(input.sourceId);

    if (basePath === null) {
      return yield* new LiveImportFailed({
        detail: "Choose All subscribers, a form, or a tag.",
        reason: "not-found",
      });
    }

    const headers = { "x-kit-api-key": apiKey };

    const reservedLower = new Set([
      "email",
      "first_name",
      "status",
      "tag",
      "tags",
    ]);

    const customFieldKeys: string[] = [];
    const seenFieldKeys = new Set<string>();
    const maxCustomFields = MAX_CSV_IMPORT_COLUMNS - 4;
    const scopedTagName = resolveScopedKitTag(input.sourceId, input.sourceName);

    const extractedRows: {
      readonly email: string;
      readonly fields: ReadonlyMap<string, string>;
      readonly firstName: string;
      readonly status: string;
      readonly tags: string;
    }[] = [];

    let hasAnyTags = scopedTagName !== undefined;
    const seenCursors = new Set<string>();
    let after: string | null = null;
    let estimatedBytes = 0;
    let reachedEnd = false;

    for (let page = 0; page < MAX_LIVE_IMPORT_PAGES; page += 1) {
      const cursorParam =
        after === null ? "" : `&after=${encodeURIComponent(after)}`;

      const url = `https://${KIT_API_HOST}${basePath}?status=all&per_page=${KIT_SUBSCRIBER_PAGE_SIZE}${cursorParam}`;

      const text = yield* fetchOfficialApiText(http, guard, {
        headers,
        host: KIT_API_HOST,
        url,
        vendorLabel: "Kit",
      });

      const decoded = decodeKitSubscribers(text);

      if (Option.isNone(decoded)) {
        return yield* new LiveImportFailed({
          detail: "Kit returned an unexpected subscribers response.",
          reason: "failed",
        });
      }

      const { pagination, subscribers } = decoded.value;

      for (const subscriber of subscribers) {
        const email = subscriber.email_address.trim();
        const firstName = (subscriber.first_name ?? "").trim();
        const status = normalizeKitApiState(subscriber.state);

        const tagNames = (subscriber.tags ?? []).map((item) =>
          Predicate.isString(item) ? item : item.name
        );

        if (scopedTagName !== undefined) {
          tagNames.push(scopedTagName);
        }

        const tags = formatQuotedTags(tagNames);

        if (tags !== "") {
          hasAnyTags = true;
        }

        const { addedBytes, mapped } = collectRemoteFields(
          subscriber.fields,
          reservedLower,
          customFieldKeys,
          seenFieldKeys,
          maxCustomFields
        );

        estimatedBytes +=
          email.length +
          firstName.length +
          status.length +
          tags.length +
          addedBytes +
          5;

        extractedRows.push({
          email,
          fields: mapped,
          firstName,
          status,
          tags,
        });

        yield* checkPullRowAndByteCap(extractedRows.length, estimatedBytes);
      }

      if (subscribers.length === 0) {
        reachedEnd = true;
        break;
      }

      const next = nextKitCursorOf(pagination, seenCursors);

      if (next.kind === "missing") {
        return yield* new InvalidCsvFile({
          detail:
            "Kit indicated more pages without providing a pagination cursor. Retry the import or upload a CSV export instead.",
        });
      }

      if (next.kind === "repeated") {
        return yield* new InvalidCsvFile({
          detail:
            "Kit returned the same pagination cursor twice. Retry the import or upload a CSV export instead.",
        });
      }

      if (next.kind === "end") {
        reachedEnd = true;
        break;
      }

      after = next.cursor;
    }

    if (!reachedEnd) {
      return yield* new InvalidCsvFile({
        detail:
          "This Kit source has more pages than Mailquilt can pull in one live import. Narrow your source list or upload a CSV export instead.",
      });
    }

    const csvHeaders = [
      "email",
      "first_name",
      "status",
      ...customFieldKeys,
      ...(hasAnyTags ? ["tags"] : []),
    ];

    const csvRows = extractedRows.map((row) => [
      row.email,
      row.firstName,
      row.status,
      ...customFieldKeys.map((key) => row.fields.get(key) ?? ""),
      ...(hasAnyTags ? [row.tags] : []),
    ]);

    const csvBytes = yield* serializeLiveImportCsv(csvHeaders, csvRows);

    return {
      csvBytes,
      filename: buildLiveImportFilename(
        "kit",
        input.sourceName,
        input.sourceId
      ),
    } satisfies LiveContactPullPayload;
  });

const listListmonkSources = (
  guard: OutboundGuard["Service"],
  pinnedHttps: PinnedHttpsRequest,
  input: Extract<LiveImportListsRequest, { readonly platform: "listmonk" }>
) =>
  Effect.gen(function* discoverListmonkLists() {
    const parsedUrl = parseListmonkBaseUrl(input.baseUrl);

    if (parsedUrl === null) {
      return yield* new LiveImportFailed({
        detail: "Enter a valid https:// listmonk URL.",
        reason: "blocked",
      });
    }

    const headers = {
      authorization: basicAuthHeader(
        input.username.trim(),
        Redacted.value(input.apiToken)
      ),
    };

    const sources: LiveImportSource[] = [
      new LiveImportSource({
        id: "all",
        kind: "all",
        memberCount: null,
        name: "All subscribers",
      }),
    ];

    let fetchedCount = 0;

    for (let page = 1; page <= MAX_LIVE_IMPORT_LIST_PAGES; page += 1) {
      const path = `${parsedUrl.pathPrefix}/api/lists?per_page=${LISTMONK_LIST_PAGE_SIZE}&page=${page}`;

      const text = yield* fetchPinnedHttpsText(guard, pinnedHttps, {
        headers,
        hostname: parsedUrl.hostname,
        path,
        port: parsedUrl.port,
        vendorLabel: "listmonk",
      });

      const decoded = decodeListmonkLists(text);

      if (Option.isNone(decoded)) {
        return yield* new LiveImportFailed({
          detail: "listmonk returned an unexpected lists response.",
          reason: "failed",
        });
      }

      const { results, total } = decoded.value.data;

      for (const list of results) {
        sources.push(
          new LiveImportSource({
            id: String(list.id),
            kind: "list",
            memberCount: nonNegativeIntOrNull(list.subscriber_count),
            name: normalizeLiveImportSourceName(list.name),
          })
        );
      }

      fetchedCount += results.length;

      if (
        results.length === 0 ||
        results.length < LISTMONK_LIST_PAGE_SIZE ||
        (total !== undefined && fetchedCount >= total)
      ) {
        break;
      }
    }

    return sources;
  });

const pullListmonkContacts = (
  guard: OutboundGuard["Service"],
  pinnedHttps: PinnedHttpsRequest,
  input: Extract<LiveImportPullRequest, { readonly platform: "listmonk" }>
) =>
  Effect.gen(function* fetchListmonkSubscribers() {
    const parsedUrl = parseListmonkBaseUrl(input.baseUrl);

    if (parsedUrl === null) {
      return yield* new LiveImportFailed({
        detail: "Enter a valid https:// listmonk URL.",
        reason: "blocked",
      });
    }

    const headers = {
      authorization: basicAuthHeader(
        input.username.trim(),
        Redacted.value(input.apiToken)
      ),
    };

    const listQuery =
      input.sourceId === "all"
        ? ""
        : `&list_id=${encodeURIComponent(input.sourceId)}`;

    const csvRows: (readonly string[])[] = [];
    let fetchedCount = 0;
    let estimatedBytes = 0;
    let reachedEnd = false;

    for (let page = 1; page <= MAX_LIVE_IMPORT_PAGES; page += 1) {
      const path = `${parsedUrl.pathPrefix}/api/subscribers?per_page=${LISTMONK_SUBSCRIBER_PAGE_SIZE}&page=${page}${listQuery}`;

      const text = yield* fetchPinnedHttpsText(guard, pinnedHttps, {
        headers,
        hostname: parsedUrl.hostname,
        path,
        port: parsedUrl.port,
        vendorLabel: "listmonk",
      });

      const decoded = decodeListmonkSubscribers(text);

      if (Option.isNone(decoded)) {
        return yield* new LiveImportFailed({
          detail: "listmonk returned an unexpected subscribers response.",
          reason: "failed",
        });
      }

      const { results, total } = decoded.value.data;

      for (const subscriber of results) {
        const email = subscriber.email.trim();
        const name = (subscriber.name ?? "").trim();

        const status = resolveListmonkSubscriberStatus(
          subscriber.status,
          subscriber.lists,
          input.sourceId
        );

        const attributes = serializeListmonkAttribsCell(subscriber.attribs);

        estimatedBytes +=
          email.length + name.length + status.length + attributes.length + 5;

        csvRows.push([email, name, status, attributes]);

        yield* checkPullRowAndByteCap(csvRows.length, estimatedBytes);
      }

      fetchedCount += results.length;

      if (
        results.length === 0 ||
        results.length < LISTMONK_SUBSCRIBER_PAGE_SIZE ||
        (total !== undefined && fetchedCount >= total)
      ) {
        reachedEnd = true;
        break;
      }
    }

    if (!reachedEnd) {
      return yield* new InvalidCsvFile({
        detail:
          "This listmonk source has more pages than Mailquilt can pull in one live import. Narrow your source list or upload a CSV export instead.",
      });
    }

    const csvBytes = yield* serializeLiveImportCsv(
      ["email", "name", "status", "attributes"],
      csvRows
    );

    return {
      csvBytes,
      filename: buildLiveImportFilename(
        "listmonk",
        input.sourceName,
        input.sourceId
      ),
    } satisfies LiveContactPullPayload;
  });

/**
 * Live-API contact importer adapter for Mailchimp (`*.api.mailchimp.com`),
 * Kit v4 (`api.kit.com`), and self-hosted listmonk (`https://` pinned directly
 * to the `OutboundGuard`-checked IP per ADR 0010). Credentials are accepted as
 * `Redacted`, used only for the current call, and never persisted or logged.
 */
export const liveContactImporterLayer = (options?: {
  readonly pinnedHttps?: PinnedHttpsRequest;
}) => {
  const pinnedHttps = options?.pinnedHttps ?? nodePinnedHttpsRequest;

  return Layer.effect(
    LiveContactImporter,
    Effect.gen(function* liveContactImporter() {
      const http = yield* HttpClient.HttpClient;
      const guard = yield* OutboundGuard;

      return {
        listSources: (input) => {
          if (input.platform === "mailchimp") {
            return listMailchimpSources(http, guard, input.apiKey);
          }

          if (input.platform === "kit") {
            return listKitSources(http, guard, input.apiKey);
          }

          return listListmonkSources(guard, pinnedHttps, input);
        },

        pullContacts: (input) => {
          const pullForPlatform = () => {
            if (input.platform === "mailchimp") {
              return pullMailchimpContacts(http, guard, input);
            }

            if (input.platform === "kit") {
              return pullKitContacts(http, guard, input);
            }

            return pullListmonkContacts(guard, pinnedHttps, input);
          };

          return pullForPlatform().pipe(
            Effect.timeout(LIVE_IMPORT_PULL_TIMEOUT),
            Effect.catchTag("TimeoutError", () =>
              Effect.fail(
                new LiveImportFailed({
                  detail:
                    "Pulling contacts took too long. Export a CSV file from the platform and upload it instead.",
                  reason: "unreachable",
                })
              )
            )
          );
        },
      };
    })
  );
};
