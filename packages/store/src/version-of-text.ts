/*
 * A journal's version as every store gives it: the first 16 bytes of the SHA-256 of the text's
 * UTF-8, as 32 lowercase hex characters. Written in plain TypeScript, with UTF-8 encoded by hand,
 * so it runs where neither a Node.js module nor TextEncoder nor Web Crypto exists. A lone surrogate
 * encodes as U+FFFD, as Node.js and TextEncoder encode it, so a store that hashes with node:crypto
 * gives the same version for the same text.
 */

const roundConstants = Uint32Array.of(
  0x428a2f98,
  0x71374491,
  0xb5c0fbcf,
  0xe9b5dba5,
  0x3956c25b,
  0x59f111f1,
  0x923f82a4,
  0xab1c5ed5,
  0xd807aa98,
  0x12835b01,
  0x243185be,
  0x550c7dc3,
  0x72be5d74,
  0x80deb1fe,
  0x9bdc06a7,
  0xc19bf174,
  0xe49b69c1,
  0xefbe4786,
  0x0fc19dc6,
  0x240ca1cc,
  0x2de92c6f,
  0x4a7484aa,
  0x5cb0a9dc,
  0x76f988da,
  0x983e5152,
  0xa831c66d,
  0xb00327c8,
  0xbf597fc7,
  0xc6e00bf3,
  0xd5a79147,
  0x06ca6351,
  0x14292967,
  0x27b70a85,
  0x2e1b2138,
  0x4d2c6dfc,
  0x53380d13,
  0x650a7354,
  0x766a0abb,
  0x81c2c92e,
  0x92722c85,
  0xa2bfe8a1,
  0xa81a664b,
  0xc24b8b70,
  0xc76c51a3,
  0xd192e819,
  0xd6990624,
  0xf40e3585,
  0x106aa070,
  0x19a4c116,
  0x1e376c08,
  0x2748774c,
  0x34b0bcb5,
  0x391c0cb3,
  0x4ed8aa4a,
  0x5b9cca4f,
  0x682e6ff3,
  0x748f82ee,
  0x78a5636f,
  0x84c87814,
  0x8cc70208,
  0x90befffa,
  0xa4506ceb,
  0xbef9a3f7,
  0xc67178f2,
);

const initialHash = Uint32Array.of(
  0x6a09e667,
  0xbb67ae85,
  0x3c6ef372,
  0xa54ff53a,
  0x510e527f,
  0x9b05688c,
  0x1f83d9ab,
  0x5be0cd19,
);

const replacementCharacter = 0xfffd;

/** The text's code points as UTF-8, a lone surrogate written as U+FFFD. */
export function utf8Of(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length * 3);
  let length = 0;
  for (let index = 0; index < text.length; index += 1) {
    let point = text.charCodeAt(index);
    if (point >= 0xd800 && point <= 0xdbff) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        point = 0x10000 + ((point - 0xd800) << 10) + (next - 0xdc00);
        index += 1;
      } else {
        point = replacementCharacter;
      }
    } else if (point >= 0xdc00 && point <= 0xdfff) {
      point = replacementCharacter;
    }
    if (point < 0x80) {
      bytes[length] = point;
      length += 1;
    } else if (point < 0x800) {
      bytes[length] = 0xc0 | (point >> 6);
      length += 1;
      bytes[length] = 0x80 | (point & 0x3f);
      length += 1;
    } else if (point < 0x10000) {
      bytes[length] = 0xe0 | (point >> 12);
      length += 1;
      bytes[length] = 0x80 | ((point >> 6) & 0x3f);
      length += 1;
      bytes[length] = 0x80 | (point & 0x3f);
      length += 1;
    } else {
      bytes[length] = 0xf0 | (point >> 18);
      length += 1;
      bytes[length] = 0x80 | ((point >> 12) & 0x3f);
      length += 1;
      bytes[length] = 0x80 | ((point >> 6) & 0x3f);
      length += 1;
      bytes[length] = 0x80 | (point & 0x3f);
      length += 1;
    }
  }
  return bytes.subarray(0, length);
}

function rotateRight(value: number, by: number): number {
  return (value >>> by) | (value << (32 - by));
}

/** The SHA-256 digest of `message`, as eight 32-bit words. */
export function sha256Of(message: Uint8Array): Uint32Array {
  const bitLength = message.length * 8;
  const blocks = Math.ceil((message.length + 9) / 64);
  const padded = new Uint8Array(blocks * 64);
  padded.set(message);
  padded[message.length] = 0x80;
  const view = new DataView(padded.buffer);
  // A journal is far below 2^53 bits, so the high word is the length divided by 2^32.
  view.setUint32(padded.length - 8, Math.floor(bitLength / 0x100000000));
  view.setUint32(padded.length - 4, bitLength >>> 0);
  const hash = Uint32Array.from(initialHash);
  const words = new Uint32Array(64);
  for (let block = 0; block < blocks; block += 1) {
    for (let index = 0; index < 16; index += 1) {
      words[index] = view.getUint32(block * 64 + index * 4);
    }
    for (let index = 16; index < 64; index += 1) {
      const before15 = words[index - 15] ?? 0;
      const before2 = words[index - 2] ?? 0;
      const sigma0 = rotateRight(before15, 7) ^ rotateRight(before15, 18) ^ (before15 >>> 3);
      const sigma1 = rotateRight(before2, 17) ^ rotateRight(before2, 19) ^ (before2 >>> 10);
      words[index] = ((words[index - 16] ?? 0) + sigma0 + (words[index - 7] ?? 0) + sigma1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = hash as unknown as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    for (let index = 0; index < 64; index += 1) {
      const sum1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
      const choice = (e & f) ^ (~e & g);
      const first = (h + sum1 + choice + (roundConstants[index] ?? 0) + (words[index] ?? 0)) >>> 0;
      const sum0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
      const majority = (a & b) ^ (a & c) ^ (b & c);
      const second = (sum0 + majority) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + first) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (first + second) >>> 0;
    }
    const next = [a, b, c, d, e, f, g, h];
    for (let index = 0; index < 8; index += 1) {
      hash[index] = ((hash[index] ?? 0) + (next[index] ?? 0)) >>> 0;
    }
  }
  return hash;
}

/** The number of hex characters in a version: 16 bytes of the digest. */
export const versionLength = 32;

/** A journal's version: the first 16 bytes of the SHA-256 of its UTF-8, in lowercase hex. */
export function versionOfText(text: string): string {
  const digest = sha256Of(utf8Of(text));
  let hex = "";
  for (const word of digest.subarray(0, versionLength / 8)) {
    hex += word.toString(16).padStart(8, "0");
  }
  return hex;
}
