import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import type { Dirent } from "node:fs";
import nodePath from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

import {
  AppOriginIsolationMiddleware,
  extractRequestPathname,
  hasUnsafeRequest,
  isNonDashboardPath,
  isTokenPublicPath,
  OriginIsolationMiddleware,
  TOKEN_SAFE_NOT_FOUND_HEADERS,
} from "@repo/api";
import {
  isQuietObservabilityPath,
  JsonLoggingLive,
  scrubErrorOnce,
  scrubLogText,
  scrubUrl,
} from "@repo/core";
import { Cause, Config, Duration, Effect, Exit, Layer, Option } from "effect";
import {
  HttpMiddleware,
  HttpPlatform,
  HttpRouter,
  HttpServerError,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";

/**
 * Maximum time the HTTP server waits for active connections to finish on
 * SIGTERM before closing them. Paired with immediate queue worker stop
 * (`offWork`), System Mailer drain (10s), and pg-boss stop (20s), total
 * shutdown stays within `compose.yaml`'s 45s `stop_grace_period`.
 */
export const HTTP_SHUTDOWN_TIMEOUT = Duration.seconds(10);

const PUBLIC_PAGES_CSS_FILE = "public-pages.css";
const DEFAULT_PUBLIC_PAGES_CSS_PATH = "/public-pages.css";
const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";
const PUBLIC_CSS_CACHE_CONTROL = "public, max-age=300";
const SHARED_BRAND_ASSET_CACHE_CONTROL = "public, max-age=3600";

const MIME_TYPES = new Map<string, string>([
  ["avif", "image/avif"],
  ["css", "text/css; charset=utf-8"],
  ["csv", "text/csv; charset=utf-8"],
  ["eot", "application/vnd.ms-fontobject"],
  ["gif", "image/gif"],
  ["gz", "application/gzip"],
  ["htm", "text/html; charset=utf-8"],
  ["html", "text/html; charset=utf-8"],
  ["ico", "image/x-icon"],
  ["jpeg", "image/jpeg"],
  ["jpg", "image/jpeg"],
  ["js", "text/javascript; charset=utf-8"],
  ["json", "application/json; charset=utf-8"],
  ["map", "application/json"],
  ["md", "text/markdown; charset=utf-8"],
  ["mjs", "text/javascript; charset=utf-8"],
  ["otf", "font/otf"],
  ["pdf", "application/pdf"],
  ["png", "image/png"],
  ["svg", "image/svg+xml; charset=utf-8"],
  ["ttf", "font/ttf"],
  ["txt", "text/plain; charset=utf-8"],
  ["wasm", "application/wasm"],
  ["webmanifest", "application/manifest+json"],
  ["webp", "image/webp"],
  ["woff", "font/woff"],
  ["woff2", "font/woff2"],
  ["xml", "application/xml; charset=utf-8"],
]);

const mimeTypeFor = (filePath: string) => {
  const ext = nodePath.extname(filePath).toLowerCase();

  if (ext.length <= 1) {
    return "application/octet-stream";
  }

  return MIME_TYPES.get(ext.slice(1)) ?? "application/octet-stream";
};

const scrubFailureOnce = <E>(
  response: HttpServerResponse.HttpServerResponse,
  cause: Cause.Cause<E>
) => {
  if (Cause.hasInterruptsOnly(cause)) {
    return {
      exit: Exit.failCause(
        Cause.fromReasons([...cause.reasons, Cause.makeDieReason(response)])
      ),
      pretty: scrubLogText(Cause.pretty(cause)),
    };
  }

  const interruptReasons = cause.reasons.filter(Cause.isInterruptReason);

  const errorCause = Cause.fromReasons(
    cause.reasons.filter((reason) => !Cause.isInterruptReason(reason))
  );

  const scrubbedErrors = Cause.prettyErrors(errorCause, {
    includeCauseInStack: true,
  }).map(scrubErrorOnce);

  const scrubbedReasons = scrubbedErrors.map((error) =>
    Cause.makeDieReason(error)
  );

  const pretty = scrubbedErrors
    .map((error) => error.stack ?? `${error.name}: ${error.message}`)
    .join("\n");

  return {
    exit: Exit.failCause(
      Cause.fromReasons([
        ...scrubbedReasons,
        ...interruptReasons,
        Cause.makeDieReason(response),
      ])
    ),
    pretty,
  };
};

const isClientAbortOnly = <E>(cause: Cause.Cause<E>) =>
  cause.reasons.length > 0 &&
  cause.reasons.every(
    (reason) =>
      reason._tag === "Interrupt" &&
      reason.annotations.has(HttpServerError.ClientAbort.key)
  );

/**
 * Replacement for Effect's default `HttpMiddleware.logger`. Strips query
 * strings (including `;`-delimited parameters) and hashes from logged URLs,
 * skips noisy access logs on healthy `/health` and `/assets/*` requests, and
 * scrubs every failure/defect cause once via `scrubErrorOnce` before logging
 * and re-emitting to `HttpMiddleware.tracer`, so credentials, signed tokens,
 * password-reset path tokens, and email addresses never reach stdout, OTLP
 * logs, or OTLP trace spans.
 */
export const scrubbedHttpLogger = HttpMiddleware.make((httpApp) =>
  Effect.gen(function* logHttpRequest() {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const path = scrubUrl(request.url);

    const quietRequest =
      (request.method === "GET" || request.method === "HEAD") &&
      isQuietObservabilityPath(request.url);

    return yield* Effect.withLogSpan(
      Effect.flatMap(Effect.exit(httpApp), (exit) => {
        if (Exit.isSuccess(exit)) {
          if (quietRequest && exit.value.status < 400) {
            return exit;
          }

          return Effect.log("Sent HTTP response").pipe(
            Effect.annotateLogs({
              "http.method": request.method,
              "http.status": exit.value.status,
              "http.url": path,
            }),
            Effect.andThen(exit)
          );
        }

        const [response, cause] = HttpServerError.causeResponseStripped(
          exit.cause
        );

        const annotations = {
          "http.method": request.method,
          "http.status": response.status,
          "http.url": path,
        };

        if (Option.isSome(cause) && !isClientAbortOnly(cause.value)) {
          const scrubbed = scrubFailureOnce(response, cause.value);

          return Effect.logError("HTTP request failed", {
            cause: scrubbed.pretty,
          }).pipe(
            Effect.annotateLogs(annotations),
            Effect.andThen(scrubbed.exit)
          );
        }

        if (quietRequest && response.status < 400) {
          return exit;
        }

        return Effect.log("Sent HTTP response").pipe(
          Effect.annotateLogs(annotations),
          Effect.andThen(exit)
        );
      }),
      "http.span"
    );
  })
);

const responseCompression = HttpMiddleware.compression({
  algorithms: ["br", "gzip", "deflate"],
  minSize: 1024,
});

const MAX_ACCEPT_ENCODING_LENGTH = 1024;

const isAuthRoute = (pathname: string) =>
  pathname === "/api/auth" || pathname.startsWith("/api/auth/");

/**
 * Global `HttpRouter` middleware that negotiates `br`, `gzip`, and `deflate`
 * compression for compressible responses >= 1 KiB while skipping `/api/auth/*`
 * responses and responses that already carry `Content-Encoding` (such as
 * precompressed static assets).
 */
export const HttpCompressionMiddleware = HttpRouter.middleware(
  Effect.gen(function* makeHttpCompressionMiddleware() {
    const platform = yield* HttpPlatform.HttpPlatform;

    return <E, R>(
      httpEffect: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>
    ) =>
      Effect.gen(function* compressIfAllowed() {
        const request = yield* HttpServerRequest.HttpServerRequest;

        if (isAuthRoute(extractRequestPathname(request))) {
          return yield* httpEffect;
        }

        return yield* responseCompression(httpEffect).pipe(
          Effect.provideService(HttpPlatform.HttpPlatform, platform)
        );
      });
  }),
  { global: true }
);

interface CachedMemoryAsset {
  readonly br: Uint8Array | undefined;
  readonly compressible: boolean;
  readonly contentType: string;
  readonly etag: string;
  readonly gzip: Uint8Array | undefined;
  readonly hash12: string;
  readonly lastModified: string;
  readonly raw: Uint8Array;
}

interface StaticDiskEntry {
  readonly absolutePath: string;
  readonly baseEtag: string;
  readonly brPath: string | undefined;
  readonly brSize: number | undefined;
  readonly contentType: string;
  readonly gzPath: string | undefined;
  readonly gzSize: number | undefined;
  readonly lastModified: string;
  readonly size: number;
}

const ACCEPT_ENCODING_PART =
  /^(?<encoding>[a-z0-9!#$%&'*+.^_`|~-]+)(?:;q=(?<quality>0(?:\.[0-9]{0,3})?|1(?:\.0{0,3})?))?$/u;

const negotiatePrecompressedEncoding = (
  header: string | undefined,
  hasBr: boolean,
  hasGzip: boolean
) => {
  if (header === undefined || header.length > MAX_ACCEPT_ENCODING_LENGTH) {
    return;
  }

  const accepted = new Map<string, number>();

  for (const part of header.split(",")) {
    const member = part
      .split(";")
      .map((segment) => segment.trim())
      .join(";")
      .toLowerCase();

    if (member === "") {
      continue;
    }

    const match = ACCEPT_ENCODING_PART.exec(member);
    const encoding = match?.groups?.encoding;

    if (encoding === undefined) {
      return;
    }

    const quality = match?.groups?.quality;

    accepted.set(encoding, quality === undefined ? 1 : Number(quality));
  }

  const wildcardQuality = accepted.get("*");

  if (hasBr) {
    const brQuality = accepted.get("br") ?? wildcardQuality;

    if (brQuality !== undefined && brQuality > 0) {
      return "br" as const;
    }
  }

  if (hasGzip) {
    const gzipQuality = accepted.get("gzip") ?? wildcardQuality;

    if (gzipQuality !== undefined && gzipQuality > 0) {
      return "gzip" as const;
    }
  }
};

const stripWeakPrefix = (value: string) => {
  const trimmed = value.trim();

  return /^W\//iu.test(trimmed) ? trimmed.slice(2) : trimmed;
};

const matchesIfNoneMatch = (header: string | undefined, etag: string) => {
  if (header === undefined) {
    return false;
  }

  const trimmed = header.trim();

  if (trimmed === "*") {
    return true;
  }

  const normalized = stripWeakPrefix(etag);

  for (const part of trimmed.split(",")) {
    if (stripWeakPrefix(part) === normalized) {
      return true;
    }
  }

  return false;
};

const loadMemoryAsset = (
  filePath: string,
  contentType: string,
  compressible: boolean
) => {
  try {
    const stat = statSync(filePath);

    if (!stat.isFile()) {
      return null;
    }

    const raw = new Uint8Array(readFileSync(filePath));
    const digest = createHash("sha256").update(raw).digest("hex");
    const hash12 = digest.slice(0, 12);

    const br = compressible
      ? new Uint8Array(
          brotliCompressSync(raw, {
            params: { [constants.BROTLI_PARAM_QUALITY]: 6 },
          })
        )
      : undefined;

    const gzip = compressible
      ? new Uint8Array(gzipSync(raw, { level: 9 }))
      : undefined;

    return {
      br,
      compressible,
      contentType,
      etag: compressible
        ? `W/"${digest.slice(0, 16)}"`
        : `"${digest.slice(0, 16)}"`,
      gzip,
      hash12,
      lastModified: stat.mtime.toUTCString(),
      raw,
    } satisfies CachedMemoryAsset;
  } catch {
    return null;
  }
};

/**
 * Returns the content-hashed immutable path `"/public-pages.<hash>.css"` for
 * the built stylesheet under `root`, or `"/public-pages.css"` when absent.
 */
export const resolvePublicPagesStylesheetPath = (root: string) => {
  const filePath = nodePath.resolve(root, PUBLIC_PAGES_CSS_FILE);

  try {
    const stat = statSync(filePath);

    if (!stat.isFile()) {
      return DEFAULT_PUBLIC_PAGES_CSS_PATH;
    }

    const hash = createHash("sha256")
      .update(readFileSync(filePath))
      .digest("hex")
      .slice(0, 12);

    return `/public-pages.${hash}.css`;
  } catch {
    return DEFAULT_PUBLIC_PAGES_CSS_PATH;
  }
};

const respondMemoryAsset = (
  request: HttpServerRequest.HttpServerRequest,
  asset: CachedMemoryAsset,
  cacheControl: string,
  headOnly: boolean
) => {
  const conditionalHeaders = asset.compressible
    ? {
        "cache-control": cacheControl,
        etag: asset.etag,
        "last-modified": asset.lastModified,
        vary: "Accept-Encoding",
      }
    : {
        "cache-control": cacheControl,
        etag: asset.etag,
        "last-modified": asset.lastModified,
      };

  if (matchesIfNoneMatch(request.headers["if-none-match"], asset.etag)) {
    return HttpServerResponse.empty({
      headers: conditionalHeaders,
      status: 304,
    });
  }

  const encoding = asset.compressible
    ? negotiatePrecompressedEncoding(
        request.headers["accept-encoding"],
        asset.br !== undefined,
        asset.gzip !== undefined
      )
    : undefined;

  let body = asset.raw;
  let contentEncoding: "br" | "gzip" | undefined;

  if (encoding === "br" && asset.br !== undefined) {
    body = asset.br;
    contentEncoding = "br";
  } else if (encoding === "gzip" && asset.gzip !== undefined) {
    body = asset.gzip;
    contentEncoding = "gzip";
  }

  const headers =
    contentEncoding === undefined
      ? {
          ...conditionalHeaders,
          "content-length": String(body.byteLength),
          "content-type": asset.contentType,
        }
      : {
          ...conditionalHeaders,
          "content-encoding": contentEncoding,
          "content-length": String(body.byteLength),
          "content-type": asset.contentType,
        };

  if (headOnly) {
    return HttpServerResponse.empty({
      headers,
      status: 200,
    });
  }

  return HttpServerResponse.uint8Array(body, {
    contentType: asset.contentType,
    headers,
    status: 200,
  });
};

const statOptionalFileSize = (filePath: string) => {
  try {
    const stat = statSync(filePath);

    return stat.isFile() ? stat.size : null;
  } catch {
    return null;
  }
};

const indexDirectoryFiles = (root: string) => {
  const resolvedRoot = nodePath.resolve(root);
  const files = new Map<string, StaticDiskEntry>();

  const walk = (dir: string, prefix: string) => {
    let entries: readonly Dirent[];

    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const fullPath = nodePath.join(dir, entry.name);
      const webPath = `${prefix}/${entry.name}`;

      if (entry.isDirectory()) {
        walk(fullPath, webPath);
        continue;
      }

      if (
        !entry.isFile() ||
        entry.name.endsWith(".br") ||
        entry.name.endsWith(".gz")
      ) {
        continue;
      }

      try {
        const stat = statSync(fullPath);

        const baseEtag = `${stat.size.toString(16)}-${Math.trunc(stat.mtimeMs).toString(16)}`;

        const brCandidate = `${fullPath}.br`;
        const brSize = statOptionalFileSize(brCandidate);
        const gzCandidate = `${fullPath}.gz`;
        const gzSize = statOptionalFileSize(gzCandidate);

        files.set(webPath, {
          absolutePath: fullPath,
          baseEtag,
          brPath: brSize === null ? undefined : brCandidate,
          brSize: brSize ?? undefined,
          contentType: mimeTypeFor(fullPath),
          gzPath: gzSize === null ? undefined : gzCandidate,
          gzSize: gzSize ?? undefined,
          lastModified: stat.mtime.toUTCString(),
          size: stat.size,
        });
      } catch {
        continue;
      }
    }
  };

  walk(resolvedRoot, "");

  return files;
};

const decodeStaticPathname = (url: string) => {
  const queryIndex = url.indexOf("?");
  const rawPath = queryIndex === -1 ? url : url.slice(0, queryIndex);

  try {
    const decoded = decodeURIComponent(rawPath);

    if (decoded.includes("\0")) {
      return null;
    }

    return decoded.startsWith("/") ? decoded : `/${decoded}`;
  } catch {
    return null;
  }
};

const acceptsHtml = (accept: string | undefined) =>
  accept !== undefined && accept.toLowerCase().includes("text/html");

const respondDiskEntry = (
  request: HttpServerRequest.HttpServerRequest,
  entry: StaticDiskEntry,
  cacheControl: string,
  headOnly: boolean
) => {
  const hasPrecompressed =
    entry.brPath !== undefined || entry.gzPath !== undefined;

  const encoding = hasPrecompressed
    ? negotiatePrecompressedEncoding(
        request.headers["accept-encoding"],
        entry.brPath !== undefined,
        entry.gzPath !== undefined
      )
    : undefined;

  let selectedPath = entry.absolutePath;
  let selectedSize = entry.size;
  let contentEncoding: "br" | "gzip" | undefined;
  let etag = `W/"${entry.baseEtag}"`;

  if (
    encoding === "br" &&
    entry.brPath !== undefined &&
    entry.brSize !== undefined
  ) {
    selectedPath = entry.brPath;
    selectedSize = entry.brSize;
    contentEncoding = "br";
    etag = `W/"${entry.baseEtag}-br"`;
  } else if (
    encoding === "gzip" &&
    entry.gzPath !== undefined &&
    entry.gzSize !== undefined
  ) {
    selectedPath = entry.gzPath;
    selectedSize = entry.gzSize;
    contentEncoding = "gzip";
    etag = `W/"${entry.baseEtag}-gzip"`;
  }

  const conditionalHeaders = hasPrecompressed
    ? {
        "cache-control": cacheControl,
        etag,
        "last-modified": entry.lastModified,
        vary: "Accept-Encoding",
      }
    : {
        "cache-control": cacheControl,
        etag,
        "last-modified": entry.lastModified,
      };

  if (matchesIfNoneMatch(request.headers["if-none-match"], etag)) {
    return HttpServerResponse.empty({
      headers: conditionalHeaders,
      status: 304,
    });
  }

  const headers =
    contentEncoding === undefined
      ? {
          ...conditionalHeaders,
          "accept-ranges": "bytes",
          "content-length": String(selectedSize),
          "content-type": entry.contentType,
        }
      : {
          ...conditionalHeaders,
          "accept-ranges": "bytes",
          "content-encoding": contentEncoding,
          "content-length": String(selectedSize),
          "content-type": entry.contentType,
        };

  if (headOnly) {
    return HttpServerResponse.empty({
      headers,
      status: 200,
    });
  }

  return HttpServerResponse.raw(Bun.file(selectedPath), {
    headers,
    status: 200,
  });
};

const SHARED_PUBLIC_STATIC_ASSETS = [
  {
    cacheControl: PUBLIC_CSS_CACHE_CONTROL,
    compressible: true,
    contentType: "text/css; charset=utf-8",
    fileName: PUBLIC_PAGES_CSS_FILE,
    routePath: DEFAULT_PUBLIC_PAGES_CSS_PATH,
  },
  {
    cacheControl: SHARED_BRAND_ASSET_CACHE_CONTROL,
    compressible: true,
    contentType: "image/svg+xml; charset=utf-8",
    fileName: "favicon.svg",
    routePath: "/favicon.svg",
  },
  {
    cacheControl: SHARED_BRAND_ASSET_CACHE_CONTROL,
    compressible: false,
    contentType: "image/png",
    fileName: "mailquilt-logo-dark.png",
    routePath: "/mailquilt-logo-dark.png",
  },
] as const;

const makeSharedPublicStaticRoutes = (root: string) =>
  Layer.effectDiscard(
    Effect.gen(function* registerSharedPublicStaticFiles() {
      const router = yield* HttpRouter.HttpRouter;

      for (const assetSpec of SHARED_PUBLIC_STATIC_ASSETS) {
        const filePath = nodePath.resolve(root, assetSpec.fileName);

        const cached = loadMemoryAsset(
          filePath,
          assetSpec.contentType,
          assetSpec.compressible
        );

        const makeHandler = (cacheControl: string) =>
          Effect.gen(function* serveStaticAsset() {
            if (cached === null) {
              return HttpServerResponse.empty({ status: 404 });
            }

            const request = yield* HttpServerRequest.HttpServerRequest;

            return respondMemoryAsset(
              request,
              cached,
              cacheControl,
              request.method === "HEAD"
            );
          });

        yield* router.add(
          "GET",
          assetSpec.routePath,
          makeHandler(assetSpec.cacheControl)
        );

        if (assetSpec.fileName === PUBLIC_PAGES_CSS_FILE && cached !== null) {
          const hashedPath = `/public-pages.${cached.hash12}.css` as const;

          yield* router.add(
            "GET",
            hashedPath,
            makeHandler(IMMUTABLE_CACHE_CONTROL)
          );
        }
      }
    })
  );

const makeCachedDashboardStaticRoutes = (root: string) =>
  Layer.effectDiscard(
    Effect.gen(function* registerDashboardStaticRoutes() {
      const router = yield* HttpRouter.HttpRouter;
      const fileIndex = indexDirectoryFiles(root);

      const indexHtml = loadMemoryAsset(
        nodePath.resolve(root, "index.html"),
        "text/html; charset=utf-8",
        true
      );

      const handleAssets = Effect.gen(function* serveHashedAsset() {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const pathname = decodeStaticPathname(request.url);

        if (pathname === null) {
          return HttpServerResponse.empty({ status: 404 });
        }

        const entry = fileIndex.get(`/assets${pathname}`);

        if (entry === undefined) {
          return HttpServerResponse.empty({ status: 404 });
        }

        return respondDiskEntry(
          request,
          entry,
          IMMUTABLE_CACHE_CONTROL,
          request.method === "HEAD"
        );
      });

      const handleRoot = Effect.gen(function* serveDashboardFile() {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const headOnly = request.method === "HEAD";
        const pathname = decodeStaticPathname(request.url);

        if (pathname === null) {
          return HttpServerResponse.empty({ status: 404 });
        }

        if (pathname === "/" || pathname === "/index.html") {
          if (indexHtml === null) {
            return HttpServerResponse.empty({ status: 404 });
          }

          return respondMemoryAsset(request, indexHtml, "no-cache", headOnly);
        }

        const entry = fileIndex.get(pathname);

        if (entry !== undefined) {
          return respondDiskEntry(request, entry, "no-cache", headOnly);
        }

        if (
          indexHtml !== null &&
          nodePath.extname(pathname) === "" &&
          acceptsHtml(request.headers.accept)
        ) {
          return respondMemoryAsset(request, indexHtml, "no-cache", headOnly);
        }

        return HttpServerResponse.empty({ status: 404 });
      });

      yield* router.prefixed("/assets").add("GET", "/*", handleAssets);
      yield* router.add("GET", "/*", handleRoot);
    })
  );

const DashboardPathGuardMiddleware = HttpRouter.middleware((httpEffect) =>
  Effect.gen(function* guardReservedPrefixes() {
    const request = yield* HttpServerRequest.HttpServerRequest;

    if (hasUnsafeRequest(request)) {
      return HttpServerResponse.empty({
        headers: TOKEN_SAFE_NOT_FOUND_HEADERS,
        status: 404,
      });
    }

    const pathname = extractRequestPathname(request);

    if (isNonDashboardPath(pathname)) {
      return HttpServerResponse.empty({
        headers: isTokenPublicPath(pathname)
          ? TOKEN_SAFE_NOT_FOUND_HEADERS
          : undefined,
        status: 404,
      });
    }

    return yield* httpEffect;
  })
).layer;

/**
 * Static and SPA dashboard routes, guarded so unknown subpaths or wrong HTTP
 * methods under API, image, and token-bearing public prefixes (`/unsubscribe/*`,
 * `/preferences/*`, `/confirm/*`, `/subscribe/*`, `/t/*`, `/legal/*`,
 * `/abuse/*`) return 404 with token-safe headers instead of falling back to the
 * dashboard `index.html`. Shared public assets (`/public-pages.css`,
 * `/public-pages.<hash>.css`, `/favicon.svg`, and `/mailquilt-logo-dark.png`)
 * are served from boot-preloaded memory buffers with precompressed `br`/`gzip`
 * and strong `ETag`s so `PUBLIC_PAGES_URL` never reaches wildcard static
 * serving and static asset hits perform zero `fs.stat()` syscalls.
 */
export const makeDashboardLive = (root: string) =>
  Layer.mergeAll(
    makeSharedPublicStaticRoutes(root).pipe(
      Layer.provide(OriginIsolationMiddleware)
    ),
    makeCachedDashboardStaticRoutes(root).pipe(
      Layer.provide(DashboardPathGuardMiddleware),
      Layer.provide(AppOriginIsolationMiddleware)
    )
  );

/**
 * Runs server boot under `observability` and catches any boot failure —
 * including when `observability` itself fails to build — logging it once as
 * scrubbed JSON via `JsonLoggingLive`. Pair with
 * `BunRuntime.runMain(effect, { disableErrorReporting: true })` so Effect
 * does not print a second unscrubbed copy to stderr.
 */
export const withBootFailureLogging = <A, E, R, EO, RO>(
  boot: Effect.Effect<A, E, R>,
  observability: Layer.Layer<R, EO, RO>,
  fallbackLogging: Layer.Layer<never> = JsonLoggingLive
) =>
  boot.pipe(
    Effect.provide(observability),
    Effect.tapCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.void
        : Effect.logError("Server boot failed", {
            cause: scrubLogText(Cause.pretty(cause)),
          })
    ),
    Effect.provide(fallbackLogging)
  );

/** Process split role selected by `MAILQUILT_RUNTIME_MODE`. */
export type RuntimeMode = "all" | "api" | "worker";

/** Default `MAILQUILT_RUNTIME_MODE` preserving single-container behavior. */
export const DEFAULT_RUNTIME_MODE: RuntimeMode = "all";

/**
 * Parses and validates `MAILQUILT_RUNTIME_MODE` (`"all"`, `"api"`, or
 * `"worker"`, case-insensitive and trimmed; unset or blank defaults to
 * `"all"`). Dies with a descriptive `Error` on invalid values.
 */
export const parseRuntimeMode = (raw: string | undefined) => {
  const normalized = raw?.trim().toLowerCase() ?? "";

  if (normalized === "" || normalized === "all") {
    return Effect.succeed<RuntimeMode>("all");
  }

  if (normalized === "api" || normalized === "worker") {
    return Effect.succeed<RuntimeMode>(normalized);
  }

  return Effect.die(
    new Error('MAILQUILT_RUNTIME_MODE must be "all", "api", or "worker".')
  );
};

/**
 * Reads and validates `MAILQUILT_RUNTIME_MODE` from the environment, failing
 * fast on invalid values before migrations run.
 */
export const readRuntimeMode = Effect.gen(function* readRuntimeModeFromEnv() {
  const raw = yield* Config.option(
    Config.String("MAILQUILT_RUNTIME_MODE")
  ).pipe(Effect.orDie);

  return yield* parseRuntimeMode(Option.getOrUndefined(raw));
});

/**
 * Orchestrates server startup and shutdown in strict order:
 *
 * 1. Validate all environment configuration layers before running migrations.
 * 2. Run database migrations (`migrate`).
 * 3. Build runtime ports (database pool, pg-boss, System Mailer).
 * 4. Bind and start the HTTP server before starting queue workers.
 * 5. Start queue workers last so SIGTERM stops worker polling first, then
 *    drains HTTP, System Mailer, and pg-boss inside the container grace period.
 */
export const runBootSequence = <C, P, EC, EM, EP, ES, EW>(steps: {
  readonly validateConfig: Layer.Layer<C, EC>;
  readonly migrate: Effect.Effect<void, EM>;
  readonly buildPorts: Layer.Layer<P, EP, NoInfer<C>>;
  readonly startServer: Layer.Layer<never, ES, NoInfer<C | P>>;
  readonly startWorkers: Layer.Layer<never, EW, NoInfer<C | P>>;
  readonly run?: Effect.Effect<void> | undefined;
}) =>
  Effect.scoped(
    Effect.gen(function* boot() {
      const configContext = yield* Layer.build(steps.validateConfig);

      yield* steps.migrate;

      const portsContext = yield* Layer.build(steps.buildPorts).pipe(
        Effect.provide(configContext)
      );

      const allContext = Layer.mergeAll(
        Layer.succeedContext(configContext),
        Layer.succeedContext(portsContext)
      );

      yield* Layer.build(steps.startServer).pipe(Effect.provide(allContext));
      yield* Layer.build(steps.startWorkers).pipe(Effect.provide(allContext));
      yield* steps.run ?? Effect.never;
    })
  );
