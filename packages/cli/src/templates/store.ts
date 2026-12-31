import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import { LOCKFILE_NAME } from "../constants.ts";
import {
  canonicalizeJsonValue,
  isJsonArray,
  isJsonBoolean,
  isJsonNumber,
  isJsonObject,
  isJsonString,
  parseJsonText,
} from "../json.ts";
import type { JsonObject, JsonValue } from "../json.ts";
import type {
  TemplateFormat,
  TemplateRecord,
  TemplateVariable,
  TemplateVariableType,
} from "../types.ts";

/** One localized variant persisted alongside a local CLI template. */
export interface LocalTemplateLocaleVariant {
  readonly html: string | null;
  readonly locale: string;
  readonly markdown: string | null;
  readonly mjml: string | null;
  readonly preheader: string | null;
  readonly subject: string | null;
  readonly text: string | null;
}

interface RemoteTemplateLocaleVariant {
  readonly html?: string | null | undefined;
  readonly locale: string;
  readonly markdown?: string | null | undefined;
  readonly mjml?: string | null | undefined;
  readonly preheader?: string | null | undefined;
  readonly subject?: string | null | undefined;
  readonly text?: string | null | undefined;
}

type RemoteTemplateRecord = TemplateRecord & {
  readonly defaultLocale?: string | undefined;
  readonly localeVariants?: readonly RemoteTemplateLocaleVariant[] | undefined;
};

interface LocalTemplateMetadata {
  readonly defaultLocale?: string | undefined;
  readonly format: TemplateFormat;
  readonly hasUnpublishedChanges?: boolean;
  readonly id?: string | null;
  readonly localeVariants?: readonly LocalTemplateLocaleVariant[];
  readonly name: string;
  readonly publishedVersionId?: string | null;
  readonly publishedVersionNumber?: number | null;
  readonly requiredVariables?: readonly TemplateVariable[];
  readonly revision?: number | null;
  readonly subject?: string | null;
}

/** One local template loaded from disk. */
export interface LocalTemplate {
  readonly dirName: string;
  readonly dirPath: string;
  readonly document: JsonObject | null;
  readonly html: string | null;
  readonly markdown: string | null;
  readonly metadata: LocalTemplateMetadata;
  readonly mjml: string | null;
  readonly sha256: string;
  readonly text: string | null;
}

/** One tracked template entry inside `mailquilt-templates.lock.json`. */
export interface LockfileEntry {
  readonly dir: string;
  readonly publishedVersionNumber: number | null;
  readonly revision: number;
  readonly sha256: string;
}

/** Deterministic GitOps template lockfile written alongside template folders. */
export interface TemplatesLockfile {
  readonly organizationId: string | null;
  readonly templates: Readonly<Record<string, LockfileEntry>>;
  readonly version: 1;
}

const parseTemplateFormat = (value: JsonValue | undefined) => {
  if (
    value === "html" ||
    value === "markdown" ||
    value === "mjml" ||
    value === "visual"
  ) {
    return value satisfies TemplateFormat;
  }

  return null;
};

const parseVariableType = (value: JsonValue | undefined) => {
  if (
    value === "string" ||
    value === "number" ||
    value === "boolean" ||
    value === "array" ||
    value === "object"
  ) {
    return value satisfies TemplateVariableType;
  }

  return null;
};

const normalizeVariablesForHash = (
  variables: readonly TemplateVariable[] | undefined
) =>
  (variables ?? []).map((item) => ({
    description: item.description ?? null,
    key: item.key,
    required: item.required,
    type: item.type,
  }));

const DEFAULT_TEMPLATE_LOCALE = "en";

const normalizeDefaultLocale = (locale: string | null | undefined) => {
  if (locale === undefined || locale === null) {
    return DEFAULT_TEMPLATE_LOCALE;
  }

  const trimmed = locale.trim();

  return trimmed.length > 0 ? trimmed : DEFAULT_TEMPLATE_LOCALE;
};

const normalizeOptionalSubject = (subject: string | null | undefined) => {
  if (subject === undefined || subject === null) {
    return null;
  }

  return subject.trim().length > 0 ? subject : null;
};

const normalizeLocaleVariant = (
  format: TemplateFormat,
  variant: RemoteTemplateLocaleVariant
) =>
  ({
    html: variant.html ?? null,
    locale: variant.locale.trim(),
    markdown: format === "markdown" ? (variant.markdown ?? null) : null,
    mjml: format === "mjml" ? (variant.mjml ?? null) : null,
    preheader: normalizeOptionalSubject(variant.preheader),
    subject: normalizeOptionalSubject(variant.subject),
    text:
      variant.text !== undefined &&
      variant.text !== null &&
      variant.text.length > 0
        ? variant.text
        : null,
  }) satisfies LocalTemplateLocaleVariant;

const normalizeLocaleVariantsForStorage = (
  format: TemplateFormat,
  variants: readonly RemoteTemplateLocaleVariant[] | undefined
) =>
  (variants ?? [])
    .map((variant) => normalizeLocaleVariant(format, variant))
    .toSorted((left, right) => {
      if (left.locale < right.locale) {
        return -1;
      }

      if (left.locale > right.locale) {
        return 1;
      }

      return 0;
    });

const computeTemplateSha256 = (input: {
  readonly defaultLocale: string;
  readonly document: JsonObject | null;
  readonly format: TemplateFormat;
  readonly html: string | null;
  readonly localeVariants: readonly LocalTemplateLocaleVariant[];
  readonly markdown: string | null;
  readonly mjml: string | null;
  readonly name: string;
  readonly requiredVariables: readonly TemplateVariable[];
  readonly subject: string | null;
  readonly text: string | null;
}) => {
  const canonical = canonicalizeJsonValue({
    defaultLocale: normalizeDefaultLocale(input.defaultLocale),
    document: input.document,
    format: input.format,
    html: input.html,
    localeVariants: normalizeLocaleVariantsForStorage(
      input.format,
      input.localeVariants
    ),
    markdown: input.markdown,
    mjml: input.mjml,
    name: input.name.trim(),
    requiredVariables: normalizeVariablesForHash(input.requiredVariables),
    subject: normalizeOptionalSubject(input.subject),
    text: input.text ?? null,
  });

  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
};

const isAsciiAlnum = (ch: string) => {
  const code = ch.codePointAt(0) ?? 0;

  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122)
  );
};

const slugifyTemplateName = (name: string, fallbackId: string) => {
  const lower = name.trim().toLowerCase();
  let slug = "";
  let prevDash = false;

  for (const ch of lower) {
    if (isAsciiAlnum(ch)) {
      slug += ch;
      prevDash = false;
    } else if (slug.length > 0 && !prevDash) {
      slug += "-";
      prevDash = true;
    }
  }

  while (slug.endsWith("-")) {
    slug = slug.slice(0, -1);
  }

  if (slug.length === 0 || slug === "." || slug === "..") {
    return fallbackId;
  }

  return slug.slice(0, 64);
};

const OPEN_READ_NOFOLLOW = constants.O_RDONLY + (constants.O_NOFOLLOW ?? 0);

const OPEN_WRITE_EXCL_NOFOLLOW =
  constants.O_WRONLY +
  constants.O_CREAT +
  constants.O_EXCL +
  (constants.O_NOFOLLOW ?? 0);

const hasErrnoCode = (error: Error, code: string) =>
  "code" in error && error.code === code;

const cleanupTempFile = (tempPath: string) => {
  try {
    unlinkSync(tempPath);

    return true;
  } catch {
    return false;
  }
};

const lstatIfExists = (targetPath: string) => {
  try {
    return lstatSync(targetPath);
  } catch (error) {
    if (error instanceof Error && hasErrnoCode(error, "ENOENT")) {
      return null;
    }

    throw error;
  }
};

const assertNotSymlink = (targetPath: string) => {
  const stat = lstatIfExists(targetPath);

  if (stat !== null && stat.isSymbolicLink()) {
    throw new Error(`Refusing symbolic link: ${targetPath}`);
  }

  return stat;
};

const assertRealpathContained = (
  rootDir: string,
  targetPath: string,
  allowEqualRoot = false
) => {
  const realRoot = realpathSync(rootDir);
  const realTarget = realpathSync(targetPath);

  if (allowEqualRoot && realTarget === realRoot) {
    return realTarget;
  }

  const prefix = realRoot.endsWith(path.sep)
    ? realRoot
    : `${realRoot}${path.sep}`;

  if (!realTarget.startsWith(prefix)) {
    throw new Error(
      `Refusing path resolving outside templates directory: "${targetPath}".`
    );
  }

  return realTarget;
};

const readFileNoFollow = (rootDir: string, filePath: string) => {
  assertNotSymlink(rootDir);
  const stat = assertNotSymlink(filePath);

  if (stat === null) {
    throw new Error(`Missing expected file: ${filePath}`);
  }

  if (!stat.isFile()) {
    throw new Error(`Expected a regular file: ${filePath}`);
  }

  assertRealpathContained(rootDir, filePath);

  let fd: number;

  try {
    fd = openSync(filePath, OPEN_READ_NOFOLLOW);
  } catch (error) {
    if (error instanceof Error && hasErrnoCode(error, "ELOOP")) {
      throw new Error(`Refusing symbolic link: ${filePath}`, { cause: error });
    }

    throw error;
  }

  try {
    return readFileSync(fd, "utf-8");
  } finally {
    closeSync(fd);
  }
};

const writeFileAtomicNoFollow = (
  rootDir: string,
  filePath: string,
  content: string
) => {
  assertNotSymlink(rootDir);
  const parentDir = path.dirname(filePath);

  assertNotSymlink(parentDir);
  assertRealpathContained(rootDir, parentDir, true);

  const existing = assertNotSymlink(filePath);

  if (existing !== null) {
    if (existing.isDirectory()) {
      throw new Error(`Refusing to overwrite directory: ${filePath}`);
    }

    assertRealpathContained(rootDir, filePath);
  }

  const tempPath = path.join(
    parentDir,
    `.${path.basename(filePath)}.${randomUUID()}.tmp`
  );

  const fd = openSync(tempPath, OPEN_WRITE_EXCL_NOFOLLOW, 0o666);

  let closed = false;

  try {
    writeFileSync(fd, content, "utf-8");
    fsyncSync(fd);
    closeSync(fd);
    closed = true;
    renameSync(tempPath, filePath);
  } catch (error) {
    if (!closed) {
      closeSync(fd);
    }

    cleanupTempFile(tempPath);

    throw error;
  }
};

const removeFileNoFollow = (rootDir: string, filePath: string) => {
  assertNotSymlink(rootDir);
  const stat = assertNotSymlink(filePath);

  if (stat === null) {
    return;
  }

  assertRealpathContained(rootDir, filePath);
  unlinkSync(filePath);
};

const isSafeSingleDirName = (dir: string) =>
  dir.length > 0 &&
  !dir.includes("/") &&
  !dir.includes("\\") &&
  dir !== "." &&
  dir !== "..";

const assertContainedPath = (rootDir: string, childName: string) => {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedChild = path.resolve(resolvedRoot, childName);

  const prefix = resolvedRoot.endsWith(path.sep)
    ? resolvedRoot
    : `${resolvedRoot}${path.sep}`;

  if (!resolvedChild.startsWith(prefix)) {
    throw new Error(
      `Refusing path outside templates directory: "${childName}".`
    );
  }

  return resolvedChild;
};

/** Reads `mailquilt-templates.lock.json` if present in `rootDir`. */
export const readLockfile = (rootDir: string) => {
  const rootStat = assertNotSymlink(rootDir);

  if (rootStat === null) {
    return {
      lockfile: {
        organizationId: null,
        templates: {},
        version: 1,
      } satisfies TemplatesLockfile,
      ok: true as const,
    };
  }

  const lockPath = path.join(rootDir, LOCKFILE_NAME);
  const lockStat = assertNotSymlink(lockPath);

  if (lockStat === null) {
    return {
      lockfile: {
        organizationId: null,
        templates: {},
        version: 1,
      } satisfies TemplatesLockfile,
      ok: true as const,
    };
  }

  const parsed = parseJsonText(readFileNoFollow(rootDir, lockPath));

  if (!parsed.ok) {
    return {
      error: `Could not parse ${lockPath}: ${parsed.error}`,
      ok: false as const,
    };
  }

  if (
    !isJsonObject(parsed.value) ||
    parsed.value.version !== 1 ||
    !isJsonObject(parsed.value.templates)
  ) {
    return {
      error: `Invalid lockfile format in ${lockPath}.`,
      ok: false as const,
    };
  }

  const entries: [string, LockfileEntry][] = [];

  for (const [templateId, entry] of Object.entries(parsed.value.templates)) {
    if (
      isJsonObject(entry) &&
      isJsonString(entry.dir) &&
      isJsonNumber(entry.revision) &&
      isJsonString(entry.sha256)
    ) {
      entries.push([
        templateId,
        {
          dir: entry.dir,
          publishedVersionNumber: isJsonNumber(entry.publishedVersionNumber)
            ? entry.publishedVersionNumber
            : null,
          revision: entry.revision,
          sha256: entry.sha256,
        },
      ]);
    }
  }

  return {
    lockfile: {
      organizationId: isJsonString(parsed.value.organizationId)
        ? parsed.value.organizationId
        : null,
      templates: Object.fromEntries(entries),
      version: 1,
    } satisfies TemplatesLockfile,
    ok: true as const,
  };
};

/** Writes `mailquilt-templates.lock.json` with deterministic sorted template IDs. */
export const writeLockfile = (rootDir: string, lockfile: TemplatesLockfile) => {
  assertNotSymlink(rootDir);
  mkdirSync(rootDir, { recursive: true });
  assertNotSymlink(rootDir);
  const sortedEntries: [string, LockfileEntry][] = [];

  for (const key of Object.keys(lockfile.templates).toSorted()) {
    const entry = lockfile.templates[key];

    if (entry !== undefined) {
      sortedEntries.push([key, entry]);
    }
  }

  const serialized = {
    organizationId: lockfile.organizationId,
    templates: Object.fromEntries(sortedEntries),
    version: 1 as const,
  };

  writeFileAtomicNoFollow(
    rootDir,
    path.join(rootDir, LOCKFILE_NAME),
    `${JSON.stringify(serialized, null, 2)}\n`
  );
};

/** Writes a remote Template record into `<rootDir>/<dirName>/` with clean Git-diffable files. */
export const writeTemplateToDir = (
  rootDir: string,
  dirName: string,
  template: RemoteTemplateRecord
) => {
  assertNotSymlink(rootDir);
  mkdirSync(rootDir, { recursive: true });
  assertNotSymlink(rootDir);
  const targetDir = assertContainedPath(rootDir, dirName);

  assertNotSymlink(targetDir);
  mkdirSync(targetDir, { recursive: true });
  assertNotSymlink(targetDir);
  assertRealpathContained(rootDir, targetDir);

  const normalizedSubject = normalizeOptionalSubject(template.subject);

  const normalizedDefaultLocale = normalizeDefaultLocale(
    template.defaultLocale
  );

  const normalizedLocaleVariants = normalizeLocaleVariantsForStorage(
    template.format,
    template.localeVariants
  );

  const metadata: LocalTemplateMetadata = {
    defaultLocale: normalizedDefaultLocale,
    format: template.format,
    hasUnpublishedChanges: template.hasUnpublishedChanges,
    id: template.id,
    localeVariants: normalizedLocaleVariants,
    name: template.name,
    publishedVersionId: template.publishedVersionId,
    publishedVersionNumber: template.publishedVersionNumber,
    requiredVariables: normalizeVariablesForHash(template.requiredVariables),
    revision: template.revision,
    subject: normalizedSubject,
  };

  writeFileAtomicNoFollow(
    rootDir,
    path.join(targetDir, "template.json"),
    `${JSON.stringify(metadata, null, 2)}\n`
  );
  writeFileAtomicNoFollow(
    rootDir,
    path.join(targetDir, "body.html"),
    template.html
  );

  const mjmlPath = path.join(targetDir, "body.mjml");

  if (template.format === "mjml" && template.mjml !== null) {
    writeFileAtomicNoFollow(rootDir, mjmlPath, template.mjml);
  } else {
    removeFileNoFollow(rootDir, mjmlPath);
  }

  const markdownPath = path.join(targetDir, "body.md");

  const writtenMarkdown =
    template.format === "markdown" ? (template.markdown ?? null) : null;

  if (writtenMarkdown === null) {
    removeFileNoFollow(rootDir, markdownPath);
  } else {
    writeFileAtomicNoFollow(rootDir, markdownPath, writtenMarkdown);
  }

  const documentPath = path.join(targetDir, "document.json");

  if (template.format === "visual" && template.document !== null) {
    writeFileAtomicNoFollow(
      rootDir,
      documentPath,
      `${JSON.stringify(template.document, null, 2)}\n`
    );
  } else {
    removeFileNoFollow(rootDir, documentPath);
  }

  const textPath = path.join(targetDir, "body.txt");
  const writtenText = template.text.length > 0 ? template.text : null;

  if (writtenText === null) {
    removeFileNoFollow(rootDir, textPath);
  } else {
    writeFileAtomicNoFollow(rootDir, textPath, writtenText);
  }

  const sha256 = computeTemplateSha256({
    defaultLocale: normalizedDefaultLocale,
    document: template.format === "visual" ? template.document : null,
    format: template.format,
    html: template.html,
    localeVariants: normalizedLocaleVariants,
    markdown: writtenMarkdown,
    mjml: template.format === "mjml" ? template.mjml : null,
    name: template.name,
    requiredVariables: template.requiredVariables,
    subject: normalizedSubject,
    text: writtenText,
  });

  return { dirName, dirPath: targetDir, sha256 };
};

/** Allocates deterministic, collision-free directory names for pulled templates. */
export const assignTemplateDirNames = (
  templates: readonly TemplateRecord[],
  existingLockfile: TemplatesLockfile,
  options?: { readonly preserveExistingEntries?: boolean }
) => {
  const assigned = new Map<string, string>();
  const usedNames = new Set<string>();
  const incomingIds = new Set(templates.map((template) => template.id));

  if (options?.preserveExistingEntries === true) {
    for (const [templateId, entry] of Object.entries(
      existingLockfile.templates
    )) {
      if (!incomingIds.has(templateId) && isSafeSingleDirName(entry.dir)) {
        usedNames.add(entry.dir);
      }
    }
  }

  for (const template of templates) {
    const existing = existingLockfile.templates[template.id];

    if (
      existing !== undefined &&
      isSafeSingleDirName(existing.dir) &&
      !usedNames.has(existing.dir)
    ) {
      assigned.set(template.id, existing.dir);
      usedNames.add(existing.dir);
    }
  }

  for (const template of templates) {
    if (assigned.has(template.id)) {
      continue;
    }

    const base = slugifyTemplateName(template.name, template.id);
    let candidate = base;

    if (usedNames.has(candidate)) {
      candidate = `${base}-${template.id.slice(-8)}`;
    }

    if (usedNames.has(candidate)) {
      candidate = template.id;
    }

    assigned.set(template.id, candidate);
    usedNames.add(candidate);
  }

  return assigned;
};

const parseRequiredVariables = (
  raw: JsonValue | undefined,
  filePath: string
) => {
  if (raw === undefined) {
    const empty: readonly TemplateVariable[] = [];

    return { ok: true as const, variables: empty };
  }

  if (!isJsonArray(raw)) {
    return {
      error: `${filePath}: "requiredVariables" must be an array.`,
      ok: false as const,
    };
  }

  const variables: TemplateVariable[] = [];

  for (const entry of raw) {
    if (!isJsonObject(entry) || !isJsonString(entry.key)) {
      return {
        error: `${filePath}: each requiredVariables entry must have a string "key".`,
        ok: false as const,
      };
    }

    const parsedType =
      entry.type === undefined ? "string" : parseVariableType(entry.type);

    if (parsedType === null) {
      return {
        error: `${filePath}: invalid variable type "${String(entry.type)}" for "${entry.key}".`,
        ok: false as const,
      };
    }

    const description =
      isJsonString(entry.description) && entry.description.trim().length > 0
        ? entry.description.trim()
        : null;

    variables.push({
      description,
      key: entry.key.trim(),
      required: isJsonBoolean(entry.required) ? entry.required : true,
      type: parsedType,
    });
  }

  return { ok: true as const, variables };
};

const parseOptionalNullableString = (
  value: JsonValue | undefined,
  fieldName: string,
  locale: string,
  filePath: string
) => {
  if (value === undefined || value === null) {
    return { ok: true as const, value: null };
  }

  if (!isJsonString(value)) {
    return {
      error: `${filePath}: locale variant "${locale}" field "${fieldName}" must be a string or null.`,
      ok: false as const,
    };
  }

  return { ok: true as const, value };
};

const parseOneLocaleVariant = (
  entry: JsonValue,
  format: TemplateFormat,
  filePath: string
) => {
  if (!isJsonObject(entry) || !isJsonString(entry.locale)) {
    return {
      error: `${filePath}: each localeVariants entry must have a string "locale".`,
      ok: false as const,
    };
  }

  const locale = entry.locale.trim();

  if (locale.length === 0) {
    return {
      error: `${filePath}: each localeVariants entry must have a non-empty "locale".`,
      ok: false as const,
    };
  }

  const html = parseOptionalNullableString(
    entry.html,
    "html",
    locale,
    filePath
  );

  if (!html.ok) {
    return html;
  }

  const markdown = parseOptionalNullableString(
    entry.markdown,
    "markdown",
    locale,
    filePath
  );

  if (!markdown.ok) {
    return markdown;
  }

  const mjml = parseOptionalNullableString(
    entry.mjml,
    "mjml",
    locale,
    filePath
  );

  if (!mjml.ok) {
    return mjml;
  }

  const preheader = parseOptionalNullableString(
    entry.preheader,
    "preheader",
    locale,
    filePath
  );

  if (!preheader.ok) {
    return preheader;
  }

  const subject = parseOptionalNullableString(
    entry.subject,
    "subject",
    locale,
    filePath
  );

  if (!subject.ok) {
    return subject;
  }

  const text = parseOptionalNullableString(
    entry.text,
    "text",
    locale,
    filePath
  );

  if (!text.ok) {
    return text;
  }

  if (format !== "markdown" && html.value === null) {
    return {
      error: `${filePath}: locale variant "${locale}" requires string "html".`,
      ok: false as const,
    };
  }

  if (format === "markdown" && markdown.value === null) {
    return {
      error: `${filePath}: locale variant "${locale}" requires string "markdown".`,
      ok: false as const,
    };
  }

  if (format === "mjml" && mjml.value === null) {
    return {
      error: `${filePath}: locale variant "${locale}" requires string "mjml".`,
      ok: false as const,
    };
  }

  return {
    ok: true as const,
    variant: normalizeLocaleVariant(format, {
      html: html.value,
      locale,
      markdown: markdown.value,
      mjml: mjml.value,
      preheader: preheader.value,
      subject: subject.value,
      text: text.value,
    }),
  };
};

const parseLocaleVariants = (
  raw: JsonValue | undefined,
  format: TemplateFormat,
  filePath: string
) => {
  if (raw === undefined) {
    const empty: readonly LocalTemplateLocaleVariant[] = [];

    return { ok: true as const, variants: empty };
  }

  if (!isJsonArray(raw)) {
    return {
      error: `${filePath}: "localeVariants" must be an array.`,
      ok: false as const,
    };
  }

  const seenLocales = new Set<string>();
  const variants: LocalTemplateLocaleVariant[] = [];

  for (const entry of raw) {
    const parsed = parseOneLocaleVariant(entry, format, filePath);

    if (!parsed.ok) {
      return parsed;
    }

    if (seenLocales.has(parsed.variant.locale)) {
      return {
        error: `${filePath}: duplicate locale "${parsed.variant.locale}" in "localeVariants".`,
        ok: false as const,
      };
    }

    seenLocales.add(parsed.variant.locale);
    variants.push(parsed.variant);
  }

  return {
    ok: true as const,
    variants: normalizeLocaleVariantsForStorage(format, variants),
  };
};

const parseDefaultLocaleField = (
  raw: JsonValue | undefined,
  metaPath: string
) => {
  if (raw === undefined) {
    return { defaultLocale: undefined, ok: true as const };
  }

  if (!isJsonString(raw) || raw.trim().length === 0) {
    return {
      error: `${metaPath}: "defaultLocale" must be a non-empty string.`,
      ok: false as const,
    };
  }

  return { defaultLocale: raw.trim(), ok: true as const };
};

const parseLocalMetadata = (rawMeta: JsonObject, metaPath: string) => {
  const name = isJsonString(rawMeta.name) ? rawMeta.name.trim() : "";

  if (name.length === 0) {
    return {
      error: `${metaPath}: "name" must be a non-empty string.`,
      ok: false as const,
    };
  }

  const format = parseTemplateFormat(rawMeta.format);

  if (format === null) {
    return {
      error: `${metaPath}: "format" must be one of "html", "markdown", "mjml", or "visual".`,
      ok: false as const,
    };
  }

  const parsedDefaultLocale = parseDefaultLocaleField(
    rawMeta.defaultLocale,
    metaPath
  );

  if (!parsedDefaultLocale.ok) {
    return parsedDefaultLocale;
  }

  const { defaultLocale } = parsedDefaultLocale;

  const parsedLocaleVariants = parseLocaleVariants(
    rawMeta.localeVariants,
    format,
    metaPath
  );

  if (!parsedLocaleVariants.ok) {
    return parsedLocaleVariants;
  }

  const effectiveDefaultLocale = defaultLocale ?? DEFAULT_TEMPLATE_LOCALE;

  if (
    parsedLocaleVariants.variants.some(
      (variant) => variant.locale === effectiveDefaultLocale
    )
  ) {
    return {
      error: `${metaPath}: "localeVariants" must not duplicate defaultLocale "${effectiveDefaultLocale}".`,
      ok: false as const,
    };
  }

  const parsedVars = parseRequiredVariables(
    rawMeta.requiredVariables,
    metaPath
  );

  if (!parsedVars.ok) {
    return parsedVars;
  }

  const id =
    isJsonString(rawMeta.id) && rawMeta.id.trim().length > 0
      ? rawMeta.id.trim()
      : null;

  const revision =
    isJsonNumber(rawMeta.revision) &&
    Number.isInteger(rawMeta.revision) &&
    rawMeta.revision >= 1
      ? rawMeta.revision
      : null;

  const publishedVersionNumber =
    isJsonNumber(rawMeta.publishedVersionNumber) &&
    Number.isInteger(rawMeta.publishedVersionNumber)
      ? rawMeta.publishedVersionNumber
      : null;

  return {
    metadata: {
      defaultLocale,
      format,
      hasUnpublishedChanges: isJsonBoolean(rawMeta.hasUnpublishedChanges)
        ? rawMeta.hasUnpublishedChanges
        : false,
      id,
      localeVariants: parsedLocaleVariants.variants,
      name,
      publishedVersionId: isJsonString(rawMeta.publishedVersionId)
        ? rawMeta.publishedVersionId
        : null,
      publishedVersionNumber,
      requiredVariables: parsedVars.variables,
      revision,
      subject: isJsonString(rawMeta.subject)
        ? normalizeOptionalSubject(rawMeta.subject)
        : null,
    } satisfies LocalTemplateMetadata,
    ok: true as const,
  };
};

const readBodyFiles = (
  rootDir: string,
  dirPath: string,
  format: TemplateFormat
) => {
  const htmlPath = path.join(dirPath, "body.html");
  const htmlStat = assertNotSymlink(htmlPath);
  let html: string | null;

  if (htmlStat === null) {
    if (format !== "markdown") {
      return {
        error: `${dirPath}: missing required body.html file.`,
        ok: false as const,
      };
    }

    html = null;
  } else {
    html = readFileNoFollow(rootDir, htmlPath);
  }

  const mjmlPath = path.join(dirPath, "body.mjml");
  const mjmlStat = assertNotSymlink(mjmlPath);
  let mjml: string | null = null;

  if (format === "mjml") {
    if (mjmlStat === null) {
      return {
        error: `${dirPath}: MJML template requires body.mjml.`,
        ok: false as const,
      };
    }

    mjml = readFileNoFollow(rootDir, mjmlPath);
  }

  const markdownPath = path.join(dirPath, "body.md");
  const markdownStat = assertNotSymlink(markdownPath);
  let markdown: string | null = null;

  if (format === "markdown") {
    if (markdownStat === null) {
      return {
        error: `${dirPath}: Markdown template requires body.md.`,
        ok: false as const,
      };
    }

    markdown = readFileNoFollow(rootDir, markdownPath);
  }

  const docPath = path.join(dirPath, "document.json");
  const docStat = assertNotSymlink(docPath);
  let document: JsonObject | null = null;

  if (format === "visual") {
    if (docStat === null) {
      return {
        error: `${dirPath}: visual template requires document.json.`,
        ok: false as const,
      };
    }

    const parsedDoc = parseJsonText(readFileNoFollow(rootDir, docPath));

    if (!parsedDoc.ok) {
      return {
        error: `Invalid JSON in ${docPath}: ${parsedDoc.error}`,
        ok: false as const,
      };
    }

    if (!isJsonObject(parsedDoc.value)) {
      return {
        error: `${docPath}: visual document must be a JSON object.`,
        ok: false as const,
      };
    }

    document = parsedDoc.value;
  }

  const textPath = path.join(dirPath, "body.txt");
  const textStat = assertNotSymlink(textPath);
  const text = textStat === null ? null : readFileNoFollow(rootDir, textPath);

  return { document, html, markdown, mjml, ok: true as const, text };
};

const readOneLocalTemplate = (rootDir: string, dirName: string) => {
  const dirPath = assertContainedPath(rootDir, dirName);

  assertNotSymlink(dirPath);
  assertRealpathContained(rootDir, dirPath);

  const metaPath = path.join(dirPath, "template.json");
  const metaStat = assertNotSymlink(metaPath);

  if (metaStat === null) {
    return { ok: true as const, template: null };
  }

  const parsedMeta = parseJsonText(readFileNoFollow(rootDir, metaPath));

  if (!parsedMeta.ok) {
    return {
      error: `Invalid JSON in ${metaPath}: ${parsedMeta.error}`,
      ok: false as const,
    };
  }

  if (!isJsonObject(parsedMeta.value)) {
    return {
      error: `${metaPath} must contain a JSON object.`,
      ok: false as const,
    };
  }

  const metaResult = parseLocalMetadata(parsedMeta.value, metaPath);

  if (!metaResult.ok) {
    return metaResult;
  }

  const bodies = readBodyFiles(rootDir, dirPath, metaResult.metadata.format);

  if (!bodies.ok) {
    return bodies;
  }

  const sha256 = computeTemplateSha256({
    defaultLocale: normalizeDefaultLocale(metaResult.metadata.defaultLocale),
    document: bodies.document,
    format: metaResult.metadata.format,
    html: bodies.html,
    localeVariants: metaResult.metadata.localeVariants ?? [],
    markdown: bodies.markdown,
    mjml: bodies.mjml,
    name: metaResult.metadata.name,
    requiredVariables: metaResult.metadata.requiredVariables ?? [],
    subject: metaResult.metadata.subject ?? null,
    text: bodies.text,
  });

  return {
    ok: true as const,
    template: {
      dirName,
      dirPath,
      document: bodies.document,
      html: bodies.html,
      markdown: bodies.markdown,
      metadata: metaResult.metadata,
      mjml: bodies.mjml,
      sha256,
      text: bodies.text,
    } satisfies LocalTemplate,
  };
};

/** Loads and validates every template folder inside `rootDir` in deterministic sorted order. */
export const loadLocalTemplates = (rootDir: string) => {
  const rootStat = assertNotSymlink(rootDir);

  if (rootStat === null) {
    return {
      error: `Templates directory does not exist: ${rootDir}`,
      ok: false as const,
    };
  }

  if (!rootStat.isDirectory()) {
    return {
      error: `Templates path is not a directory: ${rootDir}`,
      ok: false as const,
    };
  }

  const entries = readdirSync(rootDir, { withFileTypes: true }).toSorted(
    (left, right) => left.name.localeCompare(right.name)
  );

  const dirNames: string[] = [];

  for (const entry of entries) {
    const entryPath = path.join(rootDir, entry.name);

    assertNotSymlink(entryPath);

    if (entry.isDirectory()) {
      dirNames.push(entry.name);
    }
  }

  const templates: LocalTemplate[] = [];

  for (const dirName of dirNames) {
    const loaded = readOneLocalTemplate(rootDir, dirName);

    if (!loaded.ok) {
      return loaded;
    }

    if (loaded.template !== null) {
      templates.push(loaded.template);
    }
  }

  return { ok: true as const, templates };
};
