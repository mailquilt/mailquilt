import { Schema } from "effect";
import { HttpApi } from "effect/http-api";
import { describe, expect, it } from "vitest";

import { ContactExportQuery } from "../src/contacts.ts";
import { MailquiltApi } from "../src/index.ts";
import { IncomingWebhooksQuery } from "../src/operations.ts";
import { OutboundWebhookDeliveriesQuery } from "../src/outbound-webhooks.ts";
import {
  CreateProviderConnectionPayload,
  InspectProviderConnectionPayload,
  UpdateProviderConnectionPayload,
} from "../src/provider-connections.ts";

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

  it("rejects combining after and before cursors on webhook list queries", () => {
    const decodeIncoming = Schema.decodeUnknownOption(IncomingWebhooksQuery);

    const decodeOutbound = Schema.decodeUnknownOption(
      OutboundWebhookDeliveriesQuery
    );

    const pwdA = "pwd_01h455vb4pex5vsknk084sn02q";
    const pwdB = "pwd_01h455vb4pex5vsknk084sn02r";
    const owdA = "owd_01h455vb4pex5vsknk084sn02q";
    const owdB = "owd_01h455vb4pex5vsknk084sn02r";

    expect([
      decodeIncoming({})._tag,
      decodeIncoming({ after: pwdA })._tag,
      decodeIncoming({ before: pwdB })._tag,
      decodeIncoming({ after: pwdA, before: pwdB })._tag,
    ]).toStrictEqual(["Some", "Some", "Some", "None"]);

    expect([
      decodeOutbound({})._tag,
      decodeOutbound({ after: owdA })._tag,
      decodeOutbound({ before: owdB })._tag,
      decodeOutbound({ after: owdA, before: owdB })._tag,
    ]).toStrictEqual(["Some", "Some", "Some", "None"]);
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

  it("rejects all 17 invalid SES authMode request combinations on create, update, and inspect payloads", () => {
    const decodeCreate = Schema.decodeUnknownOption(
      CreateProviderConnectionPayload
    );

    const decodeUpdate = Schema.decodeUnknownOption(
      UpdateProviderConnectionPayload
    );

    const decodeInspect = Schema.decodeUnknownOption(
      InspectProviderConnectionPayload
    );

    const validRoleArn = "arn:aws:iam::999988887777:role/mailquilt-ses";
    const validSetupSessionId = "pss_01h455vb4pex5vsknk084sn02q";

    const rawCredentials = {
      accessKeyId: "TEST_SES_KEY_CONTRACT_1",
      secretAccessKey: "test-ses-secret-contract-1",
    };

    const baseCreate = {
      from: { email: "news@acme.example", name: "Acme" },
      name: "SES Invalid",
      provider: "ses",
    };

    const validCreates = [
      {
        ...baseCreate,
        credentials: rawCredentials,
        ses: { authMode: "access-key", region: "eu-west-1" },
      },
      {
        ...baseCreate,
        ses: {
          authMode: "iam-role",
          region: "eu-west-1",
          roleArn: validRoleArn,
        },
        setupSessionId: validSetupSessionId,
      },
    ];

    const invalidCreates = [
      {
        ...baseCreate,
        credentials: rawCredentials,
        ses: { region: "eu-west-1" },
      },
      {
        ...baseCreate,
        ses: { authMode: "iam-role", region: "eu-west-1" },
        setupSessionId: validSetupSessionId,
      },
      {
        ...baseCreate,
        ses: {
          authMode: "iam-role",
          region: "eu-west-1",
          roleArn: validRoleArn,
        },
      },
      {
        ...baseCreate,
        credentials: rawCredentials,
        ses: {
          authMode: "iam-role",
          region: "eu-west-1",
          roleArn: validRoleArn,
        },
        setupSessionId: validSetupSessionId,
      },
      {
        ...baseCreate,
        credentials: rawCredentials,
        ses: {
          authMode: "access-key",
          region: "eu-west-1",
          roleArn: validRoleArn,
        },
      },
      {
        ...baseCreate,
        ses: { authMode: "access-key", region: "eu-west-1" },
      },
    ];

    const validUpdates = [
      {
        ...baseCreate,
        ses: { authMode: "access-key", region: "eu-west-1" },
      },
      {
        ...baseCreate,
        ses: {
          authMode: "iam-role",
          region: "eu-west-1",
          roleArn: validRoleArn,
        },
      },
    ];

    const invalidUpdates = [
      {
        ...baseCreate,
        ses: { region: "eu-west-1" },
      },
      {
        ...baseCreate,
        ses: { authMode: "iam-role", region: "eu-west-1" },
      },
      {
        ...baseCreate,
        credentials: rawCredentials,
        ses: {
          authMode: "iam-role",
          region: "eu-west-1",
          roleArn: validRoleArn,
        },
      },
      {
        ...baseCreate,
        ses: {
          authMode: "access-key",
          region: "eu-west-1",
          roleArn: validRoleArn,
        },
      },
    ];

    const validInspects = [
      {
        credentials: rawCredentials,
        provider: "ses",
        ses: { authMode: "access-key", region: "eu-west-1" },
      },
      {
        provider: "ses",
        ses: {
          authMode: "iam-role",
          region: "eu-west-1",
          roleArn: validRoleArn,
        },
        setupSessionId: validSetupSessionId,
      },
    ];

    const invalidInspects = [
      {
        credentials: rawCredentials,
        provider: "ses",
        ses: { region: "eu-west-1" },
      },
      {
        provider: "ses",
        ses: { authMode: "iam-role", region: "eu-west-1" },
        setupSessionId: validSetupSessionId,
      },
      {
        provider: "ses",
        ses: {
          authMode: "iam-role",
          region: "eu-west-1",
          roleArn: validRoleArn,
        },
      },
      {
        credentials: rawCredentials,
        provider: "ses",
        ses: {
          authMode: "iam-role",
          region: "eu-west-1",
          roleArn: validRoleArn,
        },
        setupSessionId: validSetupSessionId,
      },
      {
        credentials: rawCredentials,
        provider: "ses",
        ses: {
          authMode: "access-key",
          region: "eu-west-1",
          roleArn: validRoleArn,
        },
      },
      {
        provider: "ses",
        ses: { authMode: "access-key", region: "eu-west-1" },
      },
      {
        credentials: rawCredentials,
        provider: "ses",
        ses: { authMode: "access-key", region: "eu-west-1" },
        setupSessionId: validSetupSessionId,
      },
    ];

    expect({
      create: validCreates.map((payload) => decodeCreate(payload)._tag),
      inspect: validInspects.map((payload) => decodeInspect(payload)._tag),
      update: validUpdates.map((payload) => decodeUpdate(payload)._tag),
    }).toStrictEqual({
      create: ["Some", "Some"],
      inspect: ["Some", "Some"],
      update: ["Some", "Some"],
    });

    expect(
      invalidCreates.map((payload) => decodeCreate(payload)._tag)
    ).toStrictEqual(["None", "None", "None", "None", "None", "None"]);

    expect(
      invalidUpdates.map((payload) => decodeUpdate(payload)._tag)
    ).toStrictEqual(["None", "None", "None", "None"]);

    expect(
      invalidInspects.map((payload) => decodeInspect(payload)._tag)
    ).toStrictEqual(["None", "None", "None", "None", "None", "None", "None"]);
  });
});
