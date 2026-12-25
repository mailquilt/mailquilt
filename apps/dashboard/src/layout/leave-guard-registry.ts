export interface LeaveGuardOptions {
  /** Whether confirming leave bypasses the next programmatic route change. Defaults to `true`. */
  readonly allowNavigation?: boolean;
  /** Runs when the user dismisses the unsaved-changes confirmation dialog. */
  readonly onCancel?: () => void;
}

interface LeaveGuardEntry {
  readonly allowNextNavigation: () => void;
  readonly requestLeave: (
    onProceed: () => void,
    options?: LeaveGuardOptions
  ) => boolean;
}

const activeLeaveGuards = new Set<LeaveGuardEntry>();

/** Registers an active unsaved-changes leave handler and returns its cleanup function. */
export const registerLeaveGuard = (entry: LeaveGuardEntry) => {
  activeLeaveGuards.add(entry);

  return () => {
    activeLeaveGuards.delete(entry);
  };
};

/**
 * Lets the next programmatic navigation bypass any active unsaved-changes
 * guard (for example after an async create succeeds inside a dialog).
 */
export const allowNextLeaveNavigation = () => {
  for (const entry of activeLeaveGuards) {
    entry.allowNextNavigation();
  }
};

/**
 * Asks any active dirty unsaved-changes guard to confirm before running an
 * action that unmounts the current view without a route change (such as
 * switching organizations). Runs `onProceed` immediately when clean.
 */
export const requestLeaveWithUnsavedChanges = (
  onProceed: () => void,
  options?: LeaveGuardOptions
) => {
  for (const entry of activeLeaveGuards) {
    if (entry.requestLeave(onProceed, options)) {
      return;
    }
  }

  onProceed();
};
