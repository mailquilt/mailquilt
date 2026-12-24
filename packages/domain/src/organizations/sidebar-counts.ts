import { Schema } from "effect";

import { Count } from "../shared/count.ts";

/**
 * Resource counts shown in the Organization navigation sidebar. Collections
 * that grow with an audience (`campaigns`, `contacts`, `suppressions`,
 * `templates`) are capped at `PAGE_TOTAL_CAP` (10,000) and report overflow via
 * their corresponding `*Capped` flag.
 */
export class SidebarCounts extends Schema.Class<SidebarCounts>("SidebarCounts")(
  {
    automations: Count,
    campaigns: Count,
    campaignsCapped: Schema.Boolean,
    contactFields: Count,
    contacts: Count,
    contactsCapped: Schema.Boolean,
    domains: Count,
    lists: Count,
    providers: Count,
    segments: Count,
    suppressions: Count,
    suppressionsCapped: Schema.Boolean,
    tags: Count,
    templates: Count,
    templatesCapped: Schema.Boolean,
  }
) {}
