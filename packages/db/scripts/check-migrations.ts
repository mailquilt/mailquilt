import { spawnSync } from "node:child_process";
import path from "node:path";

import { Schema } from "effect";

const DB_PACKAGE_DIR = path.resolve(import.meta.dirname, "..");

const ExplainOutput = Schema.fromJsonString(
  Schema.Struct({
    status: Schema.String,
  })
);

const decodeExplainOutput = Schema.decodeUnknownSync(ExplainOutput);

const runBunCommand = (
  args: readonly string[],
  extraEnv?: Readonly<Record<string, string>>
) =>
  spawnSync(process.execPath, [...args], {
    cwd: DB_PACKAGE_DIR,
    encoding: "utf-8",
    env: extraEnv === undefined ? process.env : { ...process.env, ...extraEnv },
  });

const formatSubprocessFailure = (
  label: string,
  result: ReturnType<typeof runBunCommand>
) => {
  const details = [(result.stdout ?? "").trim(), (result.stderr ?? "").trim()]
    .filter((part) => part !== "")
    .join("\n");

  const statusText =
    result.error === undefined
      ? `exit ${String(result.status ?? "unknown")}`
      : result.error.message;

  return `${label} failed (${statusText})${details === "" ? "" : `:\n${details}`}`;
};

const checkSnapshotChain = () => {
  const result = runBunCommand([
    "--bun",
    "drizzle-kit",
    "check",
    "--config",
    "drizzle.config.ts",
  ]);

  if (result.error !== undefined || result.status !== 0) {
    throw new Error(formatSubprocessFailure("drizzle-kit check", result));
  }

  process.stdout.write("[PASS] drizzle-kit check: snapshot chain is valid\n");
};

const parseExplainStatus = (rawStdout: string) => {
  try {
    return decodeExplainOutput(rawStdout.trim()).status;
  } catch (error) {
    throw new Error(
      `drizzle-kit generate --explain --output json emitted unexpected output:\n${rawStdout}`,
      { cause: error }
    );
  }
};

const checkSchemaDrift = () => {
  const result = runBunCommand([
    "--bun",
    "drizzle-kit",
    "generate",
    "--config",
    "drizzle.config.ts",
    "--explain",
    "--output",
    "json",
  ]);

  if (result.error !== undefined || result.status !== 0) {
    throw new Error(
      formatSubprocessFailure(
        "drizzle-kit generate --explain --output json",
        result
      )
    );
  }

  const status = parseExplainStatus(result.stdout);

  if (status !== "no_changes") {
    throw new Error(
      `Schema drift detected (status: ${status}). Run \`bun --filter @repo/db generate --name <feature>\` to capture changes in packages/db/src/schema.ts:\n${result.stdout.trim()}`
    );
  }

  process.stdout.write(
    "[PASS] drizzle-kit generate --explain: schema.ts matches snapshots\n"
  );
};

const checkStaticMigrationRules = () => {
  const result = runBunCommand(
    ["--bun", "vitest", "run", "test/schema-migrations-sync.test.ts"],
    { MAILQUILT_SKIP_DB_GLOBAL_SETUP: "1" }
  );

  if (result.error !== undefined || result.status !== 0) {
    throw new Error(
      formatSubprocessFailure("schema-migrations-sync.test.ts", result)
    );
  }

  process.stdout.write(
    "[PASS] schema-migrations-sync.test.ts: static migration rules passed\n"
  );
};

const run = () => {
  try {
    checkSnapshotChain();
    checkSchemaDrift();
    checkStaticMigrationRules();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`[FAIL] ${message}\n`);
    process.exit(1);
  }
};

run();
