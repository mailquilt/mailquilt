/* oxlint-disable no-bitwise */
import { describe, expect, it } from "vitest";

import { encodeQrMatrix } from "./qr-code.ts";

const EXPECTED_FORMAT_L_MASK_0 = 0x77_c4;

const moduleAt = (
  matrix: { readonly modules: readonly boolean[]; readonly size: number },
  row: number,
  col: number
) => (matrix.modules[row * matrix.size + col] ? 1 : 0);

const readFirstFormatCopy = (matrix: {
  readonly modules: readonly boolean[];
  readonly size: number;
}) => {
  let bits = 0;

  for (let i = 0; i <= 5; i += 1) {
    bits |= moduleAt(matrix, i, 8) << i;
  }

  bits |= moduleAt(matrix, 7, 8) << 6;
  bits |= moduleAt(matrix, 8, 8) << 7;
  bits |= moduleAt(matrix, 8, 7) << 8;

  for (let i = 9; i < 15; i += 1) {
    bits |= moduleAt(matrix, 8, 14 - i) << i;
  }

  return bits;
};

const readSecondFormatCopy = (matrix: {
  readonly modules: readonly boolean[];
  readonly size: number;
}) => {
  let bits = 0;

  for (let i = 0; i < 8; i += 1) {
    bits |= moduleAt(matrix, 8, matrix.size - 1 - i) << i;
  }

  for (let i = 8; i < 15; i += 1) {
    bits |= moduleAt(matrix, matrix.size - 15 + i, 8) << i;
  }

  return bits;
};

describe("QR code encoder", () => {
  it.each([
    ["version 1 payload", "https://mailquilt.example"],
    [
      "TOTP URI payload",
      "otpauth://totp/Mailquilt:ada@example.com?secret=JBSWY3DPEHPK3PXP&issuer=Mailquilt",
    ],
  ])("writes matching standard format copies for %s", (_, text) => {
    const matrix = encodeQrMatrix(text);

    expect(matrix).not.toBeNull();

    if (matrix === null) {
      return;
    }

    const first = readFirstFormatCopy(matrix);
    const second = readSecondFormatCopy(matrix);

    expect(first).toBe(EXPECTED_FORMAT_L_MASK_0);
    expect(second).toBe(EXPECTED_FORMAT_L_MASK_0);
    expect(first).toBe(second);
  });
});
