import { describe, expect, it } from "vitest";

import { ImageIdSchema, OrganizationIdSchema } from "../ids.ts";
import { isJsonRecord } from "../shared/no-nul-characters.ts";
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

  it("strips trailing query and fragment components on scrubbed missing image URLs while preserving them on remapped URLs", () => {
    const html = [
      `<img src="https://cdn.mailquilt.example/images/${ORG_A}/${IMG_1}?w=400#top" />`,
      `<img src="https://cdn.mailquilt.example/images/${ORG_A}/${IMG_MISSING}?v=2&w=600#hero" />`,
      `<div style="background-image: url(https://cdn.mailquilt.example/images/${ORG_A}/${IMG_MISSING}?cache=1)"></div>`,
      `<a href="/api/organizations/${ORG_A}/images/${IMG_MISSING}#section">View</a>`,
    ].join("\n");

    const rewritten = rewriteOrganizationImageUrls(
      html,
      ORG_A,
      ORG_B,
      new Map([[IMG_1, IMG_NEW_1]]),
      new Set([IMG_MISSING])
    );

    expect({
      hasApiHrefEmpty: rewritten.includes('href=""'),
      hasBgEmpty: rewritten.includes("background-image: url()"),
      hasImgEmpty: rewritten.includes('src=""'),
      hasOrgA: rewritten.includes(ORG_A),
      hasRemappedWithQuery: rewritten.includes(
        `src="https://cdn.mailquilt.example/images/${ORG_B}/${IMG_NEW_1}?w=400#top"`
      ),
      hasScrubbedQueryOrHash:
        rewritten.includes("?v=2") ||
        rewritten.includes("#hero") ||
        rewritten.includes("?cache=1") ||
        rewritten.includes("#section"),
    }).toStrictEqual({
      hasApiHrefEmpty: true,
      hasBgEmpty: true,
      hasImgEmpty: true,
      hasOrgA: false,
      hasRemappedWithQuery: true,
      hasScrubbedQueryOrHash: false,
    });
  });

  it("deletes scrubbed optional URL fields and parent backgroundImage objects in visual JSON documents", () => {
    const doc = {
      kind: "blocks",
      rows: [
        {
          columns: [
            {
              blocks: [
                {
                  id: "blk-img",
                  props: {
                    alt: "Missing hero",
                    href: `https://public.mailquilt.example/images/${ORG_A}/${IMG_MISSING}?dl=1`,
                    src: `https://public.mailquilt.example/images/${ORG_A}/${IMG_MISSING}?w=600#hero`,
                  },
                  type: "image",
                },
                {
                  id: "blk-vid",
                  props: {
                    play: "on",
                    playThumbnail: `https://public.mailquilt.example/images/${ORG_A}/${IMG_MISSING}`,
                    thumbnail: `/api/organizations/${ORG_A}/images/${IMG_MISSING}?thumb=1`,
                    url: "https://video.external.example/watch",
                  },
                  type: "video",
                },
                {
                  id: "blk-txt",
                  props: {
                    content: {
                      content: [
                        {
                          content: [
                            {
                              marks: [
                                {
                                  attrs: {
                                    href: `https://public.mailquilt.example/images/${ORG_A}/${IMG_MISSING}`,
                                  },
                                  type: "link",
                                },
                                { type: "bold" },
                              ],
                              text: "View asset",
                              type: "text",
                            },
                          ],
                          type: "paragraph",
                        },
                      ],
                      type: "doc",
                    },
                  },
                  type: "text",
                },
              ],
              id: "col-1",
              props: {
                backgroundColor: "#ffffff",
                backgroundImage: {
                  position: "center",
                  repeat: "no-repeat",
                  size: "cover",
                  url: `https://public.mailquilt.example/images/${ORG_A}/${IMG_MISSING}?bg=1`,
                },
              },
              width: 100,
            },
          ],
          id: "row-1",
          props: {
            backgroundColor: "#f4f4f5",
            backgroundImage: {
              size: "cover",
              url: `https://public.mailquilt.example/images/${ORG_A}/${IMG_MISSING}`,
            },
          },
        },
      ],
      settings: {
        backgroundColor: "#ffffff",
        fontFamily: "Arial, sans-serif",
        width: 600,
      },
      version: 7,
    };

    const rewritten = rewriteOrganizationImageUrlsInJson(
      doc,
      ORG_A,
      ORG_B,
      new Map(),
      new Set([IMG_MISSING])
    );

    const serialized = JSON.stringify(rewritten);

    expect({
      hasAlt: serialized.includes('"alt":"Missing hero"'),
      hasBackgroundImage: serialized.includes('"backgroundImage"'),
      hasBoldMark: serialized.includes('"type":"bold"'),
      hasExternalVideoUrl: serialized.includes(
        '"url":"https://video.external.example/watch"'
      ),
      hasHref: serialized.includes('"href"'),
      hasLinkMark: serialized.includes('"type":"link"'),
      hasMissingId: serialized.includes(IMG_MISSING),
      hasOrgA: serialized.includes(ORG_A),
      hasPlayThumbnail: serialized.includes('"playThumbnail"'),
      hasSrc: serialized.includes('"src"'),
      hasThumbnail: serialized.includes('"thumbnail"'),
    }).toStrictEqual({
      hasAlt: true,
      hasBackgroundImage: false,
      hasBoldMark: true,
      hasExternalVideoUrl: true,
      hasHref: false,
      hasLinkMark: false,
      hasMissingId: false,
      hasOrgA: false,
      hasPlayThumbnail: false,
      hasSrc: false,
      hasThumbnail: false,
    });
  });

  it("filters out settings.fonts entries whose missing source-org URL is scrubbed while keeping remapped and external fonts", () => {
    const doc = {
      kind: "blocks",
      rows: [],
      settings: {
        backgroundColor: "#ffffff",
        fontFamily: "Inter, Arial, sans-serif",
        fonts: [
          {
            name: "ScrubbedFont",
            url: `https://public.mailquilt.example/images/${ORG_A}/${IMG_MISSING}?v=1`,
          },
          {
            name: "RemappedFont",
            url: `https://public.mailquilt.example/images/${ORG_A}/${IMG_1}`,
          },
          {
            name: "Inter",
            url: "https://fonts.googleapis.com/css2?family=Inter:wght@400;600&display=swap",
          },
        ],
        width: 600,
      },
      version: 7,
    };

    const rewritten = rewriteOrganizationImageUrlsInJson(
      doc,
      ORG_A,
      ORG_B,
      new Map([[IMG_1, IMG_NEW_1]]),
      new Set([IMG_MISSING])
    );

    const serialized = JSON.stringify(rewritten);
    const { settings } = rewritten;
    const fonts = isJsonRecord(settings) ? settings.fonts : undefined;

    expect({
      fonts,
      hasMissingId: serialized.includes(IMG_MISSING),
      hasOrgA: serialized.includes(ORG_A),
    }).toStrictEqual({
      fonts: [
        {
          name: "RemappedFont",
          url: `https://public.mailquilt.example/images/${ORG_B}/${IMG_NEW_1}`,
        },
        {
          name: "Inter",
          url: "https://fonts.googleapis.com/css2?family=Inter:wght@400;600&display=swap",
        },
      ],
      hasMissingId: false,
      hasOrgA: false,
    });
  });
});
