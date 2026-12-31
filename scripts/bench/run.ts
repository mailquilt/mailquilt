import { createHmac } from "node:crypto";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleepMs } from "node:timers/promises";
import { crc32, deflateRawSync } from "node:zlib";

import { SQL } from "bun";

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..");
const SERVER_ENTRY = path.join(REPO_ROOT, "apps", "server", "dist", "main.mjs");

const DASHBOARD_PUBLIC_CSS = path.join(
  REPO_ROOT,
  "apps",
  "dashboard",
  "dist",
  "client",
  "public-pages.css"
);

const POSTGRES_IMAGE =
  "postgres:18.7-alpine@sha256:ff64c9e3bdf8e2120107d3559de8db314e8305f7e38c5105903c6295876738ff";

const MAILPIT_IMAGE =
  "axllent/mailpit:v1.33.1@sha256:aef2aacc11f075ec0fb6874275ee4a421e688e11a96ebb296134d1735c7761ce";

const BENCH_METRICS_SECRET = "bench-metrics-secret-that-is-at-least-32-chars";
const BENCH_AUTH_SECRET = "bench-auth-secret-that-is-at-least-32-characters";
const BENCH_ENCRYPTION_KEYS = "1:BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=";
const BENCH_WEBHOOK_SECRET = "bench-smtp-webhook-signing-secret-32-chars";

const BENCH_DEV_DNS_RECORDS = JSON.stringify({
  "_dmarc.acme.example": { txt: ["v=DMARC1; p=reject"] },
  "acme.example": { txt: ["v=spf1 -all"] },
  "example.com": { mx: ["mail.example.com"] },
  "mailquilt._domainkey.acme.example": {
    txt: [
      "v=DKIM1; k=rsa; p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDwIRP/UC3SBsEmGqZ9ZJW3/DkM",
    ],
  },
});

const BENCH_ADMIN = {
  email: "bench@acme.example",
  name: "Bench Admin",
  password: "bench-admin-password-at-least-24-chars",
} as const;

const TRACKED_OPEN_PATTERN =
  /src="(?<url>https?:\/\/[^"/]+\/t\/o\?token=[^"]+)"/u;

const TRACKED_CLICK_PATTERN =
  /href="(?<url>https?:\/\/[^"/]+\/t\/c\?token=[^"]+)"/u;

const BYTES_PER_MIB = 1024 * 1024;
const IDLE_WINDOW_SECONDS = 10;
const HEALTH_POLL_INTERVAL_MS = 25;
const TRANSACTIONAL_WARMUP_COUNT = 3;
const TRANSACTIONAL_BURST_COUNT = 20;
const CAMPAIGN_RECIPIENT_COUNT = 200;
const NOISY_NEIGHBOR_TX_COUNT = 10;
const HTTP_BURST_WARMUP_REQUESTS = 5;
const PUBLIC_BURST_REQUESTS = 200;
const PUBLIC_BURST_CONCURRENCY = 20;
const WEBHOOK_BATCH_SIZE = 100;
const CSV_IMPORT_ROW_COUNT = 10_000;
const AUTH_BURST_REQUESTS = 200;
const AUTH_BURST_CONCURRENCY = 20;
const AUTH_BURST_WARMUP_REQUESTS = AUTH_BURST_CONCURRENCY * 2;

interface ZipEntryInput {
  readonly compress?: boolean;
  readonly content: string;
  readonly name: string;
}

interface BenchmarkReport {
  readonly capturedAt: string;
  readonly gitSha: string;
  readonly runtime: {
    readonly arch: string;
    readonly bunVersion: string;
    readonly platform: string;
  };
  readonly w1: {
    readonly idleDbQueriesPerSec: number;
    readonly idleEventLoopLagMs: number;
    readonly idleRssMb: number;
    readonly shutdownDrainMs: number;
    readonly warmBootMs: number;
  };
  readonly w2: {
    readonly campaign: {
      readonly count: number;
      readonly dbQueriesPerEmail: number;
      readonly durationMs: number;
      readonly emailsPerSec: number;
    };
    readonly transactional: {
      readonly count: number;
      readonly dbQueriesPerEmail: number;
      readonly durationMs: number;
      readonly emailsPerSec: number;
      readonly lagMaxMs: number;
      readonly lagMinMs: number;
      readonly lagP50Ms: number;
      readonly lagP95Ms: number;
    };
  };
  readonly w3: {
    readonly campaignCount: number;
    readonly txCount: number;
    readonly txLagMaxMs: number;
    readonly txLagMinMs: number;
    readonly txLagP50Ms: number;
    readonly txLagP95Ms: number;
  };
  readonly w4: {
    readonly clickBurst: {
      readonly concurrency: number;
      readonly dbQueriesPerReq: number;
      readonly maxMs: number;
      readonly minMs: number;
      readonly p50Ms: number;
      readonly p95Ms: number;
      readonly requests: number;
      readonly rps: number;
    };
    readonly openBurst: {
      readonly concurrency: number;
      readonly dbQueriesPerReq: number;
      readonly maxMs: number;
      readonly minMs: number;
      readonly p50Ms: number;
      readonly p95Ms: number;
      readonly requests: number;
      readonly rps: number;
    };
    readonly publicPagesCss: {
      readonly maxMs: number;
      readonly minMs: number;
      readonly p50Ms: number;
      readonly p95Ms: number;
      readonly requests: number;
      readonly rps: number;
      readonly transferBytes: number;
    };
    readonly smtpWebhook100: {
      readonly dbQueriesPerPost: number;
      readonly events: number;
      readonly latencyMs: number;
    };
  };
  readonly w5: {
    readonly csv10k: {
      readonly durationMs: number;
      readonly maxEventLoopLagMs: number;
      readonly maxHealthStallMs: number;
      readonly peakRssMb: number;
      readonly rows: number;
    };
    readonly mailchimpZip: {
      readonly compressedBytes: number;
      readonly durationMs: number;
      readonly maxEventLoopLagMs: number;
      readonly maxHealthStallMs: number;
      readonly peakRssMb: number;
      readonly rows: number;
      readonly uncompressedBytes: number;
    };
    readonly maxHealthStallMs: number;
    readonly peakRssMb: number;
    readonly totalDurationMs: number;
  };
  readonly w6: {
    readonly apiKeyContacts: {
      readonly concurrency: number;
      readonly dbQueriesPerReq: number;
      readonly maxMs: number;
      readonly minMs: number;
      readonly p50Ms: number;
      readonly p95Ms: number;
      readonly requests: number;
      readonly rps: number;
    };
    readonly sessionContacts: {
      readonly concurrency: number;
      readonly dbQueriesPerReq: number;
      readonly maxMs: number;
      readonly minMs: number;
      readonly p50Ms: number;
      readonly p95Ms: number;
      readonly requests: number;
      readonly rps: number;
    };
  };
}

const logStep = (message: string) => {
  process.stderr.write(`[bench] ${message}\n`);
};

const round2 = (value: number) => Math.round(value * 100) / 100;

const percentile = (values: readonly number[], ratio: number) => {
  if (values.length === 0) {
    return 0;
  }

  const sorted = [...values].toSorted((left, right) => left - right);

  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(sorted.length * ratio) - 1)
  );

  return sorted[index] ?? 0;
};

const minMax = (values: readonly number[]) => {
  if (values.length === 0) {
    return { max: 0, min: 0 };
  }

  let min = values[0] ?? 0;
  let max = min;

  for (const value of values) {
    if (value < min) {
      min = value;
    }

    if (value > max) {
      max = value;
    }
  }

  return { max, min };
};

interface JsonMapObject {
  readonly [key: string]: JsonFieldValue;
}

type JsonFieldValue =
  | string
  | number
  | boolean
  | null
  | JsonMapObject
  | readonly JsonFieldValue[];

const isJsonString = (value: JsonFieldValue | undefined): value is string =>
  Object.prototype.toString.call(value) === "[object String]";

const isJsonNumber = (value: JsonFieldValue | undefined): value is number =>
  Object.prototype.toString.call(value) === "[object Number]";

const isJsonObject = (
  value: JsonFieldValue | undefined
): value is JsonMapObject =>
  Object.prototype.toString.call(value) === "[object Object]";

const parseJsonObject = (text: string, label: string) => {
  const parsed: JsonFieldValue = JSON.parse(text);

  if (!isJsonObject(parsed)) {
    throw new Error(`Expected JSON object for ${label}`);
  }

  return new Map<string, JsonFieldValue>(Object.entries(parsed));
};

const readMapString = (
  fields: ReadonlyMap<string, JsonFieldValue>,
  key: string,
  label: string
) => {
  const value = fields.get(key);

  if (!isJsonString(value)) {
    throw new Error(`Expected string "${key}" in ${label}`);
  }

  return value;
};

const readMapOptionalString = (
  fields: ReadonlyMap<string, JsonFieldValue>,
  key: string
) => {
  const value = fields.get(key);

  return isJsonString(value) ? value : null;
};

const readMapNumber = (
  fields: ReadonlyMap<string, JsonFieldValue>,
  key: string
) => {
  const value = fields.get(key);

  return isJsonNumber(value) ? value : 0;
};

const parseIdResponse = (text: string, label: string) =>
  readMapString(parseJsonObject(text, label), "id", label);

const parseUrlResponse = (text: string, label: string) =>
  readMapString(parseJsonObject(text, label), "url", label);

const parseTokenResponse = (text: string, label: string) =>
  readMapString(parseJsonObject(text, label), "token", label);

const parseImportStatusResponse = (text: string) => {
  const fields = parseJsonObject(text, "contact import status");

  return {
    failureMessage: readMapOptionalString(fields, "failureMessage"),
    status: readMapString(fields, "status", "contact import status"),
  };
};

const parseMailpitListResponse = (text: string) => {
  const fields = parseJsonObject(text, "Mailpit list");
  const total = readMapNumber(fields, "total");
  const rawMessages = fields.get("messages");

  const messages: { readonly id: string; readonly recipient: string | null }[] =
    [];

  if (Array.isArray(rawMessages)) {
    for (const item of rawMessages) {
      if (!isJsonObject(item)) {
        continue;
      }

      const itemFields = new Map<string, JsonFieldValue>(Object.entries(item));
      const id = readMapOptionalString(itemFields, "ID");

      if (id === null) {
        continue;
      }

      const rawTo = itemFields.get("To");
      let recipient: string | null = null;

      if (Array.isArray(rawTo)) {
        const [firstTo] = rawTo;

        if (isJsonObject(firstTo)) {
          const toFields = new Map<string, JsonFieldValue>(
            Object.entries(firstTo)
          );

          recipient = readMapOptionalString(toFields, "Address");
        }
      }

      messages.push({ id, recipient });
    }
  }

  return { messages, total };
};

const parseMailpitHtmlResponse = (text: string) =>
  readMapOptionalString(parseJsonObject(text, "Mailpit detail"), "HTML") ?? "";

const parseMailpitFeedbackHeader = (text: string) => {
  const fields = parseJsonObject(text, "Mailpit headers");

  const values =
    fields.get("X-Mailquilt-Feedback") ?? fields.get("x-mailquilt-feedback");

  if (!Array.isArray(values)) {
    return null;
  }

  const [first] = values;

  return isJsonString(first) ? first : null;
};

const parseCliArgs = (argv: readonly string[]) => {
  let checkBudgets = false;
  let jsonOutputPath: string | null = null;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === "--check-budgets") {
      checkBudgets = true;
    } else if (arg === "--json") {
      const next = argv[index + 1];

      if (next === undefined || next.startsWith("--")) {
        throw new Error("--json requires an output file path.");
      }

      jsonOutputPath = next;
      index += 1;
    } else if (arg?.startsWith("--json=")) {
      jsonOutputPath = arg.slice("--json=".length);
    }
  }

  return { checkBudgets, jsonOutputPath };
};

interface BudgetEvaluation {
  readonly actual: string;
  readonly limit: string;
  readonly name: string;
  readonly ok: boolean;
  readonly tier: "cliff" | "deterministic";
}

const evaluateBenchmarkBudgets = (report: BenchmarkReport) =>
  [
    {
      actual: `${report.w1.idleDbQueriesPerSec} q/s`,
      limit: "<= 5 q/s",
      name: "W1 idle Postgres QPS",
      ok: report.w1.idleDbQueriesPerSec <= 5,
      tier: "deterministic",
    },
    {
      actual: `${report.w2.campaign.dbQueriesPerEmail} q/email`,
      limit: "<= 1.5 q/email",
      name: "W2b campaign DB queries/email",
      ok: report.w2.campaign.dbQueriesPerEmail <= 1.5,
      tier: "deterministic",
    },
    {
      actual: `${report.w2.transactional.dbQueriesPerEmail} q/email`,
      limit: "<= 22 q/email",
      name: "W2a transactional DB queries/email",
      ok: report.w2.transactional.dbQueriesPerEmail <= 22,
      tier: "deterministic",
    },
    {
      actual: `${report.w4.openBurst.dbQueriesPerReq} q/req`,
      limit: "<= 0.1 q/req",
      name: "W4a /t/o DB queries/req",
      ok: report.w4.openBurst.dbQueriesPerReq <= 0.1,
      tier: "deterministic",
    },
    {
      actual: `${report.w4.clickBurst.dbQueriesPerReq} q/req`,
      limit: "<= 0.1 q/req",
      name: "W4b /t/c DB queries/req",
      ok: report.w4.clickBurst.dbQueriesPerReq <= 0.1,
      tier: "deterministic",
    },
    {
      actual: `${report.w4.publicPagesCss.transferBytes} B`,
      limit: "<= 32768 B",
      name: "W4c /public-pages.css raw size",
      ok: report.w4.publicPagesCss.transferBytes <= 32_768,
      tier: "deterministic",
    },
    {
      actual: `${report.w4.smtpWebhook100.dbQueriesPerPost} queries`,
      limit: "<= 16 queries",
      name: "W4d 100-event SMTP webhook queries",
      ok: report.w4.smtpWebhook100.dbQueriesPerPost <= 16,
      tier: "deterministic",
    },
    {
      actual: `${report.w6.sessionContacts.dbQueriesPerReq} q/req`,
      limit: "<= 8 q/req",
      name: "W6a signed-in GET /contacts queries/req",
      ok: report.w6.sessionContacts.dbQueriesPerReq <= 8,
      tier: "deterministic",
    },
    {
      actual: `${report.w6.apiKeyContacts.dbQueriesPerReq} q/req`,
      limit: "<= 8 q/req",
      name: "W6b API-key GET /contacts queries/req",
      ok: report.w6.apiKeyContacts.dbQueriesPerReq <= 8,
      tier: "deterministic",
    },
    {
      actual: `${report.w1.idleRssMb} MB`,
      limit: "<= 220 MB",
      name: "W1 idle RSS",
      ok: report.w1.idleRssMb <= 220,
      tier: "cliff",
    },
    {
      actual: `${report.w1.shutdownDrainMs} ms`,
      limit: "<= 500 ms",
      name: "W1 SIGTERM drain",
      ok: report.w1.shutdownDrainMs <= 500,
      tier: "cliff",
    },
    {
      actual: `${report.w2.transactional.lagP95Ms} ms`,
      limit: "<= 2500 ms",
      name: "W2a transactional p95 lag",
      ok: report.w2.transactional.lagP95Ms <= 2500,
      tier: "cliff",
    },
    {
      actual: `${report.w2.campaign.emailsPerSec} emails/s`,
      limit: ">= 200 emails/s",
      name: "W2b campaign throughput",
      ok: report.w2.campaign.emailsPerSec >= 200,
      tier: "cliff",
    },
    {
      actual: `${report.w3.txLagP95Ms} ms`,
      limit: "<= 500 ms",
      name: "W3 noisy-neighbor transactional p95 lag",
      ok: report.w3.txLagP95Ms <= 500,
      tier: "cliff",
    },
    {
      actual: `${report.w4.openBurst.rps} RPS`,
      limit: ">= 1500 RPS",
      name: "W4a /t/o burst RPS",
      ok: report.w4.openBurst.rps >= 1500,
      tier: "cliff",
    },
    {
      actual: `${report.w4.clickBurst.rps} RPS`,
      limit: ">= 2000 RPS",
      name: "W4b /t/c burst RPS",
      ok: report.w4.clickBurst.rps >= 2000,
      tier: "cliff",
    },
    {
      actual: `${report.w4.smtpWebhook100.latencyMs} ms`,
      limit: "<= 150 ms",
      name: "W4d 100-event SMTP webhook latency",
      ok: report.w4.smtpWebhook100.latencyMs <= 150,
      tier: "cliff",
    },
    {
      actual: `${report.w5.csv10k.durationMs} ms`,
      limit: "<= 8000 ms",
      name: "W5a 10k CSV import duration",
      ok: report.w5.csv10k.durationMs <= 8000,
      tier: "cliff",
    },
    {
      actual: `${report.w5.mailchimpZip.durationMs} ms`,
      limit: "<= 35000 ms",
      name: "W5b 42k Mailchimp ZIP duration",
      ok: report.w5.mailchimpZip.durationMs <= 35_000,
      tier: "cliff",
    },
    {
      actual: `${report.w5.maxHealthStallMs} ms`,
      limit: "<= 150 ms",
      name: "W5 max /health stall during imports",
      ok: report.w5.maxHealthStallMs <= 150,
      tier: "cliff",
    },
    {
      actual: `${report.w5.peakRssMb} MB`,
      limit: "<= 450 MB",
      name: "W5 peak RSS during imports",
      ok: report.w5.peakRssMb <= 450,
      tier: "cliff",
    },
    {
      actual: `${report.w6.sessionContacts.rps} RPS`,
      limit: ">= 150 RPS",
      name: "W6a signed-in GET /contacts RPS",
      ok: report.w6.sessionContacts.rps >= 150,
      tier: "cliff",
    },
    {
      actual: `${report.w6.apiKeyContacts.rps} RPS`,
      limit: ">= 150 RPS",
      name: "W6b API-key GET /contacts RPS",
      ok: report.w6.apiKeyContacts.rps >= 150,
      tier: "cliff",
    },
  ] satisfies readonly BudgetEvaluation[];

const runCommandCapture = async (command: string, args: readonly string[]) => {
  const proc = Bun.spawn([command, ...args], {
    cwd: REPO_ROOT,
    stderr: "pipe",
    stdout: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  if (exitCode !== 0) {
    throw new Error(
      `${command} ${args.join(" ")} exited with code ${String(exitCode)}: ${stderr.trim()}`
    );
  }

  return stdout.trim();
};

const allocateFreePort = () => {
  const server = Bun.serve({
    fetch: () => new Response("ok"),
    hostname: "127.0.0.1",
    port: 0,
  });

  const { port } = server;

  server.stop(true);

  if (port === undefined) {
    throw new Error("Could not allocate an ephemeral localhost port.");
  }

  return port;
};

const pollUntil = async <T>(
  check: () => Promise<T | null>,
  timeoutMs: number,
  intervalMs: number,
  timeoutMessage: string
) => {
  const deadline = performance.now() + timeoutMs;

  while (performance.now() < deadline) {
    // oxlint-disable-next-line no-await-in-loop -- polling checks sequentially until condition holds or deadline expires.
    const result = await check();

    if (result !== null) {
      return result;
    }

    // oxlint-disable-next-line no-await-in-loop -- polling backs off between sequential readiness probes.
    await sleepMs(intervalMs);
  }

  throw new Error(timeoutMessage);
};

const waitForPostgres = async (databaseUrl: string, timeoutMs = 45_000) => {
  await pollUntil(
    async () => {
      const probe = new SQL({ max: 1, url: databaseUrl });

      try {
        await probe`SELECT 1`;
        await probe.close({ timeout: 2 });

        return true;
      } catch {
        await probe.close({ timeout: 1 }).catch(() => null);

        return null;
      }
    },
    timeoutMs,
    200,
    "Timed out waiting for Docker Postgres to become ready."
  );
};

const waitForHttpOk = async (
  url: string,
  timeoutMs = 30_000,
  intervalMs = 20
) => {
  const startedAt = performance.now();

  return await pollUntil(
    async () => {
      try {
        const response = await fetch(url);

        if (response.status === 200) {
          return performance.now() - startedAt;
        }
      } catch {
        return null;
      }

      return null;
    },
    timeoutMs,
    intervalMs,
    `Timed out waiting for 200 OK from ${url}.`
  );
};

const MINIMAL_ENV_KEYS = ["PATH", "HOME", "TMPDIR", "TZ"] as const;

const SERVER_STDERR_MAX_CHARS = 64 * 1024;

const serverStderrBuffers = new WeakMap<Bun.Subprocess, { text: string }>();

const syntheticClientIp = (octet: number, index: number) =>
  `198.51.${octet}.${(index % 250) + 1}`;

const drainServerStderr = async (
  stream: ReadableStream<Uint8Array>,
  buffer: { text: string }
) => {
  const decoder = new TextDecoder();
  const reader = stream.getReader();

  let streamFailed = false;

  try {
    while (true) {
      // oxlint-disable-next-line no-await-in-loop -- stream chunks must be drained sequentially.
      const { done, value } = await reader.read();

      if (done) {
        break;
      }

      buffer.text += decoder.decode(value, { stream: true });

      if (buffer.text.length > SERVER_STDERR_MAX_CHARS) {
        buffer.text = buffer.text.slice(-SERVER_STDERR_MAX_CHARS);
      }
    }

    buffer.text += decoder.decode();
  } catch {
    streamFailed = true;
  } finally {
    reader.releaseLock();
  }

  return streamFailed;
};

const spawnMailquiltServer = (env: Readonly<Record<string, string>>) => {
  const minimalEnv: Record<string, string> = {};

  for (const key of MINIMAL_ENV_KEYS) {
    const value = process.env[key];

    if (value !== undefined) {
      minimalEnv[key] = value;
    }
  }

  const proc = Bun.spawn(["bun", SERVER_ENTRY], {
    cwd: REPO_ROOT,
    env: {
      ...minimalEnv,
      ...env,
    },
    stderr: "pipe",
    stdout: "ignore",
  });

  const buffer = { text: "" };
  serverStderrBuffers.set(proc, buffer);
  void drainServerStderr(proc.stderr, buffer);

  return proc;
};

const waitForServerReady = async (
  proc: Bun.Subprocess,
  url: string,
  timeoutMs: number,
  intervalMs: number
) => {
  try {
    return await waitForHttpOk(url, timeoutMs, intervalMs);
  } catch (error) {
    const stderr = serverStderrBuffers.get(proc)?.text.trim() ?? "";
    const detail = stderr.length > 0 ? `\nServer stderr:\n${stderr}` : "";
    const message = error instanceof Error ? error.message : String(error);

    throw new Error(`${message}${detail}`, { cause: error });
  }
};

const stopServerGracefully = async (
  proc: Bun.Subprocess,
  timeoutMs = 20_000
) => {
  if (proc.exitCode !== null) {
    return 0;
  }

  const startedAt = performance.now();

  proc.kill("SIGTERM");

  const outcome = await Promise.race([
    proc.exited.then(() => "exited" as const),
    sleepMs(timeoutMs).then(() => "timeout" as const),
  ]);

  if (outcome === "timeout") {
    proc.kill("SIGKILL");
    await proc.exited;
    throw new Error(`Server did not exit within ${timeoutMs}ms of SIGTERM`);
  }

  return performance.now() - startedAt;
};

const resetPgStatStatements = async (sql: SQL) => {
  await sql`SELECT pg_stat_statements_reset()`;
};

const readPgStatSummary = async (sql: SQL) => {
  const rows: readonly {
    readonly total_calls: string;
    readonly total_exec_ms: string;
  }[] = await sql`
    SELECT
      COALESCE(SUM(calls), 0)::text AS total_calls,
      COALESCE(SUM(total_exec_time), 0)::text AS total_exec_ms
    FROM pg_stat_statements
    WHERE query NOT ILIKE '%pg_stat_statements%'
  `;

  const [row] = rows;

  return {
    totalCalls: Number(row?.total_calls ?? 0),
    totalExecMs: Number(row?.total_exec_ms ?? 0),
  };
};

const parsePrometheusGauge = (body: string, metricName: string) => {
  const prefix = `${metricName} `;

  for (const line of body.split("\n")) {
    if (line.startsWith(prefix)) {
      const value = Number(line.slice(prefix.length).trim());

      if (Number.isFinite(value)) {
        return value;
      }
    }
  }

  return 0;
};

const scrapeMetrics = async (baseUrl: string, secret: string) => {
  const response = await fetch(`${baseUrl}/api/internal/metrics`, {
    headers: { authorization: `Bearer ${secret}` },
  });

  if (response.status !== 200) {
    throw new Error(
      `Expected 200 from /api/internal/metrics, got ${response.status}`
    );
  }

  const body = await response.text();

  const rssBytes = parsePrometheusGauge(
    body,
    "mailquilt_process_memory_rss_bytes"
  );

  const heapUsedBytes = parsePrometheusGauge(
    body,
    "mailquilt_process_memory_heap_used_bytes"
  );

  const eventLoopLagMs = parsePrometheusGauge(
    body,
    "mailquilt_event_loop_lag_ms"
  );

  return {
    eventLoopLagMs,
    heapUsedMb: rssBytes > 0 ? heapUsedBytes / BYTES_PER_MIB : 0,
    rssMb: rssBytes / BYTES_PER_MIB,
  };
};

const apiRequestText = async (
  baseUrl: string,
  pathname: string,
  options: {
    readonly auth?: { readonly cookie?: string; readonly bearer?: string };
    readonly body?: object;
    readonly expectedStatuses?: readonly number[];
    readonly method?: string;
  } = {}
) => {
  const headers = new Headers();

  if (options.auth?.bearer === undefined) {
    headers.set("origin", baseUrl);
  }

  if (options.auth?.cookie !== undefined) {
    headers.set("cookie", options.auth.cookie);
  }

  if (options.auth?.bearer !== undefined) {
    headers.set("authorization", `Bearer ${options.auth.bearer}`);
  }

  if (options.body !== undefined) {
    headers.set("content-type", "application/json");
  }

  const response = await fetch(`${baseUrl}${pathname}`, {
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    headers,
    method: options.method ?? "GET",
  });

  const expected = options.expectedStatuses ?? [200, 201, 202, 204];

  if (!expected.includes(response.status)) {
    const text = await response.text();

    throw new Error(
      `${options.method ?? "GET"} ${pathname} failed with ${response.status}: ${text}`
    );
  }

  if (response.status === 204) {
    return "";
  }

  return await response.text();
};

const clearMailpit = async (mailpitUrl: string) => {
  const response = await fetch(`${mailpitUrl}/api/v1/messages`, {
    method: "DELETE",
  });

  if (!response.ok) {
    throw new Error(`Failed to clear Mailpit: ${response.status}`);
  }
};

const mailpitMessageCount = async (mailpitUrl: string) => {
  const response = await fetch(`${mailpitUrl}/api/v1/messages?limit=1`);

  if (!response.ok) {
    throw new Error(`Mailpit list failed: ${response.status}`);
  }

  const text = await response.text();

  return parseMailpitListResponse(text).total;
};

const waitForMailpitCount = async (
  mailpitUrl: string,
  expectedCount: number,
  timeoutMs = 90_000
) =>
  await pollUntil(
    async () => {
      const count = await mailpitMessageCount(mailpitUrl);

      return count >= expectedCount ? performance.now() : null;
    },
    timeoutMs,
    50,
    `Timed out waiting for ${expectedCount} messages in Mailpit.`
  );

const runConcurrentPool = async <T>(
  total: number,
  concurrency: number,
  worker: (index: number) => Promise<T>
) => {
  const results: T[] = [];
  let cursor = 0;

  const runners = Array.from(
    { length: Math.min(total, concurrency) },
    async () => {
      while (cursor < total) {
        const current = cursor;

        cursor += 1;

        // oxlint-disable-next-line no-await-in-loop -- fixed-concurrency worker loop intentionally awaits one task per slot at a time.
        results[current] = await worker(current);
      }
    }
  );

  await Promise.all(runners);

  return results;
};

const buildZipBytes = (entries: readonly ZipEntryInput[]) => {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let localOffset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const rawBytes = encoder.encode(entry.content);
    const method = entry.compress === true ? 8 : 0;

    const payload =
      method === 8 ? new Uint8Array(deflateRawSync(rawBytes)) : rawBytes;

    const checksum = crc32(rawBytes);

    const lfh = new Uint8Array(30 + nameBytes.byteLength);
    const lfhView = new DataView(lfh.buffer);

    lfhView.setUint32(0, 0x04_03_4b_50, true);
    lfhView.setUint16(4, 20, true);
    lfhView.setUint16(8, method, true);
    lfhView.setUint32(14, checksum, true);
    lfhView.setUint32(18, payload.byteLength, true);
    lfhView.setUint32(22, rawBytes.byteLength, true);
    lfhView.setUint16(26, nameBytes.byteLength, true);
    lfh.set(nameBytes, 30);

    const cdh = new Uint8Array(46 + nameBytes.byteLength);
    const cdhView = new DataView(cdh.buffer);

    cdhView.setUint32(0, 0x02_01_4b_50, true);
    cdhView.setUint16(4, 3 * 256 + 20, true);
    cdhView.setUint16(6, 20, true);
    cdhView.setUint16(10, method, true);
    cdhView.setUint32(16, checksum, true);
    cdhView.setUint32(20, payload.byteLength, true);
    cdhView.setUint32(24, rawBytes.byteLength, true);
    cdhView.setUint16(28, nameBytes.byteLength, true);
    cdhView.setUint32(38, 0o10_0644 * 65_536, true);
    cdhView.setUint32(42, localOffset, true);
    cdh.set(nameBytes, 46);

    localParts.push(lfh, payload);
    centralParts.push(cdh);
    localOffset += lfh.byteLength + payload.byteLength;
  }

  let cdSize = 0;

  for (const part of centralParts) {
    cdSize += part.byteLength;
  }

  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);

  eocdView.setUint32(0, 0x06_05_4b_50, true);
  eocdView.setUint16(8, entries.length, true);
  eocdView.setUint16(10, entries.length, true);
  eocdView.setUint32(12, cdSize, true);
  eocdView.setUint32(16, localOffset, true);

  const archive = new Uint8Array(localOffset + cdSize + eocd.byteLength);
  let cursor = 0;

  for (const part of [...localParts, ...centralParts, eocd]) {
    archive.set(part, cursor);
    cursor += part.byteLength;
  }

  return archive;
};

const buildCsvContent = (rowCount: number, prefix: string) => {
  const lines = ["email,first_name"];

  for (let index = 0; index < rowCount; index += 1) {
    lines.push(`${prefix}-${index}@example.com,Member${index}`);
  }

  return lines.join("\n");
};

const buildMailchimpZipFixture = () => {
  const padding = "bench_profile_note_for_realistic_audience_export_payload";
  const subscribedLines = ["Email Address,First Name,Last Name,NOTES,TAGS"];

  for (let index = 0; index < 36_000; index += 1) {
    subscribedLines.push(
      `mc-sub-${index}@example.com,First${index},Last${index},${padding}_${index},"""BenchVIP"",""Wave0"""`
    );
  }

  const unsubscribedLines = ["Email Address,First Name,Last Name,UNSUB_REASON"];

  for (let index = 0; index < 4000; index += 1) {
    unsubscribedLines.push(
      `mc-unsub-${index}@example.com,Unsub${index},User${index},No longer interested in newsletter updates`
    );
  }

  const cleanedLines = ["Email Address,First Name,Last Name,CLEAN_TIME"];

  for (let index = 0; index < 2000; index += 1) {
    cleanedLines.push(
      `mc-clean-${index}@example.com,Clean${index},User${index},2026-10-01 12:00:00`
    );
  }

  const subscribedCsv = subscribedLines.join("\n");
  const unsubscribedCsv = unsubscribedLines.join("\n");
  const cleanedCsv = cleanedLines.join("\n");

  const uncompressedBytes =
    Buffer.byteLength(subscribedCsv, "utf-8") +
    Buffer.byteLength(unsubscribedCsv, "utf-8") +
    Buffer.byteLength(cleanedCsv, "utf-8");

  const zipBytes = buildZipBytes([
    {
      compress: true,
      content: subscribedCsv,
      name: "audience_export/subscribed_members_export_bench.csv",
    },
    {
      compress: true,
      content: unsubscribedCsv,
      name: "audience_export/unsubscribed_members_export_bench.csv",
    },
    {
      compress: true,
      content: cleanedCsv,
      name: "audience_export/cleaned_members_export_bench.csv",
    },
  ]);

  return {
    compressedBytes: zipBytes.byteLength,
    rows: 42_000,
    uncompressedBytes,
    zipBytes,
  };
};

const waitForContactImportCompleted = async (
  baseUrl: string,
  orgId: string,
  importId: string,
  bearer: string,
  timeoutMs = 120_000
) => {
  await pollUntil(
    async () => {
      const stateText = await apiRequestText(
        baseUrl,
        `/api/organizations/${orgId}/contact-imports/${importId}`,
        {
          auth: { bearer },
        }
      );

      const { failureMessage, status } = parseImportStatusResponse(stateText);

      if (status === "completed") {
        return true;
      }

      if (status === "failed") {
        throw new Error(
          `Contact import ${importId} failed: ${failureMessage ?? "unknown error"}`
        );
      }

      return null;
    },
    timeoutMs,
    150,
    `Timed out waiting for contact import ${importId}.`
  );
};

const monitorHealthAndMetrics = async <T>(
  baseUrl: string,
  secret: string,
  run: () => Promise<T>
) => {
  const controller = new AbortController();
  let maxHealthStallMs = 0;
  let peakRssMb = 0;
  let maxEventLoopLagMs = 0;
  let monitorFailure: Error | null = null;

  const recordMonitorFailure = (label: string, message: string) => {
    if (controller.signal.aborted || monitorFailure !== null) {
      return;
    }

    monitorFailure = new Error(`${label}: ${message}`);
  };

  const healthLoop = async () => {
    while (!controller.signal.aborted) {
      const startedAt = performance.now();

      try {
        // oxlint-disable-next-line no-await-in-loop -- sequential 25ms health probe measures event-loop stall duration.
        const response = await fetch(`${baseUrl}/health`, {
          signal: controller.signal,
        });

        // oxlint-disable-next-line no-await-in-loop -- drain probe response before recording elapsed latency.
        await response.arrayBuffer();

        if (response.status !== 200) {
          recordMonitorFailure(
            "Health probe failed",
            `expected status 200, got ${response.status}`
          );
          break;
        }
      } catch (error) {
        recordMonitorFailure(
          "Health probe failed",
          error instanceof Error ? error.message : String(error)
        );
        break;
      }

      const elapsedMs = performance.now() - startedAt;

      if (elapsedMs > maxHealthStallMs) {
        maxHealthStallMs = elapsedMs;
      }

      try {
        // oxlint-disable-next-line no-await-in-loop -- sleep between periodic health probes.
        await sleepMs(HEALTH_POLL_INTERVAL_MS, null, {
          signal: controller.signal,
        });
      } catch {
        break;
      }
    }
  };

  const metricsLoop = async () => {
    while (!controller.signal.aborted) {
      try {
        // oxlint-disable-next-line no-await-in-loop -- periodic RSS and event-loop lag scrape loop.
        const sample = await scrapeMetrics(baseUrl, secret);

        if (sample.rssMb > peakRssMb) {
          peakRssMb = sample.rssMb;
        }

        if (sample.eventLoopLagMs > maxEventLoopLagMs) {
          maxEventLoopLagMs = sample.eventLoopLagMs;
        }
      } catch (error) {
        recordMonitorFailure(
          "Metrics scrape failed",
          error instanceof Error ? error.message : String(error)
        );
        break;
      }

      try {
        // oxlint-disable-next-line no-await-in-loop -- sleep between periodic metrics scrapes.
        await sleepMs(200, null, { signal: controller.signal });
      } catch {
        break;
      }
    }
  };

  const healthTask = healthLoop();
  const metricsTask = metricsLoop();

  try {
    const result = await run();
    controller.abort();
    await Promise.all([healthTask, metricsTask]);

    if (monitorFailure !== null) {
      throw monitorFailure;
    }

    const finalSample = await scrapeMetrics(baseUrl, secret);

    if (finalSample.rssMb > peakRssMb) {
      peakRssMb = finalSample.rssMb;
    }

    if (finalSample.eventLoopLagMs > maxEventLoopLagMs) {
      maxEventLoopLagMs = finalSample.eventLoopLagMs;
    }

    return {
      maxEventLoopLagMs,
      maxHealthStallMs,
      peakRssMb,
      result,
    };
  } finally {
    controller.abort();
    await Promise.all([healthTask, metricsTask]);
  }
};

const queryTransactionalLagsMs = async (
  sql: SQL,
  ids: readonly string[],
  timeoutMs = 15_000
) =>
  await pollUntil(
    async () => {
      const rows: readonly {
        readonly lag_ms: string | null;
        readonly status: string;
      }[] = await sql`
        SELECT
          status,
          EXTRACT(EPOCH FROM (sent_at - created_at)) * 1000 AS lag_ms
        FROM transactional_messages
        WHERE id = ANY(${ids})
      `;

      const allSent =
        rows.length === ids.length &&
        rows.every((row) => row.status === "sent" && row.lag_ms !== null);

      if (!allSent) {
        return null;
      }

      return rows.map((row) => Math.max(0, Number(row.lag_ms ?? 0)));
    },
    timeoutMs,
    50,
    "Timed out waiting for transactional_messages sent_at rows."
  );

const extractCampaignArtifactsFromMailpit = async (
  mailpitUrl: string,
  limit: number
) => {
  const listResponse = await fetch(
    `${mailpitUrl}/api/v1/messages?limit=${limit}`
  );

  if (!listResponse.ok) {
    throw new Error(`Mailpit list failed: ${listResponse.status}`);
  }

  const { messages } = parseMailpitListResponse(await listResponse.text());
  const openUrls: string[] = [];
  const clickUrls: string[] = [];

  const webhookTargets: {
    readonly feedbackToken: string;
    readonly recipient: string;
  }[] = [];

  const artifacts = await runConcurrentPool(
    messages.length,
    10,
    async (index) => {
      const summary = messages[index];

      if (summary === undefined) {
        return null;
      }

      const [detailResponse, headersResponse] = await Promise.all([
        fetch(`${mailpitUrl}/api/v1/message/${summary.id}`),
        fetch(`${mailpitUrl}/api/v1/message/${summary.id}/headers`),
      ]);

      let openUrl: string | null = null;
      let clickUrl: string | null = null;
      let feedbackToken: string | null = null;

      if (detailResponse.ok) {
        const html = parseMailpitHtmlResponse(await detailResponse.text());
        const openMatch = TRACKED_OPEN_PATTERN.exec(html);

        if (openMatch?.groups?.url !== undefined) {
          openUrl = openMatch.groups.url;
        }

        const clickMatch = TRACKED_CLICK_PATTERN.exec(html);

        if (clickMatch?.groups?.url !== undefined) {
          clickUrl = clickMatch.groups.url;
        }
      }

      if (headersResponse.ok) {
        feedbackToken = parseMailpitFeedbackHeader(
          await headersResponse.text()
        );
      }

      return { clickUrl, feedbackToken, openUrl, recipient: summary.recipient };
    }
  );

  for (const item of artifacts) {
    if (item === null) {
      continue;
    }

    if (item.openUrl !== null) {
      openUrls.push(item.openUrl);
    }

    if (item.clickUrl !== null) {
      clickUrls.push(item.clickUrl);
    }

    if (item.feedbackToken !== null && item.recipient !== null) {
      webhookTargets.push({
        feedbackToken: item.feedbackToken,
        recipient: item.recipient,
      });
    }
  }

  return { clickUrls, openUrls, webhookTargets };
};

const formatMarkdownReport = (report: BenchmarkReport) => {
  const lines = [
    `## Benchmark Results (${report.gitSha})`,
    "",
    `Captured: \`${report.capturedAt}\` · Runtime: Bun \`${report.runtime.bunVersion}\` (${report.runtime.platform}/${report.runtime.arch})`,
    "",
    "| Workload | Metric | Value |",
    "| --- | --- | ---: |",
    `| **W1 Boot, Idle & Shutdown** | Warm boot to \`/health\` 200 | ${round2(report.w1.warmBootMs)} ms |`,
    `| W1 | Idle RSS | ${round2(report.w1.idleRssMb)} MB |`,
    `| W1 | Idle event-loop lag | ${round2(report.w1.idleEventLoopLagMs)} ms |`,
    `| W1 | Idle Postgres queries/sec (${IDLE_WINDOW_SECONDS}s) | ${round2(report.w1.idleDbQueriesPerSec)} q/s |`,
    `| W1 | Graceful \`SIGTERM\` drain | ${round2(report.w1.shutdownDrainMs)} ms |`,
    `| **W2a Transactional Burst (${report.w2.transactional.count})** | Throughput | ${round2(report.w2.transactional.emailsPerSec)} emails/s |`,
    `| W2a | Enqueue-to-sent lag p50 / p95 (min–max) | ${round2(report.w2.transactional.lagP50Ms)} / ${round2(report.w2.transactional.lagP95Ms)} ms (${round2(report.w2.transactional.lagMinMs)}–${round2(report.w2.transactional.lagMaxMs)} ms) |`,
    `| W2a | DB queries / email | ${round2(report.w2.transactional.dbQueriesPerEmail)} |`,
    `| **W2b Campaign Send (${report.w2.campaign.count})** | Throughput | ${round2(report.w2.campaign.emailsPerSec)} emails/s |`,
    `| W2b | Total send duration | ${round2(report.w2.campaign.durationMs)} ms |`,
    `| W2b | DB queries / email | ${round2(report.w2.campaign.dbQueriesPerEmail)} |`,
    `| **W3 Noisy Neighbor (${report.w3.txCount} tx during ${report.w3.campaignCount} campaign)** | Transactional lag p50 / p95 (min–max) | ${round2(report.w3.txLagP50Ms)} / ${round2(report.w3.txLagP95Ms)} ms (${round2(report.w3.txLagMinMs)}–${round2(report.w3.txLagMaxMs)} ms) |`,
    `| **W4a Open Burst (\`/t/o\`, ${report.w4.openBurst.requests} @ c=${report.w4.openBurst.concurrency})** | RPS · p50 / p95 (min–max) · DB q/req | ${round2(report.w4.openBurst.rps)} RPS · ${round2(report.w4.openBurst.p50Ms)} / ${round2(report.w4.openBurst.p95Ms)} ms (${round2(report.w4.openBurst.minMs)}–${round2(report.w4.openBurst.maxMs)} ms) · ${round2(report.w4.openBurst.dbQueriesPerReq)} q/req |`,
    `| **W4b Click Burst (\`/t/c\`, ${report.w4.clickBurst.requests} @ c=${report.w4.clickBurst.concurrency})** | RPS · p50 / p95 (min–max) · DB q/req | ${round2(report.w4.clickBurst.rps)} RPS · ${round2(report.w4.clickBurst.p50Ms)} / ${round2(report.w4.clickBurst.p95Ms)} ms (${round2(report.w4.clickBurst.minMs)}–${round2(report.w4.clickBurst.maxMs)} ms) · ${round2(report.w4.clickBurst.dbQueriesPerReq)} q/req |`,
    `| **W4c \`/public-pages.css\`** | Transfer size · RPS · p50 / p95 (min–max) | ${report.w4.publicPagesCss.transferBytes} B · ${round2(report.w4.publicPagesCss.rps)} RPS · ${round2(report.w4.publicPagesCss.p50Ms)} / ${round2(report.w4.publicPagesCss.p95Ms)} ms (${round2(report.w4.publicPagesCss.minMs)}–${round2(report.w4.publicPagesCss.maxMs)} ms) |`,
    `| **W4d Signed SMTP Webhook (${report.w4.smtpWebhook100.events} events)** | Latency · DB queries/POST | ${round2(report.w4.smtpWebhook100.latencyMs)} ms · ${round2(report.w4.smtpWebhook100.dbQueriesPerPost)} queries |`,
    `| **W5a CSV Import (${report.w5.csv10k.rows} rows)** | Duration · Peak RSS · Max \`/health\` stall | ${round2(report.w5.csv10k.durationMs)} ms · ${round2(report.w5.csv10k.peakRssMb)} MB · ${round2(report.w5.csv10k.maxHealthStallMs)} ms |`,
    `| **W5b Mailchimp ZIP (${round2(report.w5.mailchimpZip.uncompressedBytes / BYTES_PER_MIB)} MiB raw / ${round2(report.w5.mailchimpZip.compressedBytes / BYTES_PER_MIB)} MiB zip)** | Duration · Peak RSS · Max \`/health\` stall | ${round2(report.w5.mailchimpZip.durationMs)} ms · ${round2(report.w5.mailchimpZip.peakRssMb)} MB · ${round2(report.w5.mailchimpZip.maxHealthStallMs)} ms |`,
    `| **W5 Combined Imports** | Total duration · Peak RSS · Max \`/health\` stall | ${round2(report.w5.totalDurationMs)} ms · ${round2(report.w5.peakRssMb)} MB · ${round2(report.w5.maxHealthStallMs)} ms |`,
    `| **W6a Signed-In Contacts (${report.w6.sessionContacts.requests} @ c=${report.w6.sessionContacts.concurrency})** | RPS · p50 / p95 (min–max) · DB q/req | ${round2(report.w6.sessionContacts.rps)} RPS · ${round2(report.w6.sessionContacts.p50Ms)} / ${round2(report.w6.sessionContacts.p95Ms)} ms (${round2(report.w6.sessionContacts.minMs)}–${round2(report.w6.sessionContacts.maxMs)} ms) · ${round2(report.w6.sessionContacts.dbQueriesPerReq)} q/req |`,
    `| **W6b Hot API-Key Contacts (${report.w6.apiKeyContacts.requests} @ c=${report.w6.apiKeyContacts.concurrency})** | RPS · p50 / p95 (min–max) · DB q/req | ${round2(report.w6.apiKeyContacts.rps)} RPS · ${round2(report.w6.apiKeyContacts.p50Ms)} / ${round2(report.w6.apiKeyContacts.p95Ms)} ms (${round2(report.w6.apiKeyContacts.minMs)}–${round2(report.w6.apiKeyContacts.maxMs)} ms) · ${round2(report.w6.apiKeyContacts.dbQueriesPerReq)} q/req |`,
    "",
  ];

  return lines.join("\n");
};

const assertBuiltArtifacts = () => {
  if (!existsSync(SERVER_ENTRY)) {
    throw new Error(
      `Missing ${SERVER_ENTRY}. Build the server first: bun --filter server build`
    );
  }

  if (!existsSync(DASHBOARD_PUBLIC_CSS)) {
    throw new Error(
      `Missing ${DASHBOARD_PUBLIC_CSS}. Build the dashboard first: bun --filter dashboard build`
    );
  }
};

const runBenchmark = async () => {
  const { checkBudgets, jsonOutputPath } = parseCliArgs(process.argv.slice(2));

  assertBuiltArtifacts();

  const gitSha = await runCommandCapture("git", [
    "rev-parse",
    "--short",
    "HEAD",
  ]);

  const pgPort = allocateFreePort();
  const mailpitSmtpPort = allocateFreePort();
  const mailpitHttpPort = allocateFreePort();
  const serverPort = allocateFreePort();

  const databaseUrl = `postgres://mailquilt:bench-pass@127.0.0.1:${pgPort}/mailquilt`;
  const mailpitUrl = `http://127.0.0.1:${mailpitHttpPort}`;
  const baseUrl = `http://127.0.0.1:${serverPort}`;

  const serverEnv = {
    APP_URL: baseUrl,
    AUTH_SECRET: BENCH_AUTH_SECRET,
    BLOCK_PRIVATE_NETWORKS: "false",
    CLIENT_IP_HEADER: "x-real-ip",
    DATABASE_URL: databaseUrl,
    DEV_DNS_RECORDS: BENCH_DEV_DNS_RECORDS,
    DISABLE_TELEMETRY: "true",
    DISABLE_UPDATE_CHECK: "true",
    ENCRYPTION_KEYS: BENCH_ENCRYPTION_KEYS,
    METRICS_SECRET: BENCH_METRICS_SECRET,
    PORT: String(serverPort),
  } satisfies Readonly<Record<string, string>>;

  let pgContainerId: string | null = null;
  let mailpitContainerId: string | null = null;
  let activeServer: Bun.Subprocess | null = null;
  let adminSql: SQL | null = null;

  try {
    logStep("Starting ephemeral Docker Postgres 18.7-alpine + Mailpit...");

    pgContainerId = await runCommandCapture("docker", [
      "run",
      "-d",
      "--rm",
      "-p",
      `127.0.0.1:${pgPort}:5432`,
      "-e",
      "POSTGRES_USER=mailquilt",
      "-e",
      "POSTGRES_PASSWORD=bench-pass",
      "-e",
      "POSTGRES_DB=mailquilt",
      POSTGRES_IMAGE,
      "-c",
      "shared_preload_libraries=pg_stat_statements",
      "-c",
      "track_io_timing=on",
    ]);

    mailpitContainerId = await runCommandCapture("docker", [
      "run",
      "-d",
      "--rm",
      "-p",
      `127.0.0.1:${mailpitSmtpPort}:1025`,
      "-p",
      `127.0.0.1:${mailpitHttpPort}:8025`,
      "-e",
      "MP_SMTP_AUTH_ACCEPT_ANY=true",
      "-e",
      "MP_SMTP_AUTH_ALLOW_INSECURE=true",
      MAILPIT_IMAGE,
    ]);

    await Promise.all([
      waitForPostgres(databaseUrl),
      waitForHttpOk(`${mailpitUrl}/api/v1/messages`, 30_000, 100),
    ]);

    adminSql = new SQL({ max: 2, url: databaseUrl });
    await adminSql`CREATE EXTENSION IF NOT EXISTS pg_stat_statements`;

    logStep("Running initial cold boot (migrations)...");
    const coldBoot = spawnMailquiltServer(serverEnv);

    activeServer = coldBoot;
    await waitForServerReady(coldBoot, `${baseUrl}/health`, 45_000, 25);
    await stopServerGracefully(coldBoot);
    activeServer = null;

    logStep("Running W1 (Warm boot, idle RSS/queries, SIGTERM drain)...");
    const warmBoot = spawnMailquiltServer(serverEnv);

    activeServer = warmBoot;

    const warmBootMs = await waitForServerReady(
      warmBoot,
      `${baseUrl}/health`,
      30_000,
      10
    );

    await sleepMs(1000);
    const idleMetrics = await scrapeMetrics(baseUrl, BENCH_METRICS_SECRET);

    await resetPgStatStatements(adminSql);
    await sleepMs(IDLE_WINDOW_SECONDS * 1000);
    const idlePgStats = await readPgStatSummary(adminSql);
    const shutdownDrainMs = await stopServerGracefully(warmBoot);

    activeServer = null;

    logStep("Booting server for W2–W6 and seeding fixture organization...");
    const runServer = spawnMailquiltServer(serverEnv);

    activeServer = runServer;
    await waitForServerReady(runServer, `${baseUrl}/health`, 30_000, 20);

    await apiRequestText(baseUrl, "/api/instance/setup", {
      body: BENCH_ADMIN,
      expectedStatuses: [204],
      method: "POST",
    });

    const signInResponse = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
      body: JSON.stringify({
        email: BENCH_ADMIN.email,
        password: BENCH_ADMIN.password,
      }),
      headers: {
        "content-type": "application/json",
        origin: baseUrl,
      },
      method: "POST",
    });

    if (!signInResponse.ok) {
      throw new Error(
        `Sign-in failed with ${signInResponse.status}: ${await signInResponse.text()}`
      );
    }

    const sessionCookie = signInResponse.headers
      .getSetCookie()
      .map((entry) => entry.split(";")[0])
      .join("; ");

    const orgId = parseIdResponse(
      await apiRequestText(baseUrl, "/api/organizations", {
        auth: { cookie: sessionCookie },
        body: { name: "Benchmark Org" },
        method: "POST",
      }),
      "organization"
    );

    await apiRequestText(
      baseUrl,
      `/api/organizations/${orgId}/postal-address`,
      {
        auth: { cookie: sessionCookie },
        body: { postalAddress: "100 Benchmark Way, Austin, TX 78701, USA" },
        method: "PUT",
      }
    );

    const sendingDomainId = parseIdResponse(
      await apiRequestText(
        baseUrl,
        `/api/organizations/${orgId}/sending-domains`,
        {
          auth: { cookie: sessionCookie },
          body: { dkimSelectors: ["mailquilt"], domain: "acme.example" },
          method: "POST",
        }
      ),
      "sending domain"
    );

    await apiRequestText(
      baseUrl,
      `/api/organizations/${orgId}/sending-domains/${sendingDomainId}/check`,
      {
        auth: { cookie: sessionCookie },
        method: "POST",
      }
    );

    const providerConnectionId = parseIdResponse(
      await apiRequestText(
        baseUrl,
        `/api/organizations/${orgId}/provider-connections`,
        {
          auth: { cookie: sessionCookie },
          body: {
            from: { email: "bench@acme.example", name: "Mailquilt Bench" },
            name: "Local Mailpit SMTP",
            provider: "smtp",
            smtp: {
              host: "127.0.0.1",
              port: mailpitSmtpPort,
              security: "none",
            },
          },
          method: "POST",
        }
      ),
      "provider connection"
    );

    await apiRequestText(
      baseUrl,
      `/api/organizations/${orgId}/provider-connections/${providerConnectionId}/transactional-default`,
      {
        auth: { cookie: sessionCookie },
        method: "PUT",
      }
    );

    await apiRequestText(
      baseUrl,
      `/api/organizations/${orgId}/provider-connections/${providerConnectionId}/smtp-webhooks/signing-secret`,
      {
        auth: { cookie: sessionCookie },
        body: { signingSecret: BENCH_WEBHOOK_SECRET },
        method: "PUT",
      }
    );

    const smtpWebhookUrl = parseUrlResponse(
      await apiRequestText(
        baseUrl,
        `/api/organizations/${orgId}/provider-connections/${providerConnectionId}/smtp-notifications-url`,
        {
          auth: { cookie: sessionCookie },
        }
      ),
      "smtp notifications url"
    );

    const apiKeyToken = parseTokenResponse(
      await apiRequestText(baseUrl, `/api/organizations/${orgId}/api-keys`, {
        auth: { cookie: sessionCookie },
        body: {
          name: "Bench API Key",
          scopes: [
            "contacts:read",
            "contacts:write",
            "lists:read",
            "lists:write",
            "tags:write",
            "campaigns:read",
            "campaigns:write",
            "transactional:send",
            "transactional:read",
          ],
        },
        method: "POST",
      }),
      "api key"
    );

    await apiRequestText(
      baseUrl,
      `/api/organizations/${orgId}/contact-fields`,
      {
        auth: { bearer: apiKeyToken },
        body: { key: "first_name", name: "First Name", type: "text" },
        method: "POST",
      }
    );

    const listId = parseIdResponse(
      await apiRequestText(baseUrl, `/api/organizations/${orgId}/lists`, {
        auth: { cookie: sessionCookie },
        body: { name: "Bench Subscribers" },
        method: "POST",
      }),
      "list"
    );

    const seedCsv = buildCsvContent(CAMPAIGN_RECIPIENT_COUNT, "seed");

    const seedUploadResponse = await fetch(
      `${baseUrl}/api/organizations/${orgId}/contact-imports?filename=seed-200.csv&sourcePlatform=csv`,
      {
        body: seedCsv,
        headers: {
          authorization: `Bearer ${apiKeyToken}`,
          "content-type": "text/csv",
        },
        method: "POST",
      }
    );

    if (seedUploadResponse.status !== 201) {
      throw new Error(
        `Seed CSV upload failed: ${seedUploadResponse.status} ${await seedUploadResponse.text()}`
      );
    }

    const seedImportId = parseIdResponse(
      await seedUploadResponse.text(),
      "seed import"
    );

    await apiRequestText(
      baseUrl,
      `/api/organizations/${orgId}/contact-imports/${seedImportId}/start`,
      {
        auth: { bearer: apiKeyToken },
        body: {
          listIds: [listId],
          mapping: { emailColumn: 0, fields: { first_name: 1 } },
          skipAddressVerification: true,
        },
        method: "POST",
      }
    );

    await waitForContactImportCompleted(
      baseUrl,
      orgId,
      seedImportId,
      apiKeyToken
    );

    logStep("Running pre-measurement transactional warmup burst...");
    await clearMailpit(mailpitUrl);

    const warmupTxIds = await Promise.all(
      Array.from({ length: TRANSACTIONAL_WARMUP_COUNT }, async (_, index) => {
        const responseText = await apiRequestText(
          baseUrl,
          `/api/organizations/${orgId}/transactional/send`,
          {
            auth: { bearer: apiKeyToken },
            body: {
              fromEmail: "bench@acme.example",
              fromName: "Mailquilt Bench",
              html: "<p>Warmup {{code}}</p>",
              providerConnectionId,
              subject: "Bench warmup {{code}}",
              to: `warmup-tx-${index}@example.com`,
              variables: { code: String(900_000 + index) },
            },
            expectedStatuses: [202],
            method: "POST",
          }
        );

        return parseIdResponse(responseText, "warmup transactional send");
      })
    );

    await waitForMailpitCount(mailpitUrl, TRANSACTIONAL_WARMUP_COUNT);
    await queryTransactionalLagsMs(adminSql, warmupTxIds);

    logStep("Running W2a (Transactional burst via Mailpit SMTP)...");
    await clearMailpit(mailpitUrl);
    await resetPgStatStatements(adminSql);

    const txStartMs = performance.now();

    const txAccepted = await Promise.all(
      Array.from({ length: TRANSACTIONAL_BURST_COUNT }, async (_, index) => {
        const responseText = await apiRequestText(
          baseUrl,
          `/api/organizations/${orgId}/transactional/send`,
          {
            auth: { bearer: apiKeyToken },
            body: {
              fromEmail: "bench@acme.example",
              fromName: "Mailquilt Bench",
              html: "<p>Hello {{first_name}}, your code is {{code}}.</p>",
              providerConnectionId,
              subject: "Bench transactional {{code}}",
              to: `tx-${index}@example.com`,
              variables: {
                code: String(100_000 + index),
                first_name: `User${index}`,
              },
            },
            expectedStatuses: [202],
            method: "POST",
          }
        );

        return parseIdResponse(responseText, "transactional send");
      })
    );

    const txEndMs = await waitForMailpitCount(
      mailpitUrl,
      TRANSACTIONAL_BURST_COUNT
    );

    const txDurationMs = Math.max(1, txEndMs - txStartMs);
    const txPgStats = await readPgStatSummary(adminSql);
    const txLagsMs = await queryTransactionalLagsMs(adminSql, txAccepted);

    logStep("Running W2b (200-recipient Campaign send via Mailpit SMTP)...");
    await clearMailpit(mailpitUrl);
    await resetPgStatStatements(adminSql);

    const campaignDraftId = parseIdResponse(
      await apiRequestText(baseUrl, `/api/organizations/${orgId}/campaigns`, {
        auth: { bearer: apiKeyToken },
        body: {
          from: { email: "bench@acme.example", name: "Mailquilt Bench" },
          html: '<p>Hi {{first_name}}, check out <a href="https://acme.example/bench-update">our update</a>.</p>',
          listIds: [listId],
          providerConnectionId,
          subject: "Wave 0 Campaign for {{first_name}}",
          trackClicks: true,
          trackOpens: true,
        },
        method: "POST",
      }),
      "campaign draft"
    );

    const campaignStartMs = performance.now();

    await apiRequestText(
      baseUrl,
      `/api/organizations/${orgId}/campaigns/${campaignDraftId}/send`,
      {
        auth: { bearer: apiKeyToken },
        method: "POST",
      }
    );

    const campaignEndMs = await waitForMailpitCount(
      mailpitUrl,
      CAMPAIGN_RECIPIENT_COUNT
    );

    const campaignDurationMs = Math.max(1, campaignEndMs - campaignStartMs);
    const campaignPgStats = await readPgStatSummary(adminSql);

    const { clickUrls, openUrls, webhookTargets } =
      await extractCampaignArtifactsFromMailpit(
        mailpitUrl,
        CAMPAIGN_RECIPIENT_COUNT
      );

    if (
      openUrls.length === 0 ||
      clickUrls.length === 0 ||
      webhookTargets.length < WEBHOOK_BATCH_SIZE
    ) {
      throw new Error(
        `Insufficient campaign tracking artifacts from Mailpit (opens=${openUrls.length}, clicks=${clickUrls.length}, webhookTargets=${webhookTargets.length})`
      );
    }

    logStep(
      "Running W3 (Noisy neighbor: 10 transactional during 200-recipient campaign)..."
    );
    await clearMailpit(mailpitUrl);

    const noisyCampaignId = parseIdResponse(
      await apiRequestText(baseUrl, `/api/organizations/${orgId}/campaigns`, {
        auth: { bearer: apiKeyToken },
        body: {
          from: { email: "bench@acme.example", name: "Mailquilt Bench" },
          html: '<p>Noisy neighbor campaign for {{first_name}} <a href="https://acme.example/noisy">link</a>.</p>',
          listIds: [listId],
          providerConnectionId,
          subject: "Noisy Neighbor {{first_name}}",
          trackClicks: true,
          trackOpens: true,
        },
        method: "POST",
      }),
      "noisy campaign"
    );

    await apiRequestText(
      baseUrl,
      `/api/organizations/${orgId}/campaigns/${noisyCampaignId}/send`,
      {
        auth: { bearer: apiKeyToken },
        method: "POST",
      }
    );

    const noisyTxIds = await Promise.all(
      Array.from({ length: NOISY_NEIGHBOR_TX_COUNT }, async (_, index) => {
        await sleepMs(index * 40);

        const responseText = await apiRequestText(
          baseUrl,
          `/api/organizations/${orgId}/transactional/send`,
          {
            auth: { bearer: apiKeyToken },
            body: {
              fromEmail: "bench@acme.example",
              fromName: "Mailquilt Bench",
              html: "<p>Urgent code for {{first_name}}: {{code}}</p>",
              providerConnectionId,
              subject: "Urgent transactional {{code}}",
              to: `noisy-tx-${index}@example.com`,
              variables: {
                code: String(200_000 + index),
                first_name: `Priority${index}`,
              },
            },
            expectedStatuses: [202],
            method: "POST",
          }
        );

        return parseIdResponse(responseText, "noisy transactional send");
      })
    );

    await waitForMailpitCount(
      mailpitUrl,
      CAMPAIGN_RECIPIENT_COUNT + NOISY_NEIGHBOR_TX_COUNT
    );

    const noisyTxLagsMs = await queryTransactionalLagsMs(adminSql, noisyTxIds);

    logStep(
      "Running W4 (Public burst: /t/o, /t/c, /public-pages.css, 100-event SMTP webhook)..."
    );

    await runConcurrentPool(
      HTTP_BURST_WARMUP_REQUESTS,
      HTTP_BURST_WARMUP_REQUESTS,
      async (index) => {
        const openUrl = openUrls[index % openUrls.length];
        const clickUrl = clickUrls[index % clickUrls.length];

        if (openUrl !== undefined) {
          const openWarmup = await fetch(openUrl, {
            headers: { "x-real-ip": syntheticClientIp(100, index) },
          });

          await openWarmup.arrayBuffer();

          if (openWarmup.status !== 200) {
            throw new Error(
              `Expected 200 on /t/o warmup, got ${openWarmup.status}`
            );
          }
        }

        if (clickUrl !== undefined) {
          const clickWarmup = await fetch(clickUrl, {
            headers: { "x-real-ip": syntheticClientIp(101, index) },
            redirect: "manual",
          });

          await clickWarmup.arrayBuffer();

          if (clickWarmup.status !== 302) {
            throw new Error(
              `Expected 302 on /t/c warmup, got ${clickWarmup.status}`
            );
          }
        }

        const cssWarmup = await fetch(`${baseUrl}/public-pages.css`);

        await cssWarmup.arrayBuffer();

        if (cssWarmup.status !== 200) {
          throw new Error(
            `Expected 200 on /public-pages.css warmup, got ${cssWarmup.status}`
          );
        }
      }
    );

    await sleepMs(3500);
    await resetPgStatStatements(adminSql);
    const openStartMs = performance.now();

    const openLatencies = await runConcurrentPool(
      PUBLIC_BURST_REQUESTS,
      PUBLIC_BURST_CONCURRENCY,
      async (index) => {
        const targetUrl = openUrls[index % openUrls.length];

        if (targetUrl === undefined) {
          throw new Error("Missing open tracking URL");
        }

        const reqStart = performance.now();

        const response = await fetch(targetUrl, {
          headers: { "x-real-ip": syntheticClientIp(102, index) },
        });

        await response.arrayBuffer();

        if (response.status !== 200) {
          throw new Error(`Expected 200 on /t/o, got ${response.status}`);
        }

        return performance.now() - reqStart;
      }
    );

    const openTotalMs = Math.max(1, performance.now() - openStartMs);
    await sleepMs(500);
    const openPgStats = await readPgStatSummary(adminSql);

    await resetPgStatStatements(adminSql);
    const clickStartMs = performance.now();

    const clickLatencies = await runConcurrentPool(
      PUBLIC_BURST_REQUESTS,
      PUBLIC_BURST_CONCURRENCY,
      async (index) => {
        const targetUrl = clickUrls[index % clickUrls.length];

        if (targetUrl === undefined) {
          throw new Error("Missing click tracking URL");
        }

        const reqStart = performance.now();

        const response = await fetch(targetUrl, {
          headers: { "x-real-ip": syntheticClientIp(103, index) },
          redirect: "manual",
        });

        await response.arrayBuffer();

        if (response.status !== 302) {
          throw new Error(`Expected 302 on /t/c, got ${response.status}`);
        }

        return performance.now() - reqStart;
      }
    );

    const clickTotalMs = Math.max(1, performance.now() - clickStartMs);
    await sleepMs(3500);
    const clickPgStats = await readPgStatSummary(adminSql);

    let cssTransferBytes = 0;
    const cssStartMs = performance.now();

    const cssLatencies = await runConcurrentPool(
      PUBLIC_BURST_REQUESTS,
      PUBLIC_BURST_CONCURRENCY,
      async () => {
        const reqStart = performance.now();
        const response = await fetch(`${baseUrl}/public-pages.css`);
        const bytes = await response.arrayBuffer();

        if (response.status !== 200) {
          throw new Error(
            `Expected 200 on /public-pages.css, got ${response.status}`
          );
        }

        cssTransferBytes = bytes.byteLength;

        return performance.now() - reqStart;
      }
    );

    const cssTotalMs = Math.max(1, performance.now() - cssStartMs);

    const webhookPayload = JSON.stringify({
      events: webhookTargets
        .slice(0, WEBHOOK_BATCH_SIZE)
        .map((target, index) => ({
          eventId: `bench-smtp-event-${index}`,
          feedbackToken: target.feedbackToken,
          kind: index % 5 === 0 ? "hard-bounce" : "soft-bounce",
          recipient: target.recipient,
        })),
    });

    const webhookTimestamp = String(Math.floor(Date.now() / 1000));

    const webhookSignature = createHmac("sha256", BENCH_WEBHOOK_SECRET)
      .update(`${webhookTimestamp}.${webhookPayload}`)
      .digest("hex");

    await resetPgStatStatements(adminSql);
    const webhookStartMs = performance.now();

    const webhookResponse = await fetch(smtpWebhookUrl, {
      body: webhookPayload,
      headers: {
        "content-type": "application/json",
        "x-mailquilt-signature": `v1=${webhookSignature}`,
        "x-mailquilt-timestamp": webhookTimestamp,
      },
      method: "POST",
    });

    const webhookLatencyMs = performance.now() - webhookStartMs;

    if (webhookResponse.status !== 200) {
      throw new Error(
        `SMTP webhook failed with ${webhookResponse.status}: ${await webhookResponse.text()}`
      );
    }

    const webhookPgStats = await readPgStatSummary(adminSql);

    logStep(
      "Running W5 (10k CSV + Mailchimp ZIP imports with /health probe)..."
    );

    const importListId = parseIdResponse(
      await apiRequestText(baseUrl, `/api/organizations/${orgId}/lists`, {
        auth: { cookie: sessionCookie },
        body: { name: "Bench Imports" },
        method: "POST",
      }),
      "import list"
    );

    const csv10kPayload = buildCsvContent(CSV_IMPORT_ROW_COUNT, "csv10k");
    const csvStartMs = performance.now();

    const csvMonitored = await monitorHealthAndMetrics(
      baseUrl,
      BENCH_METRICS_SECRET,
      async () => {
        const uploadResponse = await fetch(
          `${baseUrl}/api/organizations/${orgId}/contact-imports?filename=bench-10k.csv&sourcePlatform=csv`,
          {
            body: csv10kPayload,
            headers: {
              authorization: `Bearer ${apiKeyToken}`,
              "content-type": "text/csv",
            },
            method: "POST",
          }
        );

        if (uploadResponse.status !== 201) {
          throw new Error(
            `10k CSV upload failed: ${uploadResponse.status} ${await uploadResponse.text()}`
          );
        }

        const uploadedId = parseIdResponse(
          await uploadResponse.text(),
          "csv import"
        );

        await apiRequestText(
          baseUrl,
          `/api/organizations/${orgId}/contact-imports/${uploadedId}/start`,
          {
            auth: { bearer: apiKeyToken },
            body: {
              listIds: [importListId],
              mapping: { emailColumn: 0, fields: { first_name: 1 } },
              skipAddressVerification: true,
            },
            method: "POST",
          }
        );

        await waitForContactImportCompleted(
          baseUrl,
          orgId,
          uploadedId,
          apiKeyToken
        );
      }
    );

    const csvDurationMs = performance.now() - csvStartMs;
    const mailchimpFixture = buildMailchimpZipFixture();
    const zipStartMs = performance.now();

    const zipMonitored = await monitorHealthAndMetrics(
      baseUrl,
      BENCH_METRICS_SECRET,
      async () => {
        const uploadResponse = await fetch(
          `${baseUrl}/api/organizations/${orgId}/contact-imports?filename=mailchimp-bench.zip&sourcePlatform=mailchimp`,
          {
            body: mailchimpFixture.zipBytes,
            headers: {
              authorization: `Bearer ${apiKeyToken}`,
              "content-type": "application/zip",
            },
            method: "POST",
          }
        );

        if (uploadResponse.status !== 201) {
          throw new Error(
            `Mailchimp ZIP upload failed: ${uploadResponse.status} ${await uploadResponse.text()}`
          );
        }

        const uploadedId = parseIdResponse(
          await uploadResponse.text(),
          "mailchimp import"
        );

        await apiRequestText(
          baseUrl,
          `/api/organizations/${orgId}/contact-imports/${uploadedId}/start`,
          {
            auth: { bearer: apiKeyToken },
            body: {
              listIds: [importListId],
              mapping: { emailColumn: 0, fields: { first_name: 1 } },
              skipAddressVerification: true,
            },
            method: "POST",
          }
        );

        await waitForContactImportCompleted(
          baseUrl,
          orgId,
          uploadedId,
          apiKeyToken
        );
      }
    );

    const zipDurationMs = performance.now() - zipStartMs;

    logStep(
      "Running W6 (Signed-in & hot API-key GET /api/organizations/:orgId/contacts)..."
    );

    await runConcurrentPool(
      AUTH_BURST_WARMUP_REQUESTS,
      AUTH_BURST_CONCURRENCY,
      async () => {
        const sessionWarmup = await fetch(
          `${baseUrl}/api/organizations/${orgId}/contacts`,
          {
            headers: { cookie: sessionCookie, origin: baseUrl },
          }
        );

        await sessionWarmup.arrayBuffer();

        if (sessionWarmup.status !== 200) {
          throw new Error(
            `Expected 200 on signed-in contacts warmup, got ${sessionWarmup.status}`
          );
        }

        const apiKeyWarmup = await fetch(
          `${baseUrl}/api/organizations/${orgId}/contacts`,
          {
            headers: { authorization: `Bearer ${apiKeyToken}` },
          }
        );

        await apiKeyWarmup.arrayBuffer();

        if (apiKeyWarmup.status !== 200) {
          throw new Error(
            `Expected 200 on API-key contacts warmup, got ${apiKeyWarmup.status}`
          );
        }
      }
    );

    await resetPgStatStatements(adminSql);
    const sessionStartMs = performance.now();

    const sessionLatencies = await runConcurrentPool(
      AUTH_BURST_REQUESTS,
      AUTH_BURST_CONCURRENCY,
      async () => {
        const reqStart = performance.now();

        const response = await fetch(
          `${baseUrl}/api/organizations/${orgId}/contacts`,
          {
            headers: {
              cookie: sessionCookie,
              origin: baseUrl,
            },
          }
        );

        await response.arrayBuffer();

        if (response.status !== 200) {
          throw new Error(
            `Expected 200 on signed-in contacts list, got ${response.status}`
          );
        }

        return performance.now() - reqStart;
      }
    );

    const sessionTotalMs = Math.max(1, performance.now() - sessionStartMs);
    const sessionPgStats = await readPgStatSummary(adminSql);

    await resetPgStatStatements(adminSql);
    const apiKeyStartMs = performance.now();

    const apiKeyLatencies = await runConcurrentPool(
      AUTH_BURST_REQUESTS,
      AUTH_BURST_CONCURRENCY,
      async () => {
        const reqStart = performance.now();

        const response = await fetch(
          `${baseUrl}/api/organizations/${orgId}/contacts`,
          {
            headers: {
              authorization: `Bearer ${apiKeyToken}`,
            },
          }
        );

        await response.arrayBuffer();

        if (response.status !== 200) {
          throw new Error(
            `Expected 200 on API-key contacts list, got ${response.status}`
          );
        }

        return performance.now() - reqStart;
      }
    );

    const apiKeyTotalMs = Math.max(1, performance.now() - apiKeyStartMs);
    const apiKeyPgStats = await readPgStatSummary(adminSql);

    const txLagRange = minMax(txLagsMs);
    const noisyTxLagRange = minMax(noisyTxLagsMs);
    const clickRange = minMax(clickLatencies);
    const openRange = minMax(openLatencies);
    const cssRange = minMax(cssLatencies);
    const apiKeyRange = minMax(apiKeyLatencies);
    const sessionRange = minMax(sessionLatencies);

    const report: BenchmarkReport = {
      capturedAt: new Date().toISOString(),
      gitSha,
      runtime: {
        arch: process.arch,
        bunVersion: Bun.version,
        platform: process.platform,
      },
      w1: {
        idleDbQueriesPerSec: round2(
          idlePgStats.totalCalls / IDLE_WINDOW_SECONDS
        ),
        idleEventLoopLagMs: round2(idleMetrics.eventLoopLagMs),
        idleRssMb: round2(idleMetrics.rssMb),
        shutdownDrainMs: round2(shutdownDrainMs),
        warmBootMs: round2(warmBootMs),
      },
      w2: {
        campaign: {
          count: CAMPAIGN_RECIPIENT_COUNT,
          dbQueriesPerEmail: round2(
            campaignPgStats.totalCalls / CAMPAIGN_RECIPIENT_COUNT
          ),
          durationMs: round2(campaignDurationMs),
          emailsPerSec: round2(
            (CAMPAIGN_RECIPIENT_COUNT * 1000) / campaignDurationMs
          ),
        },
        transactional: {
          count: TRANSACTIONAL_BURST_COUNT,
          dbQueriesPerEmail: round2(
            txPgStats.totalCalls / TRANSACTIONAL_BURST_COUNT
          ),
          durationMs: round2(txDurationMs),
          emailsPerSec: round2(
            (TRANSACTIONAL_BURST_COUNT * 1000) / txDurationMs
          ),
          lagMaxMs: round2(txLagRange.max),
          lagMinMs: round2(txLagRange.min),
          lagP50Ms: round2(percentile(txLagsMs, 0.5)),
          lagP95Ms: round2(percentile(txLagsMs, 0.95)),
        },
      },
      w3: {
        campaignCount: CAMPAIGN_RECIPIENT_COUNT,
        txCount: NOISY_NEIGHBOR_TX_COUNT,
        txLagMaxMs: round2(noisyTxLagRange.max),
        txLagMinMs: round2(noisyTxLagRange.min),
        txLagP50Ms: round2(percentile(noisyTxLagsMs, 0.5)),
        txLagP95Ms: round2(percentile(noisyTxLagsMs, 0.95)),
      },
      w4: {
        clickBurst: {
          concurrency: PUBLIC_BURST_CONCURRENCY,
          dbQueriesPerReq: round2(
            clickPgStats.totalCalls / PUBLIC_BURST_REQUESTS
          ),
          maxMs: round2(clickRange.max),
          minMs: round2(clickRange.min),
          p50Ms: round2(percentile(clickLatencies, 0.5)),
          p95Ms: round2(percentile(clickLatencies, 0.95)),
          requests: PUBLIC_BURST_REQUESTS,
          rps: round2((PUBLIC_BURST_REQUESTS * 1000) / clickTotalMs),
        },
        openBurst: {
          concurrency: PUBLIC_BURST_CONCURRENCY,
          dbQueriesPerReq: round2(
            openPgStats.totalCalls / PUBLIC_BURST_REQUESTS
          ),
          maxMs: round2(openRange.max),
          minMs: round2(openRange.min),
          p50Ms: round2(percentile(openLatencies, 0.5)),
          p95Ms: round2(percentile(openLatencies, 0.95)),
          requests: PUBLIC_BURST_REQUESTS,
          rps: round2((PUBLIC_BURST_REQUESTS * 1000) / openTotalMs),
        },
        publicPagesCss: {
          maxMs: round2(cssRange.max),
          minMs: round2(cssRange.min),
          p50Ms: round2(percentile(cssLatencies, 0.5)),
          p95Ms: round2(percentile(cssLatencies, 0.95)),
          requests: PUBLIC_BURST_REQUESTS,
          rps: round2((PUBLIC_BURST_REQUESTS * 1000) / cssTotalMs),
          transferBytes: cssTransferBytes,
        },
        smtpWebhook100: {
          dbQueriesPerPost: round2(webhookPgStats.totalCalls),
          events: WEBHOOK_BATCH_SIZE,
          latencyMs: round2(webhookLatencyMs),
        },
      },
      w5: {
        csv10k: {
          durationMs: round2(csvDurationMs),
          maxEventLoopLagMs: round2(csvMonitored.maxEventLoopLagMs),
          maxHealthStallMs: round2(csvMonitored.maxHealthStallMs),
          peakRssMb: round2(csvMonitored.peakRssMb),
          rows: CSV_IMPORT_ROW_COUNT,
        },
        mailchimpZip: {
          compressedBytes: mailchimpFixture.compressedBytes,
          durationMs: round2(zipDurationMs),
          maxEventLoopLagMs: round2(zipMonitored.maxEventLoopLagMs),
          maxHealthStallMs: round2(zipMonitored.maxHealthStallMs),
          peakRssMb: round2(zipMonitored.peakRssMb),
          rows: mailchimpFixture.rows,
          uncompressedBytes: mailchimpFixture.uncompressedBytes,
        },
        maxHealthStallMs: round2(
          Math.max(csvMonitored.maxHealthStallMs, zipMonitored.maxHealthStallMs)
        ),
        peakRssMb: round2(
          Math.max(csvMonitored.peakRssMb, zipMonitored.peakRssMb)
        ),
        totalDurationMs: round2(csvDurationMs + zipDurationMs),
      },
      w6: {
        apiKeyContacts: {
          concurrency: AUTH_BURST_CONCURRENCY,
          dbQueriesPerReq: round2(
            apiKeyPgStats.totalCalls / AUTH_BURST_REQUESTS
          ),
          maxMs: round2(apiKeyRange.max),
          minMs: round2(apiKeyRange.min),
          p50Ms: round2(percentile(apiKeyLatencies, 0.5)),
          p95Ms: round2(percentile(apiKeyLatencies, 0.95)),
          requests: AUTH_BURST_REQUESTS,
          rps: round2((AUTH_BURST_REQUESTS * 1000) / apiKeyTotalMs),
        },
        sessionContacts: {
          concurrency: AUTH_BURST_CONCURRENCY,
          dbQueriesPerReq: round2(
            sessionPgStats.totalCalls / AUTH_BURST_REQUESTS
          ),
          maxMs: round2(sessionRange.max),
          minMs: round2(sessionRange.min),
          p50Ms: round2(percentile(sessionLatencies, 0.5)),
          p95Ms: round2(percentile(sessionLatencies, 0.95)),
          requests: AUTH_BURST_REQUESTS,
          rps: round2((AUTH_BURST_REQUESTS * 1000) / sessionTotalMs),
        },
      },
    };

    if (jsonOutputPath !== null) {
      await writeFile(
        jsonOutputPath,
        `${JSON.stringify(report, null, 2)}\n`,
        "utf-8"
      );
      logStep(`Wrote JSON benchmark results to ${jsonOutputPath}`);
    }

    process.stdout.write(formatMarkdownReport(report));

    if (checkBudgets) {
      const evaluations = evaluateBenchmarkBudgets(report);
      const failures = evaluations.filter((entry) => !entry.ok);

      process.stdout.write(
        `\n### Budget Check (${evaluations.length - failures.length}/${evaluations.length} passed)\n\n`
      );

      for (const entry of failures) {
        process.stdout.write(
          `- [FAIL:${entry.tier}] ${entry.name}: ${entry.actual} (budget ${entry.limit})\n`
        );
      }

      if (failures.length > 0) {
        process.exitCode = 1;
      }
    }
  } finally {
    logStep("Cleaning up server process and ephemeral Docker containers...");

    if (activeServer !== null) {
      await stopServerGracefully(activeServer, 10_000).catch(() => {
        activeServer?.kill("SIGKILL");
      });
    }

    if (adminSql !== null) {
      await adminSql.close({ timeout: 2 }).catch(() => null);
    }

    const containers = [pgContainerId, mailpitContainerId].filter(
      (id): id is string => id !== null
    );

    if (containers.length > 0) {
      await runCommandCapture("docker", ["rm", "-f", ...containers]).catch(
        () => null
      );
    }
  }
};

await runBenchmark();
