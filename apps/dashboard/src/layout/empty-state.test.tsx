import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { NeedsOrganization } from "../audience/needs-organization.tsx";
import { EmptyState, LoadFailed } from "./empty-state.tsx";
import { PageHeader } from "./page-header.tsx";

const Page = ({ loaded }: { loaded: boolean }) => (
  <>
    <button type="button">Campaigns</button>
    <main id="main" tabIndex={-1}>
      {loaded ? (
        <p>Spring launch</p>
      ) : (
        <LoadFailed
          onRetry={() => null}
          retrying={false}
          title="Your campaigns didn’t load"
        />
      )}
    </main>
  </>
);

const DialogWithRetry = ({ loaded }: { loaded: boolean }) => {
  const containerRef = useRef<HTMLDialogElement>(null);

  return (
    <main id="main" tabIndex={-1}>
      <dialog open ref={containerRef} tabIndex={-1}>
        {loaded ? (
          <p>Loaded templates</p>
        ) : (
          <LoadFailed
            onRetry={() => null}
            restoreFocusTo={containerRef}
            retrying={false}
            title="Templates didn’t load"
          />
        )}
      </dialog>
    </main>
  );
};

describe(LoadFailed, () => {
  afterEach(cleanup);

  it("keeps Try again focusable while it retries, and doesn't retry twice", () => {
    const retry = vi.fn<() => void>();
    render(
      <LoadFailed onRetry={retry} retrying title="Your contacts didn’t load" />
    );

    const button = screen.getByRole("button", { name: "Trying again…" });
    button.focus();
    fireEvent.click(button);

    expect(button).toHaveProperty("disabled", false);
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(document.activeElement).toBe(button);
    expect(retry).not.toHaveBeenCalled();
  });

  it("announces the failure without wrapping the interactive retry button in role=alert", () => {
    render(
      <LoadFailed
        onRetry={() => null}
        retrying={false}
        title="Your contacts didn’t load"
      />
    );

    const button = screen.getByRole("button", { name: "Try again" });

    expect(button.closest('[role="alert"]')).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain(
      "Your contacts didn’t load"
    );
  });

  it("hands focus to the page once what it stood in for loads", () => {
    const page = render(<Page loaded={false} />);
    screen.getByRole("button", { name: "Try again" }).focus();

    page.rerender(<Page loaded />);

    expect(document.activeElement).toBe(screen.getByRole("main"));
  });

  it("leaves focus where it is when it wasn't on Try again", () => {
    const page = render(<Page loaded={false} />);
    const elsewhere = screen.getByRole("button", { name: "Campaigns" });
    elsewhere.focus();

    page.rerender(<Page loaded />);

    expect(document.activeElement).toBe(elsewhere);
  });

  it("restores focus to restoreFocusTo instead of #main when provided", () => {
    const view = render(<DialogWithRetry loaded={false} />);
    screen.getByRole("button", { name: "Try again" }).focus();

    view.rerender(<DialogWithRetry loaded />);

    expect(document.activeElement).toBe(screen.getByRole("dialog"));
  });
});

describe(EmptyState, () => {
  afterEach(cleanup);

  it("renders a single h1 for standalone empty states like NeedsOrganization", () => {
    render(<NeedsOrganization title="Contacts" />);

    const headings = screen.getAllByRole("heading", { level: 1 });

    expect(headings).toHaveLength(1);
    expect(headings[0]?.textContent).toBe("Contacts");
  });

  it("renders an h2 by default so pages with PageHeader keep a single h1", () => {
    render(
      <>
        <PageHeader description="Your lists." title="Lists" />
        <EmptyState description="Make your first list." title="No lists yet" />
      </>
    );

    const h1s = screen.getAllByRole("heading", { level: 1 });

    expect(h1s).toHaveLength(1);
    expect(h1s[0]?.textContent).toBe("Lists");
    expect(
      screen.getByRole("heading", { level: 2, name: "No lists yet" })
    ).toBeDefined();
  });
});
