/* oxlint-disable no-bitwise */

interface VersionSpec {
  readonly version: number;
  readonly totalCodewords: number;
  readonly ecCodewordsPerBlock: number;
  readonly numBlocks: number;
  readonly alignmentPositions: readonly number[];
}

const VERSION_SPECS: readonly VersionSpec[] = [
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
  },
  {
    alignmentPositions: [6, 24, 42],
    ecCodewordsPerBlock: 24,
    numBlocks: 2,
    totalCodewords: 242,
    version: 8,
  },
  {
    alignmentPositions: [6, 26, 46],
    ecCodewordsPerBlock: 30,
    numBlocks: 2,
    totalCodewords: 292,
    version: 9,
  },
  {
    alignmentPositions: [6, 28, 50],
    ecCodewordsPerBlock: 18,
    numBlocks: 4,
    totalCodewords: 346,
    version: 10,
  },
];

const FORMAT_BITS_L_MASK_0 = 0x77_c4;

const VERSION_INFO_BITS = new Map<number, number>([
  [7, 0x0_7c_94],
  [8, 0x0_85_bc],
  [9, 0x0_9a_99],
  [10, 0x0_a4_d3],
]);

const gfMultiply = (a: number, b: number) => {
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

const rsGeneratorPoly = (degree: number) => {
  let poly = [1];
  let root = 1;

  for (let i = 0; i < degree; i += 1) {
    const next = Array.from({ length: poly.length + 1 }, () => 0);

    for (let j = 0; j < poly.length; j += 1) {
      const coeff = poly[j] ?? 0;
      next[j] = (next[j] ?? 0) ^ coeff;
      next[j + 1] = (next[j + 1] ?? 0) ^ gfMultiply(coeff, root);
    }

    poly = next;
    root = gfMultiply(root, 2);
  }

  return poly;
};

const rsComputeRemainder = (data: readonly number[], ecCount: number) => {
  const gen = rsGeneratorPoly(ecCount);
  const remainder = Array.from({ length: ecCount }, () => 0);

  for (const byte of data) {
    const factor = byte ^ (remainder.shift() ?? 0);
    remainder.push(0);

    for (let i = 0; i < ecCount; i += 1) {
      remainder[i] = (remainder[i] ?? 0) ^ gfMultiply(gen[i + 1] ?? 0, factor);
    }
  }

  return remainder;
};

const appendBits = (bits: number[], value: number, length: number) => {
  for (let i = length - 1; i >= 0; i -= 1) {
    bits.push((value >>> i) & 1);
  }
};

const selectVersion = (byteLength: number) => {
  for (const spec of VERSION_SPECS) {
    const dataCodewords =
      spec.totalCodewords - spec.ecCodewordsPerBlock * spec.numBlocks;

    const countBits = spec.version <= 9 ? 8 : 16;
    const maxBytes = Math.floor((dataCodewords * 8 - 4 - countBits) / 8);

    if (byteLength <= maxBytes) {
      return spec;
    }
  }

  return null;
};

const interleaveBlocks = (
  data: readonly number[],
  spec: VersionSpec,
  dataCodewords: number
) => {
  const shortBlockLen = Math.floor(dataCodewords / spec.numBlocks);
  const longBlocks = dataCodewords % spec.numBlocks;
  const shortBlocks = spec.numBlocks - longBlocks;

  const dataBlocks: number[][] = [];
  const ecBlocks: number[][] = [];
  let offset = 0;

  for (let i = 0; i < spec.numBlocks; i += 1) {
    const len = shortBlockLen + (i >= shortBlocks ? 1 : 0);
    const block = data.slice(offset, offset + len);
    offset += len;
    dataBlocks.push(block);
    ecBlocks.push(rsComputeRemainder(block, spec.ecCodewordsPerBlock));
  }

  const interleaved: number[] = [];
  const maxDataLen = shortBlockLen + (longBlocks > 0 ? 1 : 0);

  for (let i = 0; i < maxDataLen; i += 1) {
    for (const block of dataBlocks) {
      const value = block[i];

      if (value !== undefined) {
        interleaved.push(value);
      }
    }
  }

  for (let i = 0; i < spec.ecCodewordsPerBlock; i += 1) {
    for (const block of ecBlocks) {
      const value = block[i];

      if (value !== undefined) {
        interleaved.push(value);
      }
    }
  }

  return interleaved;
};

const buildCodewords = (bytes: Uint8Array, spec: VersionSpec) => {
  const dataCodewords =
    spec.totalCodewords - spec.ecCodewordsPerBlock * spec.numBlocks;

  const bits: number[] = [];

  appendBits(bits, 0b0100, 4);
  appendBits(bits, bytes.length, spec.version <= 9 ? 8 : 16);

  for (const byte of bytes) {
    appendBits(bits, byte, 8);
  }

  const capacityBits = dataCodewords * 8;
  const terminator = Math.min(4, capacityBits - bits.length);
  appendBits(bits, 0, terminator);

  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  const data: number[] = [];

  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;

    for (let j = 0; j < 8; j += 1) {
      byte = (byte << 1) | (bits[i + j] ?? 0);
    }

    data.push(byte);
  }

  let padToggle = true;

  while (data.length < dataCodewords) {
    data.push(padToggle ? 0xec : 0x11);
    padToggle = !padToggle;
  }

  return interleaveBlocks(data, spec, dataCodewords);
};

interface MatrixBuilder {
  readonly size: number;
  readonly modules: boolean[];
  readonly isFunction: boolean[];
  readonly setFunction: (row: number, col: number, dark: boolean) => void;
}

const drawFunctionPatterns = (builder: MatrixBuilder, spec: VersionSpec) => {
  const { setFunction, size } = builder;

  const drawFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const dist = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
        setFunction(top + dr, left + dc, dist !== 2 && dist !== 4);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  for (let i = 8; i < size - 8; i += 1) {
    setFunction(6, i, i % 2 === 0);
    setFunction(i, 6, i % 2 === 0);
  }

  const positions = spec.alignmentPositions;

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
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFunction(centerR + dr, centerC + dc, dist !== 1);
        }
      }
    }
  }

  setFunction(size - 8, 8, true);
};

const drawFormatAndVersion = (builder: MatrixBuilder, spec: VersionSpec) => {
  const { setFunction, size } = builder;

  for (let i = 0; i <= 5; i += 1) {
    setFunction(8, i, ((FORMAT_BITS_L_MASK_0 >>> i) & 1) !== 0);
  }

  setFunction(8, 7, ((FORMAT_BITS_L_MASK_0 >>> 6) & 1) !== 0);
  setFunction(8, 8, ((FORMAT_BITS_L_MASK_0 >>> 7) & 1) !== 0);
  setFunction(7, 8, ((FORMAT_BITS_L_MASK_0 >>> 8) & 1) !== 0);

  for (let i = 9; i < 15; i += 1) {
    setFunction(14 - i, 8, ((FORMAT_BITS_L_MASK_0 >>> i) & 1) !== 0);
  }

  for (let i = 0; i < 8; i += 1) {
    setFunction(8, size - 1 - i, ((FORMAT_BITS_L_MASK_0 >>> i) & 1) !== 0);
  }

  for (let i = 8; i < 15; i += 1) {
    setFunction(size - 15 + i, 8, ((FORMAT_BITS_L_MASK_0 >>> i) & 1) !== 0);
  }

  const versionBits = VERSION_INFO_BITS.get(spec.version);

  if (versionBits !== undefined) {
    for (let i = 0; i < 18; i += 1) {
      const dark = ((versionBits >>> i) & 1) !== 0;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunction(a, b, dark);
      setFunction(b, a, dark);
    }
  }
};

const placeDataBits = (
  builder: MatrixBuilder,
  codewords: readonly number[]
) => {
  const { isFunction, modules, size } = builder;
  let bitIndex = 0;
  let upward = true;

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) {
      right = 5;
    }

    for (let step = 0; step < size; step += 1) {
      const row = upward ? size - 1 - step : step;

      for (let dx = 0; dx < 2; dx += 1) {
        const col = right - dx;
        const index = row * size + col;

        if (isFunction[index]) {
          continue;
        }

        let dark = false;

        if (bitIndex < codewords.length * 8) {
          const byte = codewords[bitIndex >>> 3] ?? 0;
          dark = ((byte >>> (7 - (bitIndex & 7))) & 1) !== 0;
          bitIndex += 1;
        }

        if ((row + col) % 2 === 0) {
          dark = !dark;
        }

        modules[index] = dark;
      }
    }

    upward = !upward;
  }
};

export interface QrMatrix {
  readonly size: number;
  readonly modules: readonly boolean[];
}

/**
 * Encodes `text` into a QR code boolean matrix (Byte mode, ECC Level L,
 * Versions 1–10), or `null` if it exceeds Version 10 capacity.
 */
export const encodeQrMatrix = (text: string) => {
  const bytes = new TextEncoder().encode(text);
  const spec = selectVersion(bytes.length);

  if (spec === null) {
    return null;
  }

  const size = spec.version * 4 + 17;
  const modules = Array.from({ length: size * size }, () => false);
  const isFunction = Array.from({ length: size * size }, () => false);

  const builder: MatrixBuilder = {
    isFunction,
    modules,
    setFunction: (row, col, dark) => {
      if (row < 0 || col < 0 || row >= size || col >= size) {
        return;
      }

      const index = row * size + col;
      modules[index] = dark;
      isFunction[index] = true;
    },
    size,
  };

  drawFunctionPatterns(builder, spec);
  drawFormatAndVersion(builder, spec);
  placeDataBits(builder, buildCodewords(bytes, spec));

  return { modules, size } satisfies QrMatrix;
};
