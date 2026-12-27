import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { runCli } from "../src/cli.ts";
import { EXIT_CODES, LOCKFILE_NAME } from "../src/constants.ts";
import { isJsonObject, parseJsonText } from "../src/json.ts";
import type { TemplateRecord } from "../src/types.ts";
import { createFakeMailquiltApi, createTestIo } from "./helpers.ts";

const ORG_A = "org_01h455vb4pex5vsknk084sn02q";
const ORG_B = "org_01h455vb4pex5vsknk084sn02r";
const API_KEY = "mq_aaaa_aaaa_aaaa_1111";
const BASE_URL = "https://mailquilt.test";

const HTML_TEMPLATE_A: TemplateRecord = {
  createdAt: "2026-12-26T10:00:00.000Z",
  document: null,
  format: "html",
  hasUnpublishedChanges: false,
  html: "<h1>Org A</h1>",
  id: "tpl_01h455vb4pex5vsknk084sn01a",
  mjml: null,
  name: "Welcome Email",
  publishedVersionId: null,
  publishedVersionNumber: null,
  requiredVariables: [],
  revision: 2,
  subject: "Welcome",
  text: "Org A",
  updatedAt: "2026-12-26T10:00:00.000Z",
};

const envFor = (orgId: string) => ({
  MAILQUILT_API_KEY: API_KEY,
  MAILQUILT_ORG_ID: orgId,
  MAILQUILT_URL: BASE_URL,
});

describe("mailquilt templates safety guards", () => {
  it("refuses pull and push when the lockfile belongs to a different Organization", async () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), "mq-cli-org-lock-"));

    try {
      const apiA = createFakeMailquiltApi({
        apiKey: API_KEY,
        orgId: ORG_A,
        templates: [HTML_TEMPLATE_A],
      });

      const apiB = createFakeMailquiltApi({
        apiKey: API_KEY,
        orgId: ORG_B,
        templates: [],
      });

      const pullAIo = createTestIo({
        cwd: tempDir,
        env: envFor(ORG_A),
        fetchImpl: apiA.fetchImpl,
        homeDir: tempDir,
      });

      const pullAExit = await runCli(
        ["templates", "pull", "--dir", "emails"],
        pullAIo.io
      );

      const lockPath = path.join(tempDir, "emails", LOCKFILE_NAME);
      const originalLock = readFileSync(lockPath, "utf-8");

      const pullBIo = createTestIo({
        cwd: tempDir,
        env: envFor(ORG_B),
        fetchImpl: apiB.fetchImpl,
        homeDir: tempDir,
      });

      const pullBExit = await runCli(
        ["templates", "pull", "--dir", "emails"],
        pullBIo.io
      );

      const pushBIo = createTestIo({
        cwd: tempDir,
        env: envFor(ORG_B),
        fetchImpl: apiB.fetchImpl,
        homeDir: tempDir,
      });

      const pushBExit = await runCli(
        ["templates", "push", "--dir", "emails"],
        pushBIo.io
      );

      expect({
        lockUnchanged: readFileSync(lockPath, "utf-8") === originalLock,
        pullAExit,
        pullBExit,
        pullBMentionsOrg: pullBIo.getStderr().includes(ORG_A),
        pushBExit,
        pushBMentionsOrg: pushBIo.getStderr().includes(ORG_A),
        remoteBRequests: apiB.getRequests().length,
      }).toStrictEqual({
        lockUnchanged: true,
        pullAExit: EXIT_CODES.OK,
        pullBExit: EXIT_CODES.USAGE,
        pullBMentionsOrg: true,
        pushBExit: EXIT_CODES.USAGE,
        pushBMentionsOrg: true,
        remoteBRequests: 0,
      });
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });

  it("exits with usage error when push --id matches no local template", async () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), "mq-cli-missing-id-"));

    try {
      const api = createFakeMailquiltApi({
        apiKey: API_KEY,
        orgId: ORG_A,
        templates: [HTML_TEMPLATE_A],
      });

      const pullIo = createTestIo({
        cwd: tempDir,
        env: envFor(ORG_A),
        fetchImpl: api.fetchImpl,
        homeDir: tempDir,
      });

      await runCli(["templates", "pull", "--dir", "emails"], pullIo.io);

      const pushIo = createTestIo({
        cwd: tempDir,
        env: envFor(ORG_A),
        fetchImpl: api.fetchImpl,
        homeDir: tempDir,
      });

      const missingId = "tpl_does_not_exist";

      const pushExit = await runCli(
        ["templates", "push", "--dir", "emails", "--id", missingId, "--json"],
        pushIo.io
      );

      expect({
        mentionsMissingId: pushIo.getStderr().includes(missingId),
        pushExit,
      }).toStrictEqual({
        mentionsMissingId: true,
        pushExit: EXIT_CODES.USAGE,
      });
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });

  it("rejects push when two local folders share the same template.json id", async () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), "mq-cli-dup-id-"));

    try {
      const api = createFakeMailquiltApi({
        apiKey: API_KEY,
        orgId: ORG_A,
        templates: [HTML_TEMPLATE_A],
      });

      const pullIo = createTestIo({
        cwd: tempDir,
        env: envFor(ORG_A),
        fetchImpl: api.fetchImpl,
        homeDir: tempDir,
      });

      await runCli(["templates", "pull", "--dir", "emails"], pullIo.io);

      const origDir = path.join(tempDir, "emails", "welcome-email");
      const copyDir = path.join(tempDir, "emails", "welcome-copy");

      mkdirSync(copyDir, { recursive: true });
      writeFileSync(
        path.join(copyDir, "template.json"),
        readFileSync(path.join(origDir, "template.json"), "utf-8"),
        "utf-8"
      );
      writeFileSync(
        path.join(copyDir, "body.html"),
        "<h1>Copied overwrite</h1>",
        "utf-8"
      );

      const reqsBefore = api.getRequests().length;

      const pushIo = createTestIo({
        cwd: tempDir,
        env: envFor(ORG_A),
        fetchImpl: api.fetchImpl,
        homeDir: tempDir,
      });

      const pushExit = await runCli(
        ["templates", "push", "--dir", "emails"],
        pushIo.io
      );

      const err = pushIo.getStderr();

      expect({
        mentionsCopy: err.includes("welcome-copy/"),
        mentionsId: err.includes(HTML_TEMPLATE_A.id),
        mentionsOriginal: err.includes("welcome-email/"),
        pushExit,
        remoteRequestsSent: api.getRequests().length - reqsBefore,
      }).toStrictEqual({
        mentionsCopy: true,
        mentionsId: true,
        mentionsOriginal: true,
        pushExit: EXIT_CODES.USAGE,
        remoteRequestsSent: 0,
      });
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });

  it("pushes a new Markdown template from template.json and body.md without body.html or html field", async () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), "mq-cli-md-nohtml-"));

    try {
      const api = createFakeMailquiltApi({
        apiKey: API_KEY,
        orgId: ORG_A,
        templates: [],
      });

      const mdDir = path.join(tempDir, "emails", "changelog");

      mkdirSync(mdDir, { recursive: true });
      writeFileSync(
        path.join(mdDir, "template.json"),
        JSON.stringify({
          format: "markdown",
          name: "Changelog",
          subject: "What changed",
        }),
        "utf-8"
      );
      writeFileSync(
        path.join(mdDir, "body.md"),
        "# Release\n\nAll new.",
        "utf-8"
      );

      const pushIo = createTestIo({
        cwd: tempDir,
        env: envFor(ORG_A),
        fetchImpl: api.fetchImpl,
        homeDir: tempDir,
      });

      const pushExit = await runCli(
        ["templates", "push", "--dir", "emails", "--json"],
        pushIo.io
      );

      const postReq = api
        .getRequests()
        .find(
          (req) => req.method === "POST" && req.path.endsWith("/templates")
        );

      const postBody =
        postReq !== undefined && isJsonObject(postReq.body)
          ? postReq.body
          : null;

      expect({
        hasHtmlKey: postBody !== null && Object.hasOwn(postBody, "html"),
        pushedFormat: postBody?.format ?? null,
        pushedMarkdown: postBody?.markdown ?? null,
        pushExit,
      }).toStrictEqual({
        hasHtmlKey: false,
        pushedFormat: "markdown",
        pushedMarkdown: "# Release\n\nAll new.",
        pushExit: EXIT_CODES.OK,
      });
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });

  it("fails templates list instead of truncating silently when pagination repeats a cursor", async () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), "mq-cli-cursor-loop-"));

    try {
      const loopImpl = (_input: Request | string | URL, _init?: RequestInit) =>
        Promise.resolve(
          Response.json(
            {
              next: "cur_loop",
              previous: null,
              start: 0,
              templates: [HTML_TEMPLATE_A],
              total: 2,
            },
            { status: 200 }
          )
        );

      // SAFETY: Mock fetch satisfies the fetch signature for cursor cycle tests.
      const loopFetch = loopImpl as typeof fetch;

      const listIo = createTestIo({
        cwd: tempDir,
        env: envFor(ORG_A),
        fetchImpl: loopFetch,
        homeDir: tempDir,
      });

      const listExit = await runCli(["templates", "list", "--json"], listIo.io);

      const parsed = parseJsonText(listIo.getStdout());

      expect({
        error:
          parsed.ok && isJsonObject(parsed.value) ? parsed.value.error : null,
        listExit,
        ok: parsed.ok && isJsonObject(parsed.value) ? parsed.value.ok : null,
      }).toStrictEqual({
        error: "PaginationError",
        listExit: EXIT_CODES.ERROR,
        ok: false,
      });
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });
});
