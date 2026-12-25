import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { useSyncedDraft } from "./use-synced-draft.ts";

const sameName = (
  left: { readonly name: string },
  right: { readonly name: string }
) => left.name === right.name;

describe(useSyncedDraft, () => {
  it("syncs clean drafts when source updates from a background refetch", () => {
    const { rerender, result } = renderHook(
      ({ source }) => useSyncedDraft(source),
      { initialProps: { source: "Initial" } }
    );

    expect(result.current.draft).toBe("Initial");
    expect(result.current.isDirty).toBeFalsy();

    rerender({ source: "Refetched" });

    expect(result.current.draft).toBe("Refetched");
    expect(result.current.isDirty).toBeFalsy();
  });

  it("preserves dirty drafts across background refetches and resets to the latest source", () => {
    const { rerender, result } = renderHook(
      ({ source }) => useSyncedDraft(source),
      { initialProps: { source: "Server v1" } }
    );

    act(() => {
      result.current.setDraft("User edit");
    });

    expect(result.current.isDirty).toBeTruthy();

    rerender({ source: "Server v2" });

    expect(result.current.draft).toBe("User edit");
    expect(result.current.isDirty).toBeTruthy();

    act(() => {
      result.current.reset();
    });

    expect(result.current.draft).toBe("Server v2");
    expect(result.current.isDirty).toBeFalsy();
  });

  it("keeps draft dirty when reverting to a pre-refetch value after a dirty background refetch", () => {
    const { rerender, result } = renderHook(
      ({ source }) => useSyncedDraft(source),
      { initialProps: { source: "Server v1" } }
    );

    act(() => {
      result.current.setDraft("User edit");
    });
    rerender({ source: "Server v2" });

    act(() => {
      result.current.setDraft("Server v1");
    });

    expect(result.current.draft).toBe("Server v1");
    expect(result.current.isDirty).toBeTruthy();

    act(() => {
      result.current.setDraft("Server v2");
    });

    expect(result.current.isDirty).toBeFalsy();
  });

  it("clears dirty state on markSaved and accepts an explicit saved value", () => {
    const { rerender, result } = renderHook(
      ({ source }) => useSyncedDraft(source),
      { initialProps: { source: "v1" } }
    );

    act(() => {
      result.current.setDraft("  edited  ");
    });
    expect(result.current.isDirty).toBeTruthy();

    act(() => {
      result.current.markSaved("edited");
    });

    expect(result.current.draft).toBe("edited");
    expect(result.current.isDirty).toBeFalsy();

    rerender({ source: "v2" });
    expect(result.current.draft).toBe("v2");
  });

  it("resets even dirty drafts when resetKey changes", () => {
    const { rerender, result } = renderHook(
      ({ resetKey, source }) => useSyncedDraft(source, { resetKey }),
      { initialProps: { resetKey: "org_1", source: "Org 1" } }
    );

    act(() => {
      result.current.setDraft("Unsaved Org 1 edit");
    });
    expect(result.current.isDirty).toBeTruthy();

    rerender({ resetKey: "org_2", source: "Org 2" });

    expect(result.current.draft).toBe("Org 2");
    expect(result.current.isDirty).toBeFalsy();
  });

  it("respects a custom isEqual comparator for object drafts", () => {
    const { rerender, result } = renderHook(
      ({ source }) => useSyncedDraft(source, { isEqual: sameName }),
      { initialProps: { source: { name: "Acme" } } }
    );

    act(() => {
      result.current.setDraft({ name: "Acme" });
    });
    expect(result.current.isDirty).toBeFalsy();

    act(() => {
      result.current.setDraft({ name: "Acme Co" });
    });
    expect(result.current.isDirty).toBeTruthy();

    rerender({ source: { name: "Acme Server" } });
    expect(result.current.draft).toStrictEqual({ name: "Acme Co" });
  });
});
