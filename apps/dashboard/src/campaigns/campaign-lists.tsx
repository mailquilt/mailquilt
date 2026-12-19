import type { List, Segment } from "@repo/domain";

const DELETED_LIST = "A deleted list";
const DELETED_SEGMENT = "A deleted segment";
const EMPTY_IDS: readonly string[] = [];
const EMPTY_SEGMENTS: readonly Segment[] = [];

const namesOf = (ids: readonly string[], lists: readonly List[]) => {
  const names = new Map<string, string>(
    lists.map((list) => [list.id, list.name])
  );

  return ids.map((id) => names.get(id) ?? DELETED_LIST);
};

const segmentNamesOf = (
  ids: readonly string[],
  segments: readonly Segment[]
) => {
  const names = new Map<string, string>(
    segments.map((segment) => [segment.id, segment.name])
  );

  return ids.map((id) => names.get(id) ?? DELETED_SEGMENT);
};

/** Combined names of a Campaign's Lists followed by its Segments. */
export const audienceNamesOf = (
  listIds: readonly string[],
  segmentIds: readonly string[],
  lists: readonly List[],
  segments: readonly Segment[]
) => [...namesOf(listIds, lists), ...segmentNamesOf(segmentIds, segments)];

/** "Weekly news", or "Weekly news and 2 more". */
export const listSummary = (names: readonly string[]) => {
  const [first = DELETED_LIST, ...rest] = names;

  return rest.length === 0 ? first : `${first} and ${rest.length} more`;
};

/** "Weekly news", "Weekly news or Offers", or "Weekly news, Offers or Customers". */
export const listsInWords = (names: readonly string[]) =>
  names.length <= 1
    ? (names[0] ?? DELETED_LIST)
    : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;

/** A Campaign's targeted or excluded Lists and Segments, one per line. */
export const AudienceLines = ({
  listIds,
  lists,
  segmentIds = EMPTY_IDS,
  segments = EMPTY_SEGMENTS,
}: {
  listIds: readonly string[];
  lists: readonly List[];
  segmentIds?: readonly string[];
  segments?: readonly Segment[];
}) => {
  if (listIds.length === 0 && segmentIds.length === 0) {
    return (
      <span className="mq-list-lines">
        <span className="wrap-anywhere text-kumo-subtle">{DELETED_LIST}</span>
      </span>
    );
  }

  const listNames = namesOf(listIds, lists);
  const segNames = segmentNamesOf(segmentIds, segments);

  return (
    <span className="mq-list-lines">
      {listIds.map((id, index) => (
        <span
          className="inline-flex items-baseline gap-1.5 wrap-anywhere"
          key={id}
        >
          {segmentIds.length > 0 ? (
            <span className="text-xs font-medium text-kumo-subtle">List</span>
          ) : null}
          <span>{listNames[index]}</span>
        </span>
      ))}
      {segmentIds.map((id, index) => (
        <span
          className="inline-flex items-baseline gap-1.5 wrap-anywhere"
          key={id}
        >
          <span className="text-xs font-medium text-kumo-subtle">Segment</span>
          <span>{segNames[index]}</span>
        </span>
      ))}
    </span>
  );
};
