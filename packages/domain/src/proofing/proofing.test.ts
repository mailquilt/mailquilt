import { assert, describe, it } from "@effect/vitest";

import {
  extractProofingBlockAnchors,
  proofingVerificationIdOf,
} from "./proofing.ts";

describe("proofing domain helpers", () => {
  it("extracts numbered visual block anchors with human labels and skips spacers/dividers", () => {
    const anchors = extractProofingBlockAnchors({
      rows: [
        {
          columns: [
            {
              blocks: [
                { id: "blk_hero", type: "heading" },
                { id: "blk_sp", type: "spacer" },
                { id: "blk_copy", type: "text" },
                { id: "blk_div", type: "divider" },
                { id: "blk_cta", type: "button" },
                { id: "blk_copy_2", type: "text" },
              ],
              id: "col_1",
            },
          ],
          id: "row_1",
        },
      ],
      version: 7,
    });

    assert.deepStrictEqual(
      anchors.map((a) => ({
        id: a.id,
        index: a.index,
        kind: a.kind,
        label: a.label,
      })),
      [
        { id: "blk_hero", index: 1, kind: "block", label: "Hero headline" },
        { id: "blk_copy", index: 2, kind: "block", label: "Body copy" },
        { id: "blk_cta", index: 3, kind: "block", label: "Primary button" },
        { id: "blk_copy_2", index: 4, kind: "block", label: "Text block 2" },
      ]
    );
  });

  it("returns empty anchors for non-visual or null documents", () => {
    assert.deepStrictEqual(extractProofingBlockAnchors(null), []);
    assert.deepStrictEqual(extractProofingBlockAnchors({}), []);
  });

  it("derives lowercase 8-char verification IDs from SHA-256 hashes", () => {
    assert.strictEqual(
      proofingVerificationIdOf(
        "8F4C2A9100000000000000000000000000000000000000000000000000000000"
      ),
      "8f4c2a91"
    );
  });
});
