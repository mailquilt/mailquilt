import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const SEMVER_TAG_PATTERN = /^v\d+\.\d+\.\d+$/u;

const USAGE = "Usage: bun scripts/release-tag.ts <vX.Y.Z> [--dry-run] [--push]";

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
  let dryRun = false;
  let push = false;

  for (const arg of argv) {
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

  return { dryRun, push, version };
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
  const { dryRun, push, version } = parseArgs(process.argv.slice(2));
  const headSha = await assertCleanSyncedMain();

  await assertTagDoesNotExist(version);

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
