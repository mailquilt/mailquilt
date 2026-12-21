import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ActionDialog, useDialog } from "./action-dialog.tsx";

interface HappyDomWindow {
  readonly happyDOM: {
    readonly setInnerWidth: (width: number) => void;
  };
}

const isHappyDomWindow = (value: Window): value is Window & HappyDomWindow =>
  "happyDOM" in value;

const setViewport = (desktop: boolean) => {
  if (isHappyDomWindow(window)) {
    window.happyDOM.setInnerWidth(desktop ? 1024 : 390);
  }
};

const noop = () => null;

const pressBackdrop = () => {
  const backdrop = document.querySelector<HTMLElement>(
    "[role='presentation'], .bg-\\(--mq-scrim\\)"
  );

  const target = backdrop ?? document.body;

  fireEvent.pointerDown(target);
  fireEvent.mouseDown(target);
  fireEvent.pointerUp(target);
  fireEvent.mouseUp(target);
  fireEvent.click(target);
};

const EMPTY_REF: React.RefObject<HTMLElement | null> = { current: null };

interface TestDialogProps {
  readonly open?: boolean;
  readonly busy?: boolean;
  readonly destructive?: boolean;
  readonly finalFocus?: React.RefObject<HTMLElement | null>;
  readonly onOpenChange?: (open: boolean) => void;
}

const TestDialog = ({
  busy = false,
  destructive = false,
  finalFocus = EMPTY_REF,
  onOpenChange = noop,
  open = true,
}: TestDialogProps) => (
  <ActionDialog
    actionLabel="Delete item"
    busy={busy}
    description="This cannot be undone."
    destructive={destructive}
    finalFocus={finalFocus}
    formId="test-action-form"
    onOpenChange={onOpenChange}
    open={open}
    title="Delete item?"
  >
    <form id="test-action-form" />
  </ActionDialog>
);

describe(useDialog, () => {
  it("keeps its key while opening and moves it on only once the close has finished, so the dialog animates in and starts fresh", () => {
    const { result } = renderHook(() => useDialog());
    const firstKey = result.current.key;

    act(() => result.current.setOpen(true));

    expect(result.current.open).toBeTruthy();
    expect(result.current.key).toBe(firstKey);

    act(() => result.current.handleOpenChange(false));

    expect(result.current.key).toBe(firstKey);

    act(() => result.current.handleExited());

    expect(result.current.key).not.toBe(firstKey);
  });

  it("gives each dialog its own key, so two dialogs side by side never share one and a closed one is always removed", () => {
    const { result } = renderHook(() => ({
      deleting: useDialog(),
      testing: useDialog(),
    }));

    expect(result.current.testing.key).not.toBe(result.current.deleting.key);

    act(() => result.current.testing.handleExited());
    act(() => result.current.deleting.handleExited());

    expect(result.current.testing.key).not.toBe(result.current.deleting.key);
  });
});

describe(ActionDialog, () => {
  afterEach(() => {
    setViewport(true);
  });

  it("uses alertdialog, ignores swipe, and blocks backdrop dismissal for destructive dialogs on phone", () => {
    setViewport(false);
    const onOpenChange = vi.fn<(open: boolean) => void>();

    render(<TestDialog destructive onOpenChange={onOpenChange} />);

    expect(screen.getByRole("alertdialog")).toBeTruthy();
    expect(
      document.querySelector("[data-base-ui-swipe-ignore]")
    ).not.toBeNull();

    pressBackdrop();

    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it("uses dialog and allows backdrop dismissal for non-destructive dialogs on phone when not busy", () => {
    setViewport(false);
    const onOpenChange = vi.fn<(open: boolean) => void>();

    render(<TestDialog destructive={false} onOpenChange={onOpenChange} />);

    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(document.querySelector("[data-base-ui-swipe-ignore]")).toBeNull();

    pressBackdrop();

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("blocks dismissal while busy on desktop", () => {
    setViewport(true);
    const onOpenChange = vi.fn<(open: boolean) => void>();

    render(<TestDialog busy onOpenChange={onOpenChange} />);

    pressBackdrop();
    fireEvent.keyDown(document.body, { key: "Escape" });

    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it("blocks dismissal and ignores swipe while busy on phone", () => {
    setViewport(false);
    const onOpenChange = vi.fn<(open: boolean) => void>();

    render(<TestDialog busy onOpenChange={onOpenChange} />);

    expect(
      document.querySelector("[data-base-ui-swipe-ignore]")
    ).not.toBeNull();

    pressBackdrop();
    fireEvent.keyDown(document.body, { key: "Escape" });

    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it("does not refocus the submit button when closing simultaneously with busy becoming false", () => {
    setViewport(true);
    const view = render(<TestDialog busy={false} open />);
    const submitButton = screen.getByRole("button", { name: "Delete item" });
    const dialog = screen.getByRole("dialog");

    submitButton.focus();
    expect(document.activeElement).toBe(submitButton);

    view.rerender(<TestDialog busy open />);
    expect(document.activeElement).toBe(dialog);

    view.rerender(<TestDialog busy={false} open={false} />);
    expect(document.activeElement).not.toBe(submitButton);
  });

  it("refocuses the submit button when busy finishes while the dialog stays open", () => {
    setViewport(true);
    const view = render(<TestDialog busy={false} open />);
    const submitButton = screen.getByRole("button", { name: "Delete item" });
    const dialog = screen.getByRole("dialog");

    submitButton.focus();
    view.rerender(<TestDialog busy open />);
    expect(document.activeElement).toBe(dialog);

    view.rerender(<TestDialog busy={false} open />);
    expect(document.activeElement).toBe(submitButton);
  });

  it("restores focus to finalFocus when closed on desktop", async () => {
    setViewport(true);

    const triggerRef: React.RefObject<HTMLButtonElement | null> = {
      current: null,
    };

    const view = render(
      <>
        <button ref={triggerRef} type="button">
          Open dialog
        </button>
        <TestDialog finalFocus={triggerRef} open />
      </>
    );

    const trigger = triggerRef.current;

    expect(trigger).not.toBeNull();
    expect(document.activeElement).not.toBe(trigger);

    view.rerender(
      <>
        <button ref={triggerRef} type="button">
          Open dialog
        </button>
        <TestDialog finalFocus={triggerRef} open={false} />
      </>
    );

    await expect.poll(() => document.activeElement).toBe(trigger);
  });

  it("restores focus to #main on phone when finalFocus trigger has unmounted", async () => {
    setViewport(false);

    const triggerRef: React.RefObject<HTMLButtonElement | null> = {
      current: null,
    };

    const view = render(
      <>
        <main id="main" tabIndex={-1}>
          <button ref={triggerRef} type="button">
            Open sheet
          </button>
        </main>
        <TestDialog finalFocus={triggerRef} open />
      </>
    );

    const trigger = triggerRef.current;

    expect(trigger).not.toBeNull();

    const detachedRef: React.RefObject<HTMLElement | null> = {
      current: trigger,
    };

    view.rerender(
      <>
        <main id="main" tabIndex={-1} />
        <TestDialog finalFocus={detachedRef} open={false} />
      </>
    );

    expect(detachedRef.current?.isConnected).toBeFalsy();
    await expect.poll(() => document.activeElement?.id).toBe("main");
  });

  it("restores focus to a connected finalFocus trigger when closed on phone", async () => {
    setViewport(false);

    const triggerRef: React.RefObject<HTMLButtonElement | null> = {
      current: null,
    };

    const view = render(
      <>
        <main id="main" tabIndex={-1}>
          <button ref={triggerRef} type="button">
            Open sheet
          </button>
        </main>
        <TestDialog finalFocus={triggerRef} open />
      </>
    );

    const trigger = triggerRef.current;

    expect(trigger).not.toBeNull();

    view.rerender(
      <>
        <main id="main" tabIndex={-1}>
          <button ref={triggerRef} type="button">
            Open sheet
          </button>
        </main>
        <TestDialog finalFocus={triggerRef} open={false} />
      </>
    );

    await expect.poll(() => document.activeElement).toBe(trigger);
  });

  it("restores focus to #main when finalFocus trigger is disabled on desktop", async () => {
    setViewport(true);

    const triggerRef: React.RefObject<HTMLButtonElement | null> = {
      current: null,
    };

    const view = render(
      <>
        <main id="main" tabIndex={-1}>
          <button ref={triggerRef} type="button">
            Open dialog
          </button>
        </main>
        <TestDialog finalFocus={triggerRef} open />
      </>
    );

    const trigger = triggerRef.current;

    expect(trigger).not.toBeNull();

    view.rerender(
      <>
        <main id="main" tabIndex={-1}>
          <button disabled ref={triggerRef} type="button">
            Open dialog
          </button>
        </main>
        <TestDialog finalFocus={triggerRef} open={false} />
      </>
    );

    await expect.poll(() => document.activeElement?.id).toBe("main");
  });
});
