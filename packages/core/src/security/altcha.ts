import {
  Context,
  DateTime,
  Duration,
  Effect,
  Layer,
  Option,
  Result,
  Schema,
} from "effect";
import { SecureRandom } from "effect/crypto";
import { Base64, Base64Url, Hex } from "effect/encoding";

import { decodeUtf8, encodeUtf8 } from "../shared/utf8.ts";
import type { RateLimitRule } from "./rate-limiter.ts";
import { SignedTokens } from "./signed-tokens.ts";

/** Form field name carrying the base64-encoded JSON ALTCHA proof-of-work solution. */
export const ALTCHA_FIELD_NAME = "altcha";

const ALTCHA_DEFAULT_MAX_NUMBER = 50_000;

/** Short lifetime of a minted ALTCHA challenge before expiry. */
export const ALTCHA_CHALLENGE_TTL = Duration.minutes(5);

/** Rate limit applied to `GET /subscribe/:slug/challenge` per client IP. */
export const ALTCHA_CHALLENGE_RATE_LIMIT: RateLimitRule = {
  max: 30,
  window: Duration.minutes(1),
};

const ALTCHA_MAX_ALLOWED_NUMBER = 1_000_000;
const ALTCHA_MAX_PAYLOAD_LENGTH = 4096;
const SALT_RANDOM_BYTES = 12;
const CHALLENGE_HEX_PATTERN = /^[a-f0-9]{64}$/u;
const SALT_FORMAT_PATTERN = /^[a-f0-9]{12,64}\?expires=(?<expires>\d{1,12})&$/u;

const SHA256_K = new Uint32Array([
  0x42_8a_2f_98, 0x71_37_44_91, 0xb5_c0_fb_cf, 0xe9_b5_db_a5, 0x39_56_c2_5b,
  0x59_f1_11_f1, 0x92_3f_82_a4, 0xab_1c_5e_d5, 0xd8_07_aa_98, 0x12_83_5b_01,
  0x24_31_85_be, 0x55_0c_7d_c3, 0x72_be_5d_74, 0x80_de_b1_fe, 0x9b_dc_06_a7,
  0xc1_9b_f1_74, 0xe4_9b_69_c1, 0xef_be_47_86, 0x0f_c1_9d_c6, 0x24_0c_a1_cc,
  0x2d_e9_2c_6f, 0x4a_74_84_aa, 0x5c_b0_a9_dc, 0x76_f9_88_da, 0x98_3e_51_52,
  0xa8_31_c6_6d, 0xb0_03_27_c8, 0xbf_59_7f_c7, 0xc6_e0_0b_f3, 0xd5_a7_91_47,
  0x06_ca_63_51, 0x14_29_29_67, 0x27_b7_0a_85, 0x2e_1b_21_38, 0x4d_2c_6d_fc,
  0x53_38_0d_13, 0x65_0a_73_54, 0x76_6a_0a_bb, 0x81_c2_c9_2e, 0x92_72_2c_85,
  0xa2_bf_e8_a1, 0xa8_1a_66_4b, 0xc2_4b_8b_70, 0xc7_6c_51_a3, 0xd1_92_e8_19,
  0xd6_99_06_24, 0xf4_0e_35_85, 0x10_6a_a0_70, 0x19_a4_c1_16, 0x1e_37_6c_08,
  0x27_48_77_4c, 0x34_b0_bc_b5, 0x39_1c_0c_b3, 0x4e_d8_aa_4a, 0x5b_9c_ca_4f,
  0x68_2e_6f_f3, 0x74_8f_82_ee, 0x78_a5_63_6f, 0x84_c8_78_14, 0x8c_c7_02_08,
  0x90_be_ff_fa, 0xa4_50_6c_eb, 0xbe_f9_a3_f7, 0xc6_71_78_f2,
]);

const SHA256_INIT = new Uint32Array([
  0x6a_09_e6_67, 0xbb_67_ae_85, 0x3c_6e_f3_72, 0xa5_4f_f5_3a, 0x51_0e_52_7f,
  0x9b_05_68_8c, 0x1f_83_d9_ab, 0x5b_e0_cd_19,
]);

interface BunSha256Hasher {
  readonly update: (input: string) => BunSha256Hasher;
  readonly digest: (encoding: "hex") => string;
}

type BunCryptoHasherConstructor = new (algorithm: "sha256") => BunSha256Hasher;

const BunRuntimeHost = Schema.Struct({
  Bun: Schema.Struct({
    CryptoHasher: Schema.Unknown,
  }),
});

const decodeBunRuntimeHost = Schema.decodeUnknownOption(BunRuntimeHost);

const isBunCryptoHasherConstructor = (
  value: unknown
): value is BunCryptoHasherConstructor => typeof value === "function";

const resolveBunCryptoHasher = () => {
  const host = decodeBunRuntimeHost(globalThis);

  if (Option.isNone(host)) {
    return;
  }

  const candidate = host.value.Bun.CryptoHasher;

  return isBunCryptoHasherConstructor(candidate) ? candidate : undefined;
};

const bunCryptoHasher = resolveBunCryptoHasher();

let cachedSecureRandom: SecureRandom.SecureRandom["Service"] | undefined;

const getSecureRandomService = () => {
  if (cachedSecureRandom === undefined) {
    const context = Effect.runSync(
      Effect.scoped(Layer.build(SecureRandom.layerWebCrypto))
    );

    cachedSecureRandom = Context.get(context, SecureRandom.SecureRandom);
  }

  return cachedSecureRandom;
};

/* oxlint-disable no-bitwise -- Pure-JS FIPS 180-4 SHA-256 fallback uses 32-bit bitwise operations. */
const rotr32 = (value: number, bits: number) =>
  (value >>> bits) | (value << (32 - bits));

const expandSha256Schedule = (
  view: DataView,
  offset: number,
  w: Uint32Array
) => {
  for (let i = 0; i < 16; i += 1) {
    w[i] = view.getUint32(offset + i * 4, false);
  }

  for (let i = 16; i < 64; i += 1) {
    const w15 = w[i - 15] ?? 0;
    const w2 = w[i - 2] ?? 0;
    const s0 = rotr32(w15, 7) ^ rotr32(w15, 18) ^ (w15 >>> 3);
    const s1 = rotr32(w2, 17) ^ rotr32(w2, 19) ^ (w2 >>> 10);
    w[i] = ((w[i - 16] ?? 0) + s0 + (w[i - 7] ?? 0) + s1) >>> 0;
  }
};

const compressSha256Block = (hash: Uint32Array, w: Uint32Array) => {
  let a = hash[0] ?? 0;
  let b = hash[1] ?? 0;
  let c = hash[2] ?? 0;
  let d = hash[3] ?? 0;
  let e = hash[4] ?? 0;
  let f = hash[5] ?? 0;
  let g = hash[6] ?? 0;
  let h = hash[7] ?? 0;

  for (let i = 0; i < 64; i += 1) {
    const s1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
    const ch = (e & f) ^ (~e & g);
    const temp1 = (h + s1 + ch + (SHA256_K[i] ?? 0) + (w[i] ?? 0)) >>> 0;
    const s0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
    const maj = (a & b) ^ (a & c) ^ (b & c);
    const temp2 = (s0 + maj) >>> 0;

    h = g;
    g = f;
    f = e;
    e = (d + temp1) >>> 0;
    d = c;
    c = b;
    b = a;
    a = (temp1 + temp2) >>> 0;
  }

  hash[0] = ((hash[0] ?? 0) + a) >>> 0;
  hash[1] = ((hash[1] ?? 0) + b) >>> 0;
  hash[2] = ((hash[2] ?? 0) + c) >>> 0;
  hash[3] = ((hash[3] ?? 0) + d) >>> 0;
  hash[4] = ((hash[4] ?? 0) + e) >>> 0;
  hash[5] = ((hash[5] ?? 0) + f) >>> 0;
  hash[6] = ((hash[6] ?? 0) + g) >>> 0;
  hash[7] = ((hash[7] ?? 0) + h) >>> 0;
};

const sha256HexPureJs = (input: string) => {
  const bytes = encodeUtf8(input);
  const bitLen = bytes.byteLength * 8;
  const paddedLength = Math.ceil((bytes.byteLength + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLength);
  padded.set(bytes, 0);
  padded[bytes.byteLength] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLength - 8, Math.floor(bitLen / 0x1_00_00_00_00), false);
  view.setUint32(paddedLength - 4, bitLen >>> 0, false);

  const hash = new Uint32Array(SHA256_INIT);
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLength; offset += 64) {
    expandSha256Schedule(view, offset, w);
    compressSha256Block(hash, w);
  }

  let hex = "";

  for (const word of hash) {
    hex += word.toString(16).padStart(8, "0");
  }

  return hex;
};
/* oxlint-enable no-bitwise */

/** Computes a lowercase 64-character SHA-256 hex digest synchronously. */
export const sha256HexSync = (input: string) =>
  bunCryptoHasher === undefined
    ? sha256HexPureJs(input)
    : new bunCryptoHasher("sha256").update(input).digest("hex");

const constantTimeEqualStrings = (left: string, right: string) => {
  if (left.length !== right.length) {
    return false;
  }

  let diff = 0;

  for (let i = 0; i < left.length; i += 1) {
    // oxlint-disable-next-line no-bitwise -- constant-time comparison accumulates XOR differences.
    diff |= (left.codePointAt(i) ?? 0) ^ (right.codePointAt(i) ?? 0);
  }

  return diff === 0;
};

/** ALTCHA v1 proof-of-work challenge returned by `GET /subscribe/:slug/challenge`. */
export const AltchaChallengeSchema = Schema.Struct({
  algorithm: Schema.Literal("SHA-256"),
  challenge: Schema.String.check(Schema.isPattern(CHALLENGE_HEX_PATTERN)),
  maxnumber: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(0),
    Schema.isLessThanOrEqualTo(ALTCHA_MAX_ALLOWED_NUMBER)
  ),
  salt: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(256)),
  signature: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
});

export type AltchaChallenge = typeof AltchaChallengeSchema.Type;

const AltchaSolutionSchema = Schema.Struct({
  algorithm: Schema.Literal("SHA-256"),
  challenge: Schema.String.check(Schema.isPattern(CHALLENGE_HEX_PATTERN)),
  number: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(0),
    Schema.isLessThanOrEqualTo(ALTCHA_MAX_ALLOWED_NUMBER)
  ),
  salt: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(256)),
  signature: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
});

const decodeAltchaSolutionJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(AltchaSolutionSchema)
);

const randomNonNegativeInt = (maxInclusive: number) =>
  Effect.gen(function* drawRandomInt() {
    if (maxInclusive <= 0) {
      return 0;
    }

    const random = getSecureRandomService();
    const bytes = yield* random.randomBytes(4);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const value = view.getUint32(0, false);

    return value % (maxInclusive + 1);
  });

/**
 * Mints a fresh self-hosted ALTCHA v1 proof-of-work challenge signed with
 * `SignedTokens` (`purpose: "altcha-challenge"`, ADR 0016 & ADR 0033).
 */
export const createAltchaChallenge = (options?: {
  readonly maxNumber?: number;
}) =>
  Effect.gen(function* mintAltchaChallenge() {
    const tokens = yield* SignedTokens;
    const now = yield* DateTime.now;
    const maxNumber = options?.maxNumber ?? ALTCHA_DEFAULT_MAX_NUMBER;

    const expiresAt = DateTime.addDuration(now, ALTCHA_CHALLENGE_TTL);
    const expiresSeconds = Math.floor(DateTime.toEpochMillis(expiresAt) / 1000);

    const random = getSecureRandomService();
    const saltBytes = yield* random.randomBytes(SALT_RANDOM_BYTES);
    const salt = `${Hex.encode(saltBytes)}?expires=${expiresSeconds}&`;
    const secretNumber = yield* randomNonNegativeInt(maxNumber);
    const challenge = sha256HexSync(`${salt}${secretNumber}`);

    const signature = yield* tokens.sign("altcha-challenge", challenge, {
      expiresAt,
    });

    return {
      algorithm: "SHA-256",
      challenge,
      maxnumber: maxNumber,
      salt,
      signature,
    } satisfies AltchaChallenge;
  });

const decodeBase64Payload = (raw: string) => {
  const std = Base64.decode(raw);

  if (Result.isSuccess(std)) {
    return Option.some(decodeUtf8(std.success));
  }

  const url = Base64Url.decode(raw);

  if (Result.isSuccess(url)) {
    return Option.some(decodeUtf8(url.success));
  }

  return Option.none<string>();
};

const parseSaltExpiryMillis = (salt: string) => {
  const match = SALT_FORMAT_PATTERN.exec(salt);
  const rawExpires = match?.groups?.expires;

  if (rawExpires === undefined) {
    return null;
  }

  const seconds = Number(rawExpires);

  if (!Number.isSafeInteger(seconds) || seconds <= 0) {
    return null;
  }

  return seconds * 1000;
};

/**
 * Verifies a base64-encoded ALTCHA v1 solution payload: checks JSON structure,
 * `SignedTokens` HMAC signature and expiry (`purpose: "altcha-challenge"`),
 * salt expiry against `DateTime.now`, SHA-256 proof-of-work match, and atomic
 * single-use replay prevention via `consumeChallenge`.
 */
export const verifyAltchaPayload = (
  encodedPayload: string,
  consumeChallenge: (
    challengeHash: string,
    expiresAt: DateTime.Utc
  ) => Effect.Effect<boolean>
) =>
  Effect.gen(function* verifyAltcha() {
    const trimmed = encodedPayload.trim();

    if (trimmed === "" || trimmed.length > ALTCHA_MAX_PAYLOAD_LENGTH) {
      return false;
    }

    const decodedJson = decodeBase64Payload(trimmed);

    if (Option.isNone(decodedJson)) {
      return false;
    }

    const parsed = decodeAltchaSolutionJson(decodedJson.value);

    if (Option.isNone(parsed)) {
      return false;
    }

    const solution = parsed.value;
    const saltExpiresMs = parseSaltExpiryMillis(solution.salt);

    if (saltExpiresMs === null) {
      return false;
    }

    const saltExpiresAt = DateTime.make(saltExpiresMs);

    if (Option.isNone(saltExpiresAt)) {
      return false;
    }

    const now = yield* DateTime.now;

    if (!DateTime.isLessThan(now, saltExpiresAt.value)) {
      return false;
    }

    const tokens = yield* SignedTokens;

    const verifiedChallenge = yield* tokens
      .verify("altcha-challenge", solution.signature)
      .pipe(Effect.option);

    if (Option.isNone(verifiedChallenge)) {
      return false;
    }

    if (
      !constantTimeEqualStrings(verifiedChallenge.value, solution.challenge)
    ) {
      return false;
    }

    const computed = sha256HexSync(`${solution.salt}${solution.number}`);

    if (!constantTimeEqualStrings(computed, solution.challenge)) {
      return false;
    }

    const maxExpiresAt = DateTime.addDuration(now, ALTCHA_CHALLENGE_TTL);

    const consumeExpiresAt = DateTime.isLessThan(
      saltExpiresAt.value,
      maxExpiresAt
    )
      ? saltExpiresAt.value
      : maxExpiresAt;

    const consumed = yield* consumeChallenge(
      solution.challenge,
      consumeExpiresAt
    );

    return consumed;
  });

/** Solves an `AltchaChallenge` and returns the base64-encoded submission payload. */
export const solveAltchaChallenge = (challenge: AltchaChallenge) => {
  for (let number = 0; number <= challenge.maxnumber; number += 1) {
    const hash = sha256HexSync(`${challenge.salt}${number}`);

    if (hash === challenge.challenge) {
      return Base64.encode(
        JSON.stringify({
          algorithm: challenge.algorithm,
          challenge: challenge.challenge,
          number,
          salt: challenge.salt,
          signature: challenge.signature,
        })
      );
    }
  }

  return null;
};

/**
 * Self-hosted, zero-cookie, WCAG 2.2 AA accessible ALTCHA v1 proof-of-work
 * solver script served directly from Mailquilt under a content-hashed path
 * (ADR 0033). Uses a pure-JS chunked FIPS 180-4 SHA-256 solver so it runs with
 * zero third-party network requests, works under strict `'self'` CSP without
 * `'unsafe-inline'`, and works on both HTTPS and plain-HTTP self-hosted LANs.
 */
export const SIGNUP_ALTCHA_SCRIPT = `{const K=[1116352408,1899447441,3049323471,3921009573,961987163,1508970993,2453635748,2870763221,3624381080,310598401,607225278,1426881987,1925078388,2162078206,2614888103,3248222580,3835390401,4022224774,264347078,604807628,770255983,1249150122,1555081692,1996064986,2554220882,2821834349,2952996808,3210313671,3336571891,3584528711,113926993,338241895,666307205,773529912,1294757372,1396182291,1695183700,1986661051,2177026350,2456956037,2730485921,2820302411,3259730800,3345764771,3516065817,3600352804,4094571909,275423344,430227734,506948616,659060556,883997877,958139571,1322822218,1537002063,1747873779,1955562222,2024104815,2227730452,2361852424,2428436474,2756734187,3204031479,3329325298];const te=new TextEncoder();const rotr=(x,n)=>(x>>>n)|(x<<(32-n));const sha256=(s)=>{const b=te.encode(s);const bl=b.length*8;const pl=Math.ceil((b.length+9)/64)*64;const p=new Uint8Array(pl);p.set(b,0);p[b.length]=128;const dv=new DataView(p.buffer);dv.setUint32(pl-8,Math.floor(bl/4294967296),false);dv.setUint32(pl-4,bl>>>0,false);const H=[1779033703,3144134277,1013904242,2773480762,1359893119,2600822924,528734635,1541459225];const W=new Uint32Array(64);for(let o=0;o<pl;o+=64){for(let i=0;i<16;i++)W[i]=dv.getUint32(o+i*4,false);for(let i=16;i<64;i++){const x=W[i-15],y=W[i-2];W[i]=(W[i-16]+(rotr(x,7)^rotr(x,18)^(x>>>3))+W[i-7]+(rotr(y,17)^rotr(y,19)^(y>>>10)))>>>0}let a=H[0],c0=H[1],c1=H[2],d=H[3],e=H[4],f=H[5],g=H[6],h=H[7];for(let i=0;i<64;i++){const t1=(h+(rotr(e,6)^rotr(e,11)^rotr(e,25))+((e&f)^(~e&g))+K[i]+W[i])>>>0;const t2=((rotr(a,2)^rotr(a,13)^rotr(a,22))+((a&c0)^(a&c1)^(c0&c1)))>>>0;h=g;g=f;f=e;e=(d+t1)>>>0;d=c1;c1=c0;c0=a;a=(t1+t2)>>>0}H[0]=(H[0]+a)>>>0;H[1]=(H[1]+c0)>>>0;H[2]=(H[2]+c1)>>>0;H[3]=(H[3]+d)>>>0;H[4]=(H[4]+e)>>>0;H[5]=(H[5]+f)>>>0;H[6]=(H[6]+g)>>>0;H[7]=(H[7]+h)>>>0}let out="";for(let i=0;i<8;i++)out+=H[i].toString(16).padStart(8,"0");return out};const solveChunked=(ch)=>new Promise((resolve)=>{let n=0;const max=Math.min(Number(ch.maxnumber)||50000,1000000);const step=()=>{const end=Math.min(n+2000,max);for(;n<=end;n++){if(sha256(ch.salt+String(n))===ch.challenge){resolve(n);return}}if(n>max){resolve(null);return}setTimeout(step,0)};step()});const mount=(el)=>{if(el.getAttribute("data-altcha-ready")==="1")return;el.setAttribute("data-altcha-ready","1");const url=el.getAttribute("data-challenge-url");if(!url)return;const fieldName=el.getAttribute("data-field-name")||"altcha";const labelTxt=el.getAttribute("data-label")||"I’m not a robot";const verifyingTxt=el.getAttribute("data-verifying")||"Verifying…";const verifiedTxt=el.getAttribute("data-verified")||"Verified";const errorTxt=el.getAttribute("data-error")||"Verification failed. Try again.";const checkId="mq-altcha-check-"+Math.random().toString(36).slice(2,8);el.replaceChildren();const hidden=document.createElement("input");hidden.type="hidden";hidden.name=fieldName;hidden.value="";const row=document.createElement("label");row.className="mq-altcha-row";row.setAttribute("for",checkId);const cb=document.createElement("input");cb.type="checkbox";cb.id=checkId;cb.className="mq-altcha-check";const labelSpan=document.createElement("span");labelSpan.className="mq-altcha-label";labelSpan.textContent=labelTxt;const status=document.createElement("span");status.className="mq-altcha-status";status.setAttribute("role","status");status.setAttribute("aria-live","polite");row.append(cb,labelSpan);el.append(hidden,row,status);let solving=false;let solvePromise=null;let pendingSubmit=false;let submitQueued=false;const setState=(st,msg)=>{el.setAttribute("data-state",st);status.textContent=msg};const run=()=>{if(hidden.value)return Promise.resolve(true);if(solving&&solvePromise)return solvePromise;solving=true;cb.setAttribute("aria-disabled","true");cb.checked=true;setState("verifying",verifyingTxt);solvePromise=(async()=>{try{const res=await fetch(url,{credentials:"omit",headers:{Accept:"application/json"}});if(!res.ok)throw new Error("HTTP "+res.status);const ch=await res.json();if(!ch||ch.algorithm!=="SHA-256"||typeof ch.challenge!=="string"||typeof ch.salt!=="string"||typeof ch.signature!=="string")throw new Error("Invalid challenge");const num=await solveChunked(ch);if(num===null)throw new Error("Unsolved");hidden.value=btoa(JSON.stringify({algorithm:ch.algorithm,challenge:ch.challenge,number:num,salt:ch.salt,signature:ch.signature}));cb.checked=true;cb.removeAttribute("aria-disabled");setState("verified",verifiedTxt);return true}catch{hidden.value="";cb.checked=false;cb.removeAttribute("aria-disabled");setState("error",errorTxt);return false}finally{solving=false;solvePromise=null}})();return solvePromise};cb.addEventListener("click",(ev)=>{if(solving||hidden.value)ev.preventDefault()});cb.addEventListener("change",()=>{if(solving){cb.checked=true;return}if(cb.checked&&!hidden.value){void run()}else if(!cb.checked&&hidden.value){cb.checked=true}});const form=el.closest("form");if(form){form.addEventListener("submit",(ev)=>{if(hidden.value||pendingSubmit)return;ev.preventDefault();if(submitQueued)return;submitQueued=true;void run().then((ok)=>{submitQueued=false;if(ok){pendingSubmit=true;if(typeof form.requestSubmit==="function"){form.requestSubmit()}else{form.submit()}}else{cb.focus()}})})}};const init=()=>{const nodes=document.querySelectorAll(".mq-altcha[data-challenge-url]");for(const node of nodes)mount(node)};if(document.readyState==="loading"){document.addEventListener("DOMContentLoaded",init)}else{init()}}`;

/** Content-hashed immutable path serving `SIGNUP_ALTCHA_SCRIPT`. */
export const SIGNUP_ALTCHA_SCRIPT_PATH: `/public-signup-altcha.${string}.js` = `/public-signup-altcha.${sha256HexSync(SIGNUP_ALTCHA_SCRIPT).slice(0, 12)}.js`;
