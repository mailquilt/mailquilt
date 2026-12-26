import { assert, describe, it } from "@effect/vitest";
import { withPreheaderHtml } from "@repo/domain";

import { plainTextOf } from "./plain-text.ts";

describe("a Campaign's plain-text part", () => {
  it("gives an image as its alt text only, and leaves out images with none", () => {
    assert.strictEqual(
      plainTextOf(
        '<p><img src="https://acme.example/sale.png" alt="Half price this week"><img src="https://acme.example/spacer.gif" alt=""></p>'
      ),
      "Half price this week"
    );
  });

  it("gives a link's address after its words, once", () => {
    assert.strictEqual(
      plainTextOf(
        '<p>Read <a href="https://acme.example/post">our post</a> at <a href="https://acme.example">https://acme.example</a></p>'
      ),
      "Read our post [https://acme.example/post] at https://acme.example"
    );
  });

  it("still makes a text part from HTML nested too deeply to read whole, so the send doesn't fail", () => {
    const tooDeep = `${"<div>".repeat(5000)}lost${"</div>".repeat(5000)}`;

    assert.strictEqual(plainTextOf(`<p>Hello!</p>${tooDeep}`), "Hello!");
  });

  it("leaves out the page title, which the HTML never shows", () => {
    assert.strictEqual(
      plainTextOf(
        "<html><head><title>Acme news</title></head><p>Hello!</p></html>"
      ),
      "Hello!"
    );
  });

  it("puts each table row and cell on a line of its own, as most email layouts are tables", () => {
    assert.strictEqual(
      plainTextOf(
        "<table><tr><td>Hello Ada,</td></tr><tr><td>Price</td><td>$10</td></tr></table>"
      ),
      "Hello Ada,\n\nPrice\n\n$10"
    );
  });

  it("leaves out text the HTML hides, such as a preview line and its filler", () => {
    assert.strictEqual(
      plainTextOf(
        '<div style="display:none;max-height:0">Big sale inside&#847;&zwnj;&nbsp;</div><span style="display: none !important">More</span><p>Hello!</p>'
      ),
      "Hello!"
    );
  });

  it("keeps a list numbered in Roman numerals as its items, however high it starts", () => {
    assert.strictEqual(
      plainTextOf('<ol type="i" start="10000"><li>Hello</li></ol>'),
      "* Hello"
    );
  });

  it("still leaves out a hidden Roman-numeral list", () => {
    assert.strictEqual(
      plainTextOf(
        '<ol type="i" style="display:none"><li>Hidden</li></ol><p>Hello!</p>'
      ),
      "Hello!"
    );
  });

  it("excludes injected Mailquilt preheader blocks and padding completely", () => {
    const html = withPreheaderHtml(
      "<html><body><h1>Spring Harvest</h1><p>Fresh beans are in.</p></body></html>",
      "Roasting Friday — order by noon"
    );

    assert.strictEqual(
      plainTextOf(html),
      "SPRING HARVEST\n\nFresh beans are in."
    );
  });
});
