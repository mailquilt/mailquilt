import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { CopyableUrlRow } from "./copyable-url-row.tsx";

const SAMPLE_URL = "https://pages.mailquilt.test/archive/acme-dispatch";

const withMockClipboard = async (
  clipboard: { writeText: (value: string) => Promise<void> } | undefined,
  run: () => Promise<void>
) => {
  const originalClipboard = navigator.clipboard;

  // oxlint-disable-next-line landmines-testing/no-test-doubles -- happy-dom lacks a real clipboard permission API.
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: clipboard,
  });

  try {
    await run();
  } finally {
    // oxlint-disable-next-line landmines-testing/no-test-doubles -- restores navigator.clipboard after test.
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: originalClipboard,
    });
  }
};

const noop = () => {};

describe(CopyableUrlRow, () => {
  afterEach(cleanup);

  it("associates the label with the URL, copies on click, and renders a safe external link", async () => {
    const written: string[] = [];
    const copied = Promise.withResolvers<boolean>();
    let copyFailed = false;

    await withMockClipboard(
      {
        writeText: (value) => {
          written.push(value);

          return Promise.resolve();
        },
      },
      async () => {
        render(
          <CopyableUrlRow
            copyLabel="Copy URL"
            label="Public issue URL"
            onCopied={() => {
              copied.resolve(true);
            }}
            onCopyFailed={() => {
              copyFailed = true;
            }}
            openHref={SAMPLE_URL}
            openLabel="Open hosted page"
            url={SAMPLE_URL}
          />
        );

        const urlCode = screen.getByText(SAMPLE_URL).closest("code");
        const label = screen.getByText("Public issue URL");

        const link = screen.getByRole("link", {
          name: "Open hosted page (opens in a new tab)",
        });

        fireEvent.click(screen.getByRole("button", { name: "Copy URL" }));

        const didCopy = await copied.promise;

        expect({
          didCopy,
          failed: copyFailed,
          href: link.getAttribute("href"),
          labelledBy: urlCode?.getAttribute("aria-labelledby"),
          labelId: label.id,
          rel: link.getAttribute("rel"),
          target: link.getAttribute("target"),
          title: urlCode?.getAttribute("title"),
          written,
        }).toStrictEqual({
          didCopy: true,
          failed: false,
          href: SAMPLE_URL,
          labelledBy: label.id,
          labelId: label.id,
          rel: "noopener noreferrer",
          target: "_blank",
          title: SAMPLE_URL,
          written: [SAMPLE_URL],
        });
      }
    );
  });

  it("renders breakable full URLs without a truncation title and honors ariaLabelledBy", () => {
    render(
      <div>
        <span id="endpoint-label">Endpoint URL</span>
        <CopyableUrlRow
          ariaLabelledBy="endpoint-label"
          breakable
          onCopied={noop}
          onCopyFailed={noop}
          url={SAMPLE_URL}
        />
      </div>
    );

    const code = document.querySelector("code");

    expect({
      labelledBy: code?.getAttribute("aria-labelledby"),
      link: screen.queryByRole("link"),
      textContent: code?.textContent,
      title: code?.getAttribute("title"),
    }).toStrictEqual({
      labelledBy: "endpoint-label",
      link: null,
      textContent: SAMPLE_URL,
      title: null,
    });
  });

  it("calls onCopyFailed when clipboard API is unavailable or rejects", async () => {
    const unavailableFailed = Promise.withResolvers<boolean>();
    let copiedCount = 0;

    await withMockClipboard(undefined, async () => {
      render(
        <CopyableUrlRow
          onCopied={() => {
            copiedCount += 1;
          }}
          onCopyFailed={() => {
            unavailableFailed.resolve(true);
          }}
          url={SAMPLE_URL}
        />
      );

      fireEvent.click(screen.getByRole("button", { name: "Copy" }));

      await expect(unavailableFailed.promise).resolves.toBeTruthy();
    });

    cleanup();

    const rejectedFailed = Promise.withResolvers<boolean>();

    await withMockClipboard(
      {
        writeText: () => Promise.reject(new Error("Denied")),
      },
      async () => {
        render(
          <CopyableUrlRow
            onCopied={() => {
              copiedCount += 1;
            }}
            onCopyFailed={() => {
              rejectedFailed.resolve(true);
            }}
            url={SAMPLE_URL}
          />
        );

        fireEvent.click(screen.getByRole("button", { name: "Copy" }));

        await expect(rejectedFailed.promise).resolves.toBeTruthy();
      }
    );

    expect(copiedCount).toBe(0);
  });
});
