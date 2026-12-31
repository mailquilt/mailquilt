import path from "node:path";

import { getBooleanFlag, getStringFlag } from "../args.ts";
import { requireOrgAuth, resolveAuthConfig } from "../config.ts";
import { DEFAULT_TEMPLATES_DIR, EXIT_CODES } from "../constants.ts";
import { createApiClient } from "../http.ts";
import type {
  ApiFailure,
  CreateTemplatePayload,
  PublishTemplatePayload,
  UpdateTemplatePayload,
} from "../http.ts";
import type {
  CliIo,
  GlobalFlags,
  TemplateRecord,
  TemplateSummary,
  TemplateVariable,
} from "../types.ts";
import {
  assignTemplateDirNames,
  loadLocalTemplates,
  readLockfile,
  writeLockfile,
  writeTemplateToDir,
} from "./store.ts";
import type {
  LocalTemplate,
  LocalTemplateLocaleVariant,
  LockfileEntry,
} from "./store.ts";

const MAX_LIST_PAGES = 200;
const MAX_PULL_CONCURRENCY = 6;

type ApiClient = ReturnType<typeof createApiClient>;

interface PlannedPushItem {
  readonly action: "create" | "publish" | "unchanged" | "update";
  readonly dir: string;
  readonly expectedRevision: number | null;
  readonly id: string | null;
  readonly name: string;
  readonly willPublish: boolean;
}

interface PushStepOutcome {
  readonly action: string;
  readonly dir: string;
  readonly id: string;
  readonly name: string;
  readonly published: boolean;
  readonly publishedVersionNumber: number | null;
  readonly revision: number;
}

interface MutableTemplateLocaleVariantPayload {
  html?: string;
  locale: string;
  markdown?: string | null;
  mjml?: string | null;
  preheader?: string | null;
  subject?: string | null;
  text?: string | null;
}

interface MutableCreateTemplatePayload {
  defaultLocale: string;
  document: LocalTemplate["document"];
  format: LocalTemplate["metadata"]["format"];
  html?: string;
  localeVariants: readonly MutableTemplateLocaleVariantPayload[];
  markdown: string | null;
  mjml: string | null;
  name: string;
  requiredVariables: readonly TemplateVariable[];
  subject: string | null;
  text?: string | null;
}

interface MutableUpdateTemplatePayload extends MutableCreateTemplatePayload {
  expectedRevision?: number;
}

interface MutablePublishPayload {
  expectedRevision?: number;
  note?: string | null;
}

type SummaryFetchResult =
  | ApiFailure
  | {
      readonly ok: true;
      readonly summaries: readonly TemplateSummary[];
      readonly total: number;
    };

const fetchSummariesRecursive: (
  client: ApiClient,
  orgId: string,
  cursor: string | undefined,
  seenCursors: Set<string>,
  acc: TemplateSummary[],
  remainingPages: number
) => Promise<SummaryFetchResult> = async (
  client,
  orgId,
  cursor,
  seenCursors,
  acc,
  remainingPages
) => {
  const pageResult = await client.listTemplatesPage(orgId, cursor);

  if (!pageResult.ok) {
    return pageResult;
  }

  const { next: nextCursor, templates, total } = pageResult.data;

  for (const item of templates) {
    acc.push(item);
  }

  if (nextCursor === null) {
    return { ok: true as const, summaries: acc, total };
  }

  if (seenCursors.has(nextCursor)) {
    return {
      message: `Template listing aborted: repeated pagination cursor "${nextCursor}".`,
      ok: false as const,
      status: 0,
      tag: "PaginationError",
    } satisfies ApiFailure;
  }

  if (remainingPages <= 1) {
    return {
      message: `Template listing exceeded maximum page limit (${MAX_LIST_PAGES}) before reaching the end of results.`,
      ok: false as const,
      status: 0,
      tag: "PaginationLimitExceeded",
    } satisfies ApiFailure;
  }

  seenCursors.add(nextCursor);

  return await fetchSummariesRecursive(
    client,
    orgId,
    nextCursor,
    seenCursors,
    acc,
    remainingPages - 1
  );
};

const fetchAllTemplateSummaries = (client: ApiClient, orgId: string) =>
  fetchSummariesRecursive(
    client,
    orgId,
    undefined,
    new Set<string>(),
    [],
    MAX_LIST_PAGES
  );

const formatPublishedColumn = (item: TemplateSummary) => {
  if (item.publishedVersionNumber === null) {
    return "draft-only";
  }

  return item.hasUnpublishedChanges
    ? `v${item.publishedVersionNumber} (dirty)`
    : `v${item.publishedVersionNumber}`;
};

const padCell = (value: string, width: number) =>
  value.length >= width ? value : `${value}${" ".repeat(width - value.length)}`;

const renderTemplatesTable = (templates: readonly TemplateSummary[]) => {
  if (templates.length === 0) {
    return "No templates found.\n";
  }

  const rows = templates.map((item) => [
    item.id,
    item.name,
    item.format,
    `r${item.revision}`,
    formatPublishedColumn(item),
  ]);

  const headers = ["ID", "NAME", "FORMAT", "REV", "PUBLISHED"];

  const widths = headers.map((header, index) => {
    let maxLen = header.length;

    for (const row of rows) {
      const cell = row[index] ?? "";

      if (cell.length > maxLen) {
        maxLen = cell.length;
      }
    }

    return maxLen;
  });

  const formatRow = (cells: readonly string[]) =>
    cells.map((cell, index) => padCell(cell, widths[index] ?? 0)).join("  ");

  const lines = [
    formatRow(headers),
    widths.map((width) => "-".repeat(width)).join("  "),
    ...rows.map(formatRow),
  ];

  return `${lines.join("\n")}\n`;
};

const buildLocaleVariantPayload = (
  format: LocalTemplate["metadata"]["format"],
  variant: LocalTemplateLocaleVariant
) => {
  const payload: MutableTemplateLocaleVariantPayload = {
    locale: variant.locale,
    preheader: variant.preheader,
    subject: variant.subject,
  };

  if (format === "markdown") {
    payload.markdown = variant.markdown;
  } else {
    if (variant.html !== null) {
      payload.html = variant.html;
    }

    if (format === "mjml") {
      payload.mjml = variant.mjml;
    }
  }

  if (variant.text !== null && variant.text.length > 0) {
    payload.text = variant.text;
  }

  return payload;
};

const buildDraftPayload = (local: LocalTemplate) => {
  const { format } = local.metadata;

  const localeVariants = (local.metadata.localeVariants ?? []).map((variant) =>
    buildLocaleVariantPayload(format, variant)
  );

  const payload: MutableCreateTemplatePayload = {
    defaultLocale: local.metadata.defaultLocale ?? "en",
    document: format === "visual" ? local.document : null,
    format,
    localeVariants,
    markdown: format === "markdown" ? local.markdown : null,
    mjml: format === "mjml" ? local.mjml : null,
    name: local.metadata.name,
    requiredVariables: local.metadata.requiredVariables ?? [],
    subject: local.metadata.subject ?? null,
  };

  if (format !== "markdown" && local.html !== null) {
    payload.html = local.html;
  }

  if (local.text !== null) {
    payload.text = local.text;
  }

  return payload satisfies CreateTemplatePayload;
};

const emitRevisionConflict = (
  io: CliIo,
  json: boolean,
  local: LocalTemplate,
  failure: ApiFailure
) => {
  const templateId = local.metadata.id ?? "(unknown)";
  const expected = failure.expectedRevision ?? local.metadata.revision ?? null;
  const current = failure.currentRevision ?? null;
  const reconcileCommand = `mailquilt templates pull --id ${templateId}`;

  if (json) {
    io.stdout(
      `${JSON.stringify(
        {
          currentRevision: current,
          dir: local.dirName,
          error: "TemplateRevisionConflict",
          expectedRevision: expected,
          name: local.metadata.name,
          ok: false,
          reconcileCommand,
          templateId,
        },
        null,
        2
      )}\n`
    );
  }

  io.stderr(
    `Conflict (409 TemplateRevisionConflict) pushing "${local.metadata.name}" (${templateId}): local expected revision ${expected ?? "unknown"} does not match server revision ${current ?? "unknown"}.\n`
  );
  io.stderr(
    `Run \`${reconcileCommand}\` to reconcile remote changes before pushing again (or pass --force only if you intend to overwrite remote edits).\n`
  );

  return EXIT_CODES.REVISION_CONFLICT;
};

const emitApiError = (
  io: CliIo,
  json: boolean,
  action: string,
  failure: ApiFailure
) => {
  if (json) {
    io.stdout(
      `${JSON.stringify(
        {
          action,
          detail: failure.detail ?? null,
          error: failure.tag ?? "ApiError",
          message: failure.message,
          ok: false,
          status: failure.status,
        },
        null,
        2
      )}\n`
    );
  }

  io.stderr(`Error (${action}): ${failure.message}\n`);

  return EXIT_CODES.ERROR;
};

/** Runs `mailquilt templates list`. */
export const runTemplatesList = async (globalFlags: GlobalFlags, io: CliIo) => {
  const resolved = resolveAuthConfig(globalFlags, io);

  if (!resolved.ok) {
    io.stderr(`Error: ${resolved.error}\n`);

    return EXIT_CODES.USAGE;
  }

  const authCheck = requireOrgAuth(resolved.config);

  if (!authCheck.ok) {
    io.stderr(`Error: ${authCheck.error}\n`);

    return authCheck.exitCode;
  }

  const client = createApiClient({
    apiKey: authCheck.auth.apiKey,
    baseUrl: authCheck.auth.url,
    fetchImpl: io.fetchImpl,
  });

  const fetched = await fetchAllTemplateSummaries(client, authCheck.auth.orgId);

  if (!fetched.ok) {
    return emitApiError(io, globalFlags.json, "templates list", fetched);
  }

  if (globalFlags.json) {
    io.stdout(
      `${JSON.stringify(
        {
          ok: true,
          organizationId: authCheck.auth.orgId,
          templates: fetched.summaries,
          total: fetched.total,
        },
        null,
        2
      )}\n`
    );

    return EXIT_CODES.OK;
  }

  io.stdout(renderTemplatesTable(fetched.summaries));

  return EXIT_CODES.OK;
};

interface PullWorkerState {
  failure: ApiFailure | null;
  nextIndex: number;
}

const runPullWorker: (
  client: ApiClient,
  orgId: string,
  summaries: readonly TemplateSummary[],
  state: PullWorkerState,
  results: (TemplateRecord | undefined)[]
) => Promise<void> = async (client, orgId, summaries, state, results) => {
  if (state.failure !== null) {
    return;
  }

  const currentIndex = state.nextIndex;
  const summary = summaries[currentIndex];

  if (summary === undefined) {
    return;
  }

  state.nextIndex = currentIndex + 1;
  const fetched = await client.getTemplate(orgId, summary.id);

  if (!fetched.ok) {
    state.failure ??= fetched;

    return;
  }

  results[currentIndex] = fetched.data;
  await runPullWorker(client, orgId, summaries, state, results);
};

const fetchFullTemplatesForPull = async (
  client: ApiClient,
  orgId: string,
  singleId: string | undefined
) => {
  if (singleId !== undefined && singleId.length > 0) {
    const one = await client.getTemplate(orgId, singleId);

    if (!one.ok) {
      return one;
    }

    const singleList: readonly TemplateRecord[] = [one.data];

    return { ok: true as const, records: singleList };
  }

  const listed = await fetchAllTemplateSummaries(client, orgId);

  if (!listed.ok) {
    return listed;
  }

  const results: (TemplateRecord | undefined)[] = Array.from({
    length: listed.summaries.length,
  });

  const state: PullWorkerState = { failure: null, nextIndex: 0 };
  const workerCount = Math.min(MAX_PULL_CONCURRENCY, listed.summaries.length);

  await Promise.all(
    Array.from({ length: workerCount }, () =>
      runPullWorker(client, orgId, listed.summaries, state, results)
    )
  );

  if (state.failure !== null) {
    return state.failure;
  }

  const records: TemplateRecord[] = [];

  for (const record of results) {
    if (record !== undefined) {
      records.push(record);
    }
  }

  return { ok: true as const, records };
};

/** Runs `mailquilt templates pull [--dir ...] [--id tpl_...]`. */
export const runTemplatesPull = async (
  flags: ReadonlyMap<string, string | boolean>,
  globalFlags: GlobalFlags,
  io: CliIo
) => {
  const resolved = resolveAuthConfig(globalFlags, io);

  if (!resolved.ok) {
    io.stderr(`Error: ${resolved.error}\n`);

    return EXIT_CODES.USAGE;
  }

  const authCheck = requireOrgAuth(resolved.config);

  if (!authCheck.ok) {
    io.stderr(`Error: ${authCheck.error}\n`);

    return authCheck.exitCode;
  }

  const targetDir = path.resolve(
    io.cwd,
    getStringFlag(flags, "dir") ?? DEFAULT_TEMPLATES_DIR
  );

  const singleId = getStringFlag(flags, "id")?.trim();
  const existingLock = readLockfile(targetDir);

  if (!existingLock.ok) {
    io.stderr(`Error: ${existingLock.error}\n`);

    return EXIT_CODES.ERROR;
  }

  if (
    existingLock.lockfile.organizationId !== null &&
    existingLock.lockfile.organizationId !== authCheck.auth.orgId
  ) {
    io.stderr(
      `Error: Lockfile in ${targetDir} belongs to organization "${existingLock.lockfile.organizationId}", not "${authCheck.auth.orgId}". Use a separate --dir for each Organization.\n`
    );

    return EXIT_CODES.USAGE;
  }

  const client = createApiClient({
    apiKey: authCheck.auth.apiKey,
    baseUrl: authCheck.auth.url,
    fetchImpl: io.fetchImpl,
  });

  const fetched = await fetchFullTemplatesForPull(
    client,
    authCheck.auth.orgId,
    singleId
  );

  if (!fetched.ok) {
    return emitApiError(io, globalFlags.json, "templates pull", fetched);
  }

  const isSinglePull = singleId !== undefined && singleId.length > 0;

  const dirNames = assignTemplateDirNames(
    fetched.records,
    existingLock.lockfile,
    { preserveExistingEntries: isSinglePull }
  );

  const lockMap = new Map<string, LockfileEntry>(
    isSinglePull ? Object.entries(existingLock.lockfile.templates) : []
  );

  const pulled: {
    readonly dir: string;
    readonly format: string;
    readonly id: string;
    readonly name: string;
    readonly publishedVersionNumber: number | null;
    readonly revision: number;
    readonly sha256: string;
  }[] = [];

  for (const record of fetched.records) {
    const dirName = dirNames.get(record.id) ?? record.id;
    const written = writeTemplateToDir(targetDir, dirName, record);

    lockMap.set(record.id, {
      dir: dirName,
      publishedVersionNumber: record.publishedVersionNumber,
      revision: record.revision,
      sha256: written.sha256,
    });

    pulled.push({
      dir: dirName,
      format: record.format,
      id: record.id,
      name: record.name,
      publishedVersionNumber: record.publishedVersionNumber,
      revision: record.revision,
      sha256: written.sha256,
    });
  }

  writeLockfile(targetDir, {
    organizationId: authCheck.auth.orgId,
    templates: Object.fromEntries(lockMap),
    version: 1,
  });

  if (globalFlags.json) {
    io.stdout(
      `${JSON.stringify(
        {
          count: pulled.length,
          dir: targetDir,
          ok: true,
          organizationId: authCheck.auth.orgId,
          templates: pulled,
        },
        null,
        2
      )}\n`
    );

    return EXIT_CODES.OK;
  }

  if (pulled.length === 0) {
    io.stdout(`No templates to pull into ${targetDir}.\n`);

    return EXIT_CODES.OK;
  }

  for (const item of pulled) {
    const pubText =
      item.publishedVersionNumber === null
        ? "draft"
        : `v${item.publishedVersionNumber}`;

    io.stdout(
      `Pulled ${item.id} (${item.name}) -> ${item.dir}/ [rev ${item.revision}, ${pubText}]\n`
    );
  }

  io.stdout(
    `Wrote ${pulled.length} template(s) and lockfile to ${targetDir}.\n`
  );

  return EXIT_CODES.OK;
};

const planPushItem = (
  local: LocalTemplate,
  lockEntry: LockfileEntry | undefined,
  publish: boolean,
  force: boolean
) => {
  const id = local.metadata.id ?? null;

  if (id === null) {
    return {
      ok: true as const,
      plan: {
        action: "create" as const,
        dir: local.dirName,
        expectedRevision: null,
        id: null,
        name: local.metadata.name,
        willPublish: publish,
      } satisfies PlannedPushItem,
    };
  }

  if (!force && local.metadata.defaultLocale === undefined) {
    return {
      error: `Template "${local.metadata.name}" (${id}) in ${local.dirName}/ is missing "defaultLocale" metadata (pulled by an older CLI). Run \`mailquilt templates pull --id ${id}\` first so multilingual settings are preserved, or pass --force to overwrite.`,
      ok: false as const,
    };
  }

  const expectedRevision =
    local.metadata.revision ?? lockEntry?.revision ?? null;

  if (!force && expectedRevision === null) {
    return {
      error: `Template "${local.metadata.name}" (${id}) in ${local.dirName}/ has no recorded revision. Run \`mailquilt templates pull --id ${id}\` first, or pass --force to overwrite without optimistic locking.`,
      ok: false as const,
    };
  }

  const unchangedLocally =
    lockEntry !== undefined && lockEntry.sha256 === local.sha256;

  if (unchangedLocally && !force) {
    const needsPublish =
      publish &&
      (local.metadata.hasUnpublishedChanges === true ||
        local.metadata.publishedVersionNumber === null ||
        local.metadata.publishedVersionNumber === undefined);

    return {
      ok: true as const,
      plan: {
        action: needsPublish ? ("publish" as const) : ("unchanged" as const),
        dir: local.dirName,
        expectedRevision,
        id,
        name: local.metadata.name,
        willPublish: needsPublish,
      } satisfies PlannedPushItem,
    };
  }

  return {
    ok: true as const,
    plan: {
      action: "update" as const,
      dir: local.dirName,
      expectedRevision: force ? null : expectedRevision,
      id,
      name: local.metadata.name,
      willPublish: publish,
    } satisfies PlannedPushItem,
  };
};

const saveDraftStep = async (input: {
  readonly client: ApiClient;
  readonly io: CliIo;
  readonly json: boolean;
  readonly local: LocalTemplate;
  readonly orgId: string;
  readonly plan: PlannedPushItem;
}) => {
  const { client, io, json, local, orgId, plan } = input;

  if (plan.action === "create") {
    const created = await client.createTemplate(
      orgId,
      buildDraftPayload(local)
    );

    if (!created.ok) {
      return {
        exitCode: emitApiError(io, json, "templates push", created),
        ok: false as const,
      };
    }

    return { ok: true as const, record: created.data };
  }

  if (plan.action === "update" && plan.id !== null) {
    const draftPayload = buildDraftPayload(local);

    const updatePayload: MutableUpdateTemplatePayload =
      plan.expectedRevision === null
        ? draftPayload
        : {
            ...draftPayload,
            expectedRevision: plan.expectedRevision,
          };

    const updated = await client.updateTemplate(
      orgId,
      plan.id,
      updatePayload satisfies UpdateTemplatePayload
    );

    if (!updated.ok) {
      if (
        updated.status === 409 &&
        updated.tag === "TemplateRevisionConflict"
      ) {
        return {
          exitCode: emitRevisionConflict(io, json, local, updated),
          ok: false as const,
        };
      }

      return {
        exitCode: emitApiError(io, json, "templates push", updated),
        ok: false as const,
      };
    }

    return { ok: true as const, record: updated.data };
  }

  return { ok: true as const, record: null };
};

const publishDraftStep = async (input: {
  readonly client: ApiClient;
  readonly currentRecord: TemplateRecord | null;
  readonly force: boolean;
  readonly io: CliIo;
  readonly json: boolean;
  readonly local: LocalTemplate;
  readonly note: string | undefined;
  readonly orgId: string;
  readonly plan: PlannedPushItem;
}) => {
  const { client, currentRecord, force, io, json, local, note, orgId, plan } =
    input;

  const publishTargetId = currentRecord?.id ?? plan.id ?? "";

  const publishExpectedRevision = force
    ? undefined
    : (currentRecord?.revision ?? plan.expectedRevision ?? undefined);

  const publishPayload: MutablePublishPayload = {};

  if (publishExpectedRevision !== undefined) {
    publishPayload.expectedRevision = publishExpectedRevision;
  }

  if (note !== undefined && note.length > 0) {
    publishPayload.note = note;
  }

  const published = await client.publishTemplate(
    orgId,
    publishTargetId,
    publishPayload satisfies PublishTemplatePayload
  );

  if (!published.ok) {
    if (
      published.status === 409 &&
      published.tag === "TemplateRevisionConflict"
    ) {
      return {
        exitCode: emitRevisionConflict(io, json, local, published),
        ok: false as const,
      };
    }

    return {
      exitCode: emitApiError(io, json, "templates publish", published),
      ok: false as const,
    };
  }

  return { ok: true as const, record: published.data };
};

const persistTemplateAndLockfile = (input: {
  readonly dirName: string;
  readonly lockMap: Map<string, LockfileEntry>;
  readonly orgId: string;
  readonly record: TemplateRecord;
  readonly targetDir: string;
}) => {
  const { dirName, lockMap, orgId, record, targetDir } = input;
  const written = writeTemplateToDir(targetDir, dirName, record);

  lockMap.set(record.id, {
    dir: dirName,
    publishedVersionNumber: record.publishedVersionNumber,
    revision: record.revision,
    sha256: written.sha256,
  });

  writeLockfile(targetDir, {
    organizationId: orgId,
    templates: Object.fromEntries(lockMap),
    version: 1,
  });
};

const executeSinglePush = async (input: {
  readonly client: ApiClient;
  readonly force: boolean;
  readonly io: CliIo;
  readonly json: boolean;
  readonly local: LocalTemplate;
  readonly lockMap: Map<string, LockfileEntry>;
  readonly note: string | undefined;
  readonly orgId: string;
  readonly plan: PlannedPushItem;
  readonly targetDir: string;
}) => {
  const {
    client,
    force,
    io,
    json,
    local,
    lockMap,
    note,
    orgId,
    plan,
    targetDir,
  } = input;

  if (plan.action === "unchanged") {
    return {
      ok: true as const,
      outcome: {
        action: "unchanged",
        dir: local.dirName,
        id: plan.id ?? "",
        name: local.metadata.name,
        published: false,
        publishedVersionNumber: local.metadata.publishedVersionNumber ?? null,
        revision: local.metadata.revision ?? 1,
      } satisfies PushStepOutcome,
    };
  }

  const saved = await saveDraftStep({ client, io, json, local, orgId, plan });

  if (!saved.ok) {
    return saved;
  }

  let currentRecord: TemplateRecord | null = saved.record;

  if (currentRecord !== null) {
    persistTemplateAndLockfile({
      dirName: local.dirName,
      lockMap,
      orgId,
      record: currentRecord,
      targetDir,
    });
  }

  let actionLabel: string = plan.action;
  let didPublish = false;

  if (plan.willPublish) {
    const published = await publishDraftStep({
      client,
      currentRecord,
      force,
      io,
      json,
      local,
      note,
      orgId,
      plan,
    });

    if (!published.ok) {
      return published;
    }

    currentRecord = published.record;
    didPublish = true;
    actionLabel =
      plan.action === "publish" ? "published" : `${plan.action}+published`;

    persistTemplateAndLockfile({
      dirName: local.dirName,
      lockMap,
      orgId,
      record: currentRecord,
      targetDir,
    });
  }

  if (currentRecord === null) {
    return { exitCode: EXIT_CODES.ERROR, ok: false as const };
  }

  return {
    ok: true as const,
    outcome: {
      action: actionLabel,
      dir: local.dirName,
      id: currentRecord.id,
      name: currentRecord.name,
      published: didPublish,
      publishedVersionNumber: currentRecord.publishedVersionNumber,
      revision: currentRecord.revision,
    } satisfies PushStepOutcome,
  };
};

type PushSequenceResult =
  | { readonly exitCode: number; readonly ok: false }
  | { readonly ok: true; readonly outcomes: readonly PushStepOutcome[] };

const executePushSequence: (
  items: readonly {
    readonly local: LocalTemplate;
    readonly plan: PlannedPushItem;
  }[],
  index: number,
  context: {
    readonly client: ApiClient;
    readonly force: boolean;
    readonly io: CliIo;
    readonly json: boolean;
    readonly lockMap: Map<string, LockfileEntry>;
    readonly note: string | undefined;
    readonly orgId: string;
    readonly targetDir: string;
  },
  acc: PushStepOutcome[]
) => Promise<PushSequenceResult> = async (items, index, context, acc) => {
  const current = items[index];

  if (current === undefined) {
    return { ok: true as const, outcomes: acc };
  }

  const step = await executeSinglePush({
    ...context,
    local: current.local,
    plan: current.plan,
  });

  if (!step.ok) {
    return step;
  }

  acc.push(step.outcome);

  return await executePushSequence(items, index + 1, context, acc);
};

const emitDryRunPlan = (
  io: CliIo,
  json: boolean,
  targetDir: string,
  orgId: string,
  planned: readonly {
    readonly local: LocalTemplate;
    readonly plan: PlannedPushItem;
  }[]
) => {
  if (json) {
    io.stdout(
      `${JSON.stringify(
        {
          dir: targetDir,
          dryRun: true,
          ok: true,
          organizationId: orgId,
          plan: planned.map((entry) => entry.plan),
        },
        null,
        2
      )}\n`
    );

    return EXIT_CODES.OK;
  }

  for (const { plan } of planned) {
    const idLabel = plan.id ?? "(new)";

    const pubSuffix =
      plan.willPublish && plan.action !== "publish" ? " + publish" : "";

    const revSuffix =
      plan.expectedRevision === null
        ? ""
        : ` (expectedRevision=${plan.expectedRevision})`;

    io.stdout(
      `[dry-run] ${plan.action}${pubSuffix}: ${plan.dir}/ (${plan.name}, ${idLabel})${revSuffix}\n`
    );
  }

  return EXIT_CODES.OK;
};

const preparePushPlan = (input: {
  readonly filterId: string | undefined;
  readonly force: boolean;
  readonly orgId: string;
  readonly publish: boolean;
  readonly targetDir: string;
}) => {
  const loadedLocal = loadLocalTemplates(input.targetDir);

  if (!loadedLocal.ok) {
    return {
      error: loadedLocal.error,
      exitCode: EXIT_CODES.USAGE,
      ok: false as const,
    };
  }

  const loadedLock = readLockfile(input.targetDir);

  if (!loadedLock.ok) {
    return {
      error: loadedLock.error,
      exitCode: EXIT_CODES.ERROR,
      ok: false as const,
    };
  }

  if (
    loadedLock.lockfile.organizationId !== null &&
    loadedLock.lockfile.organizationId !== input.orgId
  ) {
    return {
      error: `Lockfile in ${input.targetDir} belongs to organization "${loadedLock.lockfile.organizationId}", not "${input.orgId}". Use a separate --dir or pass the matching --org.`,
      exitCode: EXIT_CODES.USAGE,
      ok: false as const,
    };
  }

  const seenIds = new Map<string, string>();

  for (const local of loadedLocal.templates) {
    const localId = local.metadata.id;

    if (localId === undefined || localId === null) {
      continue;
    }

    const existingDir = seenIds.get(localId);

    if (existingDir !== undefined) {
      return {
        error: `Duplicate template id "${localId}" found in both "${existingDir}/" and "${local.dirName}/". Clear "id" in the copied folder's template.json to create a new template.`,
        exitCode: EXIT_CODES.USAGE,
        ok: false as const,
      };
    }

    seenIds.set(localId, local.dirName);
  }

  const hasFilterId = input.filterId !== undefined && input.filterId.length > 0;

  const candidates = hasFilterId
    ? loadedLocal.templates.filter(
        (item) => item.metadata.id === input.filterId
      )
    : loadedLocal.templates;

  if (hasFilterId && candidates.length === 0) {
    return {
      error: `No local template with id "${input.filterId}" found in ${input.targetDir}.`,
      exitCode: EXIT_CODES.USAGE,
      ok: false as const,
    };
  }

  const planned: {
    readonly local: LocalTemplate;
    readonly plan: PlannedPushItem;
  }[] = [];

  for (const local of candidates) {
    const lockEntry =
      local.metadata.id !== undefined && local.metadata.id !== null
        ? loadedLock.lockfile.templates[local.metadata.id]
        : undefined;

    const plannedResult = planPushItem(
      local,
      lockEntry,
      input.publish,
      input.force
    );

    if (!plannedResult.ok) {
      return {
        error: plannedResult.error,
        exitCode: EXIT_CODES.USAGE,
        ok: false as const,
      };
    }

    planned.push({ local, plan: plannedResult.plan });
  }

  return {
    lockfile: loadedLock.lockfile,
    ok: true as const,
    planned,
  };
};

/** Runs `mailquilt templates push [--dir ...] [--dry-run] [--publish] [--note "..."] [--force] [--id tpl_...]`. */
export const runTemplatesPush = async (
  flags: ReadonlyMap<string, string | boolean>,
  globalFlags: GlobalFlags,
  io: CliIo
) => {
  const resolved = resolveAuthConfig(globalFlags, io);

  if (!resolved.ok) {
    io.stderr(`Error: ${resolved.error}\n`);

    return EXIT_CODES.USAGE;
  }

  const authCheck = requireOrgAuth(resolved.config);

  if (!authCheck.ok) {
    io.stderr(`Error: ${authCheck.error}\n`);

    return authCheck.exitCode;
  }

  const targetDir = path.resolve(
    io.cwd,
    getStringFlag(flags, "dir") ?? DEFAULT_TEMPLATES_DIR
  );

  const dryRun = getBooleanFlag(flags, "dry-run");
  const publish = getBooleanFlag(flags, "publish");
  const force = getBooleanFlag(flags, "force");
  const note = getStringFlag(flags, "note")?.trim();
  const filterId = getStringFlag(flags, "id")?.trim();

  if (note !== undefined && !publish) {
    io.stderr("Error: --note can only be used together with --publish.\n");

    return EXIT_CODES.USAGE;
  }

  const prepared = preparePushPlan({
    filterId,
    force,
    orgId: authCheck.auth.orgId,
    publish,
    targetDir,
  });

  if (!prepared.ok) {
    io.stderr(`Error: ${prepared.error}\n`);

    return prepared.exitCode;
  }

  if (prepared.planned.length === 0) {
    if (dryRun) {
      if (globalFlags.json) {
        return emitDryRunPlan(
          io,
          true,
          targetDir,
          authCheck.auth.orgId,
          prepared.planned
        );
      }

      io.stdout(`No local templates found in ${targetDir}.\n`);

      return EXIT_CODES.OK;
    }

    if (globalFlags.json) {
      io.stdout(
        `${JSON.stringify(
          {
            dir: targetDir,
            dryRun: false,
            ok: true,
            organizationId: authCheck.auth.orgId,
            results: [],
          },
          null,
          2
        )}\n`
      );
    } else {
      io.stdout(`No local templates found in ${targetDir}.\n`);
    }

    return EXIT_CODES.OK;
  }

  if (dryRun) {
    return emitDryRunPlan(
      io,
      globalFlags.json,
      targetDir,
      authCheck.auth.orgId,
      prepared.planned
    );
  }

  const client = createApiClient({
    apiKey: authCheck.auth.apiKey,
    baseUrl: authCheck.auth.url,
    fetchImpl: io.fetchImpl,
  });

  const lockMap = new Map<string, LockfileEntry>(
    Object.entries(prepared.lockfile.templates)
  );

  const execution = await executePushSequence(
    prepared.planned,
    0,
    {
      client,
      force,
      io,
      json: globalFlags.json,
      lockMap,
      note,
      orgId: authCheck.auth.orgId,
      targetDir,
    },
    []
  );

  if (!execution.ok) {
    return execution.exitCode;
  }

  if (globalFlags.json) {
    io.stdout(
      `${JSON.stringify(
        {
          dir: targetDir,
          dryRun: false,
          ok: true,
          organizationId: authCheck.auth.orgId,
          results: execution.outcomes,
        },
        null,
        2
      )}\n`
    );

    return EXIT_CODES.OK;
  }

  for (const item of execution.outcomes) {
    const pubLabel =
      item.publishedVersionNumber === null
        ? "draft"
        : `v${item.publishedVersionNumber}`;

    io.stdout(
      `${item.action}: ${item.dir}/ -> ${item.id} [rev ${item.revision}, ${pubLabel}]\n`
    );
  }

  return EXIT_CODES.OK;
};
