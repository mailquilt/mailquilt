import {
  approvePublicProofingVersion,
  consumeRateLimit,
  getPublicLiveReportData,
  getPublicProofingPageData,
  postPublicProofingComment,
  PublicPagesUrl,
  scrubLogText,
} from "@repo/core";
import {
  PUBLIC_PROOFING_WRITE_RATE_LIMIT,
  PUBLIC_SHARE_READ_RATE_LIMIT,
  PublicClientApprovalInput,
  PublicClientCommentInput,
} from "@repo/domain";
import { Cause, Duration, Effect, Layer, Option, Result, Schema } from "effect";
import {
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
  UrlParams,
} from "effect/http";

import { AuthConfig } from "../auth/config.ts";
import { clientIpFromHeaderOrPeer } from "../client-ip.ts";
import { formFields, publicPageFooter } from "../public-pages/responses.ts";
import { THEME_SCRIPT_HASH } from "../public-pages/shell.ts";
import {
  PROOFING_SCRIPT_HASH,
  publicLiveReportPage,
  publicProofingPage,
  shareLinkRateLimitedPage,
  shareLinkUnavailablePage,
} from "./pages.ts";

const PROOFING_PAGE_HEADERS = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": `default-src 'none'; script-src '${THEME_SCRIPT_HASH}' '${PROOFING_SCRIPT_HASH}'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' https:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "X-Robots-Tag": "noindex, nofollow",
} as const;

const LIVE_REPORT_HEADERS = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": `default-src 'none'; script-src '${THEME_SCRIPT_HASH}'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "X-Robots-Tag": "noindex, nofollow",
} as const;

const READ_LIMIT = {
  max: PUBLIC_SHARE_READ_RATE_LIMIT.max,
  window: Duration.minutes(PUBLIC_SHARE_READ_RATE_LIMIT.minutes),
} as const;

const WRITE_LIMIT = {
  max: PUBLIC_PROOFING_WRITE_RATE_LIMIT.max,
  window: Duration.minutes(PUBLIC_PROOFING_WRITE_RATE_LIMIT.minutes),
} as const;

const tokenParam = HttpRouter.params.pipe(
  Effect.map((params) => params.token ?? "")
);

const decodeCommentInput = Schema.decodeUnknownResult(PublicClientCommentInput);

const decodeApprovalInput = Schema.decodeUnknownResult(
  PublicClientApprovalInput
);

const clientIp = Effect.gen(function* readIp() {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const authConfig = yield* AuthConfig;

  return Option.getOrElse(
    clientIpFromHeaderOrPeer(request, authConfig.clientIpHeader),
    () => "unknown"
  );
});

const enforceReadLimit = Effect.gen(function* checkReadLimit() {
  const ip = yield* clientIp;

  yield* consumeRateLimit(`public-share-read:${ip}`, READ_LIMIT);
});

const enforceWriteLimit = Effect.gen(function* checkWriteLimit() {
  const ip = yield* clientIp;

  yield* consumeRateLimit(`public-proofing-write:${ip}`, WRITE_LIMIT);
});

const logShareFailure = (cause: Cause.Cause<unknown>) =>
  Effect.logError(
    "A public proofing or live report request failed",
    scrubLogText(Cause.pretty(cause))
  );

const unavailableResponse = (status: 404 | 410) =>
  Effect.gen(function* buildUnavailable() {
    const footer = yield* publicPageFooter;

    return HttpServerResponse.text(shareLinkUnavailablePage(footer), {
      contentType: "text/html; charset=utf-8",
      headers: LIVE_REPORT_HEADERS,
      status,
    });
  });

const rateLimitedResponse = (retryAfterSeconds: number) =>
  Effect.gen(function* buildRateLimited() {
    const footer = yield* publicPageFooter;

    return HttpServerResponse.text(shareLinkRateLimitedPage(footer), {
      contentType: "text/html; charset=utf-8",
      headers: {
        ...LIVE_REPORT_HEADERS,
        "Retry-After": String(retryAfterSeconds),
      },
      status: 429,
    });
  });

const parsePositiveInt = (raw: string | undefined) => {
  if (raw === undefined || !/^[1-9]\d{0,6}$/u.test(raw)) {
    return null;
  }

  return Number(raw);
};

const parsePhonePanel = (raw: string | undefined) => {
  if (raw === "comments" || raw === "versions") {
    return raw;
  }

  return "preview" as const;
};

const readQueryParams = HttpServerRequest.HttpServerRequest.pipe(
  Effect.map((request) => {
    const queryIndex = request.url.indexOf("?");

    if (queryIndex === -1) {
      return new URLSearchParams();
    }

    return new URLSearchParams(request.url.slice(queryIndex + 1));
  })
);

const parseTargetType = (raw: string) => {
  if (raw === "row") {
    return "row" as const;
  }

  if (raw === "block") {
    return "block" as const;
  }

  return "email" as const;
};

const firstField = (params: UrlParams.UrlParams, key: string) => {
  const value = UrlParams.getFirst(params, key);

  return Option.isSome(value) ? value.value : undefined;
};

const renderProofingView = (input: {
  readonly errorMessage?: string | undefined;
  readonly openApproveDialog?: boolean | undefined;
  readonly panel?: "preview" | "comments" | "versions" | undefined;
  readonly status?: number | undefined;
  readonly targetId?: string | undefined;
  readonly token: string;
  readonly versionNumber?: number | null | undefined;
}) =>
  Effect.gen(function* renderView() {
    const footer = yield* publicPageFooter;
    const publicPagesUrl = yield* Effect.serviceOption(PublicPagesUrl);
    const data = yield* getPublicProofingPageData(input.token);

    if (data.status === "gone") {
      return yield* unavailableResponse(410);
    }

    if (data.status === "not_found") {
      return yield* unavailableResponse(404);
    }

    const [latestVersion] = data.versions;

    if (latestVersion === undefined) {
      return yield* unavailableResponse(404);
    }

    const selectedVersion =
      input.versionNumber === undefined || input.versionNumber === null
        ? latestVersion
        : (data.versions.find(
            (version) => version.versionNumber === input.versionNumber
          ) ?? latestVersion);

    const activeApproval =
      data.approvals.find((approval) => approval.invalidatedAt === null) ??
      null;

    const html = publicProofingPage({
      activeApproval,
      comments: data.comments,
      errorMessage: input.errorMessage,
      footer,
      fromLine: data.fromLine,
      openApproveDialog: input.openApproveDialog,
      organizationName: data.organizationName,
      phonePanel: input.panel ?? "preview",
      publicPagesOrigin: Option.match(publicPagesUrl, {
        onNone: () => null,
        onSome: (url) => url.origin,
      }),
      selectedTargetId: input.targetId ?? "",
      selectedVersion,
      targetKind: data.targetKind,
      targetTitle: data.targetTitle,
      tokenPath: `/proof/${encodeURIComponent(input.token)}`,
      versions: data.versions,
    });

    return HttpServerResponse.text(html, {
      contentType: "text/html; charset=utf-8",
      headers: PROOFING_PAGE_HEADERS,
      status: input.status ?? 200,
    });
  });

const showPublicProofing = Effect.gen(function* handleGetProofing() {
  const token = yield* tokenParam;
  const search = yield* readQueryParams;

  const versionNumber = parsePositiveInt(search.get("v") ?? undefined);
  const panel = parsePhonePanel(search.get("panel") ?? undefined);
  const targetId = search.get("target") ?? "";
  const openApproveDialog = search.get("approve") === "1";

  return yield* enforceReadLimit.pipe(
    Effect.andThen(
      renderProofingView({
        openApproveDialog,
        panel,
        targetId,
        token,
        versionNumber,
      })
    ),
    Effect.catchTag("RateLimited", (limited) =>
      rateLimitedResponse(limited.retryAfterSeconds)
    ),
    Effect.catchCause((cause) =>
      logShareFailure(cause).pipe(Effect.andThen(unavailableResponse(404)))
    )
  );
});

const parseCommentFormFields = (fields: UrlParams.UrlParams) => {
  const rawAuthorName = firstField(fields, "authorName") ?? "";
  const rawAuthorEmail = firstField(fields, "authorEmail")?.trim() ?? "";
  const rawBody = firstField(fields, "body") ?? "";
  const rawParentId = firstField(fields, "parentCommentId")?.trim() ?? "";
  const rawTargetType = firstField(fields, "targetType")?.trim() ?? "email";
  const rawBlockId = firstField(fields, "blockId")?.trim() ?? "";
  const rawBlockLabel = firstField(fields, "blockLabel")?.trim() ?? "";
  const versionNumber = parsePositiveInt(firstField(fields, "versionNumber"));

  const decoded = decodeCommentInput({
    authorEmail: rawAuthorEmail === "" ? null : rawAuthorEmail,
    authorName: rawAuthorName,
    blockId: rawBlockId === "" ? null : rawBlockId,
    blockLabel: rawBlockLabel === "" ? null : rawBlockLabel,
    body: rawBody,
    parentCommentId: rawParentId === "" ? null : rawParentId,
    targetType: parseTargetType(rawTargetType),
  });

  return { decoded, rawBlockId, versionNumber };
};

const submitPublicComment = Effect.gen(function* handlePostComment() {
  const token = yield* tokenParam;

  return yield* enforceWriteLimit.pipe(
    Effect.andThen(
      Effect.gen(function* processComment() {
        const { decoded, rawBlockId, versionNumber } = parseCommentFormFields(
          yield* formFields
        );

        if (Result.isFailure(decoded)) {
          return yield* renderProofingView({
            errorMessage: "Enter your name and comment before posting.",
            panel: "comments",
            status: 422,
            targetId: rawBlockId,
            token,
            versionNumber,
          });
        }

        const outcome = yield* postPublicProofingComment(token, {
          ...decoded.success,
          versionNumber,
        });

        if (outcome.status === "gone") {
          return yield* unavailableResponse(410);
        }

        if (outcome.status === "not_found") {
          return yield* unavailableResponse(404);
        }

        const query =
          versionNumber === null
            ? "?panel=comments"
            : `?v=${versionNumber}&panel=comments`;

        return HttpServerResponse.redirect(
          `/proof/${encodeURIComponent(token)}${query}`,
          {
            headers: PROOFING_PAGE_HEADERS,
            status: 303,
          }
        );
      })
    ),
    Effect.catchTag("RateLimited", (limited) =>
      rateLimitedResponse(limited.retryAfterSeconds)
    ),
    Effect.catchCause((cause) =>
      logShareFailure(cause).pipe(Effect.andThen(unavailableResponse(404)))
    )
  );
});

const submitPublicApproval = Effect.gen(function* handlePostApproval() {
  const token = yield* tokenParam;

  return yield* enforceWriteLimit.pipe(
    Effect.andThen(
      Effect.gen(function* processApproval() {
        const fields = yield* formFields;

        const rawApproverName = firstField(fields, "approverName") ?? "";

        const rawApproverEmail =
          firstField(fields, "approverEmail")?.trim() ?? "";

        const rawContentSha256 =
          firstField(fields, "contentSha256")?.trim().toLowerCase() ?? "";

        const rawNote = firstField(fields, "note") ?? "";

        const versionNumber = parsePositiveInt(
          firstField(fields, "versionNumber")
        );

        const decoded = decodeApprovalInput({
          approverEmail: rawApproverEmail === "" ? null : rawApproverEmail,
          approverName: rawApproverName,
          contentSha256: rawContentSha256,
          note: rawNote.trim() === "" ? null : rawNote,
          versionNumber: versionNumber ?? undefined,
        });

        if (Result.isFailure(decoded)) {
          return yield* renderProofingView({
            errorMessage: "Enter your name to record your sign-off.",
            openApproveDialog: true,
            panel: "preview",
            status: 422,
            token,
            versionNumber,
          });
        }

        const outcome = yield* approvePublicProofingVersion(
          token,
          decoded.success
        );

        if (outcome.status === "gone") {
          return yield* unavailableResponse(410);
        }

        if (outcome.status === "not_found") {
          return yield* unavailableResponse(404);
        }

        if (outcome.status === "stale_version") {
          return yield* renderProofingView({
            errorMessage:
              "A newer draft version was saved while you were reviewing. Review the latest version before approving.",
            panel: "preview",
            status: 409,
            token,
          });
        }

        return HttpServerResponse.redirect(
          `/proof/${encodeURIComponent(token)}`,
          {
            headers: PROOFING_PAGE_HEADERS,
            status: 303,
          }
        );
      })
    ),
    Effect.catchTag("RateLimited", (limited) =>
      rateLimitedResponse(limited.retryAfterSeconds)
    ),
    Effect.catchCause((cause) =>
      logShareFailure(cause).pipe(Effect.andThen(unavailableResponse(404)))
    )
  );
});

const showPublicLiveReport = Effect.gen(function* handleGetLiveReport() {
  const token = yield* tokenParam;
  const footer = yield* publicPageFooter;

  return yield* enforceReadLimit.pipe(
    Effect.andThen(getPublicLiveReportData(token)),
    Effect.flatMap((result) => {
      if (result.status === "gone") {
        return unavailableResponse(410);
      }

      if (result.status === "not_found") {
        return unavailableResponse(404);
      }

      return Effect.succeed(
        HttpServerResponse.text(
          publicLiveReportPage({ data: result, footer }),
          {
            contentType: "text/html; charset=utf-8",
            headers: LIVE_REPORT_HEADERS,
            status: 200,
          }
        )
      );
    }),
    Effect.catchTag("RateLimited", (limited) =>
      rateLimitedResponse(limited.retryAfterSeconds)
    ),
    Effect.catchCause((cause) =>
      logShareFailure(cause).pipe(Effect.andThen(unavailableResponse(404)))
    )
  );
});

/**
 * Cookieless server-rendered public Client Proofing (`/proof/:token`) and
 * Signed Live Campaign Report (`/report/:token`) routes (ADR 0048).
 */
export const ProofingPublicRoutes = Layer.mergeAll(
  HttpRouter.add("GET", "/proof/:token", showPublicProofing),
  HttpRouter.add("POST", "/proof/:token/comments", submitPublicComment),
  HttpRouter.add("POST", "/proof/:token/approve", submitPublicApproval),
  HttpRouter.add("GET", "/report/:token", showPublicLiveReport)
);
