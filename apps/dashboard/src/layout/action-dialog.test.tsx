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

const flushAnimationFrames = async () => {
  const { promise, resolve } = Promise.withResolvers<boolean>();

  requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
  await promise;
};

const installDeferredAnimations = () => {
  const original = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "getAnimations"
  );

  let current: {
    readonly animation: {
      readonly effect: {
        readonly getTiming: () => {
          readonly duration: number;
          readonly iterations: number;
        };
      };
      readonly finished: Promise<boolean>;
      readonly pending: boolean;
      playState: AnimationPlayState;
    };
    readonly resolve: (value: boolean) => void;
  } | null = null;

  const start = () => {
    const { promise, resolve } = Promise.withResolvers<boolean>();

    current = {
      animation: {
        effect: {
          getTiming: () => ({ duration: 200, iterations: 1 }),
        },
        finished: promise,
        pending: false,
        playState: "running",
      },
      resolve,
    };
  };

  start();

  Object.defineProperty(HTMLElement.prototype, "getAnimations", {
    configurable: true,
    value: () =>
      current === null || current.animation.playState === "finished"
        ? []
        : [current.animation],
    writable: true,
  });

  return {
    finish: () => {
      if (current !== null && current.animation.playState !== "finished") {
        current.animation.playState = "finished";
        current.resolve(true);
      }
    },
    restart: start,
    restore: () => {
      if (original === undefined) {
        Reflect.deleteProperty(HTMLElement.prototype, "getAnimations");

        return;
      }

      Object.defineProperty(HTMLElement.prototype, "getAnimations", original);
    },
  };
};

interface TestDialogProps {
  readonly open?: boolean;
  readonly busy?: boolean;
  readonly busyLabel?: string;
  readonly destructive?: boolean;
  readonly initialFocus?: React.RefObject<HTMLElement | null>;
  readonly finalFocus?: React.RefObject<HTMLElement | null>;
  readonly onOpenChange?: (open: boolean) => void;
  readonly children?: React.ReactNode;
}

const TestDialog = ({
  busy = false,
  busyLabel,
  children,
  destructive = false,
  finalFocus = EMPTY_REF,
  initialFocus,
  onOpenChange = noop,
  open = true,
}: TestDialogProps) => (
  <ActionDialog
    actionLabel="Delete item"
    busy={busy}
    busyLabel={busyLabel}
    description="This cannot be undone."
    destructive={destructive}
    finalFocus={finalFocus}
    formId="test-action-form"
    initialFocus={initialFocus}
    onOpenChange={onOpenChange}
    open={open}
    title="Delete item?"
  >
    {children ?? <form id="test-action-form" />}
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

  it("moves focus to initialFocus on desktop when the open animation finishes without prior interaction", async () => {
    setViewport(true);
    const animations = installDeferredAnimations();

    try {
      const nameRef: React.RefObject<HTMLInputElement | null> = {
        current: null,
      };

      render(
        <TestDialog initialFocus={nameRef} open>
          <form id="test-action-form">
            <input aria-label="Automation name" ref={nameRef} />
          </form>
        </TestDialog>
      );

      await act(async () => {
        animations.finish();
        await Promise.resolve();
      });

      await expect.poll(() => document.activeElement).toBe(nameRef.current);
    } finally {
      animations.restore();
    }
  });

  it("does not steal focus back to initialFocus when the user interacts inside the dialog and opens a portal before the open animation finishes", async () => {
    setViewport(true);
    const animations = installDeferredAnimations();

    try {
      const nameRef: React.RefObject<HTMLInputElement | null> = {
        current: null,
      };

      const triggerRef: React.RefObject<HTMLButtonElement | null> = {
        current: null,
      };

      const portalOptionRef: React.RefObject<HTMLButtonElement | null> = {
        current: null,
      };

      render(
        <>
          <TestDialog initialFocus={nameRef} open>
            <form id="test-action-form">
              <input aria-label="Automation name" ref={nameRef} />
              <button ref={triggerRef} type="button">
                Pick list
              </button>
            </form>
          </TestDialog>
          <div data-testid="portal-popover">
            <button ref={portalOptionRef} type="button">
              Onboarding
            </button>
          </div>
        </>
      );

      const trigger = triggerRef.current;
      const portalOption = portalOptionRef.current;

      expect(trigger).not.toBeNull();
      expect(portalOption).not.toBeNull();

      if (trigger === null || portalOption === null) {
        return;
      }

      await expect
        .poll(() => document.activeElement?.getAttribute("role"))
        .toBe("dialog");

      fireEvent.pointerDown(trigger);
      trigger.focus();
      portalOption.focus();

      await act(async () => {
        animations.finish();
        await flushAnimationFrames();
      });

      expect(document.activeElement).toBe(portalOption);
      expect(document.activeElement).not.toBe(nameRef.current);
    } finally {
      animations.restore();
    }
  });

  it("does not steal focus back to initialFocus when a footer button is focused before the open animation finishes", async () => {
    setViewport(true);
    const animations = installDeferredAnimations();

    try {
      const nameRef: React.RefObject<HTMLInputElement | null> = {
        current: null,
      };

      render(
        <TestDialog initialFocus={nameRef} open>
          <form id="test-action-form">
            <input aria-label="Automation name" ref={nameRef} />
          </form>
        </TestDialog>
      );

      const submitButton = screen.getByRole("button", { name: "Delete item" });

      await expect
        .poll(() => document.activeElement?.getAttribute("role"))
        .toBe("dialog");

      submitButton.focus();

      await act(async () => {
        animations.finish();
        await flushAnimationFrames();
      });

      expect(document.activeElement).toBe(submitButton);
      expect(document.activeElement).not.toBe(nameRef.current);
    } finally {
      animations.restore();
    }
  });

  it("resets the interaction guard on close so initialFocus runs again when reopened", async () => {
    setViewport(true);
    const animations = installDeferredAnimations();

    try {
      const nameRef: React.RefObject<HTMLInputElement | null> = {
        current: null,
      };

      const triggerRef: React.RefObject<HTMLButtonElement | null> = {
        current: null,
      };

      const view = render(
        <TestDialog initialFocus={nameRef} open>
          <form id="test-action-form">
            <input aria-label="Automation name" ref={nameRef} />
            <button ref={triggerRef} type="button">
              Pick list
            </button>
          </form>
        </TestDialog>
      );

      const trigger = triggerRef.current;

      expect(trigger).not.toBeNull();

      if (trigger === null) {
        return;
      }

      await expect
        .poll(() => document.activeElement?.getAttribute("role"))
        .toBe("dialog");

      fireEvent.pointerDown(trigger);
      trigger.focus();

      await act(async () => {
        animations.finish();
        await flushAnimationFrames();
      });

      expect(document.activeElement).toBe(trigger);

      animations.restart();
      view.rerender(
        <TestDialog initialFocus={nameRef} open={false}>
          <form id="test-action-form">
            <input aria-label="Automation name" ref={nameRef} />
            <button ref={triggerRef} type="button">
              Pick list
            </button>
          </form>
        </TestDialog>
      );

      await act(async () => {
        animations.finish();
        await Promise.resolve();
      });

      animations.restart();
      view.rerender(
        <TestDialog initialFocus={nameRef} open>
          <form id="test-action-form">
            <input aria-label="Automation name" ref={nameRef} />
            <button ref={triggerRef} type="button">
              Pick list
            </button>
          </form>
        </TestDialog>
      );

      await act(async () => {
        animations.finish();
        await Promise.resolve();
      });

      await expect.poll(() => document.activeElement).toBe(nameRef.current);
    } finally {
      animations.restore();
    }
  });

  it.each([
    { desktop: true, label: "desktop" },
    { desktop: false, label: "phone" },
  ])(
    "renders a width-stable busy spinner without Loading name pollution and suppresses double submits on $label",
    ({ desktop }) => {
      setViewport(desktop);
      const onSubmit = vi.fn<(event: React.FormEvent) => void>();

      const view = render(
        <TestDialog busy={false} busyLabel="Deleting…" open>
          <form
            id="test-action-form"
            onSubmit={(event) => {
              event.preventDefault();
              onSubmit(event);
            }}
          />
        </TestDialog>
      );

      const submit = screen.getByRole("button", { name: "Delete item" });

      expect({
        ariaBusy: submit.getAttribute("aria-busy"),
        spinner: submit.querySelector("svg"),
      }).toStrictEqual({
        ariaBusy: "false",
        spinner: null,
      });

      view.rerender(
        <TestDialog busy busyLabel="Deleting…" open>
          <form
            id="test-action-form"
            onSubmit={(event) => {
              event.preventDefault();
              onSubmit(event);
            }}
          />
        </TestDialog>
      );

      const busySubmit = screen.getByRole("button", { name: "Deleting…" });
      const spinner = busySubmit.querySelector("svg");

      expect({
        ariaBusy: busySubmit.getAttribute("aria-busy"),
        loadingStatus: screen.queryByRole("status", { name: "Loading" }),
        sameButton: busySubmit === submit,
        spinnerAriaHidden: spinner?.getAttribute("aria-hidden"),
      }).toStrictEqual({
        ariaBusy: "true",
        loadingStatus: null,
        sameButton: true,
        spinnerAriaHidden: "true",
      });

      fireEvent.click(busySubmit);
      expect(onSubmit).not.toHaveBeenCalled();
    }
  );
});
