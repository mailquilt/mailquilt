import { describe, expect, it } from "vitest";

import {
  formatPostmarkDate,
  parseBlogFrontmatter,
  slugFromBlogPath,
  stampPalette,
} from "./posts.ts";

describe("code-first blog loader helpers", () => {
  it("parses valid blog frontmatter and derives author initials and envelope defaults", () => {
    const parsed = parseBlogFrontmatter(
      {
        airmail: true,
        author: "Vishal Lohar",
        authorRole: "Founder of Mailquilt",
        category: "Deliverability",
        date: "2026-12-29",
        description: "How tracking links push HTML emails over 102 KB.",
        readMinutes: 8,
        stampCode: "102",
        stampColor: "red",
        title: "Gmail clips at 102 KB",
      },
      "gmail-clip-102kb"
    );

    expect(parsed).toStrictEqual({
      airmail: true,
      author: "Vishal Lohar",
      authorInitials: "VL",
      authorRole: "Founder of Mailquilt",
      category: "Deliverability",
      date: "2026-12-29",
      description: "How tracking links push HTML emails over 102 KB.",
      draft: false,
      envelopeHeading: "Gmail clips at 102 KB",
      envelopeTo: "Deliverability",
      ogImage: undefined,
      readMinutes: 8,
      stampCode: "102",
      stampColor: "red",
      title: "Gmail clips at 102 KB",
      updated: undefined,
    });
  });

  it("rejects posts without named author, invalid date, or unsupported category", () => {
    expect(() =>
      parseBlogFrontmatter(
        {
          authorRole: "Founder",
          category: "Deliverability",
          date: "2026-12-29",
          description: "Summary",
          readMinutes: 5,
          stampCode: "102",
          title: "Missing author",
        },
        "missing-author"
      )
    ).toThrow(/author/u);

    expect(() =>
      parseBlogFrontmatter(
        {
          author: "Vishal Lohar",
          authorRole: "Founder",
          category: "Random",
          date: "2026-12-29",
          description: "Summary",
          readMinutes: 5,
          stampCode: "102",
          title: "Bad category",
        },
        "bad-cat"
      )
    ).toThrow(/category/u);
  });

  it("formats postmark dates, derives slugs from folder and flat paths, and maps stamp palettes", () => {
    expect(formatPostmarkDate("2026-12-29")).toStrictEqual({
      day: "29 DEC",
      human: "29 Dec 2026",
      year: "2026",
    });

    expect(
      slugFromBlogPath("../../content/blog/gmail-clip-102kb/index.mdx")
    ).toBe("gmail-clip-102kb");

    expect(stampPalette("ochre")).toStrictEqual({
      background: "#e9b83b",
      color: "#111113",
    });
  });
});
