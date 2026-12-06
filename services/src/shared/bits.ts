// Bit packing shared by the bot and the API. TapeOut packs inputs and outputs LSB-first per byte:
// pin i is (byte[i >> 3] >> (i & 7)) & 1. A user writes bits in pin order, pin 0 first, so "11001"
// (or "1 1 0 0 1") sets pins 0, 1 and 4.

import type { Hex } from 'viem';

/** Parse "11001", "1 1 0 0 1" or "1,1,0,0,1" into pin-order bits. Returns null on anything else. */
export function parseBits(raw: string | readonly string[]): number[] | null {
  const s = (typeof raw === 'string' ? raw : raw.join(' ')).replace(/[\s,]+/g, '');
  if (s.length === 0 || s.length > 2048 || !/^[01]+$/.test(s)) return null;
  return [...s].map((c) => (c === '1' ? 1 : 0));
}

/** Pin-order bits to eval() input bytes. */
export function packBitsHex(bits: readonly number[]): Hex {
  const bytes = new Uint8Array(Math.max(1, Math.ceil(bits.length / 8)));
  bits.forEach((b, i) => {
    if (b) bytes[i >> 3] |= 1 << (i & 7);
  });
  return `0x${Buffer.from(bytes).toString('hex')}`;
}

/** eval() output bytes to the first n pin-order bits. */
export function unpackBitsHex(hex: Hex | string, n: number): number[] {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  const bytes = Buffer.from(clean.length % 2 ? `0${clean}` : clean, 'hex');
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(i >> 3 < bytes.length ? (bytes[i >> 3] >> (i & 7)) & 1 : 0);
  return out;
}

export function bitString(bits: readonly number[]): string {
  return bits.join('');
}

/** A circuit id from user text: a positive decimal integer (no hex, no sign, at most 78 digits). */
export function parseCircuitId(raw: string | undefined): bigint | null {
  if (!raw) return null;
  const s = raw.replace(/^#/, '');
  if (!/^[0-9]{1,78}$/.test(s)) return null;
  const v = BigInt(s);
  return v > 0n ? v : null;
}
