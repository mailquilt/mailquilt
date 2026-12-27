import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { runCli } from "../src/cli.ts";
import { redactApiKey } from "../src/config.ts";
import { EXIT_CODES } from "../src/constants.ts";
import { parseJsonText } from "../src/json.ts";
import { createTestIo } from "./helpers.ts";

describe("mailquilt config", () => {
  it("writes ~/.config/mailquilt/config.json with 0600 permissions and redacts the API key in output", async () => {
    const tempHome = mkdtempSync(path.join(tmpdir(), "mq-cli-config-"));

    try {
      const secretKey = "mq_aaaa_aaaa_aaaa_1111";
      const setIo = createTestIo({ cwd: tempHome, homeDir: tempHome });

      const setExit = await runCli(
        [
          "config",
          "set",
          "--url",
          "https://mail.example.com/",
          "--org",
          "org_01h455vb4pex5vsknk084sn02q",
          "--api-key",
          secretKey,
          "--json",
        ],
        setIo.io
      );

      const configPath = path.join(
        tempHome,
        ".config",
        "mailquilt",
        "config.json"
      );

      const fileMode = statSync(configPath).mode % 0o1000;
      const stored = parseJsonText(readFileSync(configPath, "utf-8"));
      const showIo = createTestIo({ cwd: tempHome, homeDir: tempHome });
      const showExit = await runCli(["config", "show", "--json"], showIo.io);
      const shown = parseJsonText(showIo.getStdout());

      expect({
        fileMode,
        leakedInSetStderr: setIo.getStderr().includes(secretKey),
        leakedInSetStdout: setIo.getStdout().includes(secretKey),
        leakedInShowStdout: showIo.getStdout().includes(secretKey),
        setExit,
        showExit,
        shown: shown.ok ? shown.value : null,
        stored: stored.ok ? stored.value : null,
      }).toStrictEqual({
        fileMode: 0o600,
        leakedInSetStderr: false,
        leakedInSetStdout: false,
        leakedInShowStdout: false,
        setExit: EXIT_CODES.OK,
        showExit: EXIT_CODES.OK,
        shown: {
          apiKey: redactApiKey(secretKey),
          apiKeyConfigured: true,
          apiKeySource: "config",
          configPath,
          orgId: "org_01h455vb4pex5vsknk084sn02q",
          orgIdSource: "config",
          url: "https://mail.example.com",
          urlSource: "config",
        },
        stored: {
          apiKey: secretKey,
          orgId: "org_01h455vb4pex5vsknk084sn02q",
          url: "https://mail.example.com",
        },
      });
    } finally {
      rmSync(tempHome, { force: true, recursive: true });
    }
  });

  it("resolves precedence as CLI flag > env var > config file and supports unset", async () => {
    const tempHome = mkdtempSync(path.join(tmpdir(), "mq-cli-prec-"));

    try {
      const configIo = createTestIo({ cwd: tempHome, homeDir: tempHome });

      await runCli(
        [
          "config",
          "set",
          "--url",
          "https://file.example.com",
          "--org",
          "org_from_file",
          "--api-key",
          "mq_bbbb_bbbb_bbbb_2222",
        ],
        configIo.io
      );

      const showIo = createTestIo({
        cwd: tempHome,
        env: {
          MAILQUILT_API_KEY: "mq_cccc_cccc_cccc_3333",
          MAILQUILT_ORG_ID: "org_from_env",
          MAILQUILT_URL: "https://env.example.com",
        },
        homeDir: tempHome,
      });

      const showExit = await runCli(
        ["config", "show", "--url", "https://flag.example.com", "--json"],
        showIo.io
      );

      const shown = parseJsonText(showIo.getStdout());

      const unsetIo = createTestIo({ cwd: tempHome, homeDir: tempHome });

      const unsetExit = await runCli(
        ["config", "unset", "api-key", "--json"],
        unsetIo.io
      );

      const afterUnsetIo = createTestIo({ cwd: tempHome, homeDir: tempHome });

      await runCli(["config", "show", "--json"], afterUnsetIo.io);
      const afterUnset = parseJsonText(afterUnsetIo.getStdout());

      const configPath = path.join(
        tempHome,
        ".config",
        "mailquilt",
        "config.json"
      );

      expect({
        afterUnset: afterUnset.ok ? afterUnset.value : null,
        showExit,
        shown: shown.ok ? shown.value : null,
        unsetExit,
      }).toStrictEqual({
        afterUnset: {
          apiKey: null,
          apiKeyConfigured: false,
          apiKeySource: "unset",
          configPath,
          orgId: "org_from_file",
          orgIdSource: "config",
          url: "https://file.example.com",
          urlSource: "config",
        },
        showExit: EXIT_CODES.OK,
        shown: {
          apiKey: "mq_ccc...3333",
          apiKeyConfigured: true,
          apiKeySource: "env",
          configPath,
          orgId: "org_from_env",
          orgIdSource: "env",
          url: "https://flag.example.com",
          urlSource: "flag",
        },
        unsetExit: EXIT_CODES.OK,
      });
    } finally {
      rmSync(tempHome, { force: true, recursive: true });
    }
  });

  it("rejects non-http(s) URLs, embedded credentials, query/hash URLs, unknown single-dash flags, and redacts <=14 char keys", async () => {
    const tempHome = mkdtempSync(path.join(tmpdir(), "mq-cli-url-"));

    try {
      const badProto = createTestIo({ cwd: tempHome, homeDir: tempHome });

      const badProtoExit = await runCli(
        ["config", "set", "url", "ftp://mail.example.com"],
        badProto.io
      );

      const embeddedCreds = createTestIo({ cwd: tempHome, homeDir: tempHome });

      const embeddedCredsExit = await runCli(
        ["config", "set", "url", "https://user:pass@mail.example.com"],
        embeddedCreds.io
      );

      const queryUrl = createTestIo({ cwd: tempHome, homeDir: tempHome });

      const queryUrlExit = await runCli(
        ["config", "set", "url", "https://mail.example.com?foo=bar"],
        queryUrl.io
      );

      const hashUrl = createTestIo({ cwd: tempHome, homeDir: tempHome });

      const hashUrlExit = await runCli(
        ["config", "set", "url", "https://mail.example.com#section"],
        hashUrl.io
      );

      const badShortFlag = createTestIo({ cwd: tempHome, homeDir: tempHome });

      const badShortFlagExit = await runCli(
        ["config", "show", "-bad"],
        badShortFlag.io
      );

      expect({
        badProtoExit,
        badShortFlagExit,
        embeddedCredsExit,
        hashUrlExit,
        queryUrlExit,
        redacted14: redactApiKey("mq_aaaa_aaaa_1"),
        redacted15: redactApiKey("mq_aaaa_aaaa_11"),
      }).toStrictEqual({
        badProtoExit: EXIT_CODES.USAGE,
        badShortFlagExit: EXIT_CODES.USAGE,
        embeddedCredsExit: EXIT_CODES.USAGE,
        hashUrlExit: EXIT_CODES.USAGE,
        queryUrlExit: EXIT_CODES.USAGE,
        redacted14: "***",
        redacted15: "mq_aaa...a_11",
      });
    } finally {
      rmSync(tempHome, { force: true, recursive: true });
    }
  });

  it("refuses symlinked config files/directories and atomically replaces pre-existing 0644 files with 0600", async () => {
    const tempHome = mkdtempSync(path.join(tmpdir(), "mq-cli-sec-"));

    try {
      const outsideFile = path.join(tempHome, "outside.txt");

      writeFileSync(outsideFile, "untouched\n", "utf-8");

      const symlinkConfig = path.join(tempHome, "link-config.json");

      symlinkSync(outsideFile, symlinkConfig);

      const readLinkIo = createTestIo({ cwd: tempHome, homeDir: tempHome });

      const readLinkExit = await runCli(
        ["config", "show", "--config", symlinkConfig],
        readLinkIo.io
      );

      const writeLinkIo = createTestIo({ cwd: tempHome, homeDir: tempHome });

      const writeLinkExit = await runCli(
        [
          "config",
          "set",
          "--config",
          symlinkConfig,
          "--url",
          "https://mail.example.com",
        ],
        writeLinkIo.io
      );

      const realDir = path.join(tempHome, "real-dir");

      mkdirSync(realDir, { recursive: true });
      const symlinkDir = path.join(tempHome, "link-dir");

      symlinkSync(realDir, symlinkDir);

      const dirLinkIo = createTestIo({ cwd: tempHome, homeDir: tempHome });

      const dirLinkExit = await runCli(
        [
          "config",
          "set",
          "--config",
          path.join(symlinkDir, "config.json"),
          "--url",
          "https://mail.example.com",
        ],
        dirLinkIo.io
      );

      const looseConfigPath = path.join(tempHome, "loose", "config.json");

      mkdirSync(path.dirname(looseConfigPath), { recursive: true });
      writeFileSync(looseConfigPath, "{}\n", {
        encoding: "utf-8",
        mode: 0o644,
      });
      chmodSync(looseConfigPath, 0o644);
      const beforeStat = statSync(looseConfigPath);

      const replaceIo = createTestIo({ cwd: tempHome, homeDir: tempHome });

      const replaceExit = await runCli(
        [
          "config",
          "set",
          "--config",
          looseConfigPath,
          "--api-key",
          "mq_aaaa_aaaa_aaaa_1111",
        ],
        replaceIo.io
      );

      const afterStat = statSync(looseConfigPath);

      expect({
        afterMode: afterStat.mode % 0o1000,
        beforeMode: beforeStat.mode % 0o1000,
        dirLinkExit,
        inodeReplaced: afterStat.ino !== beforeStat.ino,
        outsideIntact: readFileSync(outsideFile, "utf-8"),
        readLinkExit,
        replaceExit,
        writeLinkExit,
        writeLinkHasNoStack: !writeLinkIo.getStderr().includes("at "),
      }).toStrictEqual({
        afterMode: 0o600,
        beforeMode: 0o644,
        dirLinkExit: EXIT_CODES.ERROR,
        inodeReplaced: true,
        outsideIntact: "untouched\n",
        readLinkExit: EXIT_CODES.USAGE,
        replaceExit: EXIT_CODES.OK,
        writeLinkExit: EXIT_CODES.ERROR,
        writeLinkHasNoStack: true,
      });
    } finally {
      rmSync(tempHome, { force: true, recursive: true });
    }
  });

  it("exits with usage error in config show when auth config cannot be resolved", async () => {
    const tempHome = mkdtempSync(path.join(tmpdir(), "mq-cli-cfg-usage-"));

    try {
      const badConfigPath = path.join(tempHome, "bad.json");

      writeFileSync(badConfigPath, "{not-json", "utf-8");

      const showIo = createTestIo({ cwd: tempHome, homeDir: tempHome });

      const showExit = await runCli(
        ["config", "show", "--config", badConfigPath],
        showIo.io
      );

      expect(showExit).toBe(EXIT_CODES.USAGE);
    } finally {
      rmSync(tempHome, { force: true, recursive: true });
    }
  });
});
