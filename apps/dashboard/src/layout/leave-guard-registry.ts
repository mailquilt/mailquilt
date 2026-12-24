type LeaveGuardHandler = (onProceed: () => void) => boolean;

const activeLeaveGuards = new Set<LeaveGuardHandler>();

/** Registers an active unsaved-changes leave handler and returns its cleanup function. */
export const registerLeaveGuard = (handler: LeaveGuardHandler) => {
  activeLeaveGuards.add(handler);

  return () => {
    activeLeaveGuards.delete(handler);
  };
};

/**
 * Asks any active dirty unsaved-changes guard to confirm before running an
 * action that unmounts the current view without a route change (such as
 * switching organizations). Runs `onProceed` immediately when clean.
 */
export const requestLeaveWithUnsavedChanges = (onProceed: () => void) => {
  for (const handler of activeLeaveGuards) {
    if (handler(onProceed)) {
      return;
    }
  }

  onProceed();
};
