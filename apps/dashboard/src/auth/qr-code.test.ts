/* oxlint-disable no-bitwise */
import { describe, expect, it } from "vitest";

import { encodeQrMatrix } from "./qr-code.ts";
import type { QrMatrix } from "./qr-code.ts";

const EXPECTED_FORMAT_L_MASK_0 = 0x77_c4;

interface VersionLayout {
  readonly version: number;
  readonly totalCodewords: number;
  readonly ecCodewordsPerBlock: number;
  readonly numBlocks: number;
  readonly alignmentPositions: readonly number[];
  readonly versionInfoBits?: number;
}

const VERSION_LAYOUTS: readonly VersionLayout[] = [
  {
    alignmentPositions: [],
    ecCodewordsPerBlock: 7,
    numBlocks: 1,
    totalCodewords: 26,
    version: 1,
  },
  {
    alignmentPositions: [6, 18],
    ecCodewordsPerBlock: 10,
    numBlocks: 1,
    totalCodewords: 44,
    version: 2,
  },
  {
    alignmentPositions: [6, 22],
    ecCodewordsPerBlock: 15,
    numBlocks: 1,
    totalCodewords: 70,
    version: 3,
  },
  {
    alignmentPositions: [6, 26],
    ecCodewordsPerBlock: 20,
    numBlocks: 1,
    totalCodewords: 100,
    version: 4,
  },
  {
    alignmentPositions: [6, 30],
    ecCodewordsPerBlock: 26,
    numBlocks: 1,
    totalCodewords: 134,
    version: 5,
  },
  {
    alignmentPositions: [6, 34],
    ecCodewordsPerBlock: 18,
    numBlocks: 2,
    totalCodewords: 172,
    version: 6,
  },
  {
    alignmentPositions: [6, 22, 38],
    ecCodewordsPerBlock: 20,
    numBlocks: 2,
    totalCodewords: 196,
    version: 7,
    versionInfoBits: 0x0_7c_94,
  },
  {
    alignmentPositions: [6, 24, 42],
    ecCodewordsPerBlock: 24,
    numBlocks: 2,
    totalCodewords: 242,
    version: 8,
    versionInfoBits: 0x0_85_bc,
  },
  {
    alignmentPositions: [6, 26, 46],
    ecCodewordsPerBlock: 30,
    numBlocks: 2,
    totalCodewords: 292,
    version: 9,
    versionInfoBits: 0x0_9a_99,
  },
  {
    alignmentPositions: [6, 28, 50],
    ecCodewordsPerBlock: 18,
    numBlocks: 4,
    totalCodewords: 346,
    version: 10,
    versionInfoBits: 0x0_a4_d3,
  },
];

const moduleAt = (matrix: QrMatrix, row: number, col: number) =>
  matrix.modules[row * matrix.size + col] ? 1 : 0;

const readFirstFormatCopy = (matrix: QrMatrix) => {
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

const readSecondFormatCopy = (matrix: QrMatrix) => {
  let bits = 0;

  for (let i = 0; i < 8; i += 1) {
    bits |= moduleAt(matrix, 8, matrix.size - 1 - i) << i;
  }

  for (let i = 8; i < 15; i += 1) {
    bits |= moduleAt(matrix, matrix.size - 15 + i, 8) << i;
  }

  return bits;
};

const readVersionInfoCopies = (matrix: QrMatrix) => {
  let bottomLeft = 0;
  let topRight = 0;

  for (let i = 0; i < 18; i += 1) {
    const a = matrix.size - 11 + (i % 3);
    const b = Math.floor(i / 3);
    bottomLeft |= moduleAt(matrix, a, b) << i;
    topRight |= moduleAt(matrix, b, a) << i;
  }

  return { bottomLeft, topRight };
};

const buildFunctionMask = (layout: VersionLayout) => {
  const size = layout.version * 4 + 17;
  const isFunction = Array.from({ length: size * size }, () => false);

  const mark = (row: number, col: number) => {
    if (row >= 0 && col >= 0 && row < size && col < size) {
      isFunction[row * size + col] = true;
    }
  };

  const markFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        mark(top + dr, left + dc);
      }
    }
  };

  markFinder(0, 0);
  markFinder(0, size - 7);
  markFinder(size - 7, 0);

  for (let i = 0; i < size; i += 1) {
    mark(6, i);
    mark(i, 6);
  }

  for (let i = 0; i <= 8; i += 1) {
    mark(i, 8);
    mark(8, i);
  }

  for (let i = 0; i < 8; i += 1) {
    mark(8, size - 1 - i);
    mark(size - 1 - i, 8);
  }

  const positions = layout.alignmentPositions;

  for (let i = 0; i < positions.length; i += 1) {
    for (let j = 0; j < positions.length; j += 1) {
      const isCorner =
        (i === 0 && j === 0) ||
        (i === 0 && j === positions.length - 1) ||
        (i === positions.length - 1 && j === 0);

      if (isCorner) {
        continue;
      }

      const centerR = positions[i] ?? 0;
      const centerC = positions[j] ?? 0;

      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          mark(centerR + dr, centerC + dc);
        }
      }
    }
  }

  if (layout.version >= 7) {
    for (let i = 0; i < 18; i += 1) {
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      mark(a, b);
      mark(b, a);
    }
  }

  return isFunction;
};

const extractCodewords = (matrix: QrMatrix, layout: VersionLayout) => {
  const isFunction = buildFunctionMask(layout);
  const bits: number[] = [];
  let upward = true;

  for (let right = matrix.size - 1; right >= 1; right -= 2) {
    if (right === 6) {
      right = 5;
    }

    for (let step = 0; step < matrix.size; step += 1) {
      const row = upward ? matrix.size - 1 - step : step;

      for (let dx = 0; dx < 2; dx += 1) {
        const col = right - dx;
        const index = row * matrix.size + col;

        if (isFunction[index]) {
          continue;
        }

        const masked = matrix.modules[index] ? 1 : 0;
        const unmasked = (row + col) % 2 === 0 ? masked ^ 1 : masked;
        bits.push(unmasked);
      }
    }

    upward = !upward;
  }

  const codewords: number[] = [];

  for (let i = 0; i + 8 <= layout.totalCodewords * 8; i += 8) {
    let byte = 0;

    for (let j = 0; j < 8; j += 1) {
      byte = (byte << 1) | (bits[i + j] ?? 0);
    }

    codewords.push(byte);
  }

  return codewords;
};

const gfMul = (a: number, b: number) => {
  let x = a;
  let y = b;
  let result = 0;

  while (y > 0) {
    if ((y & 1) !== 0) {
      result ^= x;
    }

    x <<= 1;

    if ((x & 0x1_00) !== 0) {
      x ^= 0x1_1d;
    }

    y >>= 1;
  }

  return result;
};

const evalPoly = (coeffs: readonly number[], x: number) => {
  let acc = 0;

  for (const coeff of coeffs) {
    acc = gfMul(acc, x) ^ coeff;
  }

  return acc;
};

const decodeBlocksAndCheckSyndromes = (
  interleaved: readonly number[],
  layout: VersionLayout
) => {
  const dataCodewords =
    layout.totalCodewords - layout.ecCodewordsPerBlock * layout.numBlocks;

  const shortLen = Math.floor(dataCodewords / layout.numBlocks);
  const longBlocks = dataCodewords % layout.numBlocks;
  const shortBlocks = layout.numBlocks - longBlocks;

  const dataBlocks: number[][] = Array.from(
    { length: layout.numBlocks },
    () => []
  );

  let cursor = 0;

  for (let i = 0; i < shortLen + (longBlocks > 0 ? 1 : 0); i += 1) {
    for (let b = 0; b < layout.numBlocks; b += 1) {
      const len = shortLen + (b >= shortBlocks ? 1 : 0);

      if (i < len) {
        dataBlocks[b]?.push(interleaved[cursor] ?? 0);
        cursor += 1;
      }
    }
  }

  const ecBlocks: number[][] = Array.from(
    { length: layout.numBlocks },
    () => []
  );

  for (let i = 0; i < layout.ecCodewordsPerBlock; i += 1) {
    for (let b = 0; b < layout.numBlocks; b += 1) {
      ecBlocks[b]?.push(interleaved[cursor] ?? 0);
      cursor += 1;
    }
  }

  const nonZeroSyndromes: number[] = [];

  for (let b = 0; b < layout.numBlocks; b += 1) {
    const fullBlock = [...(dataBlocks[b] ?? []), ...(ecBlocks[b] ?? [])];
    let root = 1;

    for (let s = 0; s < layout.ecCodewordsPerBlock; s += 1) {
      const syndrome = evalPoly(fullBlock, root);

      if (syndrome !== 0) {
        nonZeroSyndromes.push(syndrome);
      }

      root = gfMul(root, 2);
    }
  }

  return { dataCodewords: dataBlocks.flat(), nonZeroSyndromes };
};

const decodeByteModePayload = (
  dataCodewords: readonly number[],
  version: number
) => {
  const bits: number[] = [];

  for (const byte of dataCodewords) {
    for (let i = 7; i >= 0; i -= 1) {
      bits.push((byte >>> i) & 1);
    }
  }

  const readBits = (offset: number, length: number) => {
    let val = 0;

    for (let i = 0; i < length; i += 1) {
      val = (val << 1) | (bits[offset + i] ?? 0);
    }

    return val;
  };

  const mode = readBits(0, 4);
  const countLength = version <= 9 ? 8 : 16;
  const byteCount = readBits(4, countLength);
  const payload = new Uint8Array(byteCount);
  let bitOffset = 4 + countLength;

  for (let i = 0; i < byteCount; i += 1) {
    payload[i] = readBits(bitOffset, 8);
    bitOffset += 8;
  }

  return { mode, text: new TextDecoder().decode(payload) };
};

describe("QR code encoder", () => {
  it.each([
    ["version 1 payload", "otpauth://totp/a", 1],
    ["version 2 payload", "https://mailquilt.example", 2],
    [
      "TOTP URI payload",
      "otpauth://totp/Mailquilt:ada@example.com?secret=JBSWY3DPEHPK3PXP&issuer=Mailquilt",
      5,
    ],
    [
      "version 7 multi-block payload",
      "otpauth://totp/Mailquilt:long-account-name@example.com?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Mailquilt&algorithm=SHA1&digits=6&period=30",
      7,
    ],
  ])(
    "encodes valid format bits, unmasked Byte-mode payload, and zero-syndrome Reed-Solomon ECC for %s",
    (_, text, expectedVersion) => {
      const matrix = encodeQrMatrix(text);
      const layout = VERSION_LAYOUTS.find((v) => v.version === expectedVersion);

      if (matrix === null || layout === undefined) {
        throw new Error(`Expected QR matrix for version ${expectedVersion}`);
      }

      const interleaved = extractCodewords(matrix, layout);

      const { dataCodewords, nonZeroSyndromes } = decodeBlocksAndCheckSyndromes(
        interleaved,
        layout
      );

      const decoded = decodeByteModePayload(dataCodewords, expectedVersion);

      expect({
        darkModule: moduleAt(matrix, matrix.size - 8, 8),
        decodedMode: decoded.mode,
        decodedText: decoded.text,
        finderCenters: [
          moduleAt(matrix, 3, 3),
          moduleAt(matrix, 3, matrix.size - 4),
          moduleAt(matrix, matrix.size - 4, 3),
        ],
        formatFirst: readFirstFormatCopy(matrix),
        formatSecond: readSecondFormatCopy(matrix),
        nonZeroSyndromes,
        size: matrix.size,
        timing: [moduleAt(matrix, 6, 8), moduleAt(matrix, 6, 9)],
        versionInfo:
          layout.versionInfoBits === undefined
            ? null
            : readVersionInfoCopies(matrix),
      }).toStrictEqual({
        darkModule: 1,
        decodedMode: 0b0100,
        decodedText: text,
        finderCenters: [1, 1, 1],
        formatFirst: EXPECTED_FORMAT_L_MASK_0,
        formatSecond: EXPECTED_FORMAT_L_MASK_0,
        nonZeroSyndromes: [],
        size: expectedVersion * 4 + 17,
        timing: [1, 0],
        versionInfo:
          layout.versionInfoBits === undefined
            ? null
            : {
                bottomLeft: layout.versionInfoBits,
                topRight: layout.versionInfoBits,
              },
      });
    }
  );

  it("encodes up to Version 10 capacity (271 bytes) and returns null past capacity", () => {
    const maxPayload = "a".repeat(271);
    const maxMatrix = encodeQrMatrix(maxPayload);
    const v10Layout = VERSION_LAYOUTS.find((v) => v.version === 10);

    if (maxMatrix === null || v10Layout === undefined) {
      throw new Error("Expected Version 10 matrix at 271 bytes");
    }

    const { dataCodewords, nonZeroSyndromes } = decodeBlocksAndCheckSyndromes(
      extractCodewords(maxMatrix, v10Layout),
      v10Layout
    );

    expect({
      decodedText: decodeByteModePayload(dataCodewords, 10).text,
      nonZeroSyndromes,
      oversized: encodeQrMatrix("a".repeat(272)),
      size: maxMatrix.size,
    }).toStrictEqual({
      decodedText: maxPayload,
      nonZeroSyndromes: [],
      oversized: null,
      size: 57,
    });
  });
});
