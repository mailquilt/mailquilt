import { act } from "@testing-library/react";

/** Installs a mock `window.turnstile` global and tracks rendered widgets and resets. */
export const installMockTurnstile = (prefix = "widget") => {
  const callbacks = new Map<string, (token: string) => void>();
  const resetIds: string[] = [];
  let nextNumber = 1;
  let lastWidgetId: string | undefined;

  window.turnstile = {
    remove: (widgetId) => {
      callbacks.delete(widgetId);
    },
    render: (_container, options) => {
      const id = `${prefix}-${nextNumber}`;
      nextNumber += 1;
      lastWidgetId = id;
      callbacks.set(id, options.callback);

      return id;
    },
    reset: (widgetId) => {
      resetIds.push(widgetId);
    },
  };

  return {
    complete: (token: string, widgetId = lastWidgetId) => {
      if (widgetId === undefined) {
        return;
      }

      act(() => {
        callbacks.get(widgetId)?.(token);
      });
    },
    hasWidget: (widgetId: string) => callbacks.has(widgetId),
    resetCount: () => resetIds.length,
    resetIds,
    restore: () => {
      delete window.turnstile;
    },
  };
};
