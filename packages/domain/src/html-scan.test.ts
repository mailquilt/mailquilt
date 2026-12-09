import { assert, describe, it } from "@effect/vitest";

import {
  escapeHtml,
  escapeHtmlUnquotedAttr,
  findLastClosingBodyIndex,
  scanHtmlOpenTags,
} from "./html-scan.ts";

describe("HTML escaping and HTML5 tag/comment scanning", () => {
  it("escapes special characters for HTML text, quoted attributes, and unquoted attributes", () => {
    assert.strictEqual(
      escapeHtml(`<a title="x" data-y='z'>&`),
      "&lt;a title=&quot;x&quot; data-y=&#39;z&#39;&gt;&amp;"
    );

    assert.strictEqual(
      escapeHtmlUnquotedAttr("a b\tc\nd\re\ff=g`h"),
      "a&#32;b&#9;c&#10;d&#13;e&#12;f&#61;g&#96;h"
    );
  });

  it("scans opening tags with quoted > characters, slash separators, and unquoted values", () => {
    const html = [
      '<a title="1 > 0" href="https://good.example/a">',
      '<a/href="https://good.example/b">',
      "<a disabled/href=https://good.example/c/>",
      '<a href="https://first.example" href="https://second.example">',
      "<a title=\"foo\"href='https://good.example/d'>",
    ].join("");

    const anchors = scanHtmlOpenTags(html, "a");

    assert.strictEqual(anchors.length, 5);
    assert.deepStrictEqual(
      anchors.map(
        (tag) => tag.attributes.find((attr) => attr.name === "href")?.value
      ),
      [
        "https://good.example/a",
        "https://good.example/b",
        "https://good.example/c/",
        "https://first.example",
        "https://good.example/d",
      ]
    );
  });

  it("skips HTML5 comments (including --!>, <!-->, <!--->, --!-->), bogus comments, and tags inside attributes", () => {
    const html = [
      '<!-- <a href="https://commented.example/1"> -->',
      '<!-- <a href="https://commented.example/2"> --!>',
      '<!-- --!--><a href="https://good.example/1">',
      '<!--><a href="https://good.example/2">',
      '<!---><a href="https://good.example/3">',
      '<?xml <a href="https://bogus.example"> ?>',
      '<!DOCTYPE <a href="https://doctype.example">>',
      "<div title=\"<a href='https://attr.example'>\">",
      '<<a href="https://good.example/4">',
      '<!-- unclosed <a href="https://unclosed.example">',
    ].join("");

    const anchors = scanHtmlOpenTags(html, "a");

    assert.deepStrictEqual(
      anchors.map(
        (tag) => tag.attributes.find((attr) => attr.name === "href")?.value
      ),
      [
        "https://good.example/1",
        "https://good.example/2",
        "https://good.example/3",
        "https://good.example/4",
      ]
    );
  });

  it("does not emit unclosed opening tags at EOF", () => {
    assert.deepStrictEqual(
      scanHtmlOpenTags('<a href="https://unclosed.example"', "a"),
      []
    );
    assert.deepStrictEqual(
      scanHtmlOpenTags('<a href="https://unclosed.example', "a"),
      []
    );
  });

  it("skips tag-like content and quotes inside HTML5 RAWTEXT, RCDATA, and SCRIPT elements", () => {
    const repro = `<style>/* <x a=' */</style><a href="https://example.com">click</a>`;
    const reproAnchors = scanHtmlOpenTags(repro, "a");

    assert.strictEqual(reproAnchors.length, 1);
    assert.strictEqual(
      reproAnchors[0]?.attributes.find((attr) => attr.name === "href")?.value,
      "https://example.com"
    );

    const rawElements = [
      "style",
      "title",
      "textarea",
      "script",
      "xmp",
      "iframe",
      "noembed",
      "noframes",
    ];

    for (const element of rawElements) {
      const html = `<${element}>/* <x a=' <a href="https://inside.example/${element}"> </${element}x> </${element}</${element} ><a href="https://after.example/${element}">ok</a>`;
      const anchors = scanHtmlOpenTags(html, "a");

      assert.deepStrictEqual(
        anchors.map(
          (tag) => tag.attributes.find((attr) => attr.name === "href")?.value
        ),
        [`https://after.example/${element}`]
      );
    }

    const withVariants = [
      `<STYLE type="text/css">/* </title> </style1> </</STYLE/><a href="https://good.example/1">`,
      `<script/>const a = '<a href="https://in-script.example">';</SCRIPT ><a href="https://good.example/2">`,
      `<textarea>unclosed <a href="https://unclosed.example">`,
    ].join("");

    assert.deepStrictEqual(
      scanHtmlOpenTags(withVariants, "a").map(
        (tag) => tag.attributes.find((attr) => attr.name === "href")?.value
      ),
      ["https://good.example/1", "https://good.example/2"]
    );
  });

  it("finds the last closing body tag outside HTML5 comments, attributes, and RAWTEXT/RCDATA/SCRIPT elements", () => {
    const html =
      '<html><body><div title="</body>"></div><!-- </body> --!><!--><!---></body></html><!-- </body> -->';

    const index = findLastClosingBodyIndex(html);

    assert.isDefined(index);
    assert.strictEqual(html.slice(index, (index ?? 0) + 7), "</body>");
    assert.strictEqual(index, html.indexOf("</body></html>"));
    assert.isUndefined(findLastClosingBodyIndex("<html><body><!-- </body>"));

    assert.isUndefined(
      findLastClosingBodyIndex("<style>/* </body> */</style><p>hi</p>")
    );
    assert.isUndefined(
      findLastClosingBodyIndex("<title></body></title><p>hi</p>")
    );
    assert.isUndefined(
      findLastClosingBodyIndex("<textarea></body></textarea><p>hi</p>")
    );

    const withRealBodyAfterRaw =
      "<html><head><style>/* </body> */</style></head><body><p>hi</p></body></html>";

    assert.strictEqual(
      findLastClosingBodyIndex(withRealBodyAfterRaw),
      withRealBodyAfterRaw.indexOf("</body></html>")
    );
  });
});
