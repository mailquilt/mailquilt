import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { isBooleanValue, isNumberValue, isStringValue } from "../src/json.ts";
import type { JsonValue } from "../src/json.ts";

/** Minimal OpenAPI 3.1 Schema Object subset emitted by Mailquilt's contract. */
interface OpenApiSchema {
  readonly $ref?: string;
  readonly additionalProperties?: boolean | OpenApiSchema;
  readonly allOf?: readonly OpenApiSchema[];
  readonly anyOf?: readonly OpenApiSchema[];
  readonly const?: JsonValue;
  readonly description?: string;
  readonly enum?: readonly JsonValue[];
  readonly format?: string;
  readonly items?: boolean | OpenApiSchema;
  readonly not?: OpenApiSchema;
  readonly nullable?: boolean;
  readonly oneOf?: readonly OpenApiSchema[];
  readonly prefixItems?: readonly OpenApiSchema[];
  readonly properties?: Readonly<Record<string, OpenApiSchema>>;
  readonly required?: readonly string[];
  readonly type?: string | readonly string[];
}

/** Minimal OpenAPI 3.1 Parameter Object subset. */
interface OpenApiParameter {
  readonly description?: string;
  readonly in: "cookie" | "header" | "path" | "query";
  readonly name: string;
  readonly required?: boolean;
  readonly schema?: OpenApiSchema;
}

interface OpenApiMediaType {
  readonly schema?: OpenApiSchema;
}

interface OpenApiRequestBody {
  readonly content?: Readonly<Record<string, OpenApiMediaType>>;
  readonly description?: string;
  readonly required?: boolean;
}

interface OpenApiResponse {
  readonly content?: Readonly<Record<string, OpenApiMediaType>>;
  readonly description?: string;
}

/** Minimal OpenAPI 3.1 Operation Object subset. */
interface OpenApiOperation {
  readonly description?: string;
  readonly operationId?: string;
  readonly parameters?: readonly OpenApiParameter[];
  readonly requestBody?: OpenApiRequestBody;
  readonly responses?: Readonly<Record<string, OpenApiResponse>>;
  readonly security?: readonly Readonly<Record<string, readonly string[]>>[];
  readonly summary?: string;
  readonly tags?: readonly string[];
}

interface OpenApiPathItem {
  readonly delete?: OpenApiOperation;
  readonly get?: OpenApiOperation;
  readonly head?: OpenApiOperation;
  readonly options?: OpenApiOperation;
  readonly parameters?: readonly OpenApiParameter[];
  readonly patch?: OpenApiOperation;
  readonly post?: OpenApiOperation;
  readonly put?: OpenApiOperation;
}

/** Minimal OpenAPI 3.1 Document subset consumed by the SDK generator. */
export interface OpenApiDocument {
  readonly components?: {
    readonly schemas?: Readonly<Record<string, OpenApiSchema>>;
  };
  readonly info?: {
    readonly title?: string;
    readonly version?: string;
  };
  readonly openapi?: string;
  readonly paths?: Readonly<Record<string, OpenApiPathItem>>;
  readonly security?: readonly Readonly<Record<string, readonly string[]>>[];
  readonly tags?: readonly {
    readonly description?: string;
    readonly name: string;
  }[];
}

const HTTP_METHODS = [
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "head",
  "options",
] as const;

type HttpMethod = (typeof HTTP_METHODS)[number];

const RESERVED_PARAM_KEYS = new Set([
  "body",
  "contentType",
  "headers",
  "query",
]);

const VALID_IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/u;

const compareAscii = (a: string, b: string) => {
  if (a < b) {
    return -1;
  }

  if (a > b) {
    return 1;
  }

  return 0;
};

const formatPropertyKey = (key: string) =>
  VALID_IDENTIFIER.test(key) ? key : JSON.stringify(key);

const sanitizeJsDoc = (text: string) =>
  text.replaceAll("*/", "*\\/").replaceAll(/\r\n?/gu, "\n").trim();

const formatJsDoc = (
  description: string | undefined,
  options?: { readonly indent?: string; readonly publicTag?: boolean }
) => {
  const indent = options?.indent ?? "";
  const publicTag = options?.publicTag ?? false;

  const cleaned =
    description === undefined ? "" : sanitizeJsDoc(description).trim();

  if (cleaned === "" && !publicTag) {
    return "";
  }

  if (cleaned === "" && publicTag) {
    return `${indent}/** @public */\n`;
  }

  const lines = cleaned.split("\n");

  if (lines.length === 1 && !publicTag) {
    return `${indent}/** ${lines[0]} */\n`;
  }

  const out: string[] = [`${indent}/**`];

  for (const line of lines) {
    out.push(line === "" ? `${indent} *` : `${indent} * ${line}`);
  }

  if (publicTag) {
    out.push(`${indent} * @public`);
  }

  out.push(`${indent} */`);

  return `${out.join("\n")}\n`;
};

const toCamelCase = (raw: string) => {
  const parts = raw
    .split(/[^A-Za-z0-9]+/u)
    .filter((segment) => segment.length > 0);

  if (parts.length === 0) {
    return "call";
  }

  const [first, ...rest] = parts;
  const head = (first ?? "").replace(/^[A-Z]/u, (ch) => ch.toLowerCase());

  const tail = rest.map((segment) =>
    segment.replace(/^[a-z]/u, (ch) => ch.toUpperCase())
  );

  return `${head}${tail.join("")}`;
};

const resolveRefName = (ref: string) => {
  const prefix = "#/components/schemas/";

  if (!ref.startsWith(prefix)) {
    throw new Error(`Unsupported OpenAPI $ref: ${ref}`);
  }

  const name = ref.slice(prefix.length);

  if (!VALID_IDENTIFIER.test(name)) {
    throw new Error(
      `Schema name "${name}" is not a valid TypeScript identifier.`
    );
  }

  return name;
};

const renderLiteral = (value: JsonValue) => {
  if (
    isStringValue(value) ||
    isNumberValue(value) ||
    isBooleanValue(value) ||
    value === null
  ) {
    return JSON.stringify(value);
  }

  return "unknown";
};

const renderObjectType: (schema: OpenApiSchema, depth: number) => string = (
  schema,
  depth
) => {
  const propEntries = Object.entries(schema.properties ?? {}).toSorted(
    ([a], [b]) => compareAscii(a, b)
  );

  const requiredSet = new Set(schema.required);
  const indent = "  ".repeat(depth);
  const innerIndent = "  ".repeat(depth + 1);

  if (propEntries.length === 0) {
    if (
      schema.additionalProperties !== undefined &&
      schema.additionalProperties !== false
    ) {
      const valueType =
        schema.additionalProperties === true
          ? "unknown"
          : renderSchemaType(schema.additionalProperties, depth);

      return `Readonly<Record<string, ${valueType}>>`;
    }

    return "Readonly<Record<string, never>>";
  }

  const lines: string[] = ["{"];

  for (const [key, propSchema] of propEntries) {
    const isRequired = requiredSet.has(key);
    const propType = renderSchemaType(propSchema, depth + 1);

    if (isRequired) {
      lines.push(
        `${innerIndent}readonly ${formatPropertyKey(key)}: ${propType};`
      );
    } else {
      lines.push(
        `${innerIndent}readonly ${formatPropertyKey(key)}?: ${propType} | undefined;`
      );
    }
  }

  if (
    schema.additionalProperties !== undefined &&
    schema.additionalProperties !== false
  ) {
    const valueType =
      schema.additionalProperties === true
        ? "unknown"
        : renderSchemaType(schema.additionalProperties, depth);

    lines.push(
      `${innerIndent}readonly [key: string]: ${valueType} | undefined;`
    );
  }

  lines.push(`${indent}}`);

  return lines.join("\n");
};

const renderArrayType: (schema: OpenApiSchema, depth: number) => string = (
  schema,
  depth
) => {
  if (schema.prefixItems !== undefined && schema.prefixItems.length > 0) {
    const prefixTypes = schema.prefixItems.map((item) =>
      renderSchemaType(item, depth)
    );

    if (schema.items === false) {
      return `readonly [${prefixTypes.join(", ")}]`;
    }

    const restType =
      schema.items === undefined || schema.items === true
        ? "unknown"
        : renderSchemaType(schema.items, depth);

    return `readonly [${prefixTypes.join(", ")}, ...(${restType})[]]`;
  }

  if (schema.items === undefined || schema.items === true) {
    return "readonly unknown[]";
  }

  if (schema.items === false) {
    return "readonly []";
  }

  const itemType = renderSchemaType(schema.items, depth);

  return `readonly (${itemType})[]`;
};

const renderPrimitiveType = (
  typeName: string,
  schema: OpenApiSchema,
  depth: number
) => {
  switch (typeName) {
    case "string": {
      return schema.format === "binary" ? "BinaryBody" : "string";
    }

    case "number":
    case "integer": {
      return "number";
    }

    case "boolean": {
      return "boolean";
    }

    case "null": {
      return "null";
    }

    case "array": {
      return renderArrayType(schema, depth);
    }

    case "object": {
      return renderObjectType(schema, depth);
    }

    default: {
      return "unknown";
    }
  }
};

const isUnionBranch = (branch: OpenApiSchema) =>
  (branch.anyOf !== undefined && branch.anyOf.length > 1) ||
  (branch.oneOf !== undefined && branch.oneOf.length > 1) ||
  (Array.isArray(branch.type) && branch.type.length > 1) ||
  (branch.nullable === true &&
    (isStringValue(branch.type) ||
      (branch.enum !== undefined && branch.enum.length > 0))) ||
  (branch.enum !== undefined && branch.enum.length > 1);

const isIntersectionBranch = (branch: OpenApiSchema) =>
  branch.allOf !== undefined && branch.allOf.length > 1;

const renderCompositeSchema = (schema: OpenApiSchema, depth: number) => {
  if (schema.anyOf !== undefined && schema.anyOf.length > 0) {
    return schema.anyOf
      .map((branch) => {
        const rendered = renderSchemaType(branch, depth);

        return isIntersectionBranch(branch) ? `(${rendered})` : rendered;
      })
      .join(" | ");
  }

  if (schema.oneOf !== undefined && schema.oneOf.length > 0) {
    return schema.oneOf
      .map((branch) => {
        const rendered = renderSchemaType(branch, depth);

        return isIntersectionBranch(branch) ? `(${rendered})` : rendered;
      })
      .join(" | ");
  }

  if (schema.allOf !== undefined && schema.allOf.length > 0) {
    return schema.allOf
      .map((branch) => {
        const rendered = renderSchemaType(branch, depth);

        return isUnionBranch(branch) ? `(${rendered})` : rendered;
      })
      .join(" & ");
  }

  return null;
};

const renderSchemaType: (schema: OpenApiSchema, depth?: number) => string = (
  schema,
  depth = 0
) => {
  if (schema.$ref !== undefined) {
    return resolveRefName(schema.$ref);
  }

  if (schema.const !== undefined) {
    return renderLiteral(schema.const);
  }

  if (schema.not !== undefined && Object.keys(schema.not).length === 0) {
    return "never";
  }

  if (schema.enum !== undefined && schema.enum.length > 0) {
    const members = schema.enum.map((entry) => renderLiteral(entry));

    return schema.nullable === true
      ? `(${members.join(" | ")}) | null`
      : members.join(" | ");
  }

  const composite = renderCompositeSchema(schema, depth);

  if (composite !== null) {
    return composite;
  }

  if (Array.isArray(schema.type)) {
    return schema.type
      .map((member) => renderPrimitiveType(member, schema, depth))
      .join(" | ");
  }

  if (isStringValue(schema.type)) {
    const base = renderPrimitiveType(schema.type, schema, depth);

    return schema.nullable === true ? `${base} | null` : base;
  }

  if (
    schema.properties !== undefined ||
    schema.additionalProperties !== undefined
  ) {
    const base = renderObjectType(schema, depth);

    return schema.nullable === true ? `${base} | null` : base;
  }

  return "unknown";
};

interface NormalizedOperation {
  readonly bodyRequired: boolean;
  readonly bodyType: string | null;
  readonly description: string | undefined;
  readonly hasOrganizationIdPathParam: boolean;
  readonly headerParams: readonly OpenApiParameter[];
  readonly method: Uppercase<HttpMethod>;
  readonly methodName: string;
  readonly operationId: string;
  readonly path: string;
  readonly pathParams: readonly OpenApiParameter[];
  readonly queryParams: readonly OpenApiParameter[];
  readonly requestContentTypes: readonly string[];
  readonly requestKind: "binary" | "json" | "none";
  readonly responseKind: "json" | "text" | "void";
  readonly responseType: string;
  readonly summary: string | undefined;
  readonly tag: string;
}

const mergeParameters = (
  pathParams: readonly OpenApiParameter[] | undefined,
  opParams: readonly OpenApiParameter[] | undefined
) => {
  const merged = new Map<string, OpenApiParameter>();

  for (const param of pathParams ?? []) {
    merged.set(`${param.in}:${param.name}`, param);
  }

  for (const param of opParams ?? []) {
    merged.set(`${param.in}:${param.name}`, param);
  }

  return [...merged.values()].toSorted((a, b) => compareAscii(a.name, b.name));
};

const deriveMethodName = (tag: string, operationId: string) => {
  const prefix = `${tag}.`;

  if (operationId.startsWith(prefix)) {
    const remainder = operationId.slice(prefix.length);

    return VALID_IDENTIFIER.test(remainder)
      ? remainder
      : toCamelCase(remainder);
  }

  return VALID_IDENTIFIER.test(operationId)
    ? operationId
    : toCamelCase(operationId);
};

const EMPTY_CONTENT_TYPES: readonly string[] = [];

const analyzeRequestBody = (requestBody: OpenApiRequestBody | undefined) => {
  if (requestBody?.content === undefined) {
    return {
      bodyRequired: false,
      bodyType: null,
      requestContentTypes: EMPTY_CONTENT_TYPES,
      requestKind: "none" as const,
    };
  }

  const contentTypes = Object.keys(requestBody.content).toSorted(compareAscii);

  if (contentTypes.length === 0) {
    return {
      bodyRequired: false,
      bodyType: null,
      requestContentTypes: EMPTY_CONTENT_TYPES,
      requestKind: "none" as const,
    };
  }

  const jsonMedia = requestBody.content["application/json"];

  if (jsonMedia?.schema !== undefined) {
    return {
      bodyRequired: requestBody.required === true,
      bodyType: renderSchemaType(jsonMedia.schema, 2),
      requestContentTypes: contentTypes,
      requestKind: "json" as const,
    };
  }

  return {
    bodyRequired: requestBody.required === true,
    bodyType: "BinaryBody",
    requestContentTypes: contentTypes,
    requestKind: "binary" as const,
  };
};

const analyzeSuccessResponse = (
  responses: Readonly<Record<string, OpenApiResponse>> | undefined
) => {
  const codes = Object.keys(responses ?? {})
    .filter((code) => code.startsWith("2"))
    .toSorted(compareAscii);

  if (codes.length === 0) {
    return { responseKind: "void" as const, responseType: "void" };
  }

  const primaryCode = codes[0] ?? "200";
  const primary = responses?.[primaryCode];

  if (primaryCode === "204" || primary?.content === undefined) {
    return { responseKind: "void" as const, responseType: "void" };
  }

  const jsonMedia = primary.content["application/json"];

  if (jsonMedia?.schema !== undefined) {
    return {
      responseKind: "json" as const,
      responseType: renderSchemaType(jsonMedia.schema, 2),
    };
  }

  return { responseKind: "text" as const, responseType: "string" };
};

const toUpperHttpMethod = (method: HttpMethod) => {
  switch (method) {
    case "get": {
      return "GET" as const;
    }

    case "post": {
      return "POST" as const;
    }

    case "put": {
      return "PUT" as const;
    }

    case "patch": {
      return "PATCH" as const;
    }

    case "delete": {
      return "DELETE" as const;
    }

    case "head": {
      return "HEAD" as const;
    }

    case "options": {
      return "OPTIONS" as const;
    }

    default: {
      return "GET" as const;
    }
  }
};

const acceptsBearerAuth = (
  op: OpenApiOperation,
  docSecurity:
    | readonly Readonly<Record<string, readonly string[]>>[]
    | undefined
) => {
  const requirements = op.security ?? docSecurity ?? [];

  return requirements.some((scheme) => Object.hasOwn(scheme, "bearerAuth"));
};

const normalizeOperation = (
  routePath: string,
  method: HttpMethod,
  pathItem: OpenApiPathItem,
  op: OpenApiOperation,
  seenOperationIds: Set<string>,
  seenTagMethods: Set<string>
) => {
  const operationId = op.operationId?.trim() ?? "";

  if (operationId === "") {
    throw new Error(
      `Missing OpenAPI operationId for ${method.toUpperCase()} ${routePath}.`
    );
  }

  if (seenOperationIds.has(operationId)) {
    throw new Error(`Duplicate OpenAPI operationId: "${operationId}"`);
  }

  seenOperationIds.add(operationId);

  const rawTag = op.tags?.[0] ?? "default";
  const tag = VALID_IDENTIFIER.test(rawTag) ? rawTag : toCamelCase(rawTag);
  const methodName = deriveMethodName(tag, operationId);
  const tagMethodKey = `${tag}.${methodName}`;

  if (seenTagMethods.has(tagMethodKey)) {
    throw new Error(
      `Duplicate SDK method "${tagMethodKey}" derived from operationId "${operationId}".`
    );
  }

  seenTagMethods.add(tagMethodKey);

  const allParams = mergeParameters(pathItem.parameters, op.parameters);
  const pathParams = allParams.filter((p) => p.in === "path");
  const queryParams = allParams.filter((p) => p.in === "query");
  const headerParams = allParams.filter((p) => p.in === "header");

  for (const pathParam of pathParams) {
    if (RESERVED_PARAM_KEYS.has(pathParam.name)) {
      throw new Error(
        `Path parameter "${pathParam.name}" in "${operationId}" collides with a reserved SDK parameter key.`
      );
    }
  }

  const hasOrganizationIdPathParam = pathParams.some(
    (p) => p.name === "organizationId"
  );

  const requestInfo = analyzeRequestBody(op.requestBody);
  const responseInfo = analyzeSuccessResponse(op.responses);

  return {
    bodyRequired: requestInfo.bodyRequired,
    bodyType: requestInfo.bodyType,
    description: op.description,
    hasOrganizationIdPathParam,
    headerParams,
    method: toUpperHttpMethod(method),
    methodName,
    operationId,
    path: routePath,
    pathParams,
    queryParams,
    requestContentTypes: requestInfo.requestContentTypes,
    requestKind: requestInfo.requestKind,
    responseKind: responseInfo.responseKind,
    responseType: responseInfo.responseType,
    summary: op.summary,
    tag,
  };
};

const collectReferencedSchemaNames = (
  spec: OpenApiDocument,
  selectedOps: readonly {
    readonly op: OpenApiOperation;
    readonly pathItem: OpenApiPathItem;
  }[]
) => {
  const allSchemas = spec.components?.schemas ?? {};
  const referenced = new Set<string>();

  const visitSchema = (schema: OpenApiSchema | boolean | undefined) => {
    if (schema === undefined || isBooleanValue(schema)) {
      return;
    }

    if (schema.$ref !== undefined) {
      const name = resolveRefName(schema.$ref);

      if (!referenced.has(name)) {
        referenced.add(name);
        visitSchema(allSchemas[name]);
      }
    }

    if (schema.items !== undefined) {
      visitSchema(schema.items);
    }

    if (schema.additionalProperties !== undefined) {
      visitSchema(schema.additionalProperties);
    }

    if (schema.not !== undefined) {
      visitSchema(schema.not);
    }

    for (const branch of schema.anyOf ?? []) {
      visitSchema(branch);
    }

    for (const branch of schema.oneOf ?? []) {
      visitSchema(branch);
    }

    for (const branch of schema.allOf ?? []) {
      visitSchema(branch);
    }

    for (const item of schema.prefixItems ?? []) {
      visitSchema(item);
    }

    for (const propSchema of Object.values(schema.properties ?? {})) {
      visitSchema(propSchema);
    }
  };

  for (const { op, pathItem } of selectedOps) {
    for (const param of mergeParameters(pathItem.parameters, op.parameters)) {
      visitSchema(param.schema);
    }

    for (const media of Object.values(op.requestBody?.content ?? {})) {
      visitSchema(media.schema);
    }

    for (const response of Object.values(op.responses ?? {})) {
      for (const media of Object.values(response.content ?? {})) {
        visitSchema(media.schema);
      }
    }
  }

  return referenced;
};

const collectOperations = (spec: OpenApiDocument) => {
  const operations: NormalizedOperation[] = [];

  const selectedOps: {
    readonly op: OpenApiOperation;
    readonly pathItem: OpenApiPathItem;
  }[] = [];

  const seenOperationIds = new Set<string>();
  const seenTagMethods = new Set<string>();

  const pathEntries = Object.entries(spec.paths ?? {}).toSorted(([a], [b]) =>
    compareAscii(a, b)
  );

  for (const [routePath, pathItem] of pathEntries) {
    for (const method of HTTP_METHODS) {
      const op = pathItem[method];

      if (op !== undefined && acceptsBearerAuth(op, spec.security)) {
        selectedOps.push({ op, pathItem });
        operations.push(
          normalizeOperation(
            routePath,
            method,
            pathItem,
            op,
            seenOperationIds,
            seenTagMethods
          )
        );
      }
    }
  }

  const referencedSchemas = collectReferencedSchemaNames(spec, selectedOps);

  return {
    operations: operations.toSorted((a, b) =>
      compareAscii(a.operationId, b.operationId)
    ),
    referencedSchemas,
  };
};

const renderParamFieldsType = (
  params: readonly OpenApiParameter[],
  depth: number
) => {
  if (params.length === 0) {
    return "never";
  }

  const indent = "  ".repeat(depth);
  const inner = "  ".repeat(depth + 1);
  const lines: string[] = ["{"];

  for (const param of params) {
    const paramType =
      param.schema === undefined
        ? "string"
        : renderSchemaType(param.schema, depth + 1);

    if (param.required === true) {
      lines.push(
        `${inner}readonly ${formatPropertyKey(param.name)}: ${paramType};`
      );
    } else {
      lines.push(
        `${inner}readonly ${formatPropertyKey(param.name)}?: ${paramType} | undefined;`
      );
    }
  }

  lines.push(`${indent}}`);

  return lines.join("\n");
};

const renderOperationCallParamsType = (op: NormalizedOperation) => {
  const fieldLines: string[] = [];
  let hasRequiredField = false;

  for (const param of op.pathParams) {
    const paramType =
      param.schema === undefined ? "string" : renderSchemaType(param.schema, 2);

    if (param.name === "organizationId") {
      fieldLines.push(
        `    readonly organizationId?: ${paramType} | undefined;`
      );
    } else {
      hasRequiredField = true;
      fieldLines.push(
        `    readonly ${formatPropertyKey(param.name)}: ${paramType};`
      );
    }
  }

  if (op.queryParams.length > 0) {
    const hasRequiredQuery = op.queryParams.some((p) => p.required === true);
    const queryType = renderParamFieldsType(op.queryParams, 2);

    if (hasRequiredQuery) {
      hasRequiredField = true;
      fieldLines.push(`    readonly query: ${queryType};`);
    } else {
      fieldLines.push(`    readonly query?: ${queryType} | undefined;`);
    }
  }

  if (op.headerParams.length > 0) {
    const hasRequiredHeader = op.headerParams.some((p) => p.required === true);
    const headersType = renderParamFieldsType(op.headerParams, 2);

    if (hasRequiredHeader) {
      hasRequiredField = true;
      fieldLines.push(`    readonly headers: ${headersType};`);
    } else {
      fieldLines.push(`    readonly headers?: ${headersType} | undefined;`);
    }
  }

  if (op.bodyType !== null) {
    if (op.bodyRequired) {
      hasRequiredField = true;
      fieldLines.push(`    readonly body: ${op.bodyType};`);
    } else {
      fieldLines.push(`    readonly body?: ${op.bodyType} | undefined;`);
    }
  }

  if (op.requestKind === "binary" && op.requestContentTypes.length > 0) {
    const ctUnion = op.requestContentTypes
      .map((ct) => JSON.stringify(ct))
      .join(" | ");

    hasRequiredField = true;
    fieldLines.push(`    readonly contentType: ${ctUnion};`);
  }

  if (fieldLines.length === 0) {
    return {
      hasRequiredField: false,
      typeText: "Readonly<Record<string, never>>",
    };
  }

  return {
    hasRequiredField,
    typeText: `{\n${fieldLines.join("\n")}\n  }`,
  };
};

const collectErrorTags = (
  schemaEntries: readonly (readonly [string, OpenApiSchema])[]
) => {
  const tags = new Set<string>();

  for (const [, schema] of schemaEntries) {
    const tagProp = schema.properties?._tag;

    if (tagProp === undefined) {
      continue;
    }

    if (isStringValue(tagProp.const)) {
      tags.add(tagProp.const);
    }

    for (const entry of tagProp.enum ?? []) {
      if (isStringValue(entry)) {
        tags.add(entry);
      }
    }
  }

  return [...tags].toSorted(compareAscii);
};

const emitTypesFile = (
  spec: OpenApiDocument,
  operations: readonly NormalizedOperation[],
  referencedSchemas: ReadonlySet<string>
) => {
  const schemaEntries = Object.entries(spec.components?.schemas ?? {})
    .filter(([name]) => referencedSchemas.has(name))
    .toSorted(([a], [b]) => compareAscii(a, b));

  const errorTags = collectErrorTags(schemaEntries);

  const lines: string[] = [
    "/**",
    " * Auto-generated from apps/docs/public/specs/openapi.json (bearerAuth operations only).",
    " * Do not edit manually; run `bun --filter @mailquilt/sdk generate`.",
    " */",
    "",
    "/** Binary payload accepted by Mailquilt upload operations. @public */",
    "export type BinaryBody = ArrayBuffer | Blob | Uint8Array | string;",
    "",
  ];

  for (const [name, schema] of schemaEntries) {
    const jsDoc = formatJsDoc(schema.description, { publicTag: true });
    const rendered = renderSchemaType(schema, 0);

    lines.push(`${jsDoc}export type ${name} = ${rendered};`, "");
  }

  if (errorTags.length > 0) {
    lines.push(
      "/** Union of all structured API error `_tag` codes returned by bearer-authenticated Mailquilt operations. @public */",
      `export type MailquiltErrorTag =\n${errorTags.map((tag) => `  | ${JSON.stringify(tag)}`).join("\n")};`,
      ""
    );
  } else {
    lines.push(
      "/** Union of all structured API error `_tag` codes returned by bearer-authenticated Mailquilt operations. @public */",
      "export type MailquiltErrorTag = string;",
      ""
    );
  }

  lines.push(
    "/** Typed map of all bearer-authenticated OpenAPI operations keyed by exact `operationId`. @public */",
    "export interface MailquiltOperations {"
  );

  for (const op of operations) {
    const callParams = renderOperationCallParamsType(op);

    lines.push(
      `  readonly ${JSON.stringify(op.operationId)}: {`,
      `    readonly hasRequiredParams: ${String(callParams.hasRequiredField)};`,
      `    readonly method: ${JSON.stringify(op.method)};`,
      `    readonly params: ${callParams.typeText};`,
      `    readonly path: ${JSON.stringify(op.path)};`,
      `    readonly response: ${op.responseType};`,
      "  };"
    );
  }

  lines.push(
    "}",
    "",
    "/** Union of all OpenAPI `operationId` strings exposed by Mailquilt. @public */",
    "export type MailquiltOperationId = keyof MailquiltOperations;",
    "",
    "/** Parameters object for a given `MailquiltOperationId`. @public */",
    'export type MailquiltOperationParams<TId extends MailquiltOperationId> = MailquiltOperations[TId]["params"];',
    "",
    "/** Success response type for a given `MailquiltOperationId`. @public */",
    'export type MailquiltOperationResponse<TId extends MailquiltOperationId> = MailquiltOperations[TId]["response"];',
    ""
  );

  return lines.join("\n");
};

const emitOperationsFile = (operations: readonly NormalizedOperation[]) => {
  const tagsMap = new Map<string, NormalizedOperation[]>();

  for (const op of operations) {
    const group = tagsMap.get(op.tag);

    if (group === undefined) {
      tagsMap.set(op.tag, [op]);
    } else {
      group.push(op);
    }
  }

  const sortedTags = [...tagsMap.entries()].toSorted(([a], [b]) =>
    compareAscii(a, b)
  );

  const lines: string[] = [
    "/**",
    " * Auto-generated from apps/docs/public/specs/openapi.json (bearerAuth operations only).",
    " * Do not edit manually; run `bun --filter @mailquilt/sdk generate`.",
    " */",
    "",
    'import type { MailquiltOperationId, MailquiltOperations } from "./types.ts";',
    "",
    "/** Runtime descriptor for one generated OpenAPI operation. @public */",
    "export interface OperationDescriptor {",
    "  readonly hasOrganizationIdPathParam: boolean;",
    "  readonly headerParamNames: readonly string[];",
    '  readonly method: "DELETE" | "GET" | "HEAD" | "OPTIONS" | "PATCH" | "POST" | "PUT";',
    "  readonly methodName: string;",
    "  readonly operationId: MailquiltOperationId;",
    "  readonly path: string;",
    "  readonly pathParamNames: readonly string[];",
    "  readonly queryParamNames: readonly string[];",
    "  readonly requestContentTypes: readonly string[];",
    '  readonly requestKind: "binary" | "json" | "none";',
    '  readonly responseKind: "json" | "text" | "void";',
    "  readonly tag: string;",
    "}",
    "",
    "/** Runtime descriptors for all OpenAPI operations keyed by `operationId`. @public */",
    "export const OPERATION_DESCRIPTORS: Readonly<Record<MailquiltOperationId, OperationDescriptor>> = {",
  ];

  for (const op of operations) {
    const pathParamNames = op.pathParams
      .map((p) => JSON.stringify(p.name))
      .join(", ");

    const queryParamNames = op.queryParams
      .map((p) => JSON.stringify(p.name))
      .join(", ");

    const headerParamNames = op.headerParams
      .map((p) => JSON.stringify(p.name))
      .join(", ");

    const contentTypes = op.requestContentTypes
      .map((ct) => JSON.stringify(ct))
      .join(", ");

    lines.push(
      `  ${JSON.stringify(op.operationId)}: {`,
      `    hasOrganizationIdPathParam: ${String(op.hasOrganizationIdPathParam)},`,
      `    headerParamNames: [${headerParamNames}],`,
      `    method: ${JSON.stringify(op.method)},`,
      `    methodName: ${JSON.stringify(op.methodName)},`,
      `    operationId: ${JSON.stringify(op.operationId)},`,
      `    path: ${JSON.stringify(op.path)},`,
      `    pathParamNames: [${pathParamNames}],`,
      `    queryParamNames: [${queryParamNames}],`,
      `    requestContentTypes: [${contentTypes}],`,
      `    requestKind: ${JSON.stringify(op.requestKind)},`,
      `    responseKind: ${JSON.stringify(op.responseKind)},`,
      `    tag: ${JSON.stringify(op.tag)},`,
      "  },"
    );
  }

  lines.push(
    "} as const;",
    "",
    "/** Tag-grouped mapping from resource namespace and method name to `operationId`. @public */",
    "export const TAG_OPERATIONS = {"
  );

  for (const [tag, group] of sortedTags) {
    const sortedGroup = group.toSorted((a, b) =>
      compareAscii(a.methodName, b.methodName)
    );

    lines.push(`  ${formatPropertyKey(tag)}: {`);

    for (const op of sortedGroup) {
      lines.push(
        `    ${formatPropertyKey(op.methodName)}: ${JSON.stringify(op.operationId)},`
      );
    }

    lines.push("  },");
  }

  lines.push(
    "} as const;",
    "",
    "/** Typed resource-namespace method signature derived from `MailquiltOperations`. @public */",
    "export type OperationMethod<TId extends MailquiltOperationId, TOptions> =",
    '  MailquiltOperations[TId]["hasRequiredParams"] extends true',
    '    ? (params: MailquiltOperations[TId]["params"], options?: TOptions) => Promise<MailquiltOperations[TId]["response"]>',
    '    : (params?: MailquiltOperations[TId]["params"], options?: TOptions) => Promise<MailquiltOperations[TId]["response"]>;',
    "",
    `/** Typed resource namespaces covering all ${String(sortedTags.length)} bearer-authenticated OpenAPI tag groups. @public */`,
    "export interface MailquiltResources<TOptions> {"
  );

  for (const [tag, group] of sortedTags) {
    const sortedGroup = group.toSorted((a, b) =>
      compareAscii(a.methodName, b.methodName)
    );

    lines.push(`  readonly ${formatPropertyKey(tag)}: {`);

    for (const op of sortedGroup) {
      const doc = formatJsDoc(op.summary ?? op.description, { indent: "    " });

      if (doc !== "") {
        lines.push(doc.trimEnd());
      }

      lines.push(
        `    readonly ${formatPropertyKey(op.methodName)}: OperationMethod<${JSON.stringify(op.operationId)}, TOptions>;`
      );
    }

    lines.push("  };");
  }

  lines.push("}", "");

  return lines.join("\n");
};

/**
 * Generates deterministic TypeScript source strings for `src/generated/types.ts`
 * and `src/generated/operations.ts` directly from an OpenAPI 3.1 document.
 * @public
 */
export const generateSdkFromSpec = (spec: OpenApiDocument) => {
  const { operations, referencedSchemas } = collectOperations(spec);

  const tagNames = [...new Set(operations.map((op) => op.tag))].toSorted(
    compareAscii
  );

  return {
    operationCount: operations.length,
    operationsSource: emitOperationsFile(operations),
    schemaCount: referencedSchemas.size,
    tagNames,
    typesSource: emitTypesFile(spec, operations, referencedSchemas),
  };
};

const runCli = () => {
  const sdkRoot = path.resolve(import.meta.dirname, "..");
  const repoRoot = path.resolve(sdkRoot, "..", "..");

  const specPath = path.join(
    repoRoot,
    "apps",
    "docs",
    "public",
    "specs",
    "openapi.json"
  );

  const generatedDir = path.join(sdkRoot, "src", "generated");
  const typesPath = path.join(generatedDir, "types.ts");
  const operationsPath = path.join(generatedDir, "operations.ts");

  // SAFETY: `apps/docs/public/specs/openapi.json` is generated from `@repo/contract` and adheres to OpenAPI 3.1.
  const spec = JSON.parse(readFileSync(specPath, "utf-8")) as OpenApiDocument;
  const output = generateSdkFromSpec(spec);

  mkdirSync(generatedDir, { recursive: true });
  writeFileSync(typesPath, output.typesSource, "utf-8");
  writeFileSync(operationsPath, output.operationsSource, "utf-8");

  process.stdout.write(
    `Generated @mailquilt/sdk: ${String(output.operationCount)} operations, ${String(output.schemaCount)} schemas, ${String(output.tagNames.length)} tag groups.\n`
  );
};

if (import.meta.main) {
  runCli();
}
