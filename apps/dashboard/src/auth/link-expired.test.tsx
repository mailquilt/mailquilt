import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { LinkExpired } from "./link-expired.tsx";

describe("expired verification link", () => {
  it("renders the expired heading and calls onSent after sending a fresh link", async () => {
    let sentTo: unknown;
    let sentFor: unknown;
    server.use(
      http.post("*/api/auth/send-verification-email", async ({ request }) => {
        // SAFETY: the form sends Better Auth a JSON body.
        sentTo = ((await request.json()) as { email: string }).email;

        return HttpResponse.json({ status: true });
      })
    );

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <LinkExpired
          error="TOKEN_EXPIRED"
          onSent={(email) => {
            sentFor = email;
          }}
        />
      </QueryClientProvider>
    );
    expect(
      screen.getByRole("heading", { name: "This link has expired" })
    ).toBeDefined();
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "ada@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send a new link" }));

    await expect.poll(() => sentFor).toBe("ada@example.com");
    expect(sentTo).toBe("ada@example.com");
  });
});
