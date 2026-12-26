import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { runCli } from "../src/cli.ts";
import { EXIT_CODES, LOCKFILE_NAME } from "../src/constants.ts";
import {
  isJsonArray,
  isJsonObject,
  isJsonString,
  parseJsonText,
} from "../src/json.ts";
import type { TemplateRecord } from "../src/types.ts";
import { createFakeMailquiltApi, createTestIo } from "./helpers.ts";

const ORG_ID = "org_01h455vb4pex5vsknk084sn02q";
const API_KEY = "mq_aaaa_aaaa_aaaa_1111";
const BASE_URL = "https://mailquilt.test";

const SAMPLE_HTML_TEMPLATE: TemplateRecord = {
  createdAt: "2026-12-26T10:00:00.000Z",
  document: null,
  format: "html",
  hasUnpublishedChanges: false,
  html: "<h1>Welcome {{ first_name }}</h1>",
  id: "tpl_01h455vb4pex5vsknk084sn01a",
  mjml: null,
  name: "Welcome Email",
  publishedVersionId: "tpv_01h455vb4pex5vsknk084sn01a",
  publishedVersionNumber: 1,
  requiredVariables: [
    {
      description: "Recipient first name",
      key: "first_name",
      required: true,
      type: "string",
    },
  ],
  revision: 2,
  subject: "Welcome to Mailquilt",
  text: "Welcome {{ first_name }}",
  updatedAt: "2026-12-26T10:00:00.000Z",
};

const SAMPLE_MJML_TEMPLATE: TemplateRecord = {
  createdAt: "2026-12-26T10:05:00.000Z",
  document: null,
  format: "mjml",
  hasUnpublishedChanges: true,
  html: "<table><tr><td>Receipt</td></tr></table>",
  id: "tpl_01h455vb4pex5vsknk084sn01b",
  mjml: "<mjml><mj-body><mj-section><mj-column><mj-text>Receipt</mj-text></mj-column></mj-section></mj-body></mjml>",
  name: "Order Receipt",
  publishedVersionId: "tpv_01h455vb4pex5vsknk084sn01b",
  publishedVersionNumber: 1,
  requiredVariables: [],
  revision: 3,
  subject: "Your receipt",
  text: "Receipt",
  updatedAt: "2026-12-26T10:05:00.000Z",
};

const SAMPLE_VISUAL_TEMPLATE: TemplateRecord = {
  createdAt: "2026-12-26T10:10:00.000Z",
  document: { blocks: [{ id: "b1", text: "Hello", type: "text" }], version: 1 },
  format: "visual",
  hasUnpublishedChanges: false,
  html: "<p>Hello</p>",
  id: "tpl_01h455vb4pex5vsknk084sn01c",
  mjml: null,
  name: "Weekly Digest",
  publishedVersionId: null,
  publishedVersionNumber: null,
  requiredVariables: [],
  revision: 1,
  subject: "Weekly Digest",
  text: "Hello",
  updatedAt: "2026-12-26T10:10:00.000Z",
};

const baseAuthEnv = {
  MAILQUILT_API_KEY: API_KEY,
  MAILQUILT_ORG_ID: ORG_ID,
  MAILQUILT_URL: BASE_URL,
};

describe("mailquilt templates GitOps workflow", () => {
  it("lists templates across cursor pages in both table and JSON modes", async () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), "mq-cli-tpl-list-"));

    try {
      const api = createFakeMailquiltApi({
        apiKey: API_KEY,
        orgId: ORG_ID,
        pageSize: 2,
        templates: [
          SAMPLE_HTML_TEMPLATE,
          SAMPLE_MJML_TEMPLATE,
          SAMPLE_VISUAL_TEMPLATE,
        ],
      });

      const jsonIo = createTestIo({
        cwd: tempDir,
        env: baseAuthEnv,
        fetchImpl: api.fetchImpl,
        homeDir: tempDir,
      });

      const exitCode = await runCli(["templates", "list", "--json"], jsonIo.io);
      const parsed = parseJsonText(jsonIo.getStdout());

      const ids =
        parsed.ok &&
        isJsonObject(parsed.value) &&
        isJsonArray(parsed.value.templates)
          ? parsed.value.templates.map((item) =>
              isJsonObject(item) && isJsonString(item.id) ? item.id : ""
            )
          : [];

      const tableIo = createTestIo({
        cwd: tempDir,
        env: baseAuthEnv,
        fetchImpl: api.fetchImpl,
        homeDir: tempDir,
      });

      const tableExit = await runCli(["templates", "list"], tableIo.io);

      expect({
        exitCode,
        hasDirtyLabel: tableIo.getStdout().includes("v1 (dirty)"),
        hasDraftLabel: tableIo.getStdout().includes("draft-only"),
        hasWelcome: tableIo.getStdout().includes("Welcome Email"),
        ids,
        tableExit,
        total:
          parsed.ok && isJsonObject(parsed.value) ? parsed.value.total : null,
      }).toStrictEqual({
        exitCode: EXIT_CODES.OK,
        hasDirtyLabel: true,
        hasDraftLabel: true,
        hasWelcome: true,
        ids: [
          SAMPLE_HTML_TEMPLATE.id,
          SAMPLE_MJML_TEMPLATE.id,
          SAMPLE_VISUAL_TEMPLATE.id,
        ],
        tableExit: EXIT_CODES.OK,
        total: 3,
      });
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });

  it("pulls HTML, MJML, and visual templates into clean Git-friendly folders with a deterministic lockfile", async () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), "mq-cli-tpl-pull-"));

    try {
      const api = createFakeMailquiltApi({
        apiKey: API_KEY,
        orgId: ORG_ID,
        templates: [
          SAMPLE_HTML_TEMPLATE,
          SAMPLE_MJML_TEMPLATE,
          SAMPLE_VISUAL_TEMPLATE,
        ],
      });

      const pullIo = createTestIo({
        cwd: tempDir,
        env: baseAuthEnv,
        fetchImpl: api.fetchImpl,
        homeDir: tempDir,
      });

      const exitCode = await runCli(
        ["templates", "pull", "--dir", "emails", "--json"],
        pullIo.io
      );

      const root = path.join(tempDir, "emails");

      const docParsed = parseJsonText(
        readFileSync(path.join(root, "weekly-digest", "document.json"), "utf-8")
      );

      const lockParsed = parseJsonText(
        readFileSync(path.join(root, LOCKFILE_NAME), "utf-8")
      );

      const lockTemplates =
        lockParsed.ok &&
        isJsonObject(lockParsed.value) &&
        isJsonObject(lockParsed.value.templates)
          ? lockParsed.value.templates
          : null;

      const revOf = (id: string) => {
        const entry = lockTemplates?.[id];

        return isJsonObject(entry) ? entry.revision : null;
      };

      expect({
        exitCode,
        htmlBody: readFileSync(
          path.join(root, "welcome-email", "body.html"),
          "utf-8"
        ),
        lockOrg:
          lockParsed.ok && isJsonObject(lockParsed.value)
            ? lockParsed.value.organizationId
            : null,
        mjmlBody: readFileSync(
          path.join(root, "order-receipt", "body.mjml"),
          "utf-8"
        ),
        revisions: [
          revOf(SAMPLE_HTML_TEMPLATE.id),
          revOf(SAMPLE_MJML_TEMPLATE.id),
          revOf(SAMPLE_VISUAL_TEMPLATE.id),
        ],
        visualDoc: docParsed.ok ? docParsed.value : null,
      }).toStrictEqual({
        exitCode: EXIT_CODES.OK,
        htmlBody: SAMPLE_HTML_TEMPLATE.html,
        lockOrg: ORG_ID,
        mjmlBody: SAMPLE_MJML_TEMPLATE.mjml,
        revisions: [2, 3, 1],
        visualDoc: SAMPLE_VISUAL_TEMPLATE.document,
      });
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });

  it("supports dry-run planning, creating new templates, updating with expectedRevision, and publishing with a note", async () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), "mq-cli-tpl-push-"));

    try {
      const api = createFakeMailquiltApi({
        apiKey: API_KEY,
        orgId: ORG_ID,
        templates: [SAMPLE_HTML_TEMPLATE],
      });

      const pullIo = createTestIo({
        cwd: tempDir,
        env: baseAuthEnv,
        fetchImpl: api.fetchImpl,
        homeDir: tempDir,
      });

      await runCli(["templates", "pull", "--dir", "emails"], pullIo.io);

      const emailsDir = path.join(tempDir, "emails");

      writeFileSync(
        path.join(emailsDir, "welcome-email", "body.html"),
        "<h1>Updated Welcome {{ first_name }}</h1>",
        "utf-8"
      );

      const newDir = path.join(emailsDir, "password-reset");

      mkdirSync(newDir, { recursive: true });
      writeFileSync(
        path.join(newDir, "template.json"),
        JSON.stringify(
          {
            format: "html",
            name: "Password Reset",
            requiredVariables: [
              { key: "resetUrl", required: true, type: "string" },
            ],
            subject: "Reset your password",
          },
          null,
          2
        ),
        "utf-8"
      );
      writeFileSync(
        path.join(newDir, "body.html"),
        "<p>Reset link: {{ resetUrl }}</p>",
        "utf-8"
      );

      const beforeDryRunCalls = api.getRequests().length;

      const dryRunIo = createTestIo({
        cwd: tempDir,
        env: baseAuthEnv,
        fetchImpl: api.fetchImpl,
        homeDir: tempDir,
      });

      const dryRunExit = await runCli(
        [
          "templates",
          "push",
          "--dir",
          "emails",
          "--dry-run",
          "--publish",
          "--json",
        ],
        dryRunIo.io
      );

      const dryPlan = parseJsonText(dryRunIo.getStdout());

      expect({
        dryRunExit,
        dryRunMadeNoRequests: api.getRequests().length === beforeDryRunCalls,
        plan:
          dryPlan.ok && isJsonObject(dryPlan.value) ? dryPlan.value.plan : null,
      }).toStrictEqual({
        dryRunExit: EXIT_CODES.OK,
        dryRunMadeNoRequests: true,
        plan: [
          {
            action: "create",
            dir: "password-reset",
            expectedRevision: null,
            id: null,
            name: "Password Reset",
            willPublish: true,
          },
          {
            action: "update",
            dir: "welcome-email",
            expectedRevision: 2,
            id: SAMPLE_HTML_TEMPLATE.id,
            name: "Welcome Email",
            willPublish: true,
          },
        ],
      });

      const pushIo = createTestIo({
        cwd: tempDir,
        env: baseAuthEnv,
        fetchImpl: api.fetchImpl,
        homeDir: tempDir,
      });

      const pushExit = await runCli(
        [
          "templates",
          "push",
          "--dir",
          "emails",
          "--publish",
          "--note",
          "Shipped copy refresh",
          "--json",
        ],
        pushIo.io
      );

      const pushParsed = parseJsonText(pushIo.getStdout());

      const writtenNewMeta = parseJsonText(
        readFileSync(path.join(newDir, "template.json"), "utf-8")
      );

      const publishBodies = api
        .getRequests()
        .filter((req) => req.path.endsWith("/publish"))
        .map((req) => req.body);

      const requestsBeforeRepeat = api.getRequests().length;

      const repeatPushIo = createTestIo({
        cwd: tempDir,
        env: baseAuthEnv,
        fetchImpl: api.fetchImpl,
        homeDir: tempDir,
      });

      const repeatExit = await runCli(
        ["templates", "push", "--dir", "emails", "--json"],
        repeatPushIo.io
      );

      const repeatParsed = parseJsonText(repeatPushIo.getStdout());

      const repeatActions =
        repeatParsed.ok &&
        isJsonObject(repeatParsed.value) &&
        isJsonArray(repeatParsed.value.results)
          ? repeatParsed.value.results.map((item) =>
              isJsonObject(item) ? item.action : null
            )
          : [];

      const createdId =
        writtenNewMeta.ok &&
        isJsonObject(writtenNewMeta.value) &&
        isJsonString(writtenNewMeta.value.id)
          ? writtenNewMeta.value.id
          : "";

      expect({
        createdIdPrefix: createdId.startsWith("tpl_"),
        publishBodies,
        pushExit,
        repeatActions,
        repeatExit,
        repeatMadeNoRequests: api.getRequests().length === requestsBeforeRepeat,
        results:
          pushParsed.ok && isJsonObject(pushParsed.value)
            ? pushParsed.value.results
            : null,
      }).toStrictEqual({
        createdIdPrefix: true,
        publishBodies: [
          { expectedRevision: 1, note: "Shipped copy refresh" },
          { expectedRevision: 3, note: "Shipped copy refresh" },
        ],
        pushExit: EXIT_CODES.OK,
        repeatActions: ["unchanged", "unchanged"],
        repeatExit: EXIT_CODES.OK,
        repeatMadeNoRequests: true,
        results: [
          {
            action: "create+published",
            dir: "password-reset",
            id: createdId,
            name: "Password Reset",
            published: true,
            publishedVersionNumber: 1,
            revision: 2,
          },
          {
            action: "update+published",
            dir: "welcome-email",
            id: SAMPLE_HTML_TEMPLATE.id,
            name: "Welcome Email",
            published: true,
            publishedVersionNumber: 2,
            revision: 4,
          },
        ],
      });
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });

  it("fails with exit code 3 on 409 TemplateRevisionConflict and only overwrites when --force is explicit", async () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), "mq-cli-tpl-conflict-"));

    try {
      const api = createFakeMailquiltApi({
        apiKey: API_KEY,
        orgId: ORG_ID,
        templates: [SAMPLE_HTML_TEMPLATE],
      });

      const pullIo = createTestIo({
        cwd: tempDir,
        env: baseAuthEnv,
        fetchImpl: api.fetchImpl,
        homeDir: tempDir,
      });

      await runCli(["templates", "pull", "--dir", "emails"], pullIo.io);

      api.setTemplate({
        ...SAMPLE_HTML_TEMPLATE,
        html: "<h1>Remote dashboard edit</h1>",
        revision: 5,
      });

      writeFileSync(
        path.join(tempDir, "emails", "welcome-email", "body.html"),
        "<h1>Local conflicting edit</h1>",
        "utf-8"
      );

      const conflictIo = createTestIo({
        cwd: tempDir,
        env: baseAuthEnv,
        fetchImpl: api.fetchImpl,
        homeDir: tempDir,
      });

      const conflictExit = await runCli(
        ["templates", "push", "--dir", "emails", "--json"],
        conflictIo.io
      );

      const conflictJson = parseJsonText(conflictIo.getStdout());

      expect({
        conflictExit,
        conflictPayload: conflictJson.ok ? conflictJson.value : null,
        remoteHtmlUnchanged: api.getTemplate(SAMPLE_HTML_TEMPLATE.id)?.html,
        remoteRevUnchanged: api.getTemplate(SAMPLE_HTML_TEMPLATE.id)?.revision,
        stderrMentionsPull: conflictIo
          .getStderr()
          .includes(`mailquilt templates pull --id ${SAMPLE_HTML_TEMPLATE.id}`),
      }).toStrictEqual({
        conflictExit: EXIT_CODES.REVISION_CONFLICT,
        conflictPayload: {
          currentRevision: 5,
          dir: "welcome-email",
          error: "TemplateRevisionConflict",
          expectedRevision: 2,
          name: "Welcome Email",
          ok: false,
          reconcileCommand: `mailquilt templates pull --id ${SAMPLE_HTML_TEMPLATE.id}`,
          templateId: SAMPLE_HTML_TEMPLATE.id,
        },
        remoteHtmlUnchanged: "<h1>Remote dashboard edit</h1>",
        remoteRevUnchanged: 5,
        stderrMentionsPull: true,
      });

      const forceIo = createTestIo({
        cwd: tempDir,
        env: baseAuthEnv,
        fetchImpl: api.fetchImpl,
        homeDir: tempDir,
      });

      const forceExit = await runCli(
        ["templates", "push", "--dir", "emails", "--force", "--json"],
        forceIo.io
      );

      expect({
        forceExit,
        lockExists: existsSync(path.join(tempDir, "emails", LOCKFILE_NAME)),
        remoteHtmlAfterForce: api.getTemplate(SAMPLE_HTML_TEMPLATE.id)?.html,
        remoteRevAfterForce: api.getTemplate(SAMPLE_HTML_TEMPLATE.id)?.revision,
      }).toStrictEqual({
        forceExit: EXIT_CODES.OK,
        lockExists: true,
        remoteHtmlAfterForce: "<h1>Local conflicting edit</h1>",
        remoteRevAfterForce: 6,
      });
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });

  it("refuses symlinked body.html on both push and pull without touching external targets", async () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), "mq-cli-tpl-sym-"));

    try {
      const api = createFakeMailquiltApi({
        apiKey: API_KEY,
        orgId: ORG_ID,
        templates: [SAMPLE_HTML_TEMPLATE],
      });

      const pullInitialIo = createTestIo({
        cwd: tempDir,
        env: baseAuthEnv,
        fetchImpl: api.fetchImpl,
        homeDir: tempDir,
      });

      await runCli(["templates", "pull", "--dir", "emails"], pullInitialIo.io);

      const outsideTarget = path.join(tempDir, "outside.html");

      writeFileSync(outsideTarget, "<p>outside-secret</p>", "utf-8");

      const bodyHtmlPath = path.join(
        tempDir,
        "emails",
        "welcome-email",
        "body.html"
      );

      unlinkSync(bodyHtmlPath);
      symlinkSync(outsideTarget, bodyHtmlPath);

      const pushIo = createTestIo({
        cwd: tempDir,
        env: baseAuthEnv,
        fetchImpl: api.fetchImpl,
        homeDir: tempDir,
      });

      const pushExit = await runCli(
        ["templates", "push", "--dir", "emails"],
        pushIo.io
      );

      const pullIo = createTestIo({
        cwd: tempDir,
        env: baseAuthEnv,
        fetchImpl: api.fetchImpl,
        homeDir: tempDir,
      });

      const pullExit = await runCli(
        ["templates", "pull", "--dir", "emails"],
        pullIo.io
      );

      expect({
        outsideAfter: readFileSync(outsideTarget, "utf-8"),
        pullErrorMentionsSymlink: pullIo
          .getStderr()
          .toLowerCase()
          .includes("symbolic link"),
        pullExit,
        pushErrorMentionsSymlink: pushIo
          .getStderr()
          .toLowerCase()
          .includes("symbolic link"),
        pushExit,
      }).toStrictEqual({
        outsideAfter: "<p>outside-secret</p>",
        pullErrorMentionsSymlink: true,
        pullExit: EXIT_CODES.ERROR,
        pushErrorMentionsSymlink: true,
        pushExit: EXIT_CODES.ERROR,
      });
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });

  it("allocates a suffixed directory on templates pull --id when a new template shares an existing name", async () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), "mq-cli-tpl-col-"));

    try {
      const duplicateNamedTemplate: TemplateRecord = {
        ...SAMPLE_HTML_TEMPLATE,
        html: "<h1>Second Welcome</h1>",
        id: "tpl_01h455vb4pex5vsknk084sn99z",
        name: SAMPLE_HTML_TEMPLATE.name,
        revision: 1,
      };

      const api = createFakeMailquiltApi({
        apiKey: API_KEY,
        orgId: ORG_ID,
        templates: [SAMPLE_HTML_TEMPLATE, duplicateNamedTemplate],
      });

      const firstPullIo = createTestIo({
        cwd: tempDir,
        env: baseAuthEnv,
        fetchImpl: api.fetchImpl,
        homeDir: tempDir,
      });

      const firstExit = await runCli(
        [
          "templates",
          "pull",
          "--dir",
          "emails",
          "--id",
          SAMPLE_HTML_TEMPLATE.id,
        ],
        firstPullIo.io
      );

      const secondPullIo = createTestIo({
        cwd: tempDir,
        env: baseAuthEnv,
        fetchImpl: api.fetchImpl,
        homeDir: tempDir,
      });

      const secondExit = await runCli(
        [
          "templates",
          "pull",
          "--dir",
          "emails",
          "--id",
          duplicateNamedTemplate.id,
          "--json",
        ],
        secondPullIo.io
      );

      const root = path.join(tempDir, "emails");
      const suffixedDir = `welcome-email-${duplicateNamedTemplate.id.slice(-8)}`;

      expect({
        firstExit,
        firstHtmlPreserved: readFileSync(
          path.join(root, "welcome-email", "body.html"),
          "utf-8"
        ),
        secondExit,
        secondHtmlWritten: readFileSync(
          path.join(root, suffixedDir, "body.html"),
          "utf-8"
        ),
      }).toStrictEqual({
        firstExit: EXIT_CODES.OK,
        firstHtmlPreserved: SAMPLE_HTML_TEMPLATE.html,
        secondExit: EXIT_CODES.OK,
        secondHtmlWritten: "<h1>Second Welcome</h1>",
      });
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });

  it("persists newly created template id and revision to disk even if --publish fails with 500", async () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), "mq-cli-tpl-pubfail-"));

    try {
      const api = createFakeMailquiltApi({
        apiKey: API_KEY,
        orgId: ORG_ID,
        templates: [],
      });

      const failingPublishImpl = (
        input: Request | string | URL,
        init?: RequestInit
      ) => {
        const urlStr = input instanceof Request ? input.url : String(input);

        if (urlStr.endsWith("/publish")) {
          return Promise.resolve(
            Response.json(
              { _tag: "InternalError", message: "Publish unavailable" },
              { status: 500 }
            )
          );
        }

        return api.fetchImpl(input, init);
      };

      // SAFETY: Mock fetch satisfies the fetch signature for CLI template push tests.
      const failingPublishFetch = failingPublishImpl as typeof fetch;

      const emailsDir = path.join(tempDir, "emails");
      const draftDir = path.join(emailsDir, "launch-note");

      mkdirSync(draftDir, { recursive: true });
      writeFileSync(
        path.join(draftDir, "template.json"),
        JSON.stringify(
          { format: "html", name: "Launch Note", subject: "" },
          null,
          2
        ),
        "utf-8"
      );
      writeFileSync(
        path.join(draftDir, "body.html"),
        "<p>Launching soon</p>",
        "utf-8"
      );

      const pushIo = createTestIo({
        cwd: tempDir,
        env: baseAuthEnv,
        fetchImpl: failingPublishFetch,
        homeDir: tempDir,
      });

      const pushExit = await runCli(
        ["templates", "push", "--dir", "emails", "--publish", "--json"],
        pushIo.io
      );

      const metaParsed = parseJsonText(
        readFileSync(path.join(draftDir, "template.json"), "utf-8")
      );

      const meta =
        metaParsed.ok && isJsonObject(metaParsed.value)
          ? metaParsed.value
          : null;

      const lockParsed = parseJsonText(
        readFileSync(path.join(emailsDir, LOCKFILE_NAME), "utf-8")
      );

      const lockTemplates =
        lockParsed.ok &&
        isJsonObject(lockParsed.value) &&
        isJsonObject(lockParsed.value.templates)
          ? lockParsed.value.templates
          : null;

      const savedId = isJsonString(meta?.id) ? meta.id : "";

      const createReq = api
        .getRequests()
        .find(
          (req) => req.method === "POST" && req.path.endsWith("/templates")
        );

      const sentSubject =
        createReq !== undefined && isJsonObject(createReq.body)
          ? createReq.body.subject
          : "missing";

      expect({
        hasLockEntry:
          savedId.length > 0 && lockTemplates?.[savedId] !== undefined,
        pushExit,
        savedIdPrefix: savedId.startsWith("tpl_"),
        savedRevision: meta?.revision,
        sentSubject,
      }).toStrictEqual({
        hasLockEntry: true,
        pushExit: EXIT_CODES.ERROR,
        savedIdPrefix: true,
        savedRevision: 1,
        sentSubject: null,
      });
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });

  it("emits dry-run plan shape for empty directories and pushes unchanged templates when --force is passed", async () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), "mq-cli-tpl-edge-"));

    try {
      const api = createFakeMailquiltApi({
        apiKey: API_KEY,
        orgId: ORG_ID,
        templates: [SAMPLE_HTML_TEMPLATE],
      });

      const emptyDir = path.join(tempDir, "empty-emails");

      mkdirSync(emptyDir, { recursive: true });

      const emptyDryIo = createTestIo({
        cwd: tempDir,
        env: baseAuthEnv,
        fetchImpl: api.fetchImpl,
        homeDir: tempDir,
      });

      const emptyDryExit = await runCli(
        ["templates", "push", "--dir", "empty-emails", "--dry-run", "--json"],
        emptyDryIo.io
      );

      const emptyDryParsed = parseJsonText(emptyDryIo.getStdout());

      const pullIo = createTestIo({
        cwd: tempDir,
        env: baseAuthEnv,
        fetchImpl: api.fetchImpl,
        homeDir: tempDir,
      });

      await runCli(["templates", "pull", "--dir", "emails"], pullIo.io);

      api.setTemplate({
        ...SAMPLE_HTML_TEMPLATE,
        html: "<h1>Remote override</h1>",
        revision: 4,
      });

      const forceUnchangedIo = createTestIo({
        cwd: tempDir,
        env: baseAuthEnv,
        fetchImpl: api.fetchImpl,
        homeDir: tempDir,
      });

      const forceUnchangedExit = await runCli(
        ["templates", "push", "--dir", "emails", "--force", "--json"],
        forceUnchangedIo.io
      );

      expect({
        emptyDryExit,
        emptyDryPayload: emptyDryParsed.ok ? emptyDryParsed.value : null,
        forceUnchangedExit,
        remoteRestoredHtml: api.getTemplate(SAMPLE_HTML_TEMPLATE.id)?.html,
        remoteRevAfterForce: api.getTemplate(SAMPLE_HTML_TEMPLATE.id)?.revision,
      }).toStrictEqual({
        emptyDryExit: EXIT_CODES.OK,
        emptyDryPayload: {
          dir: emptyDir,
          dryRun: true,
          ok: true,
          organizationId: ORG_ID,
          plan: [],
        },
        forceUnchangedExit: EXIT_CODES.OK,
        remoteRestoredHtml: SAMPLE_HTML_TEMPLATE.html,
        remoteRevAfterForce: 5,
      });
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });

  it("pulls and pushes Markdown templates using body.md with revision locking", async () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), "mq-cli-md-"));

    try {
      const mdTemplate: TemplateRecord = {
        createdAt: "2026-12-26T10:00:00.000Z",
        document: null,
        format: "markdown",
        hasUnpublishedChanges: false,
        html: "<p>Hello <strong>world</strong></p>",
        id: "tpl_01h455vb4pex5vsknk084sn099",
        markdown: "Hello **world**",
        mjml: null,
        name: "Release Note",
        publishedVersionId: null,
        publishedVersionNumber: null,
        requiredVariables: [],
        revision: 1,
        subject: "v0.10.0 is out",
        text: "Hello world",
        updatedAt: "2026-12-26T10:00:00.000Z",
      };

      const api = createFakeMailquiltApi({
        apiKey: API_KEY,
        orgId: ORG_ID,
        templates: [mdTemplate],
      });

      const pullIo = createTestIo({
        cwd: tempDir,
        env: baseAuthEnv,
        fetchImpl: api.fetchImpl,
        homeDir: tempDir,
      });

      const pullExit = await runCli(
        ["templates", "pull", "--dir", "emails", "--json"],
        pullIo.io
      );

      const mdDir = path.join(tempDir, "emails", "release-note");
      const pulledMd = readFileSync(path.join(mdDir, "body.md"), "utf-8");

      writeFileSync(
        path.join(mdDir, "body.md"),
        "Hello **updated** world",
        "utf-8"
      );

      const pushIo = createTestIo({
        cwd: tempDir,
        env: baseAuthEnv,
        fetchImpl: api.fetchImpl,
        homeDir: tempDir,
      });

      const pushExit = await runCli(
        ["templates", "push", "--dir", "emails", "--json"],
        pushIo.io
      );

      const putReq = api
        .getRequests()
        .find(
          (req) =>
            req.method === "PUT" && req.path.endsWith(`/${mdTemplate.id}`)
        );

      const putBody =
        putReq !== undefined && isJsonObject(putReq.body) ? putReq.body : null;

      expect({
        pulledMd,
        pullExit,
        pushedFormat: putBody?.format ?? null,
        pushedMarkdown: putBody?.markdown ?? null,
        pushExit,
      }).toStrictEqual({
        pulledMd: "Hello **world**",
        pullExit: EXIT_CODES.OK,
        pushedFormat: "markdown",
        pushedMarkdown: "Hello **updated** world",
        pushExit: EXIT_CODES.OK,
      });
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });
});
