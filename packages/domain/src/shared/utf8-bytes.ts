const ONE_BYTE = 0x80;

const TWO_BYTES = 0x8_00;

const THREE_BYTES = 0x1_00_00;

const utf8Bytes = (codePoint: number) => {
  if (codePoint < ONE_BYTE) {
    return 1;
  }

  if (codePoint < TWO_BYTES) {
    return 2;
  }

  return codePoint < THREE_BYTES ? 3 : 4;
};

/** Raw UTF-8 byte length of `text` (without JSON string encoding overhead). */
export const utf8ByteLength = (text: string) => {
  let bytes = 0;

  for (const character of text) {
    bytes += utf8Bytes(character.codePointAt(0) ?? 0);
  }

  return bytes;
};
