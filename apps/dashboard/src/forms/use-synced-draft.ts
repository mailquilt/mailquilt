import { Predicate } from "effect";
import { useCallback, useState } from "react";

export interface UseSyncedDraftOptions<T> {
  readonly isEqual?: (left: T, right: T) => boolean;
  readonly resetKey?: string | number;
}

const defaultIsEqual = <T>(left: T, right: T) => Object.is(left, right);

/**
 * Holds editable local draft state synchronized with an external `source`
 * (such as TanStack Query data). Background refetches update the draft only
 * while clean (`!isDirty`), preserving unsaved user edits until `reset()` or
 * `markSaved()` is called. Changing `resetKey` always resets both baseline and
 * draft to the new `source`. `source` should be referentially stable (for
 * example, TanStack Query `data` or `useMemo`) or paired with `isEqual`.
 * @public
 */
export const useSyncedDraft = <T>(
  source: T,
  options?: UseSyncedDraftOptions<T>
) => {
  const isEqual = options?.isEqual ?? defaultIsEqual;
  const resetKey = options?.resetKey;

  const [state, setState] = useState<{
    readonly baseline: T;
    readonly draft: T;
    readonly lastSource: T;
    readonly resetKey: string | number | undefined;
  }>(() => ({
    baseline: source,
    draft: source,
    lastSource: source,
    resetKey,
  }));

  let { baseline, draft } = state;
  const keyChanged = !Object.is(state.resetKey, resetKey);
  const sourceChanged = !isEqual(source, state.lastSource);
  const currentDirty = !isEqual(draft, baseline);

  if (keyChanged) {
    baseline = source;
    draft = source;
    setState({ baseline: source, draft: source, lastSource: source, resetKey });
  } else if (sourceChanged) {
    baseline = source;

    if (currentDirty) {
      setState({ ...state, baseline: source, lastSource: source });
    } else {
      draft = source;
      setState({
        baseline: source,
        draft: source,
        lastSource: source,
        resetKey,
      });
    }
  }

  const isDirty = !isEqual(draft, baseline);

  const setDraft = useCallback((next: T | ((current: T) => T)) => {
    setState((current) => ({
      ...current,
      draft: Predicate.isFunction(next) ? next(current.draft) : next,
    }));
  }, []);

  const reset = useCallback(() => {
    setState({ baseline: source, draft: source, lastSource: source, resetKey });
  }, [resetKey, source]);

  const markSaved = useCallback((saved?: T) => {
    setState((current) => {
      const nextBaseline = saved === undefined ? current.draft : saved;

      return {
        ...current,
        baseline: nextBaseline,
        draft: nextBaseline,
      };
    });
  }, []);

  return {
    draft,
    isDirty,
    markSaved,
    reset,
    setDraft,
  };
};
