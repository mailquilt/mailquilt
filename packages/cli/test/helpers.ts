import {
  isJsonArray,
  isJsonBoolean,
  isJsonNumber,
  isJsonObject,
  isJsonString,
  parseJsonText,
} from "../src/json.ts";
import type { JsonObject, JsonValue } from "../src/json.ts";
import type { LocalTemplateLocaleVariant } from "../src/templates/store.ts";
import type {
  CliIo,
  ListSummary,
  TemplateFormat,
  TemplateRecord,
  TemplateVariable,
  TemplateVariableType,
} from "../src/types.ts";

/** Extended fake Template record including multilingual fields returned by the API. */
export type FakeTemplateRecord = TemplateRecord & {
  readonly defaultLocale?: string;
  readonly localeVariants?: readonly LocalTemplateLocaleVariant[];
};

/** Creates a captured IO context for invoking `runCli` without touching process streams. */
export const createTestIo = (options: {
  readonly cwd: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly fetchImpl?: typeof fetch;
  readonly homeDir: string;
}) => {
  let stdoutText = "";
  let stderrText = "";

  const io: CliIo = {
    cwd: options.cwd,
    env: options.env ?? {},
    fetchImpl: options.fetchImpl ?? fetch,
    homeDir: options.homeDir,
    stderr: (chunk) => {
      stderrText += chunk;
    },
    stdout: (chunk) => {
      stdoutText += chunk;
    },
  };

  return {
    getStderr: () => stderrText,
    getStdout: () => stdoutText,
    io,
  };
};

interface MockRequestLog {
  readonly authHeader: string | null;
  readonly body: JsonValue | null;
  readonly method: string;
  readonly path: string;
}

const parseFormat = (raw: JsonValue | undefined, fallback: TemplateFormat) => {
  if (
    raw === "html" ||
    raw === "markdown" ||
    raw === "mjml" ||
    raw === "visual"
  ) {
    return raw;
  }

  return fallback;
};

const parseVarType = (raw: JsonValue | undefined) => {
  if (
    raw === "string" ||
    raw === "number" ||
    raw === "boolean" ||
    raw === "array" ||
    raw === "object"
  ) {
    return raw satisfies TemplateVariableType;
  }

  return "string" satisfies TemplateVariableType;
};

const parseVariables = (
  raw: JsonValue | undefined,
  fallback: readonly TemplateVariable[]
) => {
  if (!isJsonArray(raw)) {
    return fallback;
  }

  const out: TemplateVariable[] = [];

  for (const item of raw) {
    if (isJsonObject(item) && isJsonString(item.key)) {
      out.push({
        description: isJsonString(item.description) ? item.description : null,
        key: item.key,
        required: isJsonBoolean(item.required) ? item.required : true,
        type: parseVarType(item.type),
      });
    }
  }

  return out;
};

const parseLocaleVariants = (raw: JsonValue | undefined) => {
  if (!isJsonArray(raw)) {
    return [] satisfies LocalTemplateLocaleVariant[];
  }

  const out: LocalTemplateLocaleVariant[] = [];

  for (const item of raw) {
    if (isJsonObject(item) && isJsonString(item.locale)) {
      const html = isJsonString(item.html) ? item.html : null;
      const markdown = isJsonString(item.markdown) ? item.markdown : null;

      out.push({
        html: html ?? (markdown === null ? null : `<p>${markdown}</p>`),
        locale: item.locale,
        markdown,
        mjml: isJsonString(item.mjml) ? item.mjml : null,
        preheader: isJsonString(item.preheader) ? item.preheader : null,
        subject: isJsonString(item.subject) ? item.subject : null,
        text: isJsonString(item.text) ? item.text : null,
      });
    }
  }

  return out;
};

const toSummary = (item: FakeTemplateRecord) => ({
  createdAt: item.createdAt,
  defaultLocale: item.defaultLocale ?? "en",
  format: item.format,
  hasUnpublishedChanges: item.hasUnpublishedChanges,
  id: item.id,
  name: item.name,
  publishedVersionId: item.publishedVersionId,
  publishedVersionNumber: item.publishedVersionNumber,
  revision: item.revision,
  subject: item.subject,
  updatedAt: item.updatedAt,
});

const handleTemplatesPage = (
  templates: ReadonlyMap<string, FakeTemplateRecord>,
  url: URL,
  pageSize: number
) => {
  const all = [...templates.values()];
  const after = url.searchParams.get("after");
  let startIndex = 0;

  if (after !== null) {
    const foundIndex = all.findIndex((item) => item.id === after);

    startIndex = foundIndex === -1 ? all.length : foundIndex + 1;
  }

  const slice = all.slice(startIndex, startIndex + pageSize);
  const hasMore = startIndex + pageSize < all.length;

  return Response.json(
    {
      next: hasMore ? (slice.at(-1)?.id ?? null) : null,
      previous: startIndex > 0 ? (slice[0]?.id ?? null) : null,
      start: startIndex,
      templates: slice.map(toSummary),
      total: all.length,
    },
    { status: 200 }
  );
};

const buildCreatedTemplate = (payload: JsonObject, newId: string) => {
  const now = "2026-12-26T12:00:00.000Z";
  const html = isJsonString(payload.html) ? payload.html : "";

  const text = isJsonString(payload.text)
    ? payload.text
    : html.replaceAll("<p>", "").replaceAll("</p>", "").trim();

  return {
    createdAt: now,
    defaultLocale: isJsonString(payload.defaultLocale)
      ? payload.defaultLocale
      : "en",
    document: isJsonObject(payload.document) ? payload.document : null,
    format: parseFormat(payload.format, "html"),
    hasUnpublishedChanges: false,
    html,
    id: newId,
    localeVariants: parseLocaleVariants(payload.localeVariants),
    markdown: isJsonString(payload.markdown) ? payload.markdown : null,
    mjml: isJsonString(payload.mjml) ? payload.mjml : null,
    name: isJsonString(payload.name) ? payload.name : "",
    publishedVersionId: null,
    publishedVersionNumber: null,
    requiredVariables: parseVariables(payload.requiredVariables, []),
    revision: 1,
    subject: isJsonString(payload.subject) ? payload.subject : null,
    text,
    updatedAt: now,
  } satisfies FakeTemplateRecord;
};

const resolveNullableObject = (
  incoming: JsonValue | undefined,
  existing: JsonObject | null
) => {
  if (incoming === undefined) {
    return existing;
  }

  return isJsonObject(incoming) ? incoming : null;
};

const resolveNullableString = (
  incoming: JsonValue | undefined,
  existing: string | null
) => {
  if (incoming === undefined) {
    return existing;
  }

  return isJsonString(incoming) ? incoming : null;
};

const buildUpdatedTemplate = (
  existing: FakeTemplateRecord,
  payload: JsonObject
) =>
  ({
    ...existing,
    defaultLocale: isJsonString(payload.defaultLocale)
      ? payload.defaultLocale
      : "en",
    document: resolveNullableObject(payload.document, existing.document),
    format: parseFormat(payload.format, existing.format),
    hasUnpublishedChanges: existing.publishedVersionId !== null,
    html: isJsonString(payload.html) ? payload.html : existing.html,
    localeVariants: parseLocaleVariants(payload.localeVariants),
    markdown: resolveNullableString(
      payload.markdown,
      existing.markdown ?? null
    ),
    mjml: resolveNullableString(payload.mjml, existing.mjml),
    name: isJsonString(payload.name) ? payload.name : existing.name,
    requiredVariables: parseVariables(
      payload.requiredVariables,
      existing.requiredVariables
    ),
    revision: existing.revision + 1,
    subject: resolveNullableString(payload.subject, existing.subject),
    text: isJsonString(payload.text) ? payload.text : existing.text,
    updatedAt: "2026-12-26T12:05:00.000Z",
  }) satisfies FakeTemplateRecord;

/** In-memory fake Mailquilt HTTP API matching `@repo/contract` endpoints and optimistic locking. */
export const createFakeMailquiltApi = (options: {
  readonly apiKey: string;
  readonly healthy?: boolean;
  readonly lists?: readonly ListSummary[];
  readonly listsForbidden?: boolean;
  readonly orgId: string;
  readonly pageSize?: number;
  readonly templates?: readonly FakeTemplateRecord[];
}) => {
  const templates = new Map<string, FakeTemplateRecord>();

  for (const template of options.templates ?? []) {
    templates.set(template.id, template);
  }

  const requests: MockRequestLog[] = [];
  let idCounter = 1;
  let versionCounter = 10;

  const handleTemplateRoute = (
    method: string,
    remainder: string,
    bodyObject: JsonObject
  ) => {
    const [templateId, action] = remainder.split("/");

    const existing =
      templateId === undefined ? undefined : templates.get(templateId);

    if (existing === undefined) {
      return Response.json({ _tag: "TemplateNotFound" }, { status: 404 });
    }

    if (method === "GET" && action === undefined) {
      return Response.json(existing, { status: 200 });
    }

    if (method === "PUT" && action === undefined) {
      const expectedRevision = isJsonNumber(bodyObject.expectedRevision)
        ? bodyObject.expectedRevision
        : undefined;

      if (
        expectedRevision !== undefined &&
        expectedRevision !== existing.revision
      ) {
        return Response.json(
          {
            _tag: "TemplateRevisionConflict",
            currentRevision: existing.revision,
            expectedRevision,
          },
          { status: 409 }
        );
      }

      const updated = buildUpdatedTemplate(existing, bodyObject);

      templates.set(existing.id, updated);

      return Response.json(updated, { status: 200 });
    }

    if (method === "POST" && action === "publish") {
      const expectedRevision = isJsonNumber(bodyObject.expectedRevision)
        ? bodyObject.expectedRevision
        : undefined;

      if (
        expectedRevision !== undefined &&
        expectedRevision !== existing.revision
      ) {
        return Response.json(
          {
            _tag: "TemplateRevisionConflict",
            currentRevision: existing.revision,
            expectedRevision,
          },
          { status: 409 }
        );
      }

      const nextVersionNumber = (existing.publishedVersionNumber ?? 0) + 1;
      const versionId = `tpv_01h455vb4pex5vsknk084sn0${String(versionCounter).padStart(2, "0")}`;

      versionCounter += 1;

      const published: FakeTemplateRecord = {
        ...existing,
        hasUnpublishedChanges: false,
        publishedVersionId: versionId,
        publishedVersionNumber: nextVersionNumber,
        revision: existing.revision + 1,
        updatedAt: "2026-12-26T12:10:00.000Z",
      };

      templates.set(existing.id, published);

      return Response.json(published, { status: 200 });
    }

    return Response.json({ _tag: "NotFound" }, { status: 404 });
  };

  const routeOrgRequest = (
    method: string,
    subPath: string,
    url: URL,
    parsedBody: JsonValue | null
  ) => {
    if (method === "GET" && subPath === "/lists") {
      return options.listsForbidden === true
        ? Response.json({ _tag: "InsufficientScope" }, { status: 403 })
        : Response.json(options.lists ?? [], { status: 200 });
    }

    if (method === "GET" && subPath === "/templates") {
      return handleTemplatesPage(templates, url, options.pageSize ?? 50);
    }

    const bodyValue = parsedBody ?? undefined;
    const bodyObject: JsonObject = isJsonObject(bodyValue) ? bodyValue : {};

    if (method === "POST" && subPath === "/templates") {
      const newId = `tpl_01h455vb4pex5vsknk084sn0${String(idCounter).padStart(2, "0")}`;

      idCounter += 1;
      const created = buildCreatedTemplate(bodyObject, newId);

      templates.set(newId, created);

      return Response.json(created, { status: 201 });
    }

    if (subPath.startsWith("/templates/")) {
      return handleTemplateRoute(
        method,
        subPath.slice("/templates/".length),
        bodyObject
      );
    }

    return Response.json({ _tag: "NotFound" }, { status: 404 });
  };

  const fetchImpl = async (
    input: Request | string | URL,
    init?: RequestInit
  ) => {
    const request =
      input instanceof Request
        ? new Request(input, init)
        : new Request(String(input), init);

    const url = new URL(request.url);

    const rawBody =
      request.method === "GET" || request.method === "HEAD"
        ? ""
        : await request.text();

    const parsed = rawBody.length > 0 ? parseJsonText(rawBody) : null;
    const parsedBody = parsed !== null && parsed.ok ? parsed.value : null;

    requests.push({
      authHeader: request.headers.get("authorization"),
      body: parsedBody,
      method: request.method,
      path: `${url.pathname}${url.search}`,
    });

    if (request.method === "GET" && url.pathname === "/health") {
      return options.healthy === false
        ? Response.json({ _tag: "DatabaseUnreachable" }, { status: 503 })
        : Response.json({ database: "connected" }, { status: 200 });
    }

    if (request.headers.get("authorization") !== `Bearer ${options.apiKey}`) {
      return Response.json({ _tag: "SignInRequired" }, { status: 401 });
    }

    const orgPrefix = `/api/organizations/${options.orgId}`;

    if (!url.pathname.startsWith(orgPrefix)) {
      return Response.json({ _tag: "OrganizationNotFound" }, { status: 404 });
    }

    return routeOrgRequest(
      request.method,
      url.pathname.slice(orgPrefix.length),
      url,
      parsedBody
    );
  };

  // SAFETY: Mock fetch satisfies standard fetch signature for CLI unit tests.
  const typedFetch = fetchImpl as typeof fetch;

  return {
    fetchImpl: typedFetch,
    getRequests: () => requests,
    getTemplate: (id: string) => templates.get(id),
    setTemplate: (record: FakeTemplateRecord) => {
      templates.set(record.id, record);
    },
  };
};
