import { Result, Schema } from "effect";
import { Base64 } from "effect/encoding";
import { describe, expect, it } from "vitest";

import {
  Image,
  ImageFilename,
  MAX_IMAGE_FILENAME_LENGTH,
  sanitizeImageFilename,
  sniffImageContentType,
} from "./image.ts";

const utf8 = (value: string) =>
  Result.getOrThrow(Base64.decode(Base64.encode(value)));

describe("image content-type sniffing", () => {
  it("recognizes valid PNG, JPEG, GIF87a, GIF89a, and WebP magic bytes", () => {
    expect(
      sniffImageContentType(
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])
      )
    ).toBe("image/png");

    expect(
      sniffImageContentType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00]))
    ).toBe("image/jpeg");

    expect(
      sniffImageContentType(
        new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x37, 0x61, 0x01, 0x00])
      )
    ).toBe("image/gif");

    expect(
      sniffImageContentType(
        new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00])
      )
    ).toBe("image/gif");

    expect(
      sniffImageContentType(
        new Uint8Array([
          0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42,
          0x50, 0x56, 0x50, 0x38, 0x20,
        ])
      )
    ).toBe("image/webp");
  });

  it.each([
    ["empty bytes", new Uint8Array()],
    ["SVG markup", utf8('<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ["XML-prefixed SVG", utf8('<?xml version="1.0"?><svg></svg>')],
    [
      "UTF-8 BOM SVG",
      new Uint8Array([0xef, 0xbb, 0xbf, ...utf8("<svg onload=alert(1)>")]),
    ],
    ["HTML document", utf8("<!DOCTYPE html><script>alert(1)</script>")],
    ["JavaScript", utf8("console.log('hi')")],
    ["plain text", utf8("just plain text")],
    ["truncated PNG header", new Uint8Array([0x89, 0x50, 0x4e, 0x47])],
    [
      "RIFF WAVE",
      new Uint8Array([
        0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45,
      ]),
    ],
  ])("rejects %s", (_label, bytes) => {
    expect(sniffImageContentType(bytes)).toBeNull();
  });
});

describe("image filename sanitization", () => {
  it("strips paths, unsafe header characters, and enforces the sniffed extension", () => {
    expect(sanitizeImageFilename('../../evil"\r\n;name.svg', "image/png")).toBe(
      "evil-name.png"
    );
    expect(sanitizeImageFilename("hero banner 2026.jpeg", "image/jpeg")).toBe(
      "hero-banner-2026.jpg"
    );
    expect(sanitizeImageFilename(null, "image/webp")).toBe("image.webp");
    expect(sanitizeImageFilename("   ", "image/gif")).toBe("image.gif");
  });

  it("enforces trimmed non-empty bounded ImageFilename on Image responses", () => {
    const decodeFilename = Schema.decodeUnknownSync(ImageFilename);
    const decodeImage = Schema.decodeUnknownSync(Image);

    expect(decodeFilename("  hero.png  ")).toBe("hero.png");
    expect(() => decodeFilename("")).toThrow(/./u);
    expect(() => decodeFilename("   ")).toThrow(/./u);
    expect(() =>
      decodeFilename("a".repeat(MAX_IMAGE_FILENAME_LENGTH + 1))
    ).toThrow(/./u);

    expect(() =>
      decodeImage({
        byteSize: 128,
        contentType: "image/png",
        createdAt: "2026-12-05T00:00:00.000Z",
        filename: "   ",
        id: "img_01h455vb4pex5vsknk084sn02q",
        url: "https://mail.example.com/images/org_01h455vb4pex5vsknk084sn02q/img_01h455vb4pex5vsknk084sn02q",
      })
    ).toThrow(/./u);
  });
});
