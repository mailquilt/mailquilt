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
import { isJsonArray, isJsonObject, parseJsonText } from "../src/json.ts";
import type { TemplateRecord } from "../src/types.ts";
import type { FakeTemplateRecord } from "./helpers.ts";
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

  it("refuses to push an existing template whose template.json lacks defaultLocale metadata unless --force is passed", async () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), "mq-cli-legacy-locale-"));

    try {
      const api = createFakeMailquiltApi({
        apiKey: API_KEY,
        orgId: ORG_A,
        templates: [
          {
            ...HTML_TEMPLATE_A,
            defaultLocale: "fr",
            localeVariants: [
              {
                html: "<p>Hallo</p>",
                locale: "de",
                markdown: null,
                mjml: null,
                preheader: null,
                subject: "Hallo",
                text: "Hallo",
              },
            ],
          },
        ],
      });

      const legacyDir = path.join(tempDir, "emails", "welcome-email");

      mkdirSync(legacyDir, { recursive: true });
      writeFileSync(
        path.join(legacyDir, "template.json"),
        JSON.stringify({
          format: "html",
          id: HTML_TEMPLATE_A.id,
          name: "Welcome Email",
          revision: 2,
          subject: "Welcome",
        }),
        "utf-8"
      );
      writeFileSync(
        path.join(legacyDir, "body.html"),
        "<h1>Edited locally</h1>",
        "utf-8"
      );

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

      expect({
        mentionsDefaultLocale: pushIo.getStderr().includes("defaultLocale"),
        mentionsPullCommand: pushIo
          .getStderr()
          .includes(`mailquilt templates pull --id ${HTML_TEMPLATE_A.id}`),
        pushExit,
        remoteDefaultLocalePreserved: api.getTemplate(HTML_TEMPLATE_A.id)
          ?.defaultLocale,
        remoteRequestsSent: api.getRequests().length,
        remoteVariantsPreserved:
          api.getTemplate(HTML_TEMPLATE_A.id)?.localeVariants?.length ?? 0,
      }).toStrictEqual({
        mentionsDefaultLocale: true,
        mentionsPullCommand: true,
        pushExit: EXIT_CODES.USAGE,
        remoteDefaultLocalePreserved: "fr",
        remoteRequestsSent: 0,
        remoteVariantsPreserved: 1,
      });
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });

  it("preserves defaultLocale and localeVariants across pull and body edits", async () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), "mq-cli-i18n-"));

    try {
      const multilingualTemplate: FakeTemplateRecord = {
        createdAt: "2026-12-26T10:00:00.000Z",
        defaultLocale: "fr",
        document: null,
        format: "html",
        hasUnpublishedChanges: false,
        html: "<p>Bonjour le monde</p>",
        id: "tpl_01h455vb4pex5vsknk084sn088",
        localeVariants: [
          {
            html: "<p>Hallo Welt</p>",
            locale: "de",
            markdown: null,
            mjml: null,
            preheader: "Vorschau",
            subject: "Willkommen",
            text: "Hallo Welt",
          },
          {
            html: "<p>مرحبا بالعالم</p>",
            locale: "ar",
            markdown: null,
            mjml: null,
            preheader: null,
            subject: "أهلا بك",
            text: "مرحبا بالعالم",
          },
        ],
        mjml: null,
        name: "Global Welcome",
        publishedVersionId: null,
        publishedVersionNumber: null,
        requiredVariables: [],
        revision: 2,
        subject: "Bienvenue",
        text: "Bonjour le monde",
        updatedAt: "2026-12-26T10:00:00.000Z",
      };

      const api = createFakeMailquiltApi({
        apiKey: API_KEY,
        orgId: ORG_A,
        templates: [multilingualTemplate],
      });

      const pullIo = createTestIo({
        cwd: tempDir,
        env: envFor(ORG_A),
        fetchImpl: api.fetchImpl,
        homeDir: tempDir,
      });

      const pullExit = await runCli(
        ["templates", "pull", "--dir", "emails", "--json"],
        pullIo.io
      );

      const tplDir = path.join(tempDir, "emails", "global-welcome");
      const metaPath = path.join(tplDir, "template.json");
      const pulledMeta = parseJsonText(readFileSync(metaPath, "utf-8"));
      const reqsBeforeNoop = api.getRequests().length;

      const repeatNoopIo = createTestIo({
        cwd: tempDir,
        env: envFor(ORG_A),
        fetchImpl: api.fetchImpl,
        homeDir: tempDir,
      });

      await runCli(
        ["templates", "push", "--dir", "emails", "--json"],
        repeatNoopIo.io
      );

      const noopMadeNoRequests = api.getRequests().length === reqsBeforeNoop;

      writeFileSync(
        path.join(tplDir, "body.html"),
        "<p>Bonjour tout le monde</p>",
        "utf-8"
      );

      const pushBodyIo = createTestIo({
        cwd: tempDir,
        env: envFor(ORG_A),
        fetchImpl: api.fetchImpl,
        homeDir: tempDir,
      });

      const pushBodyExit = await runCli(
        ["templates", "push", "--dir", "emails", "--json"],
        pushBodyIo.io
      );

      const savedAfterBodyEdit = api.getTemplate(multilingualTemplate.id);

      const pulledMetaObj =
        pulledMeta.ok && isJsonObject(pulledMeta.value)
          ? pulledMeta.value
          : null;

      const pulledVariantLocales =
        pulledMetaObj !== null && isJsonArray(pulledMetaObj.localeVariants)
          ? pulledMetaObj.localeVariants.map((item) =>
              isJsonObject(item) ? item.locale : null
            )
          : null;

      expect({
        noopMadeNoRequests,
        pulledDefaultLocale: pulledMetaObj?.defaultLocale ?? null,
        pulledVariantLocales,
        pullExit,
        pushBodyExit,
        savedDefaultLocale: savedAfterBodyEdit?.defaultLocale,
        savedHtml: savedAfterBodyEdit?.html,
        savedVariantCount: savedAfterBodyEdit?.localeVariants?.length ?? 0,
      }).toStrictEqual({
        noopMadeNoRequests: true,
        pulledDefaultLocale: "fr",
        pulledVariantLocales: ["ar", "de"],
        pullExit: EXIT_CODES.OK,
        pushBodyExit: EXIT_CODES.OK,
        savedDefaultLocale: "fr",
        savedHtml: "<p>Bonjour tout le monde</p>",
        savedVariantCount: 2,
      });
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });

  it("detects locale drift in lockfile hashing and pushes defaultLocale and localeVariants edits", async () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), "mq-cli-i18n-drift-"));

    try {
      const multilingualTemplate: FakeTemplateRecord = {
        createdAt: "2026-12-26T10:00:00.000Z",
        defaultLocale: "fr",
        document: null,
        format: "html",
        hasUnpublishedChanges: false,
        html: "<p>Bonjour</p>",
        id: "tpl_01h455vb4pex5vsknk084sn089",
        localeVariants: [
          {
            html: "<p>Hallo</p>",
            locale: "de",
            markdown: null,
            mjml: null,
            preheader: "Vorschau",
            subject: "Willkommen",
            text: "Hallo",
          },
        ],
        mjml: null,
        name: "Locale Drift",
        publishedVersionId: null,
        publishedVersionNumber: null,
        requiredVariables: [],
        revision: 1,
        subject: "Bienvenue",
        text: "Bonjour",
        updatedAt: "2026-12-26T10:00:00.000Z",
      };

      const api = createFakeMailquiltApi({
        apiKey: API_KEY,
        orgId: ORG_A,
        templates: [multilingualTemplate],
      });

      const pullIo = createTestIo({
        cwd: tempDir,
        env: envFor(ORG_A),
        fetchImpl: api.fetchImpl,
        homeDir: tempDir,
      });

      await runCli(["templates", "pull", "--dir", "emails"], pullIo.io);

      const metaPath = path.join(
        tempDir,
        "emails",
        "locale-drift",
        "template.json"
      );

      const parsedMeta = parseJsonText(readFileSync(metaPath, "utf-8"));

      const existingMeta =
        parsedMeta.ok && isJsonObject(parsedMeta.value) ? parsedMeta.value : {};

      writeFileSync(
        metaPath,
        JSON.stringify(
          {
            ...existingMeta,
            defaultLocale: "es",
            localeVariants: [
              {
                html: "<p>Hallo aktualisiert</p>",
                locale: "de",
                markdown: null,
                mjml: null,
                preheader: "Neu",
                subject: "Aktualisiert",
                text: "Hallo aktualisiert",
              },
            ],
          },
          null,
          2
        ),
        "utf-8"
      );

      const dryDriftIo = createTestIo({
        cwd: tempDir,
        env: envFor(ORG_A),
        fetchImpl: api.fetchImpl,
        homeDir: tempDir,
      });

      await runCli(
        ["templates", "push", "--dir", "emails", "--dry-run", "--json"],
        dryDriftIo.io
      );

      const dryDriftParsed = parseJsonText(dryDriftIo.getStdout());

      const dryPlan =
        dryDriftParsed.ok &&
        isJsonObject(dryDriftParsed.value) &&
        isJsonArray(dryDriftParsed.value.plan)
          ? dryDriftParsed.value.plan[0]
          : null;

      const pushLocaleIo = createTestIo({
        cwd: tempDir,
        env: envFor(ORG_A),
        fetchImpl: api.fetchImpl,
        homeDir: tempDir,
      });

      const pushLocaleExit = await runCli(
        ["templates", "push", "--dir", "emails", "--json"],
        pushLocaleIo.io
      );

      const saved = api.getTemplate(multilingualTemplate.id);

      expect({
        dryDriftAction: isJsonObject(dryPlan) ? dryPlan.action : null,
        pushLocaleExit,
        savedDefaultLocale: saved?.defaultLocale,
        savedVariantLocales:
          saved?.localeVariants?.map((item) => item.locale) ?? [],
        savedVariantSubject: saved?.localeVariants?.[0]?.subject ?? null,
      }).toStrictEqual({
        dryDriftAction: "update",
        pushLocaleExit: EXIT_CODES.OK,
        savedDefaultLocale: "es",
        savedVariantLocales: ["de"],
        savedVariantSubject: "Aktualisiert",
      });
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });
});
