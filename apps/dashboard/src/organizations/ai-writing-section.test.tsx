import { ToastProvider } from "@cloudflare/kumo";
import { Organization } from "@repo/domain";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { AiWritingSection } from "./ai-writing-section.tsx";
import { ACME } from "./test-organizations.tsx";

const OWNER_ORG = Schema.decodeSync(Organization)({ ...ACME, role: "owner" });

const MEMBER_ORG = Schema.decodeSync(Organization)({ ...ACME, role: "member" });

const AI_URL = `*/api/organizations/${OWNER_ORG.id}/integrations/ai-writing`;
const AI_TEST_URL = `${AI_URL}/test`;

interface AiStatusFixture {
  readonly baseUrl: string | null;
  readonly configured: boolean;
  readonly enabled: boolean;
  readonly keyHint: string | null;
  readonly lastVerifiedAt: string | null;
  readonly model: string | null;
  readonly provider: string | null;
}

const UNCONFIGURED: AiStatusFixture = {
  baseUrl: null,
  configured: false,
  enabled: false,
  keyHint: null,
  lastVerifiedAt: null,
  model: null,
  provider: null,
};

const CONFIGURED: AiStatusFixture = {
  baseUrl: null,
  configured: true,
  enabled: true,
  keyHint: "sk-or-••••4k9a",
  lastVerifiedAt: "2026-12-28T10:00:00.000Z",
  model: "anthropic/claude-sonnet-4",
  provider: "openrouter",
};

const decodePutBody = Schema.decodeUnknownSync(
  Schema.Struct({
    apiKey: Schema.optionalKey(Schema.String),
    baseUrl: Schema.optionalKey(Schema.NullOr(Schema.String)),
    enabled: Schema.optionalKey(Schema.Boolean),
    model: Schema.optionalKey(Schema.String),
    provider: Schema.optionalKey(Schema.String),
    verify: Schema.optionalKey(Schema.Boolean),
  })
);

const renderSection = (organization: Organization) => {
  const queryClient = createTestQueryClient();

  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <AiWritingSection organization={organization} />
      </ToastProvider>
    </QueryClientProvider>
  );
};

describe(AiWritingSection, () => {
  it("validates fields, surfaces live rejection without saving, and connects with Test & save", async () => {
    const savedBodies: unknown[] = [];

    server.use(
      http.get(AI_URL, () => HttpResponse.json(UNCONFIGURED)),
      http.put(AI_URL, async ({ request }) => {
        const body = decodePutBody(await request.json());

        savedBodies.push(body);

        if (body.apiKey === "test-or-bad-0000") {
          return HttpResponse.json(
            {
              _tag: "InvalidIntegrationApiKey",
              detail: "OpenRouter rejected that API key.",
            },
            { status: 422 }
          );
        }

        return HttpResponse.json({
          ...CONFIGURED,
          model: body.model ?? CONFIGURED.model,
          provider: body.provider ?? CONFIGURED.provider,
        });
      })
    );

    renderSection(OWNER_ORG);

    const modelInput = await screen.findByLabelText("Model ID");
    const apiKeyInput = screen.getByLabelText("API key");

    fireEvent.click(screen.getByRole("button", { name: "Show API key" }));

    expect({
      keyTypeAfterToggle: apiKeyInput.getAttribute("type"),
      modelPlaceholder: modelInput.getAttribute("placeholder"),
    }).toStrictEqual({
      keyTypeAfterToggle: "text",
      modelPlaceholder: "anthropic/claude-sonnet-4",
    });

    fireEvent.change(modelInput, {
      target: { value: "anthropic/claude-sonnet-4" },
    });
    fireEvent.change(apiKeyInput, {
      target: { value: "test-or-bad-0000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Test & save" }));

    await screen.findByText("OpenRouter rejected that API key");
    expect(apiKeyInput.getAttribute("aria-invalid")).toBe("true");

    fireEvent.change(apiKeyInput, {
      target: { value: "test-or-valid-0000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Test & save" }));

    await screen.findByText("Connected");
    expect({
      hintVisible: screen.getByText("sk-or-••••4k9a").textContent,
      putCount: savedBodies.length,
    }).toStrictEqual({
      hintVisible: "sk-or-••••4k9a",
      putCount: 2,
    });
  });

  it("supports testing, toggling, rotating key, updating model ID, and removing the integration", async () => {
    let current: AiStatusFixture = { ...CONFIGURED };
    const putBodies: ReturnType<typeof decodePutBody>[] = [];

    let testCalls = 0;
    let deleteCalls = 0;

    server.use(
      http.get(AI_URL, () => HttpResponse.json(current)),
      http.post(AI_TEST_URL, () => {
        testCalls += 1;

        return HttpResponse.json({
          model: current.model,
          ok: true,
          verifiedAt: "2026-12-29T08:00:00.000Z",
        });
      }),
      http.put(AI_URL, async ({ request }) => {
        const body = decodePutBody(await request.json());
        putBodies.push(body);

        current = {
          ...current,
          baseUrl: body.baseUrl === undefined ? current.baseUrl : body.baseUrl,
          enabled: body.enabled ?? current.enabled,
          keyHint: body.apiKey ? "demo-o••••9z8y" : current.keyHint,
          model: body.model ?? current.model,
        };

        return HttpResponse.json(current);
      }),
      http.delete(AI_URL, () => {
        deleteCalls += 1;
        current = { ...UNCONFIGURED };

        return new HttpResponse(null, { status: 204 });
      })
    );

    renderSection(OWNER_ORG);

    await screen.findByText("Connected");
    expect(screen.getByText("sk-or-••••4k9a")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
    await screen.findByText("Verified OpenRouter connection");

    fireEvent.click(screen.getByRole("button", { name: "Rotate API key" }));

    const rotateDialog = await screen.findByRole("dialog", {
      name: "Rotate OpenRouter API key",
    });

    fireEvent.change(
      within(rotateDialog).getByLabelText("New OpenRouter API key"),
      {
        target: { value: "demo-or-rotated-00009z8y" },
      }
    );
    fireEvent.click(
      within(rotateDialog).getByRole("button", { name: "Test & save key" })
    );

    await screen.findByText("demo-o••••9z8y");

    const modelInput = screen.getByLabelText("Model ID");
    fireEvent.change(modelInput, { target: { value: "openai/gpt-4.1-mini" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText("Saved AI writing settings");

    fireEvent.click(
      screen.getByRole("button", { name: "Custom base URL (optional)" })
    );
    fireEvent.change(screen.getByLabelText("Base URL (optional)"), {
      target: {
        value: "https://gateway.ai.cloudflare.com/v1/acct/gw/openrouter",
      },
    });

    const endpointKeyInput = screen.getByLabelText("API key for new base URL");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText("Enter your OpenRouter API key.");

    fireEvent.change(endpointKeyInput, {
      target: { value: "demo-or-gateway-00009z8y" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => {
      expect(putBodies.at(-1)).toMatchObject({
        apiKey: "demo-or-gateway-00009z8y",
        baseUrl: "https://gateway.ai.cloudflare.com/v1/acct/gw/openrouter",
        verify: true,
      });
    });

    fireEvent.click(screen.getByRole("button", { name: "Remove key" }));

    const removeDialog = await screen.findByRole("alertdialog", {
      name: "Remove AI writing key?",
    });

    fireEvent.click(
      within(removeDialog).getByRole("button", { name: "Remove key" })
    );

    await screen.findByRole("button", { name: "Test & save" });
    expect({ deleteCalls, testCalls }).toStrictEqual({
      deleteCalls: 1,
      testCalls: 1,
    });
  });

  it("renders a calm read-only status summary for organization members without secret or mutation controls", async () => {
    server.use(http.get(AI_URL, () => HttpResponse.json(CONFIGURED)));

    renderSection(MEMBER_ORG);

    await screen.findByText("Connected");
    await waitFor(() => {
      expect({
        hasRemoveButton:
          screen.queryByRole("button", { name: "Remove key" }) !== null,
        hasRotateButton:
          screen.queryByRole("button", { name: "Rotate API key" }) !== null,
        hasSwitch: screen.queryByRole("switch") !== null,
        hintExposed: screen.queryByText("sk-or-••••4k9a") !== null,
        model: screen.getByText("anthropic/claude-sonnet-4").textContent,
        provider: screen.getByText("OpenRouter").textContent,
        roleNotice: screen.getByText(
          "Only organization owners and admins can change the AI provider, model, or API key."
        ).textContent,
      }).toStrictEqual({
        hasRemoveButton: false,
        hasRotateButton: false,
        hasSwitch: false,
        hintExposed: false,
        model: "anthropic/claude-sonnet-4",
        provider: "OpenRouter",
        roleNotice:
          "Only organization owners and admins can change the AI provider, model, or API key.",
      });
    });
  });

  it("associates the Enabled switch with its visible label via aria-labelledby", async () => {
    server.use(http.get(AI_URL, () => HttpResponse.json(CONFIGURED)));

    renderSection(OWNER_ORG);

    const enabledSwitch = await screen.findByRole("switch", {
      name: "Enabled",
    });

    const labelledBy = enabledSwitch.getAttribute("aria-labelledby");

    const labelElement =
      labelledBy === null
        ? null
        : document.querySelector(`#${CSS.escape(labelledBy)}`);

    expect(labelElement?.textContent).toBe("Enabled");
  });

  it("clears stale Test connection errors on edits, key rotation, and before Save changes", async () => {
    let failTest = true;

    server.use(
      http.get(AI_URL, () => HttpResponse.json(CONFIGURED)),
      http.post(AI_TEST_URL, () =>
        failTest
          ? HttpResponse.json(
              {
                _tag: "AiWritingUnavailable",
                detail: "Upstream timeout during test.",
              },
              { status: 502 }
            )
          : HttpResponse.json({
              model: CONFIGURED.model,
              ok: true,
              verifiedAt: "2026-12-29T08:00:00.000Z",
            })
      ),
      http.put(AI_URL, async ({ request }) => {
        const body = decodePutBody(await request.json());

        if (body.apiKey === "demo-or-rotated-00009z8y") {
          return HttpResponse.json({
            ...CONFIGURED,
            keyHint: "demo-o••••9z8y",
          });
        }

        return HttpResponse.json(
          {
            _tag: "InvalidIntegrationApiKey",
            detail: "Rejected on save.",
          },
          { status: 422 }
        );
      })
    );

    renderSection(OWNER_ORG);

    await screen.findByText("Connected");
    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
    await screen.findByText("Couldn’t reach OpenRouter");

    const modelInput = screen.getByLabelText("Model ID");
    fireEvent.change(modelInput, { target: { value: "openai/gpt-4.1-mini" } });

    await waitFor(() => {
      expect(screen.queryByText("Couldn’t reach OpenRouter")).toBeNull();
    });

    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
    await screen.findByText("Couldn’t reach OpenRouter");

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText("OpenRouter rejected that API key");
    expect(screen.queryByText("Couldn’t reach OpenRouter")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
    await screen.findByText("Couldn’t reach OpenRouter");

    fireEvent.click(screen.getByRole("button", { name: "Rotate API key" }));

    const rotateDialog = await screen.findByRole("dialog", {
      name: "Rotate OpenRouter API key",
    });

    fireEvent.change(
      within(rotateDialog).getByLabelText("New OpenRouter API key"),
      {
        target: { value: "demo-or-rotated-00009z8y" },
      }
    );
    fireEvent.click(
      within(rotateDialog).getByRole("button", { name: "Test & save key" })
    );

    await screen.findByText("demo-o••••9z8y");
    expect(screen.queryByText("Couldn’t reach OpenRouter")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
    await screen.findByText("Couldn’t reach OpenRouter");
    fireEvent.click(
      screen.getByRole("button", { name: "Custom base URL (optional)" })
    );
    fireEvent.change(screen.getByLabelText("Base URL (optional)"), {
      target: {
        value: "https://gateway.ai.cloudflare.com/v1/acct/gw/openrouter",
      },
    });

    await waitFor(() => {
      expect(screen.queryByText("Couldn’t reach OpenRouter")).toBeNull();
    });
    failTest = false;
  });

  it("moves focus to the newly mounted heading after connecting and after removing the key", async () => {
    let current: AiStatusFixture = { ...UNCONFIGURED };

    server.use(
      http.get(AI_URL, () => HttpResponse.json(current)),
      http.put(AI_URL, () => {
        current = { ...CONFIGURED };

        return HttpResponse.json(current);
      }),
      http.delete(AI_URL, () => {
        current = { ...UNCONFIGURED };

        return new HttpResponse(null, { status: 204 });
      })
    );

    renderSection(OWNER_ORG);

    const modelInput = await screen.findByLabelText("Model ID");
    const apiKeyInput = screen.getByLabelText("API key");

    fireEvent.change(modelInput, {
      target: { value: "anthropic/claude-sonnet-4" },
    });
    fireEvent.change(apiKeyInput, {
      target: { value: "test-or-valid-0000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Test & save" }));

    await screen.findByText("Connected");
    await waitFor(() => {
      const heading = screen.getByRole("heading", {
        name: "AI writing assistant",
      });

      expect(document.activeElement).toBe(heading);
    });

    fireEvent.click(screen.getByRole("button", { name: "Remove key" }));

    const removeDialog = await screen.findByRole("alertdialog", {
      name: "Remove AI writing key?",
    });

    fireEvent.click(
      within(removeDialog).getByRole("button", { name: "Remove key" })
    );

    await screen.findByRole("button", { name: "Test & save" });
    await waitFor(() => {
      const heading = screen.getByRole("heading", {
        name: "AI writing assistant",
      });

      expect(document.activeElement).toBe(heading);
    });
  });

  it("treats 404 AiWritingNotConfigured as idempotent on remove and shows clear copy on test", async () => {
    server.use(
      http.get(AI_URL, () => HttpResponse.json(CONFIGURED)),
      http.post(AI_TEST_URL, () =>
        HttpResponse.json(
          {
            _tag: "AiWritingNotConfigured",
            detail: "AI writing assistant is not configured.",
          },
          { status: 404 }
        )
      ),
      http.delete(AI_URL, () =>
        HttpResponse.json(
          {
            _tag: "AiWritingNotConfigured",
            detail: "AI writing assistant is not configured.",
          },
          { status: 404 }
        )
      )
    );

    renderSection(OWNER_ORG);

    await screen.findByText("Connected");
    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
    await screen.findByText("AI writing is no longer configured");

    fireEvent.click(screen.getByRole("button", { name: "Remove key" }));

    const removeDialog = await screen.findByRole("alertdialog", {
      name: "Remove AI writing key?",
    });

    fireEvent.click(
      within(removeDialog).getByRole("button", { name: "Remove key" })
    );

    await screen.findByRole("button", { name: "Test & save" });
    expect(screen.queryByText("Couldn’t remove key")).toBeNull();
  });

  it.each(["https://example.com?bad=1", "https://gateway.example.com/v1"])(
    "clears and ignores collapsed optional base URL (%s) on Test & save",
    async (enteredUrl) => {
      let capturedBaseUrl: string | null | undefined;

      server.use(
        http.get(AI_URL, () => HttpResponse.json(UNCONFIGURED)),
        http.put(AI_URL, async ({ request }) => {
          const body = decodePutBody(await request.json());

          capturedBaseUrl = body.baseUrl;

          return HttpResponse.json(CONFIGURED);
        })
      );

      renderSection(OWNER_ORG);

      const toggle = await screen.findByRole("button", {
        name: "Custom base URL (optional)",
      });

      fireEvent.click(toggle);
      fireEvent.change(screen.getByLabelText("Base URL"), {
        target: { value: enteredUrl },
      });
      fireEvent.click(toggle);

      expect(screen.queryByLabelText("Base URL")).toBeNull();

      fireEvent.change(screen.getByLabelText("Model ID"), {
        target: { value: "anthropic/claude-sonnet-4" },
      });
      fireEvent.change(screen.getByLabelText("API key"), {
        target: { value: "test-or-valid-0000" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Test & save" }));

      await screen.findByText("Connected");
      expect(capturedBaseUrl).toBeNull();
    }
  );
});
