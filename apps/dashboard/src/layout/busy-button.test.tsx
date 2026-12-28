import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { PaperPlaneTiltIcon } from "../icons/icons.tsx";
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

    expect({
      ariaBusy: button.getAttribute("aria-busy"),
      disabled: button.hasAttribute("disabled"),
      focused: document.activeElement === button,
    }).toStrictEqual({
      ariaBusy: "true",
      disabled: false,
      focused: true,
    });

    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("announces busyLabel via sr-only without Loading pollution, marks resting label aria-hidden, and hides the visual spinner from assistive tech", () => {
    const view = render(
      <BusyButton busy={false} busyLabel="Saving…">
        Save
      </BusyButton>
    );

    const button = screen.getByRole("button", { name: "Save" });

    expect(button.querySelector("svg")).toBeNull();

    view.rerender(
      <BusyButton busy busyLabel="Saving…">
        Save
      </BusyButton>
    );

    const hiddenResting = button.querySelector<HTMLElement>(
      '[aria-hidden="true"]'
    );

    const spinner = button.querySelector("svg");

    expect({
      loadingStatus: screen.queryByRole("status", { name: "Loading" }),
      namedBusy: screen.getByRole("button", { name: "Saving…" }) === button,
      restingHiddenText: hiddenResting?.textContent,
      spinnerAriaHidden: spinner?.getAttribute("aria-hidden"),
      spinnerAriaLabel: spinner?.getAttribute("aria-label"),
      spinnerRole: spinner?.getAttribute("role"),
    }).toStrictEqual({
      loadingStatus: null,
      namedBusy: true,
      restingHiddenText: "Save",
      spinnerAriaHidden: "true",
      spinnerAriaLabel: null,
      spinnerRole: null,
    });
  });

  it("keeps the resting accessible name when busyLabel is omitted and keeps leading icons hidden from assistive tech while busy", () => {
    const view = render(
      <BusyButton busy={false} variant="primary">
        <PaperPlaneTiltIcon aria-hidden="true" className="size-4" />
        Send test email
      </BusyButton>
    );

    const button = screen.getByRole("button", { name: "Send test email" });

    expect(button.querySelectorAll("svg")).toHaveLength(1);

    view.rerender(
      <BusyButton busy variant="primary">
        <PaperPlaneTiltIcon aria-hidden="true" className="size-4" />
        Send test email
      </BusyButton>
    );

    const svgs = [...button.querySelectorAll("svg")];

    expect({
      allSvgsHidden:
        svgs.length >= 2 &&
        svgs.every((svg) => svg.getAttribute("aria-hidden") === "true"),
      loadingStatus: screen.queryByRole("status", { name: "Loading" }),
      namedResting:
        screen.getByRole("button", { name: "Send test email" }) === button,
    }).toStrictEqual({
      allSvgsHidden: true,
      loadingStatus: null,
      namedResting: true,
    });
  });
});
