import { CLI_VERSION } from "./constants.ts";
import {
  isJsonNumber,
  isJsonObject,
  isJsonString,
  parseJsonText,
} from "./json.ts";
import type { JsonObject } from "./json.ts";
import type {
  HealthResponse,
  ListSummary,
  TemplatePage,
  TemplateRecord,
  TemplateVariable,
} from "./types.ts";

/** Structured API failure returned by the Mailquilt HTTP client. */
export interface ApiFailure {
  readonly currentRevision?: number;
  readonly detail?: string;
  readonly expectedRevision?: number;
  readonly message: string;
  readonly ok: false;
  readonly retryAfter?: string;
  readonly status: number;
  readonly tag: string | null;
}

interface ApiSuccess<T> {
  readonly data: T;
  readonly ok: true;
  readonly status: number;
}

/** Template draft create payload matching `POST /api/organizations/:orgId/templates`. */
export interface CreateTemplatePayload {
  readonly document?: JsonObject | null;
  readonly format: "html" | "markdown" | "mjml" | "visual";
  readonly html?: string;
  readonly markdown?: string | null;
  readonly mjml?: string | null;
  readonly name: string;
  readonly requiredVariables?: readonly TemplateVariable[];
  readonly subject?: string | null;
  readonly text?: string | null;
}

/** Template draft update payload matching `PUT /api/organizations/:orgId/templates/:id`. */
export interface UpdateTemplatePayload extends CreateTemplatePayload {
  readonly expectedRevision?: number;
}

/** Template publish payload matching `POST /api/organizations/:orgId/templates/:id/publish`. */
export interface PublishTemplatePayload {
  readonly expectedRevision?: number;
  readonly note?: string | null;
}

type ApiRequestBody =
  | CreateTemplatePayload
  | PublishTemplatePayload
  | UpdateTemplatePayload;

interface MutableApiFailure {
  currentRevision?: number;
  detail?: string;
  expectedRevision?: number;
  message: string;
  ok: false;
  retryAfter?: string;
  status: number;
  tag: string | null;
}

const readErrorPayload = (rawText: string) => {
  if (rawText.trim().length === 0) {
    return null;
  }

  const parsed = parseJsonText(rawText);

  return parsed.ok && isJsonObject(parsed.value) ? parsed.value : null;
};

const parseErrorBody = (
  status: number,
  rawText: string,
  retryAfter: string | null
) => {
  const body = readErrorPayload(rawText);
  const tag = body !== null && isJsonString(body._tag) ? body._tag : null;

  const detail =
    body !== null && isJsonString(body.detail) ? body.detail : undefined;

  const fallbackMessage =
    tag === null
      ? `API request failed with HTTP ${status}.`
      : `API request failed with HTTP ${status} (${tag}).`;

  const bodyMessage =
    body !== null && isJsonString(body.message) ? body.message : undefined;

  const failure: MutableApiFailure = {
    message: detail ?? bodyMessage ?? fallbackMessage,
    ok: false,
    status,
    tag,
  };

  if (detail !== undefined) {
    failure.detail = detail;
  }

  if (body !== null && isJsonNumber(body.expectedRevision)) {
    failure.expectedRevision = body.expectedRevision;
  }

  if (body !== null && isJsonNumber(body.currentRevision)) {
    failure.currentRevision = body.currentRevision;
  }

  if (retryAfter !== null && retryAfter.length > 0) {
    failure.retryAfter = retryAfter;
  }

  return failure satisfies ApiFailure;
};

const API_FETCH_TIMEOUT_MS = 30_000;

/** Creates a typed HTTP client targeting a Mailquilt instance without leaking credentials. */
export const createApiClient = (options: {
  readonly apiKey?: string | undefined;
  readonly baseUrl: string;
  readonly fetchImpl: typeof fetch;
}) => {
  const request = async <T>(
    method: string,
    requestPath: string,
    body?: ApiRequestBody
  ) => {
    const headers = new Headers({
      Accept: "application/json",
      "User-Agent": `mailquilt-cli/${CLI_VERSION}`,
    });

    if (options.apiKey !== undefined && options.apiKey.length > 0) {
      headers.set("Authorization", `Bearer ${options.apiKey}`);
    }

    const init: RequestInit = {
      headers,
      method,
      redirect: "manual",
      signal: AbortSignal.timeout(API_FETCH_TIMEOUT_MS),
    };

    if (body !== undefined) {
      headers.set("Content-Type", "application/json");
      init.body = JSON.stringify(body);
    }

    let response: Response;

    try {
      response = await options.fetchImpl(
        `${options.baseUrl}${requestPath}`,
        init
      );
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);

      return {
        message: `Network request failed for ${method} ${requestPath}: ${reason}`,
        ok: false as const,
        status: 0,
        tag: "NetworkError",
      } satisfies ApiFailure;
    }

    if (response.status >= 300 && response.status < 400) {
      return {
        message: `API request received unexpected redirect (HTTP ${response.status}) for ${method} ${requestPath}. Check your configured Mailquilt URL.`,
        ok: false as const,
        status: response.status,
        tag: "UnexpectedRedirect",
      } satisfies ApiFailure;
    }

    const text = await response.text();

    if (!response.ok) {
      return parseErrorBody(
        response.status,
        text,
        response.headers.get("retry-after")
      );
    }

    const parsed = parseJsonText(text);

    if (!parsed.ok) {
      return {
        message: `Invalid JSON response from ${method} ${requestPath}: ${parsed.error}`,
        ok: false as const,
        status: response.status,
        tag: "InvalidResponse",
      } satisfies ApiFailure;
    }

    // SAFETY: Caller supplies the endpoint contract response type matching `@repo/contract`.
    const data = parsed.value as T;

    return {
      data,
      ok: true as const,
      status: response.status,
    } satisfies ApiSuccess<T>;
  };

  return {
    createTemplate: (orgId: string, payload: CreateTemplatePayload) =>
      request<TemplateRecord>(
        "POST",
        `/api/organizations/${encodeURIComponent(orgId)}/templates`,
        payload
      ),
    getHealth: () => request<HealthResponse>("GET", "/health"),
    getTemplate: (orgId: string, templateId: string) =>
      request<TemplateRecord>(
        "GET",
        `/api/organizations/${encodeURIComponent(orgId)}/templates/${encodeURIComponent(templateId)}`
      ),
    listLists: (orgId: string) =>
      request<readonly ListSummary[]>(
        "GET",
        `/api/organizations/${encodeURIComponent(orgId)}/lists`
      ),
    listTemplatesPage: (orgId: string, after?: string) => {
      const query =
        after === undefined ? "" : `?after=${encodeURIComponent(after)}`;

      return request<TemplatePage>(
        "GET",
        `/api/organizations/${encodeURIComponent(orgId)}/templates${query}`
      );
    },
    publishTemplate: (
      orgId: string,
      templateId: string,
      payload: PublishTemplatePayload
    ) =>
      request<TemplateRecord>(
        "POST",
        `/api/organizations/${encodeURIComponent(orgId)}/templates/${encodeURIComponent(templateId)}/publish`,
        payload
      ),
    updateTemplate: (
      orgId: string,
      templateId: string,
      payload: UpdateTemplatePayload
    ) =>
      request<TemplateRecord>(
        "PUT",
        `/api/organizations/${encodeURIComponent(orgId)}/templates/${encodeURIComponent(templateId)}`,
        payload
      ),
  };
};
