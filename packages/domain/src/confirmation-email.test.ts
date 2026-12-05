import { assert, describe, it } from "@effect/vitest";
import { Option, Schema } from "effect";

import {
  ConfirmationEmailSubject,
  confirmationEmailHtml,
  confirmationEmailText,
} from "./confirmation-email.ts";

const decodeSubject = Schema.decodeUnknownOption(ConfirmationEmailSubject);

describe("confirmation email subject validation", () => {
  it("accepts single-line subjects and trims surrounding whitespace", () => {
    const decoded = decodeSubject("  Confirm your subscription  ");

    assert.isTrue(Option.isSome(decoded));

    if (Option.isSome(decoded)) {
      assert.strictEqual(decoded.value, "Confirm your subscription");
    }
  });

  it.each([
    ["CRLF header injection", "Confirm\r\nBcc: evil@example.com"],
    ["LF line break", "Confirm\nSecond line"],
    ["CR line break", "Confirm\rSecond line"],
  ])("rejects %s", (_label, candidate) => {
    assert.isTrue(Option.isNone(decodeSubject(candidate)));
  });
});

describe("confirmation email rendering", () => {
  it("renders HTML with escaped text, paragraphs, confirmation link, and postal address", () => {
    const html = confirmationEmailHtml({
      addressLine: "Acme <HQ>, 1 Main St",
      body: "First paragraph with <b>tags</b>.\nSecond line.\n\nSecond paragraph & more.",
      buttonLabel: "Yes, subscribe <me>",
      confirmUrl: "https://mail.example.com/confirm?token=1.abc.def&x=1",
      listName: "Weekly <News>",
      organizationName: "Acme & Co",
    });

    assert.notInclude(html, "<b>tags</b>");
    assert.notInclude(html, "<News>");
    assert.notInclude(html, "<me>");
    assert.include(html, "Acme &amp; Co");
    assert.include(html, "Weekly &lt;News&gt;");
    assert.include(
      html,
      "First paragraph with &lt;b&gt;tags&lt;/b&gt;.<br>Second line."
    );
    assert.include(html, "Second paragraph &amp; more.");
    assert.include(
      html,
      'href="https://mail.example.com/confirm?token=1.abc.def&amp;x=1"'
    );
    assert.include(html, "Yes, subscribe &lt;me&gt;");
    assert.include(html, "Acme &lt;HQ&gt;, 1 Main St");
  });

  it("renders plain text with body, confirmation link, and optional postal address", () => {
    const withAddress = confirmationEmailText({
      addressLine: "Acme, 1 Main St",
      body: "Please confirm your subscription.",
      buttonLabel: "Confirm subscription",
      confirmUrl: "https://mail.example.com/confirm?token=1.abc.def",
      listName: "Weekly news",
      organizationName: "Acme",
    });

    assert.strictEqual(
      withAddress,
      [
        "Acme — Weekly news",
        "",
        "Please confirm your subscription.",
        "",
        "Confirm subscription:",
        "https://mail.example.com/confirm?token=1.abc.def",
        "",
        "Acme, 1 Main St",
      ].join("\n")
    );

    const withoutAddress = confirmationEmailText({
      addressLine: null,
      body: "Please confirm your subscription.",
      buttonLabel: "Confirm subscription",
      confirmUrl: "https://mail.example.com/confirm?token=1.abc.def",
      listName: "Weekly news",
      organizationName: "Acme",
    });

    assert.strictEqual(
      withoutAddress,
      [
        "Acme — Weekly news",
        "",
        "Please confirm your subscription.",
        "",
        "Confirm subscription:",
        "https://mail.example.com/confirm?token=1.abc.def",
      ].join("\n")
    );
  });
});
