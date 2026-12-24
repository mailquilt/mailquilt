# Long collections are paged by ID, newest first

An endpoint whose collection can grow without bound, such as an Organization's Contacts, returns one page at a time. Items come newest first, ordered by ID, and the server fixes the page size (`PAGE_SIZE`, 50 items, in `@repo/domain`, so the dashboard counts pages with the same number). The page holds:

- the items;
- `next`, the ID of its last item when an older page follows, and `previous`, the ID of its first item when a newer page precedes it, or `null` at either end;
- `total`, how many items the request's filters match up to `PAGE_TOTAL_CAP` (`10,000`), `totalCapped` (`true` when more than `10,000` rows match, `false` otherwise), and `start`, how many matching items come before this page (exact up to `10,000`), so a table can say "51–100 of 2,118" or "1–50 of 10,000+".

The client asks for the older page with `?after=<next>` and the newer one with `?before=<previous>`, never both. The server fetches `PAGE_SIZE + 1` rows so `next` and `previous` cursor navigation never depends on an unbounded `COUNT(*)`: cursors keep advancing cleanly past 10,000 rows without scanning the entire collection. Filters, such as a List or a Subscription status, are query parameters on the same endpoint, and `total` and `start` use bounded subqueries (`LIMIT 10001`) with the same filters in one read-only `repeatable read` transaction, so the page and its counts agree with each other while rows are added. A cursor past every matching item, such as a saved link whose items have since changed status, returns the first page.

We chose a cursor over offsets because a list of 150,000 Contacts changes while someone pages through it. An offset skips or repeats items when rows are added in front, and Postgres still reads every skipped row. Keyset paging by ID uses the index on `(organization_id, id)` and costs the same on the last page as on the first. IDs sort by creation time (ADR 0006), so ordering by ID is newest first without a second column in the cursor. Cursors on both sides keep the dashboard's Previous and Next stateless: each page's URL names its cursor, so a reload or a shared link shows the same page.

## Considered Options

- **Return the whole collection:** fine for an Organization's Lists, which stay few, and those endpoints still do. A large audience would make the response, the query and the dashboard's memory grow with it.
- **Offset and limit:** simple, but unstable while data changes and slower the deeper the page.
- **A cursor on `created_at` and ID:** sorts exactly by insert time, but the cursor has two parts and needs encoding. IDs already sort by the millisecond.
- **Only a forward cursor, with the client remembering earlier ones:** Previous would break on reload and in shared links.

## Consequences

- A repository reads a page with `newestFirstPage` (`packages/db/src/helpers/newest-first-page.ts`), which adds the cursor, the order, the limit, the counts and the first-page fallback to the rows it selects. It requires the Organization scope as its own argument, so a page can't leave it out. Contacts and Campaigns use it, and its tests run through Contacts.
- Within one millisecond, IDs made by different requests sort in an order that isn't creation order, because on Workers each request has its own ID generator. Paging stays correct: each item appears exactly once.
- Every page counts matching rows with a bounded subquery capped at `PAGE_TOTAL_CAP` (`10,000`), returning `total: 10_000` and `totalCapped: true` when more rows match (`totalCapped: false` otherwise). Cursor navigation uses `PAGE_SIZE + 1` rows instead of `total`, so paging keeps working cleanly past `10,000` rows without an unbounded `COUNT(*)` scan.
- A client can't jump to page N; the dashboard offers Previous and Next.
- Short collections, such as Lists and Organizations, return a plain array. Changing one of them to a page later is a breaking change, so an endpoint picks paging when its collection can grow with an Organization's audience or sending.
- Sorting by anything other than ID needs that column in the cursor, and is decided when it's needed.
