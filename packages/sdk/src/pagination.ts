import { isStringValue } from "./json.ts";

const DEFAULT_MAX_PAGES = 1000;

/** Shape of a Mailquilt cursor-paginated response (`next` or `nextCursor`). @public */
export interface CursorPage {
  readonly next?: string | null | undefined;
  readonly nextCursor?: string | null | undefined;
}

/** Options for `paginateCursor`. @public */
export interface PaginateCursorOptions<TPage> {
  /** Custom cursor extractor when a response uses a non-standard cursor field. */
  readonly getNextCursor?:
    | ((page: TPage) => string | null | undefined)
    | undefined;
  /** Optional starting cursor to resume pagination mid-stream. */
  readonly initialCursor?: string | undefined;
  /** Safety ceiling on total pages fetched before throwing (defaults to `1000`). */
  readonly maxPages?: number | undefined;
  /** Optional AbortSignal checked before fetching each subsequent page. */
  readonly signal?: AbortSignal | undefined;
}

const defaultExtractNextCursor = (page: CursorPage) => {
  if (isStringValue(page.nextCursor) && page.nextCursor !== "") {
    return page.nextCursor;
  }

  if (isStringValue(page.next) && page.next !== "") {
    return page.next;
  }

  return null;
};

const checkNotAborted = (signal: AbortSignal | undefined) => {
  if (signal?.aborted === true) {
    throw signal.reason instanceof Error
      ? signal.reason
      : new DOMException("The operation was aborted.", "AbortError");
  }
};

/**
 * Async iterable helper for cursor-paginated Mailquilt endpoints (supporting
 * both `next` and `nextCursor` responses) with cycle and max-page protection.
 * @public
 */
export const paginateCursor = <TPage extends CursorPage>(
  fetchPage: (cursor: string | undefined) => Promise<TPage>,
  options?: PaginateCursorOptions<TPage>
) => {
  const maxPages = options?.maxPages ?? DEFAULT_MAX_PAGES;

  if (!Number.isInteger(maxPages) || maxPages < 1) {
    throw new Error("maxPages must be a positive integer.");
  }

  const getNextCursor = options?.getNextCursor ?? defaultExtractNextCursor;
  const seenCursors = new Set<string>();
  let cursor = options?.initialCursor;

  if (cursor !== undefined && cursor !== "") {
    seenCursors.add(cursor);
  }

  let fetchedPages = 0;
  let finished = false;

  const nextStep = async () => {
    if (finished) {
      return { done: true as const, value: undefined };
    }

    checkNotAborted(options?.signal);

    if (fetchedPages >= maxPages) {
      throw new Error(
        `Pagination exceeded maxPages limit (${String(maxPages)}).`
      );
    }

    const page = await fetchPage(cursor);

    fetchedPages += 1;

    const nextCursor = getNextCursor(page);

    if (nextCursor === null || nextCursor === undefined || nextCursor === "") {
      finished = true;
    } else if (seenCursors.has(nextCursor)) {
      finished = true;
    } else {
      seenCursors.add(nextCursor);
      cursor = nextCursor;
    }

    return { done: false as const, value: page };
  };

  return {
    [Symbol.asyncIterator]() {
      return this;
    },
    next: nextStep,
  } satisfies AsyncIterableIterator<TPage>;
};
