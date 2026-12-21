import { Organization, TransactionalMessageIdSchema } from "@repo/domain";
import type { TransactionalMessageId } from "@repo/domain";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { TransactionalLookupPage } from "./transactional-lookup-page.tsx";

const ORG = Schema.decodeUnknownSync(Organization)(ACME);

const MESSAGE_ID = TransactionalMessageIdSchema.make(
  "trx_01h455vb4pex5vsknk084sn02q"
);

describe("Transactional message lookup page", () => {
  it("validates trx_ message IDs and calls onLookup on valid submit", async () => {
    const onLookup =
      vi.fn<(nextId: TransactionalMessageId | undefined) => void>();

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME]))
    );

    renderWithOrganizations(
      <TransactionalLookupPage
        messageId={undefined}
        onLookup={onLookup}
        organization={ORG}
      />
    );

    const input = await screen.findByRole("searchbox", { name: "Message ID" });
    fireEvent.change(input, { target: { value: "invalid" } });
    fireEvent.click(screen.getByRole("button", { name: "Look up" }));

    expect(
      screen.getByText("Enter a valid transactional message ID (trx_…).")
    ).toBeDefined();
    expect(onLookup).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: MESSAGE_ID } });
    fireEvent.click(screen.getByRole("button", { name: "Look up" }));

    expect(onLookup).toHaveBeenCalledWith(MESSAGE_ID);
  });

  it("renders status, subject, recipient, provider message ID, and template link for a found message", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(
        `*/api/organizations/${ORG.id}/transactional/${MESSAGE_ID}`,
        () =>
          HttpResponse.json({
            complainedAt: null,
            createdAt: "2026-12-20T10:00:00.000Z",
            failedAt: null,
            failureDetail: null,
            failureReason: null,
            from: { email: "no-reply@fernhill.co", name: "Fernhill" },
            hardBouncedAt: null,
            id: MESSAGE_ID,
            providerConnectionId: "pcn_01h455vb4pex5vsknk084sn02q",
            providerMessageId: "<msg-123@smtp.fernhill.co>",
            replyTo: null,
            sentAt: "2026-12-20T10:00:02.000Z",
            softBouncedAt: null,
            status: "sent",
            subject: "Reset your password",
            templateId: "tpl_01h455vb4pex5vsknk084sn02q",
            to: "ada@example.com",
            updatedAt: "2026-12-20T10:00:02.000Z",
          })
      )
    );

    renderWithOrganizations(
      <TransactionalLookupPage
        messageId={MESSAGE_ID}
        onLookup={vi.fn<(nextId: TransactionalMessageId | undefined) => void>()}
        organization={ORG}
      />
    );

    await expect(
      screen.findByText("Reset your password")
    ).resolves.toBeDefined();
    expect(
      screen.getByText("Sent", { selector: "[data-kumo-component='Badge']" })
    ).toBeDefined();
    expect(screen.getByText("To").nextElementSibling?.textContent).toBe(
      "ada@example.com"
    );
    expect(screen.getByText("<msg-123@smtp.fernhill.co>")).toBeDefined();
    expect(
      screen.getByRole("link", { name: "tpl_01h455vb4pex5vsknk084sn02q" })
    ).toBeDefined();
  });

  it("renders a not-found state when the API returns 404", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(
        `*/api/organizations/${ORG.id}/transactional/${MESSAGE_ID}`,
        () =>
          HttpResponse.json(
            { _tag: "TransactionalMessageNotFound" },
            { status: 404 }
          )
      )
    );

    renderWithOrganizations(
      <TransactionalLookupPage
        messageId={MESSAGE_ID}
        onLookup={vi.fn<(nextId: TransactionalMessageId | undefined) => void>()}
        organization={ORG}
      />
    );

    await expect(screen.findByText("Message not found")).resolves.toBeDefined();
  });

  it("keeps empty-input errors and focus after a loaded message, refetches on same-ID submit, and logs no Kumo label warning", async () => {
    let fetches = 0;

    const onLookup =
      vi.fn<(nextId: TransactionalMessageId | undefined) => void>();

    const warnSpy = vi.spyOn(console, "warn");

    try {
      server.use(
        http.get("*/api/organizations", () => HttpResponse.json([ACME])),
        http.get(
          `*/api/organizations/${ORG.id}/transactional/${MESSAGE_ID}`,
          () => {
            fetches += 1;

            return HttpResponse.json({
              complainedAt: null,
              createdAt: "2026-12-20T10:00:00.000Z",
              failedAt: null,
              failureDetail: null,
              failureReason: null,
              from: { email: "no-reply@fernhill.co", name: "Fernhill" },
              hardBouncedAt: null,
              id: MESSAGE_ID,
              providerConnectionId: "pcn_01h455vb4pex5vsknk084sn02q",
              providerMessageId: "<msg-123@smtp.fernhill.co>",
              replyTo: null,
              sentAt: "2026-12-20T10:00:02.000Z",
              softBouncedAt: null,
              status: "sent",
              subject: "Reset your password",
              templateId: null,
              to: "ada@example.com",
              updatedAt: "2026-12-20T10:00:02.000Z",
            });
          }
        )
      );

      renderWithOrganizations(
        <TransactionalLookupPage
          messageId={MESSAGE_ID}
          onLookup={onLookup}
          organization={ORG}
        />
      );

      await screen.findByText("Reset your password");
      expect(fetches).toBe(1);

      fireEvent.click(screen.getByRole("button", { name: "Look up" }));

      await waitFor(() => {
        expect(fetches).toBe(2);
      });

      const input = screen.getByRole("searchbox", { name: "Message ID" });
      fireEvent.change(input, { target: { value: "   " } });
      fireEvent.click(screen.getByRole("button", { name: "Look up" }));

      const error = screen.getByText(
        "Enter a transactional message ID starting with trx_."
      );

      const labelWarnings = warnSpy.mock.calls
        .map((args) => args.map(String).join(" "))
        .filter((line) => /accessible|label/iu.test(line));

      expect({
        describedByMatches: input.getAttribute("aria-describedby") === error.id,
        focusedInput: document.activeElement === input,
        labelWarnings,
        onLookupCalls: onLookup.mock.calls.length,
      }).toStrictEqual({
        describedByMatches: true,
        focusedInput: true,
        labelWarnings: [],
        onLookupCalls: 0,
      });
    } finally {
      warnSpy.mockRestore();
    }
  });
});
