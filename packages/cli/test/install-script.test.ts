import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..", "..");

const INSTALL_SH_PATH = path.join(
  REPO_ROOT,
  "apps",
  "docs",
  "public",
  "install.sh"
);

const currentAssetName = (version: string) => {
  const osName = process.platform === "darwin" ? "darwin" : "linux";
  const archName = process.arch === "arm64" ? "arm64" : "x64";

  return `mailquilt-cli-${version}-${osName}-${archName}`;
};

const runCommandAsync = (
  command: string,
  args: readonly string[],
  env?: NodeJS.ProcessEnv
) => {
  const done = Promise.withResolvers<{
    readonly status: number | null;
    readonly stderr: string;
    readonly stdout: string;
  }>();

  const child = spawn(command, args, { env });
  let stdout = "";
  let stderr = "";

  child.stdout.setEncoding("utf-8");
  child.stderr.setEncoding("utf-8");
  child.stdout.on("data", (chunk: string) => {
    stdout += chunk;
  });
  child.stderr.on("data", (chunk: string) => {
    stderr += chunk;
  });
  child.on("error", done.reject);
  child.on("close", (status) => {
    done.resolve({ status, stderr, stdout });
  });

  return done.promise;
};

describe("public install.sh CLI installer", () => {
  it("passes POSIX sh -n syntax check and contains no eval calls", () => {
    const script = readFileSync(INSTALL_SH_PATH, "utf-8");

    const syntaxCheck = spawnSync("sh", ["-n", INSTALL_SH_PATH], {
      encoding: "utf-8",
    });

    expect({
      hasEval: /\beval\s+/u.test(script),
      status: syntaxCheck.status,
      stderr: syntaxCheck.stderr,
    }).toStrictEqual({
      hasEval: false,
      status: 0,
      stderr: "",
    });
  });

  it("resolves /latest, verifies SHA256SUMS, installs executable binary, and rejects tampered binaries", async () => {
    const version = "v0.10.0";
    const asset = currentAssetName(version);
    const binaryPayload = "#!/bin/sh\nprintf '0.10.0\\n'\n";

    const validSha = createHash("sha256").update(binaryPayload).digest("hex");

    let serveTampered = false;

    const server = createServer((req, res) => {
      const reqUrl = req.url ?? "/";

      if (reqUrl === "/releases/latest") {
        res.writeHead(302, { location: `/releases/tag/${version}` });
        res.end();

        return;
      }

      if (reqUrl === `/releases/tag/${version}`) {
        res.writeHead(200);
        res.end("ok");

        return;
      }

      if (reqUrl === `/releases/download/${version}/${asset}`) {
        res.writeHead(200, { "content-type": "application/octet-stream" });
        res.end(serveTampered ? `${binaryPayload}#tampered` : binaryPayload);

        return;
      }

      if (reqUrl === `/releases/download/${version}/SHA256SUMS`) {
        res.writeHead(200, { "content-type": "text/plain" });
        res.end(`${validSha}  ${asset}\n`);

        return;
      }

      res.writeHead(404);
      res.end("not found");
    });

    const listenDone = Promise.withResolvers<undefined>();

    server.listen(0, "127.0.0.1", () => {
      listenDone.resolve(undefined);
    });
    await listenDone.promise;

    const address = server.address();
    const port = address instanceof Object ? address.port : 0;

    const baseUrl = `http://127.0.0.1:${port}/releases`;

    const installDir = mkdtempSync(path.join(tmpdir(), "mq-install-sh-"));
    const tamperedDir = mkdtempSync(path.join(tmpdir(), "mq-install-sh-bad-"));

    try {
      const okRun = await runCommandAsync("sh", [INSTALL_SH_PATH], {
        ...process.env,
        MAILQUILT_CLI_VERSION: "",
        MAILQUILT_INSTALL_DIR: installDir,
        MAILQUILT_RELEASE_BASE_URL: baseUrl,
      });

      const installedBin = path.join(installDir, "mailquilt");

      const versionRun = await runCommandAsync(installedBin, ["--version"]);

      serveTampered = true;

      const tamperedRun = await runCommandAsync("sh", [INSTALL_SH_PATH], {
        ...process.env,
        MAILQUILT_CLI_VERSION: version,
        MAILQUILT_INSTALL_DIR: tamperedDir,
        MAILQUILT_RELEASE_BASE_URL: baseUrl,
      });

      expect({
        installedExists: existsSync(installedBin),
        installedOutput: versionRun.stdout.trim(),
        okStatus: okRun.status,
        tamperedExists: existsSync(path.join(tamperedDir, "mailquilt")),
        tamperedMentionsMismatch:
          tamperedRun.stderr.includes("checksum mismatch"),
        tamperedStatus: tamperedRun.status,
      }).toStrictEqual({
        installedExists: true,
        installedOutput: "0.10.0",
        okStatus: 0,
        tamperedExists: false,
        tamperedMentionsMismatch: true,
        tamperedStatus: 1,
      });
    } finally {
      server.closeAllConnections();

      const closeDone = Promise.withResolvers<undefined>();

      server.close(() => {
        closeDone.resolve(undefined);
      });
      await closeDone.promise;
      rmSync(installDir, { force: true, recursive: true });
      rmSync(tamperedDir, { force: true, recursive: true });
    }
  });
});
