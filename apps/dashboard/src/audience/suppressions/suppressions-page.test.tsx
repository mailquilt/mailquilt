import { Organization } from "@repo/domain";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../../organizations/test-organizations.tsx";
import { server } from "../../test-setup.ts";
import { WRAP_POINT } from "../format.ts";
import type { SuppressionSearch } from "./suppression-search.ts";
import { readSuppressionSearch } from "./suppression-search.ts";
import { SuppressionsPage } from "./suppressions-page.tsx";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const SUPPRESSIONS = "*/api/organizations/:organizationId/suppressions";

const suppression = (id: string, email: string, reason: string) => ({
  createdAt: "2026-11-21T09:00:00.000Z",
  email,
  erased: false,
  id: `sup_01h455vb4pex5vsknk084sn0${id}`,
  keyedHashPrefix: null,
  reason,
});

const ADA = suppression("2q", "ada@example.com", "manual");

const BOUNCED = suppression("2p", "gone@example.com", "hard-bounce");

const COMPLAINED = suppression("2n", "angry@example.com", "complaint");

const page = (suppressions: readonly object[]) => ({
  next: null,
  previous: null,
  start: 0,
  suppressions,
  total: suppressions.length,
});

const withSuppressions = (suppressions: () => readonly object[]) =>
  server.use(
    http.get("*/api/organizations", () => HttpResponse.json([ACME])),
    http.get(SUPPRESSIONS, () => HttpResponse.json(page(suppressions())))
  );

const renderPage = () =>
  renderWithOrganizations(
    <SuppressionsPage
      onSearch={() => {}}
      organization={organization}
      search={{}}
    />
  );

const PagingSuppressions = () => {
  const [search, setSearch] = useState<SuppressionSearch>({});

  return (
    <SuppressionsPage
      onSearch={setSearch}
      organization={organization}
      search={search}
    />
  );
};

const shownText = (text: string) =>
  expect(
    screen.findByText((_, element) =>
      element === null
        ? false
        : element.textContent?.replaceAll(WRAP_POINT, "") === text &&
          [...element.children].every(
            (child) => child.textContent?.replaceAll(WRAP_POINT, "") !== text
          )
    )
  ).resolves.toBeTruthy();

const csvFile = (lines: readonly string[]) =>
  new File([lines.join("\n")], "suppressions-export.csv", {
    type: "text/csv",
  });

const chooseFile = async (file: File) => {
  const [importCsv] = await screen.findAllByRole("button", {
    name: "Import CSV",
  });

  fireEvent.click(importCsv ?? document.body);
  fireEvent.change(await screen.findByLabelText("CSV file"), {
    target: { files: [file] },
  });
};

const submitDialog = (label: string) =>
  fireEvent.submit(
    screen
      .getByRole("button", { name: label })
      .closest("[role=dialog]")
      ?.querySelector("form") ?? document.body
  );

describe("suppressions page", () => {
  it("shows why each address is suppressed, and offers Remove only for one added by hand", async () => {
    withSuppressions(() => [ADA, BOUNCED, COMPLAINED]);
    renderPage();

    const ada = await screen.findByRole("row", { name: /ada@/u });
    const bounced = screen.getByRole("row", { name: /gone@/u });
    const complained = screen.getByRole("row", { name: /angry@/u });

    expect(ada.textContent).toContain("Added by hand");
    expect(
      within(ada).getByRole("button", {
        name: "Remove suppression of ada@example.com",
      })
    ).toBeTruthy();
    expect(bounced.textContent).toContain("Hard bounce");
    expect(complained.textContent).toContain("Spam complaint");

    for (const locked of [bounced, complained]) {
      expect(within(locked).queryByRole("button")).toBeNull();
      expect(locked.textContent).toContain("Can’t be removed");
    }
  });

  it("invites the first suppression when there are none", async () => {
    withSuppressions(() => []);
    renderPage();

    await expect(
      screen.findByText("No suppressed addresses yet")
    ).resolves.toBeTruthy();
    expect(
      screen.getAllByRole("button", { name: "Suppress addresses" })
    ).toHaveLength(1);
  });

  it("suppresses pasted addresses, each once, and says how many already were", async () => {
    let sent: unknown;
    withSuppressions(() => [ADA]);
    server.use(
      http.post(SUPPRESSIONS, async ({ request }) => {
        sent = await request.json();

        return HttpResponse.json({ added: 2, alreadySuppressed: 1 });
      })
    );
    renderPage();

    fireEvent.click(
      await screen.findByRole("button", { name: "Suppress addresses" })
    );
    fireEvent.change(await screen.findByLabelText("Email addresses"), {
      target: {
        value:
          "ada@example.com,\ngrace@example.com  ALAN@example.com\nAda@Example.com",
      },
    });
    submitDialog("Suppress 3 addresses");

    await expect(
      screen.findByText("2 addresses suppressed")
    ).resolves.toBeTruthy();
    expect(screen.getByText("1 was already suppressed.")).toBeTruthy();
    expect(sent).toStrictEqual({
      emails: ["ada@example.com", "grace@example.com", "ALAN@example.com"],
    });
  });

  it("says which typed entry isn't an address, and suppresses none of them", async () => {
    let posted = false;
    withSuppressions(() => [ADA]);
    server.use(
      http.post(SUPPRESSIONS, () => {
        posted = true;

        return HttpResponse.json({ added: 1, alreadySuppressed: 0 });
      })
    );
    renderPage();

    fireEvent.click(
      await screen.findByRole("button", { name: "Suppress addresses" })
    );
    fireEvent.change(await screen.findByLabelText("Email addresses"), {
      target: { value: "ada@example.com\nlucia.ferreira@" },
    });
    expect(
      screen.getByText(
        "1 valid, 1 invalid. Fix invalid entries before suppressing."
      )
    ).toBeTruthy();
    submitDialog("Suppress addresses");

    await expect(
      screen.findByText("“lucia.ferreira@” isn’t an email address.")
    ).resolves.toBeTruthy();
    expect(posted).toBeFalsy();
  });

  it("imports a CSV's addresses 250 at a time, and reports the rows that weren't addresses", async () => {
    const batches: number[] = [];
    withSuppressions(() => [ADA]);
    server.use(
      http.post(SUPPRESSIONS, async ({ request }) => {
        // SAFETY: the page sends Suppressions as JSON with their addresses in `emails`.
        const { emails } = (await request.json()) as { emails: string[] };
        batches.push(emails.length);

        return HttpResponse.json({
          added: emails.length,
          alreadySuppressed: 0,
        });
      })
    );
    renderPage();

    await chooseFile(
      csvFile([
        "Name,Email",
        ...Array.from(
          { length: 260 },
          (_, index) => `Reader ${index},reader-${index}@example.com`
        ),
        "Jane,jane at example dot com",
      ])
    );

    await expect(
      screen.findByText("260 addresses to suppress")
    ).resolves.toBeTruthy();
    expect(screen.getByText("jane at example dot com")).toBeTruthy();

    submitDialog("Suppress 260 addresses");

    await expect(
      screen.findByText("260 addresses suppressed")
    ).resolves.toBeTruthy();
    expect(screen.getByText("1 row wasn’t an address.")).toBeTruthy();
    expect(batches).toStrictEqual([250, 10]);
  });

  it("offers to suppress the rest of a CSV when the import stops partway, and sends only those", async () => {
    const batches: string[][] = [];
    withSuppressions(() => [ADA]);
    server.use(
      http.post(
        SUPPRESSIONS,
        async ({ request }) => {
          // SAFETY: the page sends Suppressions as JSON with their addresses in `emails`.
          const { emails } = (await request.json()) as { emails: string[] };
          batches.push(emails);

          return HttpResponse.json({
            added: emails.length,
            alreadySuppressed: 0,
          });
        },
        { once: true }
      ),
      http.post(SUPPRESSIONS, () => HttpResponse.error(), { once: true }),
      http.post(SUPPRESSIONS, async ({ request }) => {
        // SAFETY: the page sends Suppressions as JSON with their addresses in `emails`.
        const { emails } = (await request.json()) as { emails: string[] };
        batches.push(emails);

        return HttpResponse.json({
          added: emails.length,
          alreadySuppressed: 0,
        });
      })
    );
    renderPage();

    await chooseFile(
      csvFile(
        Array.from({ length: 300 }, (_, index) => `reader-${index}@example.com`)
      )
    );
    await screen.findByRole("button", { name: "Suppress 300 addresses" });
    submitDialog("Suppress 300 addresses");

    await expect(
      screen.findByText(
        "The import stopped: Mailquilt couldn’t reach its server."
      )
    ).resolves.toBeTruthy();

    submitDialog("Suppress the other 50");

    await expect(
      screen.findByText("300 addresses suppressed")
    ).resolves.toBeTruthy();
    expect(batches.map((batch) => batch.length)).toStrictEqual([250, 50]);
    expect(batches[1]?.[0]).toBe("reader-250@example.com");
  });

  it("says no part was confirmed when an import stops at its first request", async () => {
    withSuppressions(() => [ADA]);
    server.use(http.post(SUPPRESSIONS, () => HttpResponse.error()));
    renderPage();

    await chooseFile(
      csvFile(["email", "ada@example.com", "grace@example.com"])
    );
    await screen.findByRole("button", { name: "Suppress 2 addresses" });
    submitDialog("Suppress 2 addresses");

    await expect(
      screen.findByText(
        "Mailquilt couldn’t confirm any part of it. Trying again is safe: an address that went through already is counted, not added twice."
      )
    ).resolves.toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Suppress 2 addresses" })
    ).toBeTruthy();
  });

  it("refuses a file that isn't a CSV before reading it", async () => {
    withSuppressions(() => [ADA]);
    renderPage();

    await chooseFile(
      new File(["x"], "budget-2026.xlsx", {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      })
    );

    await expect(screen.findByRole("alert")).resolves.toHaveProperty(
      "textContent",
      "budget-2026.xlsx isn’t a CSV file. Save it as CSV (comma-separated) from the program it came from, then choose the CSV file."
    );
  });

  it("removes a suppression added by hand after asking", async () => {
    let suppressions: readonly object[] = [ADA, BOUNCED];
    withSuppressions(() => suppressions);
    server.use(
      http.delete(`${SUPPRESSIONS}/:suppressionId`, () => {
        suppressions = [BOUNCED];

        return new HttpResponse(null, { status: 204 });
      })
    );
    renderPage();

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Remove suppression of ada@example.com",
      })
    );
    submitDialog("Remove suppression");

    await expect(
      screen.findByText("Suppression removed")
    ).resolves.toBeTruthy();
    await shownText("Campaigns no longer leave out ada@example.com.");
    expect(document.activeElement?.textContent).toBe(
      "Removed the suppression of ada@example.com."
    );
    fireEvent.blur(document.activeElement ?? document.body);
    expect(
      screen.queryByText("Removed the suppression of ada@example.com.")
    ).toBeNull();
    expect(screen.queryByRole("row", { name: /ada@/u })).toBeNull();
  });

  it("offers Try again when the suppressions don't load, and shows them once they do", async () => {
    let failing = true;
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(SUPPRESSIONS, () =>
        failing ? HttpResponse.error() : HttpResponse.json(page([ADA]))
      )
    );
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    failing = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await expect(
      screen.findByRole("row", { name: /ada@/u })
    ).resolves.toBeTruthy();
  });

  it("asks for more than 250 typed addresses to be split or imported, and suppresses none", async () => {
    let posted = false;
    withSuppressions(() => [ADA]);
    server.use(
      http.post(SUPPRESSIONS, () => {
        posted = true;

        return HttpResponse.json({ added: 1, alreadySuppressed: 0 });
      })
    );
    renderPage();

    fireEvent.click(
      await screen.findByRole("button", { name: "Suppress addresses" })
    );
    fireEvent.change(await screen.findByLabelText("Email addresses"), {
      target: {
        value: Array.from(
          { length: 251 },
          (_, index) => `reader-${index}@example.com`
        ).join("\n"),
      },
    });
    expect(
      screen.getByText(
        "251 addresses entered. Suppress up to 250 at a time, or import them from a CSV."
      )
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Suppress 251 addresses" })
    ).toBeNull();
    submitDialog("Suppress addresses");

    await expect(
      screen.findByText(
        "That’s 251 addresses. Suppress up to 250 at a time, or import them from a CSV."
      )
    ).resolves.toBeTruthy();
    expect(posted).toBeFalsy();
  });

  it("reads the addresses from the column the member chooses", async () => {
    let sent: unknown;
    withSuppressions(() => [ADA]);
    server.use(
      http.post(SUPPRESSIONS, async ({ request }) => {
        sent = await request.json();

        return HttpResponse.json({ added: 1, alreadySuppressed: 0 });
      })
    );
    renderPage();

    await chooseFile(
      csvFile(["Billing contact,Email", "billing@example.com,ada@example.com"])
    );
    fireEvent.click(
      await screen.findByRole("button", { name: /^Addresses from column /u })
    );

    const billing = await screen.findByRole("option", {
      name: "Billing contact",
    });

    fireEvent.pointerDown(billing, { pointerType: "mouse" });
    fireEvent.pointerUp(billing, { pointerType: "mouse" });
    fireEvent.click(billing);
    submitDialog("Suppress 1 address");

    await expect(
      screen.findByText("1 address suppressed")
    ).resolves.toBeTruthy();
    expect(sent).toStrictEqual({ emails: ["billing@example.com"] });
  });

  it("says the suppression couldn't be removed when the server can't be reached, and keeps it", async () => {
    withSuppressions(() => [ADA]);
    server.use(
      http.delete(`${SUPPRESSIONS}/:suppressionId`, () => HttpResponse.error())
    );
    renderPage();

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Remove suppression of ada@example.com",
      })
    );
    submitDialog("Remove suppression");

    await expect(screen.findByRole("alert")).resolves.toHaveProperty(
      "textContent",
      "Mailquilt couldn’t remove the suppression. Check your connection, then try again."
    );
    expect(
      screen.getByRole("row", { hidden: true, name: /ada@/u })
    ).toBeTruthy();
  });

  it("shows unsubscribed suppressions as non-removable", async () => {
    const unsubscribed = suppression("2m", "unsub@example.com", "unsubscribed");

    withSuppressions(() => [unsubscribed]);
    renderPage();

    const row = await screen.findByRole("row", { name: /unsub@/u });

    expect(within(row).getByText("Unsubscribed")).toBeTruthy();
    expect(within(row).getByText("Can’t be removed")).toBeTruthy();
    expect(within(row).queryByRole("button", { name: /Remove/u })).toBeNull();
  });

  it("filters suppressions by email search and reason via the URL-synced toolbar and preserves filters when paging", async () => {
    const requestedUrls: string[] = [];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(SUPPRESSIONS, ({ request }) => {
        const url = new URL(request.url);
        requestedUrls.push(url.search);

        const searchParam = url.searchParams.get("search");
        const reasonParam = url.searchParams.get("reason");
        const afterParam = url.searchParams.get("after");

        if (searchParam === "missing") {
          return HttpResponse.json(page([]));
        }

        if (reasonParam === "hard-bounce" && afterParam === null) {
          return HttpResponse.json({
            next: BOUNCED.id,
            previous: null,
            start: 0,
            suppressions: [BOUNCED],
            total: 2,
          });
        }

        if (reasonParam === "hard-bounce" && afterParam === BOUNCED.id) {
          return HttpResponse.json({
            next: null,
            previous: COMPLAINED.id,
            start: 1,
            suppressions: [COMPLAINED],
            total: 2,
          });
        }

        return HttpResponse.json(page([ADA, BOUNCED]));
      })
    );

    renderWithOrganizations(<PagingSuppressions />);

    await shownText("ada@example.com");

    const reasonSelect = screen.getByRole("combobox", { name: "Reason" });

    fireEvent.click(reasonSelect);

    const hardBounceOption = await screen.findByRole("option", {
      name: "Hard bounce",
    });

    // WARNING: Base UI's Select picks an option on pointer release, which happy-dom only sends when asked.
    fireEvent.pointerDown(hardBounceOption, { pointerType: "mouse" });
    fireEvent.pointerUp(hardBounceOption, { pointerType: "mouse" });
    fireEvent.click(hardBounceOption);

    await waitFor(() => {
      expect(requestedUrls.at(-1)).toBe("?reason=hard-bounce");
    });

    await shownText("gone@example.com");

    fireEvent.click(screen.getByRole("button", { name: "Next page" }));

    await waitFor(() => {
      expect(requestedUrls.at(-1)).toBe(
        `?after=${BOUNCED.id}&reason=hard-bounce`
      );
    });

    const searchInput = screen.getByLabelText("Search suppressions");

    fireEvent.change(searchInput, { target: { value: "missing" } });
    fireEvent.submit(searchInput.closest("form") ?? document.body);

    await waitFor(() => {
      expect(requestedUrls.at(-1)).toBe("?reason=hard-bounce&search=missing");
    });

    await expect(
      screen.findByText("No matching suppressions")
    ).resolves.toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));

    await shownText("ada@example.com");
  });

  it("decodes search and reason from the URL and drops invalid reasons", () => {
    expect(
      readSuppressionSearch({
        after: ADA.id,
        before: BOUNCED.id,
        reason: "soft-bounce",
        search: 123,
      })
    ).toStrictEqual({
      after: ADA.id,
      reason: "soft-bounce",
      search: "123",
    });

    expect(
      readSuppressionSearch({
        reason: "not-a-reason",
        search: "  ada@example.com  ",
      })
    ).toStrictEqual({
      search: "ada@example.com",
    });
  });

  it("mentions unsubscribed contacts when removing a suppression fails with SuppressionNotRemovable", async () => {
    withSuppressions(() => [ADA]);
    server.use(
      http.delete(`${SUPPRESSIONS}/:suppressionId`, () =>
        HttpResponse.json({ _tag: "SuppressionNotRemovable" }, { status: 409 })
      )
    );
    renderPage();

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Remove suppression of ada@example.com",
      })
    );
    submitDialog("Remove suppression");

    await expect(screen.findByRole("alert")).resolves.toHaveProperty(
      "textContent",
      "This suppression came from a bounce, spam complaint, unsubscribed contact, or erased contact and can’t be removed."
    );
  });

  it("exports filtered suppressions from the streaming CSV endpoint in a single request", async () => {
    const requestedListSearches: string[] = [];
    const requestedExportSearches: string[] = [];
    let capturedFilename: string | undefined;

    const streamedCsv =
      "email,reason,created_at\r\n" +
      "ada@example.com,manual,2026-11-21T09:00:00.000Z\r\n" +
      "'=cmd@example.com,manual,2026-11-21T09:00:00.000Z\r\n";

    const preventAndCaptureDownload = (event: MouseEvent) => {
      if (event.target instanceof HTMLAnchorElement && event.target.download) {
        capturedFilename = event.target.download;
        event.preventDefault();
      }
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(SUPPRESSIONS, ({ request }) => {
        requestedListSearches.push(new URL(request.url).search);

        return HttpResponse.json({
          next: ADA.id,
          previous: null,
          start: 0,
          suppressions: [ADA],
          total: 2,
        });
      }),
      http.get(`${SUPPRESSIONS}/export`, ({ request }) => {
        requestedExportSearches.push(new URL(request.url).search);

        return new HttpResponse(streamedCsv, {
          headers: {
            "content-disposition":
              'attachment; filename="suppressions-manual.csv"',
            "content-type": "text/csv; charset=utf-8",
          },
          status: 200,
        });
      })
    );

    document.addEventListener("click", preventAndCaptureDownload);

    const createObjectUrl = vi.spyOn(URL, "createObjectURL");
    const revokeObjectUrl = vi.spyOn(URL, "revokeObjectURL");

    try {
      renderWithOrganizations(
        <SuppressionsPage
          onSearch={() => {}}
          organization={organization}
          search={{ reason: "manual", search: "example.com" }}
        />
      );

      const exportButton = await screen.findByRole("button", {
        name: "Export CSV",
      });

      fireEvent.click(exportButton);

      await expect(
        screen.findByText("Exported 2 suppressed addresses")
      ).resolves.toBeTruthy();

      const firstArg = createObjectUrl.mock.calls[0]?.[0];
      const createdUrl: unknown = createObjectUrl.mock.results[0]?.value;
      const csvText = firstArg instanceof Blob ? await firstArg.text() : "";

      expect({
        csvText,
        filename: capturedFilename,
        requestedExportSearches,
        requestedListSearches,
        revoked: revokeObjectUrl.mock.calls,
      }).toStrictEqual({
        csvText: streamedCsv,
        filename: "suppressions-manual.csv",
        requestedExportSearches: ["?reason=manual&search=example.com"],
        requestedListSearches: ["?reason=manual&search=example.com"],
        revoked: [[createdUrl]],
      });
    } finally {
      document.removeEventListener("click", preventAndCaptureDownload);
      createObjectUrl.mockRestore();
      revokeObjectUrl.mockRestore();
    }
  });

  it("shows a problem toast without downloading when the streaming export fails", async () => {
    const createObjectUrl = vi.spyOn(URL, "createObjectURL");

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(SUPPRESSIONS, () =>
        HttpResponse.json({
          next: ADA.id,
          previous: null,
          start: 0,
          suppressions: [ADA],
          total: 2,
        })
      ),
      http.get(
        `${SUPPRESSIONS}/export`,
        () => new HttpResponse(null, { status: 500 })
      )
    );

    try {
      renderPage();

      fireEvent.click(
        await screen.findByRole("button", { name: "Export CSV" })
      );

      await expect(
        screen.findByText(
          "Mailquilt couldn’t export suppressions. Check your connection, then try again."
        )
      ).resolves.toBeTruthy();

      expect(createObjectUrl).not.toHaveBeenCalled();
    } finally {
      createObjectUrl.mockRestore();
    }
  });

  it("calls notifySignInRequired when streaming CSV export receives 401 SignInRequired", async () => {
    const authClient = await import("../../auth/auth-client.ts");
    const spy = vi.spyOn(authClient, "notifySignInRequired");

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/auth/get-session", () => HttpResponse.json(null)),
      http.get(SUPPRESSIONS, () => HttpResponse.json(page([ADA]))),
      http.get(`${SUPPRESSIONS}/export`, () =>
        HttpResponse.json({ _tag: "SignInRequired" }, { status: 401 })
      )
    );

    try {
      renderPage();

      fireEvent.click(
        await screen.findByRole("button", { name: "Export CSV" })
      );

      await waitFor(() => {
        expect(spy).toHaveBeenCalledOnce();
      });
    } finally {
      spy.mockRestore();
    }
  });

  it("includes retryAfterSeconds in the export RateLimited toast", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(SUPPRESSIONS, () => HttpResponse.json(page([ADA]))),
      http.get(`${SUPPRESSIONS}/export`, () =>
        HttpResponse.json(
          { _tag: "RateLimited", retryAfterSeconds: 42 },
          { status: 429 }
        )
      )
    );

    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Export CSV" }));

    await expect(
      screen.findByText("Too many requests. Wait 42 seconds and try again.")
    ).resolves.toBeTruthy();
  });

  it("renders GDPR-erased keyed-hash rows as non-removable with the explanatory footer note", async () => {
    const erasedUnsub = {
      createdAt: "2026-04-01T14:22:00.000Z",
      email: null,
      erased: true,
      id: "sup_01h455vb4pex5vsknk084sn02s",
      keyedHashPrefix: "hmac:9f2a4c…8b1e",
      reason: "unsubscribed",
    };

    withSuppressions(() => [erasedUnsub, ADA]);
    renderPage();

    const erasedRow = await screen.findByRole("row", {
      name: /hmac:9f2a4c…8b1e/u,
    });

    expect(erasedRow.textContent).toContain("Erased contact");
    expect(erasedRow.textContent).toContain("Keyed hash");
    expect(erasedRow.textContent).toContain("Can’t be removed");
    expect(within(erasedRow).queryByRole("button")).toBeNull();
    expect(
      screen.getByText(
        "Erased contacts store no plaintext email address. Future imports, API upserts, and sends match the organization’s keyed hash and block automatically."
      )
    ).toBeTruthy();
  });

  it("keeps an erased manual suppression row locked with no Remove button", async () => {
    const erasedManual = {
      createdAt: "2026-03-28T09:15:00.000Z",
      email: null,
      erased: true,
      id: "sup_01h455vb4pex5vsknk084sn02r",
      keyedHashPrefix: "hmac:3d71e0…c4a9",
      reason: "manual",
    };

    withSuppressions(() => [erasedManual]);
    renderPage();

    const erasedManualRow = await screen.findByRole("row", {
      name: /hmac:3d71e0…c4a9/u,
    });

    expect(erasedManualRow.textContent).toContain("Added by hand");
    expect(erasedManualRow.textContent).toContain("Can’t be removed");
    expect(within(erasedManualRow).queryByRole("button")).toBeNull();
  });

  it("hides the erased-contact footer note when all rows have plaintext emails", async () => {
    withSuppressions(() => [ADA, BOUNCED]);
    renderPage();

    await screen.findByRole("row", { name: /ada@/u });

    expect(
      screen.queryByText(/Erased contacts store no plaintext email address/u)
    ).toBeNull();
  });
});
