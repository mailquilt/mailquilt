import { describe, expect, it } from "vitest";

import {
  allowNextLeaveNavigation,
  registerLeaveGuard,
  requestLeaveWithUnsavedChanges,
} from "./leave-guard-registry.ts";
import type { LeaveGuardOptions } from "./leave-guard-registry.ts";

const onCancel = () => {};

describe("leave-guard-registry", () => {
  it("runs onProceed immediately when no guards are registered or all guards are clean", () => {
    let proceededEmpty = 0;
    requestLeaveWithUnsavedChanges(() => {
      proceededEmpty += 1;
    });

    let cleanChecks = 0;
    let proceededClean = 0;

    const unregister = registerLeaveGuard({
      allowNextNavigation: () => {},
      requestLeave: () => {
        cleanChecks += 1;

        return false;
      },
    });

    try {
      requestLeaveWithUnsavedChanges(() => {
        proceededClean += 1;
      });
    } finally {
      unregister();
    }

    expect({
      cleanChecks,
      proceededClean,
      proceededEmpty,
    }).toStrictEqual({
      cleanChecks: 1,
      proceededClean: 1,
      proceededEmpty: 1,
    });
  });

  it("stops at the first dirty guard, forwards allowNavigation and onCancel, and notifies all guards on allowNextLeaveNavigation", () => {
    let proceeded = 0;
    let firstAllowed = 0;
    let secondAllowed = 0;
    let secondChecks = 0;
    let receivedOptions: LeaveGuardOptions | undefined;

    const unregisterFirst = registerLeaveGuard({
      allowNextNavigation: () => {
        firstAllowed += 1;
      },
      requestLeave: (_onProceed, options) => {
        receivedOptions = options;

        return true;
      },
    });

    const unregisterSecond = registerLeaveGuard({
      allowNextNavigation: () => {
        secondAllowed += 1;
      },
      requestLeave: () => {
        secondChecks += 1;

        return true;
      },
    });

    try {
      requestLeaveWithUnsavedChanges(
        () => {
          proceeded += 1;
        },
        { allowNavigation: false, onCancel }
      );
      allowNextLeaveNavigation();
    } finally {
      unregisterFirst();
      unregisterSecond();
    }

    let proceededAfterCleanup = 0;
    requestLeaveWithUnsavedChanges(() => {
      proceededAfterCleanup += 1;
    });

    expect({
      firstAllowed,
      proceeded,
      proceededAfterCleanup,
      receivedOptions,
      secondAllowed,
      secondChecks,
    }).toStrictEqual({
      firstAllowed: 1,
      proceeded: 0,
      proceededAfterCleanup: 1,
      receivedOptions: { allowNavigation: false, onCancel },
      secondAllowed: 1,
      secondChecks: 0,
    });
  });
});
