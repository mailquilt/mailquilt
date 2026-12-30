import { createEmail } from "@mailquilt/core";
import {
  MAX_IMAGE_FILENAME_LENGTH,
  OrganizationIdSchema,
  TemplateDraft,
} from "@repo/domain";
import { Option, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { server } from "../test-setup.ts";
import {
  checkTemplateContentBudget,
  escapeHtmlAttribute,
  imageMarkupForFormat,
} from "./template-editor-page.tsx";
import { fetchAllTemplates, uploadEditorImage } from "./templates-api.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const templateSummary = (index: number) => ({
  createdAt: "2026-12-01T09:00:00.000Z",
  format: "html" as const,
  hasUnpublishedChanges: false,
  id: `tpl_01h455vb4pex5vsknk084sn${String(index).padStart(3, "0")}`,
  name: `Template ${index}`,
  publishedVersionId: null,
  publishedVersionNumber: null,
  revision: 1,
  subject: `Subject ${index}`,
  updatedAt: "2026-12-01T09:00:00.000Z",
  defaultLocale: "en",
  locales: ["en"],
});

describe("template XSS attribute escaping and image markup", () => {
  it("escapes quotes, angle brackets, and ampersands in HTML and MJML image URLs", () => {
    const hostileUrl = 'https://cdn.example/a&b="><script>alert(1)</script>';

    expect(escapeHtmlAttribute(hostileUrl)).toBe(
      "https://cdn.example/a&amp;b=&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;"
    );
    expect(imageMarkupForFormat("html", hostileUrl)).toBe(
      '<img src="https://cdn.example/a&amp;b=&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;" alt="" />'
    );
    expect(imageMarkupForFormat("mjml", hostileUrl)).toBe(
      '<mj-image src="https://cdn.example/a&amp;b=&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;" alt="" />'
    );
  });
});

describe(fetchAllTemplates, () => {
  it("collects multi-page summaries and stops on repeated cursors (cycle guard)", async () => {
    const first = templateSummary(1);
    const second = templateSummary(2);
    let calls = 0;

    server.use(
      http.get(`*/api/organizations/${ORG_ID}/templates`, ({ request }) => {
        calls += 1;
        const after = new URL(request.url).searchParams.get("after");

        if (after === null) {
          return HttpResponse.json({
            next: first.id,
            previous: null,
            start: 0,
            templates: [first],
            total: 2,
          });
        }

        return HttpResponse.json({
          next: first.id,
          previous: null,
          start: 1,
          templates: [second],
          total: 2,
        });
      })
    );

    const results = await fetchAllTemplates(
      ORG_ID,
      new AbortController().signal
    );

    expect(calls).toBe(2);
    expect(results.map((item) => item.id)).toStrictEqual([first.id, second.id]);
  });

  it("caps pagination at 20 pages when cursors keep advancing", async () => {
    let calls = 0;

    server.use(
      http.get(`*/api/organizations/${ORG_ID}/templates`, () => {
        calls += 1;
        const item = templateSummary(calls);

        return HttpResponse.json({
          next: item.id,
          previous: null,
          start: calls - 1,
          templates: [item],
          total: 999,
        });
      })
    );

    const results = await fetchAllTemplates(
      ORG_ID,
      new AbortController().signal
    );

    expect(calls).toBe(20);
    expect(results).toHaveLength(20);
  });
});

describe("uploadEditorImage edge cases", () => {
  it("rejects 0-byte empty files before calling the API and truncates long filenames", async () => {
    let receivedFilename: string | null = null;
    let uploadCalls = 0;

    server.use(
      http.post(`*/api/organizations/${ORG_ID}/images`, ({ request }) => {
        uploadCalls += 1;
        receivedFilename = new URL(request.url).searchParams.get("filename");

        return HttpResponse.json(
          {
            byteSize: 4,
            contentType: "image/png",
            createdAt: "2026-12-01T09:00:00.000Z",
            filename: receivedFilename ?? "upload.png",
            id: "img_01h455vb4pex5vsknk084sn02q",
            url: "https://cdn.example/img.png",
          },
          { status: 201 }
        );
      })
    );

    const emptyFile = new File([], "empty.png", { type: "image/png" });

    await expect(uploadEditorImage(ORG_ID, emptyFile)).rejects.toThrow(
      "The selected image file is empty."
    );
    expect(uploadCalls).toBe(0);

    const longName = `${"a".repeat(MAX_IMAGE_FILENAME_LENGTH + 40)}.png`;

    const validFile = new File([new Uint8Array([1, 2, 3, 4])], longName, {
      type: "image/png",
    });

    const uploaded = await uploadEditorImage(ORG_ID, validFile);

    expect(uploaded.url).toBe("https://cdn.example/img.png");
    expect(receivedFilename).toBe(longName.slice(0, MAX_IMAGE_FILENAME_LENGTH));
  });
});

describe(checkTemplateContentBudget, () => {
  it("matches @repo/domain JSON byte counting for quote- and newline-heavy plain text", async () => {
    const decodeDraft = Schema.decodeUnknownOption(TemplateDraft);
    const jsonExpandedText = '"\n'.repeat(64 * 1024 + 1);
    const document = createEmail();

    expect(
      Option.isNone(
        decodeDraft({
          document,
          format: "visual",
          html: "<p>Hello</p>",
          name: "Budget parity",
          text: jsonExpandedText,
        })
      )
    ).toBeTruthy();

    const issues = await checkTemplateContentBudget({
      document,
      html: "<p>Hello</p>",
      text: jsonExpandedText,
    });

    expect(issues.map((issue) => issue.code)).toStrictEqual([
      "mailquilt-template-text-size",
    ]);
  });
});
