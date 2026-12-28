import { Toasty } from "@cloudflare/kumo";
import { ContactIdSchema } from "@repo/domain";
import { act, renderHook, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { createElement } from "react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { authClient } from "../../auth/auth-client.ts";
import { server } from "../../test-setup.ts";
import { AUDIENCE_ORG } from "../audience.fixture.ts";
import { useExportContactJson } from "./contact-consent-card.tsx";

const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");

const wrapper = ({ children }: { readonly children: ReactNode }) =>
  createElement(Toasty, null, children);

describe(useExportContactJson, () => {
  it("notifies session signal on 401 SignInRequired and shows a problem toast", async () => {
    let notified = false;

    const unsubscribe = authClient.$store.atoms.$sessionSignal?.listen(() => {
      notified = true;
    });

    server.use(
      http.get(
        `*/api/organizations/${AUDIENCE_ORG.id}/contacts/${CONTACT_ID}/export`,
        () => HttpResponse.json({ _tag: "SignInRequired" }, { status: 401 })
      )
    );

    const { result } = renderHook(
      () => useExportContactJson(AUDIENCE_ORG.id, CONTACT_ID),
      { wrapper }
    );

    await act(async () => {
      await result.current.exportJson();
    });

    expect(notified).toBeTruthy();
    await expect(
      screen.findByText("Couldn’t export contact data")
    ).resolves.toBeDefined();
    await expect(
      screen.findByText(
        "You’ve been signed out. Sign in again to export contact data."
      )
    ).resolves.toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(result.current.busy).toBeFalsy();

    unsubscribe?.();
  });

  it("ignores concurrent double-clicks and aborts an in-flight export on unmount", async () => {
    const gate = Promise.withResolvers<Response>();
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    let requestCount = 0;

    server.use(
      http.get(
        `*/api/organizations/${AUDIENCE_ORG.id}/contacts/${CONTACT_ID}/export`,
        () => {
          requestCount += 1;

          return gate.promise;
        }
      )
    );

    try {
      const { result, unmount } = renderHook(
        () => useExportContactJson(AUDIENCE_ORG.id, CONTACT_ID),
        { wrapper }
      );

      act(() => {
        void result.current.exportJson();
        void result.current.exportJson();
      });

      await waitFor(() => {
        expect(requestCount).toBe(1);
      });
      expect(result.current.busy).toBeTruthy();

      const [, init] = fetchSpy.mock.calls[0] ?? [];

      expect(init?.signal?.aborted).toBeFalsy();

      unmount();

      expect(init?.signal?.aborted).toBeTruthy();
      gate.resolve(HttpResponse.json({ ok: true }));
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
