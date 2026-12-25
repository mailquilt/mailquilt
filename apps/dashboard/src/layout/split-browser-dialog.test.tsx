import { fireEvent, render, screen } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SplitBrowserDialog } from "./split-browser-dialog.tsx";

const Harness = ({
  busy = false,
  detachTrigger = false,
  onExited,
  onOpenChange,
}: {
  readonly busy?: boolean;
  readonly detachTrigger?: boolean;
  readonly onExited?: () => void;
  readonly onOpenChange?: (open: boolean) => void;
}) => {
  const [open, setOpen] = useState(true);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const desktopFocusRef = useRef<HTMLButtonElement>(null);
  const compactFocusRef = useRef<HTMLSelectElement>(null);

  return (
    <>
      <main id="main" tabIndex={-1}>
        {detachTrigger ? null : (
          <button ref={triggerRef} type="button">
            Open browser
          </button>
        )}
      </main>
      <SplitBrowserDialog
        busy={busy}
        closeLabel="Close browser"
        compactPicker={
          <select aria-label="Compact picker" ref={compactFocusRef}>
            <option value="a">Option A</option>
          </select>
        }
        description="Browse starter items"
        desktopBody={<p>Desktop preview body</p>}
        desktopFooterAction={<button type="button">Use item</button>}
        finalFocus={triggerRef}
        initialFocusCompact={compactFocusRef}
        initialFocusDesktop={desktopFocusRef}
        onExited={onExited}
        onOpenChange={(next) => {
          setOpen(next);
          onOpenChange?.(next);
        }}
        open={open}
        paneDescription="Preview description"
        paneTitle="Preview title"
        phoneBody={<p>Phone preview body</p>}
        phoneDescription="Phone description"
        phoneFooterAction={<button type="button">Use on phone</button>}
        railContent={
          <button ref={desktopFocusRef} type="button">
            Rail item 1
          </button>
        }
        title="Starter browser"
      />
    </>
  );
};

describe(SplitBrowserDialog, () => {
  const originalFontSize = document.documentElement.style.fontSize;

  afterEach(() => {
    document.documentElement.style.fontSize = originalFontSize;
    window.happyDOM?.setViewport({ height: 768, width: 1024 });
  });

  it("renders the two-pane desktop layout at >=1024px, compact picker at 640-1023px, and phone sheet below 640px", async () => {
    window.happyDOM?.setViewport({ height: 900, width: 1280 });
    const wide = render(<Harness />);

    await screen.findByRole("button", { name: "Rail item 1" });

    const wideState = {
      compactPicker: screen.queryByLabelText("Compact picker"),
      desktopBody: screen.queryByText("Desktop preview body") !== null,
    };

    wide.unmount();

    window.happyDOM?.setViewport({ height: 768, width: 800 });
    const compact = render(<Harness />);

    await screen.findByLabelText("Compact picker");

    const compactState = {
      desktopBody: screen.queryByText("Desktop preview body") !== null,
      railItem: screen.queryByRole("button", { name: "Rail item 1" }),
    };

    compact.unmount();

    window.happyDOM?.setViewport({ height: 844, width: 390 });
    render(<Harness />);

    await screen.findByText("Phone preview body");

    const phoneState = {
      description: screen.queryByText("Phone description") !== null,
      footerAction:
        screen.queryByRole("button", { name: "Use on phone" }) !== null,
    };

    expect({ compactState, phoneState, wideState }).toStrictEqual({
      compactState: { desktopBody: true, railItem: null },
      phoneState: { description: true, footerAction: true },
      wideState: { compactPicker: null, desktopBody: true },
    });
  });

  it("aligns desktop and wide breakpoints to rem under non-16px root font sizes", async () => {
    document.documentElement.style.fontSize = "20px";

    window.happyDOM?.setViewport({ height: 900, width: 1024 });
    const zoomedTablet = render(<Harness />);

    await screen.findByLabelText("Compact picker");

    const zoomedTabletState = {
      compactPicker: screen.queryByLabelText("Compact picker") !== null,
      legacyWideMatches: window.matchMedia("(min-width: 1024px)").matches,
      railItem: screen.queryByRole("button", { name: "Rail item 1" }),
    };

    zoomedTablet.unmount();

    window.happyDOM?.setViewport({ height: 844, width: 640 });
    render(<Harness />);

    await screen.findByText("Phone preview body");

    const zoomedPhoneState = {
      legacyDesktopMatches: window.matchMedia("(min-width: 640px)").matches,
      phoneBody: screen.queryByText("Phone preview body") !== null,
    };

    expect({ zoomedPhoneState, zoomedTabletState }).toStrictEqual({
      zoomedPhoneState: { legacyDesktopMatches: true, phoneBody: true },
      zoomedTabletState: {
        compactPicker: true,
        legacyWideMatches: true,
        railItem: null,
      },
    });
  });

  it("blocks Escape and close button dismissal while busy", async () => {
    window.happyDOM?.setViewport({ height: 900, width: 1280 });
    const onOpenChange = vi.fn<(open: boolean) => void>();

    render(<Harness busy onOpenChange={onOpenChange} />);

    const dialog = await screen.findByRole("dialog");

    fireEvent.keyDown(dialog, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Close browser" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeDefined();
  });

  it("falls back to focusing #main and calls onExited when finalFocus is unavailable on close", async () => {
    window.happyDOM?.setViewport({ height: 900, width: 1280 });
    const onExited = vi.fn<() => void>();

    render(<Harness detachTrigger onExited={onExited} />);

    await screen.findByRole("dialog");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await expect.poll(() => screen.queryByRole("dialog")).toBeNull();
    await expect.poll(() => document.activeElement?.id).toBe("main");
    expect(onExited).toHaveBeenCalledOnce();
  });
});
