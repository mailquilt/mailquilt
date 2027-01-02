import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const SEMVER_TAG_PATTERN = /^v\d+\.\d+\.\d+$/u;
const PACKAGE_VERSION_PATTERN = /^\s*"version":\s*"(?<version>[^"]+)"/mu;
const S3_FETCH_TIMEOUT_MS = 15_000;

const USAGE =
  "Usage: bun scripts/release-tag.ts <vX.Y.Z> [--check-only] [--dry-run] [--push]";

const CLOUDFORMATION_TEMPLATES = [
  {
    localPath: "infra/cloudformation/mailquilt-ses-role-v1.yaml",
    s3Uri: "s3://mailquilt-public-assets/cfn/v1/mailquilt-ses-role-v1.yaml",
    url: "https://mailquilt-public-assets.s3.ap-southeast-2.amazonaws.com/cfn/v1/mailquilt-ses-role-v1.yaml",
  },
  {
    localPath: "infra/cloudformation/mailquilt-ses-user-v1.yaml",
    s3Uri: "s3://mailquilt-public-assets/cfn/v1/mailquilt-ses-user-v1.yaml",
    url: "https://mailquilt-public-assets.s3.ap-southeast-2.amazonaws.com/cfn/v1/mailquilt-ses-user-v1.yaml",
  },
] as const;

const runGit = async (args: readonly string[]) => {
  const proc = Bun.spawn(["git", ...args], {
    cwd: REPO_ROOT,
    stderr: "pipe",
    stdout: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  return {
    exitCode,
    stderr: stderr.trim(),
    stdout: stdout.trim(),
  };
};

const requireGit = async (args: readonly string[], context: string) => {
  const result = await runGit(args);

  if (result.exitCode !== 0) {
    throw new Error(
      `${context}: git ${args.join(" ")} failed (${result.exitCode}): ${result.stderr}`
    );
  }

  return result.stdout;
};

const requireGitInherited = async (
  args: readonly string[],
  context: string
) => {
  const proc = Bun.spawn(["git", ...args], {
    cwd: REPO_ROOT,
    stderr: "inherit",
    stdin: "inherit",
    stdout: "inherit",
  });

  const exitCode = await proc.exited;

  if (exitCode !== 0) {
    throw new Error(
      `${context}: git ${args.join(" ")} failed with exit code ${exitCode}`
    );
  }
};

const parseArgs = (argv: readonly string[]) => {
  let version: string | null = null;
  let checkOnly = false;
  let dryRun = false;
  let push = false;

  for (const arg of argv) {
    if (arg === "--check-only") {
      checkOnly = true;
      continue;
    }

    if (arg === "--dry-run") {
      dryRun = true;
      continue;
    }

    if (arg === "--push") {
      push = true;
      continue;
    }

    if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}\n${USAGE}`);
    }

    if (version !== null) {
      throw new Error(`Unexpected extra argument: ${arg}\n${USAGE}`);
    }

    version = arg;
  }

  if (version === null) {
    throw new Error(`Missing version tag.\n${USAGE}`);
  }

  if (!SEMVER_TAG_PATTERN.test(version)) {
    throw new Error(
      `Invalid release version "${version}". Expected semver matching ^v\\d+\\.\\d+\\.\\d+$ (e.g. v0.8.0).`
    );
  }

  if (checkOnly && push) {
    throw new Error(`Cannot combine --check-only with --push.\n${USAGE}`);
  }

  return { checkOnly, dryRun, push, version };
};

const assertCleanSyncedMain = async () => {
  const status = await requireGit(
    ["status", "--porcelain"],
    "Failed to check working tree status"
  );

  if (status !== "") {
    throw new Error(
      "Working tree is not clean. Commit or clean all changes before tagging a release."
    );
  }

  const branch = await requireGit(
    ["rev-parse", "--abbrev-ref", "HEAD"],
    "Failed to determine current branch"
  );

  if (branch !== "main") {
    throw new Error(
      `Release tags must be created from main (currently on "${branch}").`
    );
  }

  const headSha = await requireGit(
    ["rev-parse", "HEAD"],
    "Failed to resolve HEAD commit"
  );

  const localOriginMain = await requireGit(
    ["rev-parse", "refs/remotes/origin/main"],
    "Failed to resolve origin/main (run `git fetch origin main` first)"
  );

  if (headSha !== localOriginMain) {
    throw new Error(
      `HEAD (${headSha.slice(0, 12)}) does not match origin/main (${localOriginMain.slice(0, 12)}). Pull or push main first.`
    );
  }

  const remoteMainLine = await requireGit(
    ["ls-remote", "--heads", "origin", "refs/heads/main"],
    "Failed to query origin/main"
  );

  const [rawRemoteMainSha] = remoteMainLine.split("\t");
  const remoteMainSha = rawRemoteMainSha?.trim() ?? "";

  if (remoteMainSha === "" || remoteMainSha !== headSha) {
    const displayedRemote =
      remoteMainSha === "" ? "(missing)" : remoteMainSha.slice(0, 12);

    throw new Error(
      `HEAD (${headSha.slice(0, 12)}) is out of sync with live origin/main (${displayedRemote}). Run \`git fetch origin main && git pull --ff-only\`.`
    );
  }

  return headSha;
};

const assertTagDoesNotExist = async (version: string) => {
  const localTag = await runGit([
    "rev-parse",
    "--verify",
    "--quiet",
    `refs/tags/${version}`,
  ]);

  if (localTag.exitCode === 0) {
    throw new Error(
      `Tag "${version}" already exists locally. Never rewrite or delete a release tag.`
    );
  }

  const remoteTag = await requireGit(
    ["ls-remote", "--tags", "origin", `refs/tags/${version}`],
    `Failed to check remote tags for ${version}`
  );

  if (remoteTag !== "") {
    throw new Error(
      `Tag "${version}" already exists on origin. Never rewrite a published tag.`
    );
  }
};

const readRepoFile = (relativePath: string) =>
  Bun.file(path.join(REPO_ROOT, relativePath)).text();

const readPackageVersion = (raw: string) =>
  PACKAGE_VERSION_PATTERN.exec(raw)?.groups?.version ?? null;

const assertReleaseArtifactsMatchVersion = async (version: string) => {
  const expected = version.slice(1);
  const mismatches: string[] = [];

  const [cliPkgRaw, cliConstants, sdkPkgRaw, sdkClient, changelog] =
    await Promise.all([
      readRepoFile("packages/cli/package.json"),
      readRepoFile("packages/cli/src/constants.ts"),
      readRepoFile("packages/sdk/package.json"),
      readRepoFile("packages/sdk/src/client.ts"),
      readRepoFile("CHANGELOG.md"),
    ]);

  const cliVersion = readPackageVersion(cliPkgRaw);
  const sdkVersion = readPackageVersion(sdkPkgRaw);

  if (cliVersion !== expected) {
    mismatches.push(
      `packages/cli/package.json version is "${String(cliVersion)}", expected "${expected}"`
    );
  }

  if (!cliConstants.includes(`CLI_VERSION = "${expected}"`)) {
    mismatches.push(
      `packages/cli/src/constants.ts does not define CLI_VERSION = "${expected}"`
    );
  }

  if (sdkVersion !== expected) {
    mismatches.push(
      `packages/sdk/package.json version is "${String(sdkVersion)}", expected "${expected}"`
    );
  }

  if (
    !sdkClient.includes(`DEFAULT_USER_AGENT = "@mailquilt/sdk/${expected}"`)
  ) {
    mismatches.push(
      `packages/sdk/src/client.ts does not define DEFAULT_USER_AGENT = "@mailquilt/sdk/${expected}"`
    );
  }

  if (!changelog.includes(`## [${expected}] - `)) {
    mismatches.push(`CHANGELOG.md is missing a "## [${expected}] - " heading`);
  }

  if (mismatches.length > 0) {
    throw new Error(
      `Release version parity failed for ${version}:\n- ${mismatches.join("\n- ")}`
    );
  }
};

const assertCloudFormationS3InSync = async () => {
  const issues: string[] = [];

  await Promise.all(
    CLOUDFORMATION_TEMPLATES.map(async (entry) => {
      const localContent = await readRepoFile(entry.localPath);

      const response = await fetch(entry.url, {
        signal: AbortSignal.timeout(S3_FETCH_TIMEOUT_MS),
      });

      if (!response.ok) {
        issues.push(
          `Failed to fetch live S3 template ${entry.url} (HTTP ${response.status}).`
        );

        return;
      }

      const remoteContent = await response.text();

      if (remoteContent !== localContent) {
        issues.push(
          `Live S3 template ${entry.url} differs from ${entry.localPath}. Upload it first:\n  aws s3 cp ${entry.localPath} ${entry.s3Uri} --content-type "text/yaml; charset=utf-8"`
        );
      }
    })
  );

  if (issues.length > 0) {
    throw new Error(
      `AWS SES CloudFormation S3 parity check failed:\n- ${issues.join("\n- ")}`
    );
  }
};

const printExternalChecklist = (version: string) => {
  process.stdout.write(
    `${[
      "Release preflight checks passed (CLI/SDK/CHANGELOG versions + live S3 CloudFormation templates).",
      "External operator checklist:",
      "  1. Hosted Cloud env & upgrades: confirm existing optional env vars (e.g. TLS_ALLOW_SECRET and TRACKING_CNAME_TARGET for custom Public Pages Domains, SECURITY_LOG_RETENTION_DAYS, AUTH_CAPTCHA_PROVIDER/HCAPTCHA_*, POSTHOG_API_KEY/POSTHOG_HOST, DOMAIN_CONNECT_*) are configured, and stop previous-version replicas before booting v0.14.0 (avoid mixed-version rolling deploys across v0.13.0/v0.14.0).",
      "  2. Docs site deploy: confirm Cloudflare build has INDEXNOW_KEY set and deploys using root wrangler.json.",
      `  3. External PaaS registries: sync any pinned external templates (Cloudron, PikaPods) after ${version} publishes to GHCR.`,
      `  4. GitHub: close the ${version} milestone after verifying the GitHub Release and npm publish workflow.`,
    ].join("\n")}\n`
  );
};

const shouldSignTag = async () => {
  const result = await runGit([
    "config",
    "--type=bool",
    "--get",
    "tag.gpgSign",
  ]);

  return result.exitCode === 0 && result.stdout === "true";
};

const run = async () => {
  const { checkOnly, dryRun, push, version } = parseArgs(process.argv.slice(2));

  await assertReleaseArtifactsMatchVersion(version);
  await assertCloudFormationS3InSync();

  if (checkOnly) {
    printExternalChecklist(version);

    return;
  }

  const headSha = await assertCleanSyncedMain();

  await assertTagDoesNotExist(version);
  printExternalChecklist(version);

  const signed = await shouldSignTag();
  const tagRef = `refs/tags/${version}`;

  const tagArgs = signed
    ? ["tag", "-s", version, "-m", version]
    : ["tag", version];

  const tagStyle = signed
    ? "signed annotated tag (tag.gpgSign=true)"
    : "lightweight tag (preserves GitHub Verified badge)";

  if (dryRun) {
    process.stdout.write(
      `[dry-run] Target commit: main @ ${headSha.slice(0, 12)}\n`
    );
    process.stdout.write(`[dry-run] Tag mode: ${tagStyle}\n`);
    process.stdout.write(`[dry-run] Would run: git ${tagArgs.join(" ")}\n`);

    if (push) {
      process.stdout.write(`[dry-run] Would run: git push origin ${tagRef}\n`);
    } else {
      process.stdout.write(`Next command: git push origin ${version}\n`);
    }

    return;
  }

  await (signed
    ? requireGitInherited(tagArgs, `Failed to create tag ${version}`)
    : requireGit(tagArgs, `Failed to create tag ${version}`));

  process.stdout.write(
    `Created ${tagStyle} ${version} at ${headSha.slice(0, 12)}.\n`
  );

  if (push) {
    await requireGitInherited(
      ["push", "origin", tagRef],
      `Failed to push tag ${version}`
    );
    process.stdout.write(`Pushed ${tagRef} to origin.\n`);

    return;
  }

  process.stdout.write(`Next command:\n  git push origin ${version}\n`);
};

try {
  await run();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);

  process.stderr.write(`${message}\n`);
  process.exit(1);
}
