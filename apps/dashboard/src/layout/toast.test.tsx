import { Toasty } from "@cloudflare/kumo";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { useConfirmationToast, useProblemToast } from "./toast.tsx";

const ConfirmationTrigger = ({
  onAction,
}: {
  readonly onAction: () => void;
}) => {
  const confirmation = useConfirmationToast();
  const [lastId, setLastId] = useState("");

  return (
    <>
      <button
        onClick={() =>
          confirmation.add({
            title: "Saved draft",
          })
        }
        type="button"
      >
        Show plain confirmation
      </button>
      <button
        onClick={() => {
          const id = confirmation.add({
            action: { label: "Undo", onClick: onAction },
            description: "Removed 2 steps.",
            timeout: 8000,
            title: "Deleted Branch step",
          });

          setLastId(id);
        }}
        type="button"
      >
        Show undo confirmation
      </button>
      <button onClick={() => confirmation.close(lastId)} type="button">
        Close confirmation
      </button>
    </>
  );
};

const ProblemTrigger = ({
  id,
  resetKey,
}: {
  readonly id: string;
  readonly resetKey?: string;
}) => {
  const problem = useProblemToast(id, resetKey);

  return (
    <>
      <button
        onClick={() =>
          problem.show({
            description: "Check your connection.",
            title: "Can’t reach the API",
          })
        }
        type="button"
      >
        Show problem
      </button>
      <button
        onClick={() =>
          problem.show({
            description: "Still unreachable.",
            title: "Still offline",
          })
        }
        type="button"
      >
        Update problem
      </button>
      <button onClick={() => problem.clear()} type="button">
        Clear problem
      </button>
      <button
        onClick={() => {
          problem.show({
            description: "Transient failure.",
            title: "Briefly offline",
          });
          problem.clear();
        }}
        type="button"
      >
        Show then clear
      </button>
    </>
  );
};

const Harness = () => {
  const [mounted, setMounted] = useState(true);
  const [resetKey, setResetKey] = useState("initial");

  return (
    <Toasty>
      {mounted ? (
        <ProblemTrigger id="health-check" resetKey={resetKey} />
      ) : null}
      <button onClick={() => setResetKey("next")} type="button">
        Advance state
      </button>
      <button onClick={() => setMounted(false)} type="button">
        Unmount trigger
      </button>
    </Toasty>
  );
};

describe(useProblemToast, () => {
  afterEach(() => {
    cleanup();
  });

  it("clears its lasting problem toast when the component unmounts", async () => {
    render(<Harness />);

    fireEvent.click(screen.getByRole("button", { name: "Show problem" }));
    await expect(
      screen.findByText("Can’t reach the API")
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Unmount trigger" }));
    await waitFor(() => {
      expect(screen.queryByText("Can’t reach the API")).toBeNull();
    });
  });

  it("clears its lasting problem toast when resetKey changes and still clears on unmount after re-showing", async () => {
    render(<Harness />);

    fireEvent.click(screen.getByRole("button", { name: "Show problem" }));
    await expect(
      screen.findByText("Can’t reach the API")
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Advance state" }));
    await waitFor(() => {
      expect(screen.queryByText("Can’t reach the API")).toBeNull();
    });

    fireEvent.click(screen.getByRole("button", { name: "Update problem" }));
    await expect(screen.findByText("Still offline")).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Unmount trigger" }));
    await waitFor(() => {
      expect(screen.queryByText("Still offline")).toBeNull();
    });
  });

  it("re-shows a problem toast cleanly right after clearing it", async () => {
    render(<Harness />);

    fireEvent.click(screen.getByRole("button", { name: "Show problem" }));
    await expect(
      screen.findByText("Can’t reach the API")
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Clear problem" }));
    fireEvent.click(screen.getByRole("button", { name: "Update problem" }));

    await expect(screen.findByText("Still offline")).resolves.toBeDefined();
  });

  it("closes a problem toast even when clear() runs before React commits the show()", async () => {
    render(<Harness />);

    fireEvent.click(screen.getByRole("button", { name: "Show then clear" }));

    await waitFor(() => {
      expect(screen.queryByText("Briefly offline")).toBeNull();
    });
  });
});

describe(useConfirmationToast, () => {
  afterEach(() => {
    cleanup();
  });

  it("omits the action button for plain confirmations", async () => {
    render(
      <Toasty>
        <ConfirmationTrigger onAction={() => {}} />
      </Toasty>
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Show plain confirmation" })
    );

    await expect(screen.findByText("Saved draft")).resolves.toBeDefined();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("renders an optional action button, runs its callback on click, and closes the toast", async () => {
    let undone = 0;

    render(
      <Toasty>
        <ConfirmationTrigger
          onAction={() => {
            undone += 1;
          }}
        />
      </Toasty>
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Show undo confirmation" })
    );

    const undoButton = await screen.findByRole("button", { name: "Undo" });
    fireEvent.click(undoButton);

    expect(undone).toBe(1);
    await waitFor(() => {
      expect(screen.queryByText("Deleted Branch step")).toBeNull();
    });
  });

  it("closes a confirmation toast programmatically with close()", async () => {
    render(
      <Toasty>
        <ConfirmationTrigger onAction={() => {}} />
      </Toasty>
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Show undo confirmation" })
    );

    await expect(
      screen.findByText("Deleted Branch step")
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Close confirmation" }));

    await waitFor(() => {
      expect(screen.queryByText("Deleted Branch step")).toBeNull();
    });
  });
});
