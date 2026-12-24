import { ContactImports } from "@repo/core";
import { Effect, Layer } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import { makeBatchProcessingMethods } from "./contact-imports/batch-processing.ts";
import { makeCrudMethods } from "./contact-imports/crud-methods.ts";

export { streamCsvUpload } from "./contact-imports/upload-stream.ts";

/**
 * Contact CSV import jobs, staged rows, and set-based batch ingestion in
 * Postgres. Every query is scoped to the request's or queued job's
 * `CurrentOrganization`. A failed query is a defect.
 */
export const ContactImportsLive = Layer.effect(
  ContactImports,
  Effect.gen(function* contactImportsRepository() {
    const db = yield* Database;
    const random = yield* SecureRandom.SecureRandom;
    const deps = { db, random };

    return {
      ...makeCrudMethods(deps),
      ...makeBatchProcessingMethods(deps),
    };
  })
);
