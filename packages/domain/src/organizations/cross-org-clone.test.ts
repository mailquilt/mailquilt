import { describe, expect, it } from "vitest";

import { ImageIdSchema, OrganizationIdSchema } from "../ids.ts";
import {
  collectSourceOrganizationImageIds,
  collectSourceOrganizationImageIdsInJson,
  rewriteOrganizationImageUrls,
  rewriteOrganizationImageUrlsInJson,
} from "./cross-org-clone.ts";

const ORG_A = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const ORG_B = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02r");
const IMG_1 = ImageIdSchema.make("img_01h455vb4pex5vsknk084sn02a");
const IMG_2 = ImageIdSchema.make("img_01h455vb4pex5vsknk084sn02b");
const IMG_NEW_1 = ImageIdSchema.make("img_01h455vb4pex5vsknk084sn02c");
const IMG_MISSING = ImageIdSchema.make("img_01h455vb4pex5vsknk084sn02d");

describe("cross-organization image URL scanning and rewriting", () => {
  it("extracts only source-organization image IDs from public and API paths", () => {
    const html = `
      <img src="https://cdn.mailquilt.example/images/${ORG_A}/${IMG_1}" />
      <img src="/api/organizations/${ORG_A}/images/${IMG_2}" />
      <img src="https://cdn.mailquilt.example/images/${ORG_B}/${IMG_NEW_1}" />
      <img src="https://external.example.com/logo.png" />
    `;

    const found = collectSourceOrganizationImageIds(html, ORG_A);
    expect([...found]).toStrictEqual([IMG_1, IMG_2]);
  });

  it("rewrites mapped source images, scrubs missing source images, and leaves external URLs untouched", () => {
    const html = [
      `<img src="https://cdn.mailquilt.example/images/${ORG_A}/${IMG_1}" />`,
      `<img src="/api/organizations/${ORG_A}/images/${IMG_1}" />`,
      `<img src="https://cdn.mailquilt.example/images/${ORG_A}/${IMG_MISSING}" />`,
      `<img src="https://external.example.com/logo.png" />`,
    ].join("\n");

    const rewritten = rewriteOrganizationImageUrls(
      html,
      ORG_A,
      ORG_B,
      new Map([[IMG_1, IMG_NEW_1]]),
      new Set([IMG_MISSING])
    );

    expect(rewritten).toContain(
      `https://cdn.mailquilt.example/images/${ORG_B}/${IMG_NEW_1}`
    );
    expect(rewritten).toContain(
      `/api/organizations/${ORG_B}/images/${IMG_NEW_1}`
    );
    expect(rewritten).toContain("https://external.example.com/logo.png");
    expect(rewritten).not.toContain(ORG_A);
    expect(rewritten).not.toContain(IMG_MISSING);
  });

  it("walks and rewrites nested JSON visual documents without mutating unrelated fields", () => {
    const doc = {
      kind: "blocks",
      rows: [
        {
          columns: [
            {
              blocks: [
                {
                  id: "blk-1",
                  props: {
                    alt: "Brand logo",
                    src: `https://public.mailquilt.example/images/${ORG_A}/${IMG_1}`,
                  },
                  type: "image",
                },
                {
                  id: "blk-2",
                  props: {
                    src: "https://cdn.external.example/photo.jpg",
                  },
                  type: "image",
                },
              ],
              id: "col-1",
              width: 100,
            },
          ],
          id: "row-1",
        },
      ],
    };

    const collected = collectSourceOrganizationImageIdsInJson(doc, ORG_A);
    expect([...collected]).toStrictEqual([IMG_1]);

    const rewritten = rewriteOrganizationImageUrlsInJson(
      doc,
      ORG_A,
      ORG_B,
      new Map([[IMG_1, IMG_NEW_1]])
    );

    const serialized = JSON.stringify(rewritten);
    expect(serialized).toContain(
      `https://public.mailquilt.example/images/${ORG_B}/${IMG_NEW_1}`
    );
    expect(serialized).toContain("https://cdn.external.example/photo.jpg");
    expect(serialized).not.toContain(ORG_A);
  });
});
