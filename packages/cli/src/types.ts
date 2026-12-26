import type { JsonObject } from "./json.ts";

/** Supported Mailquilt template authoring formats. */
export type TemplateFormat = "html" | "markdown" | "mjml" | "visual";

/** Supported declared variable types on a Template. */
export type TemplateVariableType =
  | "array"
  | "boolean"
  | "number"
  | "object"
  | "string";

/** One declared variable rule stored on a Template. */
export interface TemplateVariable {
  readonly description: string | null;
  readonly key: string;
  readonly required: boolean;
  readonly type: TemplateVariableType;
}

/** Compact Template summary returned by `GET /api/organizations/:orgId/templates`. */
export interface TemplateSummary {
  readonly createdAt: string;
  readonly format: TemplateFormat;
  readonly hasUnpublishedChanges: boolean;
  readonly id: string;
  readonly name: string;
  readonly publishedVersionId: string | null;
  readonly publishedVersionNumber: number | null;
  readonly revision: number;
  readonly subject: string | null;
  readonly updatedAt: string;
}

/** Full Template draft returned by `GET/POST/PUT /api/organizations/:orgId/templates/:id`. */
export interface TemplateRecord extends TemplateSummary {
  readonly document: JsonObject | null;
  readonly html: string;
  readonly markdown?: string | null;
  readonly mjml: string | null;
  readonly requiredVariables: readonly TemplateVariable[];
  readonly text: string;
}

/** Cursor-paginated page of Template summaries. */
export interface TemplatePage {
  readonly next: string | null;
  readonly previous: string | null;
  readonly start: number;
  readonly templates: readonly TemplateSummary[];
  readonly total: number;
  readonly totalCapped?: boolean;
}

/** Organization List summary returned by `GET /api/organizations/:orgId/lists`. */
export interface ListSummary {
  readonly createdAt: string;
  readonly doubleOptIn: boolean;
  readonly id: string;
  readonly name: string;
}

/** Health response returned by `GET /health`. */
export interface HealthResponse {
  readonly database: string;
}

/** Injectable runtime IO dependencies for running the CLI cleanly in tests. */
export interface CliIo {
  readonly cwd: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly fetchImpl: typeof fetch;
  readonly homeDir: string;
  readonly stderr: (text: string) => void;
  readonly stdout: (text: string) => void;
}

/** Global flags accepted across Mailquilt CLI commands. */
export interface GlobalFlags {
  readonly apiKey: string | undefined;
  readonly configPath: string | undefined;
  readonly help: boolean;
  readonly json: boolean;
  readonly org: string | undefined;
  readonly url: string | undefined;
  readonly version: boolean;
}

/** Parsed command-line arguments separated into positionals and flags. */
export interface ParsedArgs {
  readonly flags: ReadonlyMap<string, string | boolean>;
  readonly positionals: readonly string[];
}

/** Flag definition accepted by a command parser. */
export interface FlagSpec {
  readonly alias?: string;
  readonly type: "boolean" | "string";
}
