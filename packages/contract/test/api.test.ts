import { Schema } from "effect";
import { HttpApi } from "effect/http-api";
import { describe, expect, it } from "vitest";

import { ContactExportQuery } from "../src/contacts.ts";
import { MailquiltApi } from "../src/index.ts";

const pathsOutsideApi = () => {
  const outside: string[] = [];
  HttpApi.reflect(MailquiltApi, {
    onEndpoint: ({ endpoint }) => {
      if (endpoint.path !== "/health" && !endpoint.path.startsWith("/api/")) {
        outside.push(endpoint.path);
      }
    },
    onGroup: () => null,
  });

  return outside;
};

describe("public API", () => {
  it("serves every endpoint except /health under /api", () => {
    expect(pathsOutsideApi()).toStrictEqual([]);
  });

  it("accepts listId and legacy list alias on ContactExportQuery", () => {
    const decode = Schema.decodeUnknownOption(ContactExportQuery);
    const listA = "lst_01h455vb4pex5vsknk084sn02q";
    const listB = "lst_01h455vb4pex5vsknk084sn02r";

    expect(decode({ listId: listA, status: "subscribed" })._tag).toBe("Some");
    expect(decode({ list: listA, status: "subscribed" })._tag).toBe("Some");
    expect(decode({ list: listA, listId: listA })._tag).toBe("Some");
    expect(decode({ status: "subscribed" })._tag).toBe("None");
    expect(decode({ list: listB, listId: listA })._tag).toBe("None");
  });
});
