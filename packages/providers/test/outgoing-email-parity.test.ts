import { createServer } from "node:net";

import { assert, describe, it } from "@effect/vitest";
import {
  LettermintProvider,
  MailgunProvider,
  OutboundGuard,
  PostmarkProvider,
  SendGridProvider,
  SesProvider,
  SmtpProvider,
} from "@repo/core";
import type { OutgoingEmail } from "@repo/core";
import { Effect, Layer, Option, Redacted, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { NetAddress } from "effect/net";

import { lettermintProviderLayer } from "../src/lettermint.ts";
import { mailgunProviderLayer } from "../src/mailgun.ts";
import { postmarkProviderLayer } from "../src/postmark.ts";
import { sendGridProviderLayer } from "../src/sendgrid.ts";
import { sesProviderLayer } from "../src/ses.ts";
import { smtpProviderLayer } from "../src/smtp.ts";

const PDF_BYTES = Buffer.from("%PDF-1.4\nhello", "utf-8");
const PDF_BASE64 = PDF_BYTES.toString("base64");
const PNG_BYTES = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
const PNG_BASE64 = PNG_BYTES.toString("base64");

const RICH_EMAIL: OutgoingEmail = {
  attachments: [
    {
      contentBase64: PDF_BASE64,
      contentType: "application/pdf",
      disposition: "attachment",
      filename: "receipt.pdf",
    },
    {
      contentBase64: PNG_BASE64,
      contentId: "logo@mailquilt.example",
      contentType: "image/png",
      disposition: "inline",
      filename: "logo.png",
    },
  ],
  bcc: ["audit@example.com"],
  cc: ["billing@example.com", "finance@example.com"],
  from: { email: "receipts@mailquilt.example", name: "Acme Billing" },
  headers: {
    "In-Reply-To": "<thread-1@mailquilt.example>",
    References: "<thread-0@mailquilt.example> <thread-1@mailquilt.example>",
    "X-Entity-Ref-ID": "order-42",
  },
  html: '<p>See logo <img src="cid:logo@mailquilt.example" /></p>',
  replyTo: "support@mailquilt.example",
  subject: "Invoice #42",
  text: "See logo",
  to: "customer@example.com",
};

const AllowLocalGuard = Layer.succeed(OutboundGuard, {
  check: (_host, port) =>
    Effect.succeed(NetAddress.inetAddressFromIpStringUnsafe("127.0.0.1", port)),
});

const HeaderPairSchema = Schema.Struct({
  Name: Schema.String,
  Value: Schema.String,
});

const SesDestinationSchema = Schema.Struct({
  BccAddresses: Schema.optional(Schema.Array(Schema.String)),
  CcAddresses: Schema.optional(Schema.Array(Schema.String)),
  ToAddresses: Schema.optional(Schema.Array(Schema.String)),
});

const SesSimplePayloadSchema = Schema.fromJsonString(
  Schema.Struct({
    Content: Schema.optional(
      Schema.Struct({
        Simple: Schema.optional(
          Schema.Struct({
            Headers: Schema.optional(Schema.Array(HeaderPairSchema)),
          })
        ),
      })
    ),
    Destination: Schema.optional(SesDestinationSchema),
  })
);

const SesRawPayloadSchema = Schema.fromJsonString(
  Schema.Struct({
    Content: Schema.optional(
      Schema.Struct({
        Raw: Schema.optional(
          Schema.Struct({ Data: Schema.optional(Schema.String) })
        ),
        Simple: Schema.optional(Schema.Unknown),
      })
    ),
    Destination: Schema.optional(SesDestinationSchema),
    FromEmailAddress: Schema.optional(Schema.String),
  })
);

const PostmarkPayloadSchema = Schema.fromJsonString(
  Schema.Struct({
    Attachments: Schema.optional(
      Schema.Array(
        Schema.Struct({
          Content: Schema.String,
          ContentID: Schema.optional(Schema.String),
          ContentType: Schema.String,
          Name: Schema.String,
        })
      )
    ),
    Bcc: Schema.optional(Schema.String),
    Cc: Schema.optional(Schema.String),
    Headers: Schema.optional(Schema.Array(HeaderPairSchema)),
  })
);

const SendGridPayloadSchema = Schema.fromJsonString(
  Schema.Struct({
    attachments: Schema.optional(
      Schema.Array(
        Schema.Struct({
          content: Schema.String,
          content_id: Schema.optional(Schema.String),
          disposition: Schema.String,
          filename: Schema.String,
          type: Schema.String,
        })
      )
    ),
    headers: Schema.optional(Schema.Record(Schema.String, Schema.String)),
    personalizations: Schema.optional(
      Schema.Array(
        Schema.Struct({
          bcc: Schema.optional(
            Schema.Array(Schema.Struct({ email: Schema.String }))
          ),
          cc: Schema.optional(
            Schema.Array(Schema.Struct({ email: Schema.String }))
          ),
          to: Schema.Array(Schema.Struct({ email: Schema.String })),
        })
      )
    ),
  })
);

const startCaptureSmtpServer = () =>
  Effect.acquireRelease(
    Effect.callback<
      {
        readonly close: () => Effect.Effect<undefined>;
        readonly data: () => string;
        readonly port: number;
        readonly rcptTo: () => readonly string[];
      },
      Error
    >((resume) => {
      const rcptAddresses: string[] = [];
      let capturedData = "";

      const server = createServer((socket) => {
        let inData = false;
        let buffer = "";

        socket.write("220 localhost ESMTP\r\n");

        socket.on("data", (chunk) => {
          buffer += chunk.toString("utf-8");

          while (true) {
            if (inData) {
              const endIndex = buffer.indexOf("\r\n.\r\n");

              if (endIndex === -1) {
                return;
              }

              capturedData += buffer.slice(0, endIndex);
              buffer = buffer.slice(endIndex + 5);
              inData = false;
              socket.write("250 2.0.0 OK queued\r\n");
              continue;
            }

            const lineEnd = buffer.indexOf("\r\n");

            if (lineEnd === -1) {
              return;
            }

            const line = buffer.slice(0, lineEnd);

            buffer = buffer.slice(lineEnd + 2);

            const upper = line.toUpperCase();

            if (upper.startsWith("EHLO") || upper.startsWith("HELO")) {
              socket.write("250-localhost\r\n250 SIZE 26214400\r\n");
            } else if (upper.startsWith("MAIL FROM:")) {
              socket.write("250 OK\r\n");
            } else if (upper.startsWith("RCPT TO:")) {
              rcptAddresses.push(line.slice("RCPT TO:".length).trim());
              socket.write("250 OK\r\n");
            } else if (upper === "DATA") {
              inData = true;
              socket.write("354 Start mail input\r\n");
            } else if (upper === "QUIT") {
              socket.write("221 Bye\r\n");
              socket.end();
            } else {
              socket.write("250 OK\r\n");
            }
          }
        });
      });

      server.on("error", (error) => {
        resume(Effect.fail(error));
      });

      server.listen(0, "127.0.0.1", () => {
        const addr = server.address();

        if (addr === null || Schema.is(Schema.String)(addr)) {
          resume(Effect.fail(new Error("Unexpected server address")));

          return;
        }

        resume(
          Effect.succeed({
            close: () =>
              Effect.callback<undefined>((done) => {
                server.close(() => {
                  done(Effect.succeed(undefined));
                });
              }),
            data: () => capturedData,
            port: addr.port,
            rcptTo: () => rcptAddresses,
          })
        );
      });
    }),
    (server) => server.close()
  );

describe("OutgoingEmail parity across all 5 provider adapters", () => {
  it.effect(
    "SMTP encodes cc, bcc (in envelope only), attachments, inline CID, and custom headers",
    () =>
      Effect.scoped(
        Effect.gen(function* testSmtpParity() {
          const server = yield* startCaptureSmtpServer();

          yield* Effect.gen(function* sendViaSmtp() {
            const smtp = yield* SmtpProvider;

            yield* smtp.send(
              {
                credentials: Option.none(),
                server: {
                  host: "localhost",
                  port: server.port,
                  security: "none",
                },
              },
              {
                ...RICH_EMAIL,
                envelopeFrom: "bounces+tok@mailquilt.example",
              }
            );
          }).pipe(
            Effect.provide(
              smtpProviderLayer().pipe(Layer.provide(AllowLocalGuard))
            )
          );

          const recipients = server.rcptTo();

          assert.include(recipients, "<customer@example.com>");
          assert.include(recipients, "<billing@example.com>");
          assert.include(recipients, "<finance@example.com>");
          assert.include(recipients, "<audit@example.com>");

          const raw = server.data();

          assert.include(raw, "Cc: billing@example.com, finance@example.com");
          assert.notInclude(raw, "Bcc:");
          assert.notInclude(raw, "audit@example.com");
          assert.include(raw, "In-Reply-To: <thread-1@mailquilt.example>");
          assert.include(raw, "X-Entity-Ref-ID: order-42");
          assert.include(raw, "filename=receipt.pdf");
          assert.include(raw, "Content-Disposition: attachment");
          assert.include(raw, "Content-Disposition: inline");
          assert.include(raw, "Content-ID: <logo@mailquilt.example>");
          assert.include(raw, PDF_BASE64);
          assert.include(raw, PNG_BASE64);
        })
      )
  );

  it.effect(
    "SES uses Simple for cc/bcc/headers without attachments and switches to Raw RFC 2822 MIME with attachments without leaking Bcc",
    () =>
      Effect.gen(function* testSesParity() {
        const captured: string[] = [];

        const http = HttpClient.make((request) =>
          Effect.sync(() => {
            captured.push(
              request.body._tag === "Uint8Array"
                ? new TextDecoder("utf-8").decode(request.body.body)
                : ""
            );

            return HttpClientResponse.fromWeb(
              request,
              Response.json({ MessageId: "ses-msg-1" }, { status: 200 })
            );
          })
        );

        const layer = sesProviderLayer.pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
          Layer.provide(AllowLocalGuard)
        );

        const settings = {
          account: {
            authMode: "access-key" as const,
            configurationSetName: null,
            region: "us-east-1" as const,
            roleArn: null,
          },
          credentials: {
            accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
            secretAccessKey: Redacted.make("secret-key-value"),
          },
        };

        yield* Effect.gen(function* sendBothModes() {
          const ses = yield* SesProvider;

          const { attachments: _omitted, ...simpleEmail } = RICH_EMAIL;

          yield* ses.send(settings, simpleEmail);
          yield* ses.send(settings, RICH_EMAIL);
        }).pipe(Effect.provide(layer));

        assert.lengthOf(captured, 2);

        const simplePayload = Schema.decodeUnknownSync(SesSimplePayloadSchema)(
          captured[0] ?? "{}"
        );

        assert.deepStrictEqual(simplePayload.Destination, {
          BccAddresses: ["audit@example.com"],
          CcAddresses: ["billing@example.com", "finance@example.com"],
          ToAddresses: ["customer@example.com"],
        });
        assert.deepStrictEqual(simplePayload.Content?.Simple?.Headers, [
          { Name: "In-Reply-To", Value: "<thread-1@mailquilt.example>" },
          {
            Name: "References",
            Value: "<thread-0@mailquilt.example> <thread-1@mailquilt.example>",
          },
          { Name: "X-Entity-Ref-ID", Value: "order-42" },
        ]);

        const rawPayload = Schema.decodeUnknownSync(SesRawPayloadSchema)(
          captured[1] ?? "{}"
        );

        assert.isUndefined(rawPayload.Content?.Simple);
        assert.strictEqual(
          rawPayload.FromEmailAddress,
          "receipts@mailquilt.example"
        );
        assert.deepStrictEqual(rawPayload.Destination, {
          BccAddresses: ["audit@example.com"],
          CcAddresses: ["billing@example.com", "finance@example.com"],
          ToAddresses: ["customer@example.com"],
        });

        const rawMime = Buffer.from(
          rawPayload.Content?.Raw?.Data ?? "",
          "base64"
        ).toString("utf-8");

        assert.include(rawMime, "Cc: billing@example.com, finance@example.com");
        assert.notInclude(rawMime, "Bcc:");
        assert.notInclude(rawMime, "audit@example.com");
        assert.include(rawMime, "In-Reply-To: <thread-1@mailquilt.example>");
        assert.include(rawMime, "X-Entity-Ref-ID: order-42");
        assert.include(rawMime, "Content-ID: <logo@mailquilt.example>");
        assert.include(rawMime, "receipt.pdf");
        assert.include(rawMime, PDF_BASE64);
        assert.include(rawMime, PNG_BASE64);
      })
  );

  it.effect(
    "Mailgun sends multipart FormData with cc, bcc, attachment, inline CID, and h:* headers",
    () =>
      Effect.gen(function* testMailgunParity() {
        let capturedForm: FormData | undefined;

        const http = HttpClient.make((request) =>
          Effect.sync(() => {
            if (request.body._tag === "FormData") {
              capturedForm = request.body.formData;
            }

            return HttpClientResponse.fromWeb(
              request,
              Response.json({ id: "<mg-msg-1@example.com>" }, { status: 200 })
            );
          })
        );

        const layer = mailgunProviderLayer.pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
          Layer.provide(AllowLocalGuard)
        );

        yield* Effect.gen(function* sendViaMailgun() {
          const mailgun = yield* MailgunProvider;

          yield* mailgun.send(
            {
              account: { domain: "mg.mailquilt.example", region: "us" },
              credentials: {
                apiKey: Redacted.make("key-123"),
              },
            },
            RICH_EMAIL
          );
        }).pipe(Effect.provide(layer));

        assert.isDefined(capturedForm);

        if (capturedForm === undefined) {
          return;
        }

        assert.deepStrictEqual(capturedForm.getAll("cc"), [
          "billing@example.com",
          "finance@example.com",
        ]);
        assert.deepStrictEqual(capturedForm.getAll("bcc"), [
          "audit@example.com",
        ]);
        assert.strictEqual(
          capturedForm.get("h:In-Reply-To"),
          "<thread-1@mailquilt.example>"
        );
        assert.strictEqual(capturedForm.get("h:X-Entity-Ref-ID"), "order-42");

        const attachments = capturedForm.getAll("attachment");
        const inlines = capturedForm.getAll("inline");

        assert.lengthOf(attachments, 1);
        assert.lengthOf(inlines, 1);

        const [att] = attachments;
        const [inl] = inlines;

        assert.isTrue(att instanceof File);
        assert.isTrue(inl instanceof File);

        if (att instanceof File && inl instanceof File) {
          assert.strictEqual(att.name, "receipt.pdf");
          assert.strictEqual(att.type, "application/pdf");
          assert.deepStrictEqual(
            Buffer.from(yield* Effect.promise(() => att.arrayBuffer())),
            PDF_BYTES
          );

          assert.strictEqual(inl.name, "logo@mailquilt.example");
          assert.strictEqual(inl.type, "image/png");
          assert.deepStrictEqual(
            Buffer.from(yield* Effect.promise(() => inl.arrayBuffer())),
            PNG_BYTES
          );
        }
      })
  );

  it.effect(
    "Postmark encodes Cc, Bcc, Attachments with cid: ContentID, and Headers",
    () =>
      Effect.gen(function* testPostmarkParity() {
        let capturedBody = "";

        const http = HttpClient.make((request) =>
          Effect.sync(() => {
            if (request.body._tag === "Uint8Array") {
              capturedBody = new TextDecoder("utf-8").decode(request.body.body);
            }

            return HttpClientResponse.fromWeb(
              request,
              Response.json(
                { ErrorCode: 0, Message: "OK", MessageID: "pm-msg-1" },
                { status: 200 }
              )
            );
          })
        );

        const layer = postmarkProviderLayer.pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
          Layer.provide(AllowLocalGuard)
        );

        yield* Effect.gen(function* sendViaPostmark() {
          const postmark = yield* PostmarkProvider;

          yield* postmark.send(
            {
              account: {
                messageStream: "outbound",
                streamType: "transactional",
              },
              credentials: { serverToken: Redacted.make("pm-token-123") },
            },
            RICH_EMAIL
          );
        }).pipe(Effect.provide(layer));

        const parsed = Schema.decodeUnknownSync(PostmarkPayloadSchema)(
          capturedBody
        );

        assert.strictEqual(
          parsed.Cc,
          "billing@example.com, finance@example.com"
        );
        assert.strictEqual(parsed.Bcc, "audit@example.com");
        assert.deepStrictEqual(parsed.Headers, [
          { Name: "In-Reply-To", Value: "<thread-1@mailquilt.example>" },
          {
            Name: "References",
            Value: "<thread-0@mailquilt.example> <thread-1@mailquilt.example>",
          },
          { Name: "X-Entity-Ref-ID", Value: "order-42" },
        ]);
        assert.deepStrictEqual(parsed.Attachments, [
          {
            Content: PDF_BASE64,
            ContentType: "application/pdf",
            Name: "receipt.pdf",
          },
          {
            Content: PNG_BASE64,
            ContentID: "cid:logo@mailquilt.example",
            ContentType: "image/png",
            Name: "logo.png",
          },
        ]);
      })
  );

  it.effect(
    "SendGrid encodes personalizations[0].cc/bcc, attachments with disposition/content_id, and headers",
    () =>
      Effect.gen(function* testSendGridParity() {
        let capturedBody = "";

        const http = HttpClient.make((request) =>
          Effect.sync(() => {
            if (request.body._tag === "Uint8Array") {
              capturedBody = new TextDecoder("utf-8").decode(request.body.body);
            }

            return HttpClientResponse.fromWeb(
              request,
              new Response(null, {
                headers: { "x-message-id": "sg-msg-1" },
                status: 202,
              })
            );
          })
        );

        const layer = sendGridProviderLayer.pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
          Layer.provide(AllowLocalGuard)
        );

        yield* Effect.gen(function* sendViaSendGrid() {
          const sendGrid = yield* SendGridProvider;

          yield* sendGrid.send(
            {
              credentials: {
                apiKey: Redacted.make("SG.test-key"),
              },
            },
            RICH_EMAIL
          );
        }).pipe(Effect.provide(layer));

        const parsed = Schema.decodeUnknownSync(SendGridPayloadSchema)(
          capturedBody
        );

        assert.deepStrictEqual(parsed.personalizations, [
          {
            bcc: [{ email: "audit@example.com" }],
            cc: [
              { email: "billing@example.com" },
              { email: "finance@example.com" },
            ],
            to: [{ email: "customer@example.com" }],
          },
        ]);
        assert.deepStrictEqual(parsed.headers, {
          "In-Reply-To": "<thread-1@mailquilt.example>",
          References:
            "<thread-0@mailquilt.example> <thread-1@mailquilt.example>",
          "X-Entity-Ref-ID": "order-42",
        });
        assert.deepStrictEqual(parsed.attachments, [
          {
            content: PDF_BASE64,
            disposition: "attachment",
            filename: "receipt.pdf",
            type: "application/pdf",
          },
          {
            content: PNG_BASE64,
            content_id: "logo@mailquilt.example",
            disposition: "inline",
            filename: "logo.png",
            type: "image/png",
          },
        ]);
      })
  );

  it.effect(
    "Lettermint encodes route, cc/bcc, reply_to, attachments with content_id, headers, tags, and metadata",
    () =>
      Effect.gen(function* testLettermintParity() {
        let capturedBody = "";

        const http = HttpClient.make((request) =>
          Effect.sync(() => {
            if (request.body._tag === "Uint8Array") {
              capturedBody = new TextDecoder("utf-8").decode(request.body.body);
            }

            return HttpClientResponse.fromWeb(
              request,
              Response.json(
                { message_id: "lm-msg-1", status: "pending" },
                { status: 202 }
              )
            );
          })
        );

        const layer = lettermintProviderLayer.pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
          Layer.provide(AllowLocalGuard)
        );

        const LettermintPayloadSchema = Schema.fromJsonString(
          Schema.Struct({
            attachments: Schema.Array(
              Schema.Struct({
                content: Schema.String,
                content_id: Schema.optionalKey(Schema.String),
                content_type: Schema.String,
                filename: Schema.String,
              })
            ),
            bcc: Schema.Array(Schema.String),
            cc: Schema.Array(Schema.String),
            from: Schema.String,
            headers: Schema.Record(Schema.String, Schema.String),
            metadata: Schema.Record(Schema.String, Schema.String),
            reply_to: Schema.Array(Schema.String),
            route: Schema.String,
            subject: Schema.String,
            tags: Schema.Array(
              Schema.Struct({ name: Schema.String, value: Schema.String })
            ),
            to: Schema.Array(Schema.String),
          })
        );

        yield* Effect.gen(function* sendViaLettermint() {
          const lettermint = yield* LettermintProvider;

          yield* lettermint.send(
            {
              account: {
                broadcastRoute: "broadcast",
                sandboxRoute: null,
                transactionalRoute: "default",
              },
              credentials: {
                apiToken: Redacted.make("lm_aaaa_aaaa_aaaa_1111"),
              },
            },
            {
              ...RICH_EMAIL,
              metadata: { order_id: "ord_1111" },
              stream: "transactional",
              tags: [{ name: "kind", value: "invoice" }],
            }
          );
        }).pipe(Effect.provide(layer));

        const parsed = Schema.decodeUnknownSync(LettermintPayloadSchema)(
          capturedBody
        );

        assert.strictEqual(parsed.route, "default");
        assert.deepStrictEqual(parsed.to, ["customer@example.com"]);
        assert.deepStrictEqual(parsed.cc, [
          "billing@example.com",
          "finance@example.com",
        ]);
        assert.deepStrictEqual(parsed.bcc, ["audit@example.com"]);
        assert.deepStrictEqual(parsed.reply_to, ["support@mailquilt.example"]);
        assert.deepStrictEqual(parsed.headers, {
          "In-Reply-To": "<thread-1@mailquilt.example>",
          References:
            "<thread-0@mailquilt.example> <thread-1@mailquilt.example>",
          "X-Entity-Ref-ID": "order-42",
        });
        assert.deepStrictEqual(parsed.attachments, [
          {
            content: PDF_BASE64,
            content_type: "application/pdf",
            filename: "receipt.pdf",
          },
          {
            content: PNG_BASE64,
            content_id: "logo@mailquilt.example",
            content_type: "image/png",
            filename: "logo.png",
          },
        ]);
        assert.deepStrictEqual(parsed.tags, [
          { name: "kind", value: "invoice" },
        ]);
        assert.deepStrictEqual(parsed.metadata, { order_id: "ord_1111" });
      })
  );
});
