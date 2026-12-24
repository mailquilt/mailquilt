import type {
  AddressVerificationStatus,
  AddressVerificationVendor,
} from "@repo/domain";
import {
  AddressVerificationUnavailable,
  InvalidIntegrationApiKey,
} from "@repo/domain";
import { Context, Effect, Layer, Redacted, Ref } from "effect";

import { AddressVerifier } from "./address-verifier.ts";

/** One verification call recorded by `RecordingAddressVerifierLive`. */
export interface RecordedVerificationCall {
  readonly apiKey: string;
  readonly email: string;
  readonly vendor: AddressVerificationVendor;
}

/** One credential validation call recorded by `RecordingAddressVerifierLive`. */
export interface RecordedCredentialValidationCall {
  readonly apiKey: string;
  readonly vendor: AddressVerificationVendor;
}

type ScriptedVerifyResponse =
  | { readonly kind: "verdict"; readonly verdict: AddressVerificationStatus }
  | { readonly kind: "invalid-key"; readonly detail: string }
  | { readonly kind: "unavailable"; readonly detail: string };

type ScriptedValidateResponse =
  | { readonly kind: "ok" }
  | { readonly kind: "invalid-key"; readonly detail: string }
  | { readonly kind: "unavailable"; readonly detail: string };

interface AddressVerifierState {
  readonly defaultValidate: ScriptedValidateResponse;
  readonly defaultVerdict: AddressVerificationStatus;
  readonly validateByKey: ReadonlyMap<string, ScriptedValidateResponse>;
  readonly validateCalls: readonly RecordedCredentialValidationCall[];
  readonly verifyByEmail: ReadonlyMap<string, ScriptedVerifyResponse>;
  readonly verifyCalls: readonly RecordedVerificationCall[];
}

const INITIAL_STATE: AddressVerifierState = {
  defaultValidate: { kind: "ok" },
  defaultVerdict: "valid",
  validateByKey: new Map(),
  validateCalls: [],
  verifyByEmail: new Map(),
  verifyCalls: [],
};

/** Test control & recording service for the fake `AddressVerifier` port. */
export class AddressVerifierOutbox extends Context.Service<
  AddressVerifierOutbox,
  {
    readonly clear: Effect.Effect<void>;
    readonly failNextValidate: (
      response: Exclude<ScriptedValidateResponse, { readonly kind: "ok" }>
    ) => Effect.Effect<void>;
    readonly rejectApiKey: (
      apiKey: string,
      detail?: string
    ) => Effect.Effect<void>;
    readonly setEmailFailure: (
      email: string,
      kind: "invalid-key" | "unavailable",
      detail?: string
    ) => Effect.Effect<void>;
    readonly setEmailVerdict: (
      email: string,
      verdict: AddressVerificationStatus
    ) => Effect.Effect<void>;
    readonly validateCalls: Effect.Effect<
      readonly RecordedCredentialValidationCall[]
    >;
    readonly verifyCalls: Effect.Effect<readonly RecordedVerificationCall[]>;
  }
>()("@repo/core/testing/AddressVerifierOutbox") {}

/** Fake `AddressVerifier` Layer that records calls and returns scripted verdicts. */
export const RecordingAddressVerifierLive = Layer.effectContext(
  Effect.gen(function* recordingAddressVerifier() {
    const state = yield* Ref.make<AddressVerifierState>(INITIAL_STATE);

    return Context.make(AddressVerifier, {
      validateCredentials: (vendor, apiKey) =>
        Effect.gen(function* runValidate() {
          const rawKey = Redacted.value(apiKey);

          const current = yield* Ref.modify(state, (prev) => [
            prev,
            {
              ...prev,
              validateCalls: [
                ...prev.validateCalls,
                { apiKey: rawKey, vendor },
              ],
            },
          ]);

          const specific =
            current.validateByKey.get(rawKey) ?? current.defaultValidate;

          if (specific.kind === "invalid-key") {
            return yield* new InvalidIntegrationApiKey({
              detail: specific.detail,
            });
          }

          if (specific.kind === "unavailable") {
            return yield* new AddressVerificationUnavailable({
              detail: specific.detail,
            });
          }
        }),
      verify: (vendor, apiKey, email) =>
        Effect.gen(function* runVerify() {
          const rawKey = Redacted.value(apiKey);

          const current = yield* Ref.modify(state, (prev) => [
            prev,
            {
              ...prev,
              verifyCalls: [
                ...prev.verifyCalls,
                { apiKey: rawKey, email, vendor },
              ],
            },
          ]);

          const specific = current.verifyByEmail.get(email.toLowerCase());

          if (specific === undefined) {
            return current.defaultVerdict;
          }

          if (specific.kind === "invalid-key") {
            return yield* new InvalidIntegrationApiKey({
              detail: specific.detail,
            });
          }

          if (specific.kind === "unavailable") {
            return yield* new AddressVerificationUnavailable({
              detail: specific.detail,
            });
          }

          return specific.verdict;
        }),
    }).pipe(
      Context.add(AddressVerifierOutbox, {
        clear: Ref.set(state, INITIAL_STATE),
        failNextValidate: (response) =>
          Ref.update(state, (prev) => ({
            ...prev,
            defaultValidate: response,
          })),
        rejectApiKey: (apiKey, detail = "Invalid API key.") =>
          Ref.update(state, (prev) => {
            const next = new Map(prev.validateByKey);

            next.set(apiKey, { detail, kind: "invalid-key" });

            return { ...prev, validateByKey: next };
          }),
        setEmailFailure: (email, kind, detail = "Vendor error.") =>
          Ref.update(state, (prev) => {
            const next = new Map(prev.verifyByEmail);

            next.set(email.toLowerCase(), { detail, kind });

            return { ...prev, verifyByEmail: next };
          }),
        setEmailVerdict: (email, verdict) =>
          Ref.update(state, (prev) => {
            const next = new Map(prev.verifyByEmail);

            next.set(email.toLowerCase(), { kind: "verdict", verdict });

            return { ...prev, verifyByEmail: next };
          }),
        validateCalls: Ref.get(state).pipe(
          Effect.map((current) => current.validateCalls)
        ),
        verifyCalls: Ref.get(state).pipe(
          Effect.map((current) => current.verifyCalls)
        ),
      })
    );
  })
);
