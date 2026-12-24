import { describe, expect, it } from "vitest";

import {
  matchesIfNoneMatch,
  negotiatePrecompressedEncoding,
} from "./http-cache.ts";

describe(matchesIfNoneMatch, () => {
  it("returns false for missing or blank headers", () => {
    expect(matchesIfNoneMatch(undefined, '"abc"')).toBeFalsy();
    expect(matchesIfNoneMatch(null, '"abc"')).toBeFalsy();
    expect(matchesIfNoneMatch("", '"abc"')).toBeFalsy();
    expect(matchesIfNoneMatch("   ", '"abc"')).toBeFalsy();
    expect(matchesIfNoneMatch('"abc"', "")).toBeFalsy();
  });

  it("matches wildcard headers", () => {
    expect(matchesIfNoneMatch("*", '"abc"')).toBeTruthy();
    expect(matchesIfNoneMatch("  *  ", 'W/"abc"')).toBeTruthy();
  });

  it("matches exact strong tags and comma-separated lists", () => {
    expect(matchesIfNoneMatch('"abc"', '"abc"')).toBeTruthy();
    expect(matchesIfNoneMatch('"one", "abc", "two"', '"abc"')).toBeTruthy();
    expect(matchesIfNoneMatch(' , "one" ,  "abc" ', '"abc"')).toBeTruthy();
    expect(matchesIfNoneMatch('"one", "two"', '"abc"')).toBeFalsy();
    expect(matchesIfNoneMatch('"abc"', 'W/"abc-br"')).toBeFalsy();
  });

  it("strips weak ETag prefixes case-insensitively on the header", () => {
    expect(matchesIfNoneMatch('W/"abc"', '"abc"')).toBeTruthy();
    expect(matchesIfNoneMatch('w/"abc"', '"abc"')).toBeTruthy();
    expect(matchesIfNoneMatch(' "other" , w/"abc" ', '"abc"')).toBeTruthy();
    expect(matchesIfNoneMatch('W/ "abc"', '"abc"')).toBeFalsy();
  });

  it("strips weak ETag prefixes case-insensitively on the server tag", () => {
    expect(matchesIfNoneMatch('"abc"', 'W/"abc"')).toBeTruthy();
    expect(matchesIfNoneMatch('"abc"', 'w/"abc"')).toBeTruthy();
    expect(matchesIfNoneMatch('w/"abc"', 'W/"abc"')).toBeTruthy();
    expect(matchesIfNoneMatch(' "other" , w/"abc" ', 'W/"abc"')).toBeTruthy();
  });
});

describe(negotiatePrecompressedEncoding, () => {
  it("returns undefined for missing, blank, or oversized headers", () => {
    expect(
      negotiatePrecompressedEncoding(undefined, true, true)
    ).toBeUndefined();
    expect(negotiatePrecompressedEncoding(null, true, true)).toBeUndefined();
    expect(negotiatePrecompressedEncoding("", true, true)).toBeUndefined();
    expect(negotiatePrecompressedEncoding("   ", true, true)).toBeUndefined();
    expect(
      negotiatePrecompressedEncoding(`a${" ".repeat(1024)}b`, true, true)
    ).toBeUndefined();
  });

  it("prefers br when br and gzip have equal quality", () => {
    expect(negotiatePrecompressedEncoding("br, gzip", true, true)).toBe("br");
    expect(negotiatePrecompressedEncoding("gzip, br", true, true)).toBe("br");
    expect(
      negotiatePrecompressedEncoding("gzip;q=0.8, br;q=0.8", true, true)
    ).toBe("br");
  });

  it("honors higher quality values for gzip over br", () => {
    expect(
      negotiatePrecompressedEncoding("br;q=0.5, gzip;q=1.0", true, true)
    ).toBe("gzip");
    expect(
      negotiatePrecompressedEncoding("br;q=0.8, gzip;q=0.5", true, true)
    ).toBe("br");
    expect(
      negotiatePrecompressedEncoding("GZIP ; Q=0.9 , BR ; Q=0.5", true, true)
    ).toBe("gzip");
  });

  it("excludes encodings with q=0", () => {
    expect(negotiatePrecompressedEncoding("br;q=0, gzip", true, true)).toBe(
      "gzip"
    );
    expect(
      negotiatePrecompressedEncoding("gzip ; q=0.9 , br ; q=0", true, true)
    ).toBe("gzip");
    expect(
      negotiatePrecompressedEncoding("br;q=0, gzip;q=0", true, true)
    ).toBeUndefined();
  });

  it("honors wildcard rules and explicit overrides", () => {
    expect(negotiatePrecompressedEncoding("*;q=0", true, true)).toBeUndefined();
    expect(negotiatePrecompressedEncoding("*", true, true)).toBe("br");
    expect(negotiatePrecompressedEncoding("*", false, true)).toBe("gzip");
    expect(negotiatePrecompressedEncoding("br;q=0, *", true, true)).toBe(
      "gzip"
    );
    expect(
      negotiatePrecompressedEncoding("br;q=0, gzip;q=0, *", true, true)
    ).toBeUndefined();
  });

  it("returns undefined for invalid quality values or malformed entries", () => {
    expect(
      negotiatePrecompressedEncoding("br;q=1.5", true, true)
    ).toBeUndefined();
    expect(
      negotiatePrecompressedEncoding("br;q=0.1234", true, true)
    ).toBeUndefined();
    expect(
      negotiatePrecompressedEncoding("br;q=invalid", true, true)
    ).toBeUndefined();
    expect(
      negotiatePrecompressedEncoding("br;level=5", true, true)
    ).toBeUndefined();
  });

  it("respects encoding availability flags", () => {
    expect(negotiatePrecompressedEncoding("br, gzip", false, true)).toBe(
      "gzip"
    );
    expect(negotiatePrecompressedEncoding("br, gzip", true, false)).toBe("br");
    expect(
      negotiatePrecompressedEncoding("br, gzip", false, false)
    ).toBeUndefined();
    expect(negotiatePrecompressedEncoding("br", false, true)).toBeUndefined();
    expect(negotiatePrecompressedEncoding("gzip", true, false)).toBeUndefined();
  });
});
