import { Data } from "effect";

/** Failure reading, writing, or deleting an object in `Storage`. */
export class StorageError extends Data.TaggedError("StorageError")<{
  readonly reason: "unconfigured" | "unavailable" | "failed";
  readonly detail: string;
}> {}
