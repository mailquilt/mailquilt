import { describe, expect, it } from "vitest";

import {
  consistentSearch,
  decodeContactSearch,
  withoutInspect,
} from "./contact-search.ts";

const LIST = "lst_01h455vb4pex5vsknk084sn02q";
const TAG = "tag_01h455vb4pex5vsknk084sn02q";
const CONTACT = "cnt_01h455vb4pex5vsknk084sn02q";
const OTHER_CONTACT = "cnt_01h455vb4pex5vsknk084sn02p";

const read = (search: Readonly<Record<string, string | number | boolean>>) =>
  consistentSearch(decodeContactSearch(search));

describe("the Contacts table's URL", () => {
  it.each([
    [
      "keeps a List and a status on it",
      { listId: LIST, status: "pending" },
      { listId: LIST, status: "pending" },
    ],
    ["drops a status without a List", { status: "pending" }, {}],
    [
      "drops an obsolete list parameter and any status relying on it",
      { list: LIST, status: "pending" },
      {},
    ],
    [
      "drops a status that doesn't exist",
      { listId: LIST, status: "maybe" },
      { listId: LIST },
    ],
    ["drops an ID of the wrong kind", { after: LIST, listId: CONTACT }, {}],
    [
      "keeps only the forward cursor when both are given",
      { after: CONTACT, before: OTHER_CONTACT },
      { after: CONTACT },
    ],
    [
      "keeps email search and a complete custom field filter",
      { fieldKey: "plan", fieldOp: "eq", fieldValue: "pro", search: "ada" },
      { fieldKey: "plan", fieldOp: "eq", fieldValue: "pro", search: "ada" },
    ],
    [
      "keeps an exists field filter and drops any value alongside it",
      { fieldKey: "vip_member", fieldOp: "exists", fieldValue: "true" },
      { fieldKey: "vip_member", fieldOp: "exists" },
    ],
    [
      "drops an incomplete custom field filter missing its value",
      { fieldKey: "plan", fieldOp: "eq" },
      {},
    ],
    [
      "drops a custom field value when no fieldKey is given",
      { fieldOp: "contains", fieldValue: "pro" },
      {},
    ],
    [
      "coerces numeric and boolean query params parsed by the router",
      { fieldKey: "seats", fieldOp: "gte", fieldValue: 10, search: 42 },
      { fieldKey: "seats", fieldOp: "gte", fieldValue: "10", search: "42" },
    ],
    [
      "coerces boolean field values parsed by the router",
      { fieldKey: "vip", fieldOp: "eq", fieldValue: true },
      { fieldKey: "vip", fieldOp: "eq", fieldValue: "true" },
    ],
    [
      "keeps a Tag filter combined with List, status, search, and custom field",
      {
        fieldKey: "plan",
        fieldOp: "eq",
        fieldValue: "pro",
        listId: LIST,
        search: "ada",
        status: "subscribed",
        tagId: TAG,
      },
      {
        fieldKey: "plan",
        fieldOp: "eq",
        fieldValue: "pro",
        listId: LIST,
        search: "ada",
        status: "subscribed",
        tagId: TAG,
      },
    ],
    ["drops an invalid tagId", { tagId: LIST }, {}],
    [
      "keeps a valid inspect contact ID and drops an invalid one",
      { inspect: CONTACT, listId: LIST },
      { inspect: CONTACT, listId: LIST },
    ],
    ["drops an invalid inspect ID", { inspect: LIST }, {}],
  ])("%s", (_, search, expected) => {
    expect(read(search)).toStrictEqual(expected);
  });

  it("strips inspect via withoutInspect while keeping list and filter parameters", () => {
    const decoded = read({
      inspect: CONTACT,
      listId: LIST,
      search: "ada",
    });

    expect(withoutInspect(decoded)).toStrictEqual({
      listId: LIST,
      search: "ada",
    });
  });
});
