import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { BusyButton } from "./busy-button.tsx";

describe(BusyButton, () => {
  it("keeps keyboard focus while busy, exposes aria-busy, and suppresses clicks", () => {
    const onClick = vi.fn<() => void>();

    const view = render(
      <BusyButton busy={false} busyLabel="Saving…" onClick={onClick}>
        Save
      </BusyButton>
    );

    const button = screen.getByRole("button", { name: "Save" });

    button.focus();
    fireEvent.click(button);

    view.rerender(
      <BusyButton busy busyLabel="Saving…" onClick={onClick}>
        Save
      </BusyButton>
    );

    expect(document.activeElement).toBe(button);
    expect(button.hasAttribute("disabled")).toBeFalsy();
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.textContent).toBe("Saving…");

    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });
});
