import { describe, expect, it } from "vitest";

import { compileMjml } from "./mjml.ts";

describe(compileMjml, () => {
  it("compiles valid MJML to responsive email HTML", async () => {
    const result = await compileMjml(`<mjml>
      <mj-body>
        <mj-section>
          <mj-column>
            <mj-text>Hello {{ email }}</mj-text>
          </mj-column>
        </mj-section>
      </mj-body>
    </mjml>`);

    expect(result.ok).toBeTruthy();
    expect(result.ok ? result.html : "").toContain("Hello {{ email }}");
    expect(result.ok ? result.html : "").toContain("<!doctype html>");
  });

  it("returns an error for empty or whitespace-only input", async () => {
    const result = await compileMjml("   \n\t  ");

    expect(result).toStrictEqual({
      error: "Enter MJML source to compile.",
      ok: false,
    });
  });

  it("returns a soft validation error for unknown MJML elements", async () => {
    const result = await compileMjml(`<mjml>
      <mj-body>
        <mj-section>
          <mj-column>
            <mj-nonexistent>Oops</mj-nonexistent>
          </mj-column>
        </mj-section>
      </mj-body>
    </mjml>`);

    expect(result.ok).toBeFalsy();
    expect(result.ok ? "" : result.error).toContain("mj-nonexistent");
  });

  it("returns an error when MJML parsing throws or produces no HTML", async () => {
    const result = await compileMjml("<not-mjml><broken");

    expect(result.ok).toBeFalsy();
    expect((result.ok ? "" : result.error).length).toBeGreaterThan(0);
  });
});
