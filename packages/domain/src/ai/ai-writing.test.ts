import { assert, describe, it } from "@effect/vitest";
import { Schema } from "effect";

import {
  AiWritingBaseUrl,
  formatAiWritingKeyHint,
  parseAiWritingBaseUrl,
} from "./ai-writing.ts";

describe(parseAiWritingBaseUrl, () => {
  it("accepts clean https base URLs and strips trailing slashes", () => {
    const parsed = parseAiWritingBaseUrl(
      "https://gateway.ai.cloudflare.com/v1/acct/gw/openai///"
    );

    assert.isTrue(parsed.ok);

    if (parsed.ok) {
      assert.strictEqual(parsed.hostname, "gateway.ai.cloudflare.com");
      assert.strictEqual(parsed.port, 443);
      assert.strictEqual(parsed.protocol, "https:");
      assert.strictEqual(parsed.path, "/v1/acct/gw/openai");
      assert.strictEqual(
        parsed.normalizedUrl,
        "https://gateway.ai.cloudflare.com/v1/acct/gw/openai"
      );
    }
  });

  it("refuses http URLs unless allowHttp is explicitly enabled", () => {
    const blocked = parseAiWritingBaseUrl("http://127.0.0.1:11434/v1");
    assert.isFalse(blocked.ok);

    const allowed = parseAiWritingBaseUrl("http://127.0.0.1:11434/v1", {
      allowHttp: true,
    });

    assert.isTrue(allowed.ok);

    if (allowed.ok) {
      assert.strictEqual(allowed.hostname, "127.0.0.1");
      assert.strictEqual(allowed.port, 11_434);
      assert.strictEqual(allowed.protocol, "http:");
    }
  });

  it.each([
    "ftp://example.com/v1",
    "https://user:pass@api.openai.com/v1",
    "https://api.openai.com/v1?api_key=demo",
    "https://api.openai.com/v1?",
    "https://api.openai.com/v1#frag",
    "https://api.openai.com/v1#",
    "https://api.openai.com/v1/../admin",
    "https://api.openai.com/v1/%2e%2e/admin",
    "https://api.openai.com\\v1",
    "https://api.openai.com/v1\nX-Injected: 1",
    "",
  ])("rejects unsafe base URL %s", (raw) => {
    assert.isFalse(parseAiWritingBaseUrl(raw, { allowHttp: true }).ok);
  });

  it("rejects base URLs that expand beyond 512 characters after URL normalization", () => {
    const expanded = `https://example.com/${"é".repeat(100)}`;

    assert.isBelow(expanded.length, 512);
    assert.isFalse(parseAiWritingBaseUrl(expanded).ok);
    assert.strictEqual(
      Schema.decodeUnknownOption(AiWritingBaseUrl)(expanded)._tag,
      "None"
    );
  });
});

describe(formatAiWritingKeyHint, () => {
  it("masks long keys with leading prefix and last 4 characters", () => {
    assert.strictEqual(
      formatAiWritingKeyHint("demo-or-0000000000004k9a"),
      "demo-o••••4k9a"
    );
  });

  it("masks medium keys with only the last 4 characters", () => {
    assert.strictEqual(formatAiWritingKeyHint("abcd12345678"), "••••5678");
  });

  it("fully masks short keys", () => {
    assert.strictEqual(formatAiWritingKeyHint("shortkey"), "••••••••");
  });
});
