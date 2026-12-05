import { OrganizationIdSchema } from "@repo/domain";
import { render, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useOrganizationScopedSearch } from "./use-organization-scoped-search.ts";

const ORG_A = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const ORG_B = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02r");

interface SettingsSearch {
  readonly after?: string;
  readonly tab?: string;
}

const keepTabOnly = (search: SettingsSearch) =>
  (search.tab === undefined
    ? {}
    : { tab: search.tab }) satisfies SettingsSearch;

describe(useOrganizationScopedSearch, () => {
  it("synchronously holds back old Organization search params on switch while cleaning the URL", async () => {
    const seen: SettingsSearch[] = [];

    const navigate =
      vi.fn<(options: { replace: true; search: SettingsSearch }) => void>();

    const Probe = ({
      organizationId,
      search,
    }: {
      readonly organizationId: typeof ORG_A;
      readonly search: SettingsSearch;
    }) => {
      const scoped = useOrganizationScopedSearch({
        navigate,
        organizationId,
        sanitize: keepTabOnly,
        search,
      });

      seen.push(scoped);

      return <output data-testid="scoped">{JSON.stringify(scoped)}</output>;
    };

    const { rerender } = render(
      <Probe
        organizationId={ORG_A}
        search={{ after: "sec_1", tab: "security" }}
      />
    );

    expect(seen.at(-1)).toStrictEqual({ after: "sec_1", tab: "security" });
    expect(navigate).not.toHaveBeenCalled();

    rerender(
      <Probe
        organizationId={ORG_B}
        search={{ after: "sec_1", tab: "security" }}
      />
    );

    expect(seen.at(-1)).toStrictEqual({ tab: "security" });

    await waitFor(() => {
      expect(navigate).toHaveBeenCalledWith({
        replace: true,
        search: { tab: "security" },
      });
    });

    rerender(<Probe organizationId={ORG_B} search={{ tab: "security" }} />);
    expect(seen.at(-1)).toStrictEqual({ tab: "security" });

    rerender(
      <Probe
        organizationId={ORG_B}
        search={{ after: "sec_2", tab: "security" }}
      />
    );
    expect(seen.at(-1)).toStrictEqual({ after: "sec_2", tab: "security" });
  });
});
