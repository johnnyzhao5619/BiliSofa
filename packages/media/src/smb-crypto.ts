/** Hashes the NTLMv2 sign-in and SMB2 signing need; WebCrypto has no MD4/MD5 and is asynchronous. */
const rotate = (x: number, n: number) => x << n | x >>> 32 - n;
function padded(bytes: Uint8Array, bigEndian: boolean): DataView {
  const size = (bytes.length + 9 + 63) & ~63, out = new Uint8Array(size), view = new DataView(out.buffer);
  out.set(bytes); out[bytes.length] = 0x80;
  view.setUint32(size - (bigEndian ? 4 : 8), bytes.length * 8, !bigEndian); view.setUint32(size - (bigEndian ? 8 : 4), Math.floor(bytes.length / 0x20000000), !bigEndian);
  return view;
}
function words(state: number[], littleEndian: boolean): Uint8Array {
  const out = new Uint8Array(state.length * 4), view = new DataView(out.buffer); state.forEach((x, i) => view.setUint32(i * 4, x >>> 0, littleEndian)); return out;
}
export function md4(bytes: Uint8Array): Uint8Array {
  const view = padded(bytes, false), state = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
  const order = [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], [0, 4, 8, 12, 1, 5, 9, 13, 2, 6, 10, 14, 3, 7, 11, 15], [0, 8, 4, 12, 2, 10, 6, 14, 1, 9, 5, 13, 3, 11, 7, 15]], shift = [[3, 7, 11, 19], [3, 5, 9, 13], [3, 9, 11, 15]];
  for (let at = 0; at < view.byteLength; at += 64) {
    let [a, b, c, d] = state as [number, number, number, number];
    for (let i = 0; i < 48; i++) {
      const round = i >> 4, f = round === 0 ? b & c | ~b & d : round === 1 ? b & c | b & d | c & d : b ^ c ^ d;
      const next = rotate(a + f + view.getUint32(at + order[round]![i & 15]! * 4, true) + [0, 0x5a827999, 0x6ed9eba1][round]! | 0, shift[round]![i & 3]!);
      a = d; d = c; c = b; b = next;
    }
    [a, b, c, d].forEach((x, i) => { state[i] = state[i]! + x | 0; });
  }
  return words(state, true);
}
const MD5_K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) | 0), MD5_S = [[7, 12, 17, 22], [5, 9, 14, 20], [4, 11, 16, 23], [6, 10, 15, 21]];
export function md5(bytes: Uint8Array): Uint8Array {
  const view = padded(bytes, false), state = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
  for (let at = 0; at < view.byteLength; at += 64) {
    let [a, b, c, d] = state as [number, number, number, number];
    for (let i = 0; i < 64; i++) {
      const round = i >> 4, f = round === 0 ? b & c | ~b & d : round === 1 ? d & b | ~d & c : round === 2 ? b ^ c ^ d : c ^ (b | ~d), g = [i, 5 * i + 1, 3 * i + 5, 7 * i][round]! & 15;
      const next = b + rotate(a + f + MD5_K[i]! + view.getUint32(at + g * 4, true) | 0, MD5_S[round]![i & 3]!) | 0;
      a = d; d = c; c = b; b = next;
    }
    [a, b, c, d].forEach((x, i) => { state[i] = state[i]! + x | 0; });
  }
  return words(state, true);
}
const PRIMES = Array.from({ length: 312 }, (_, i) => i).filter(n => n > 1 && !Array.from({ length: Math.floor(Math.sqrt(n)) + 1 }, (_, i) => i).some(k => k > 1 && n % k === 0));
const fraction = (x: number) => (x - Math.floor(x)) * 2 ** 32 | 0, SHA_K = PRIMES.slice(0, 64).map(p => fraction(Math.cbrt(p))), SHA_H = PRIMES.slice(0, 8).map(p => fraction(Math.sqrt(p)));
export function sha256(bytes: Uint8Array): Uint8Array {
  const view = padded(bytes, true), state = [...SHA_H], w = new Int32Array(64);
  for (let at = 0; at < view.byteLength; at += 64) {
    for (let i = 0; i < 64; i++) {
      if (i < 16) { w[i] = view.getInt32(at + i * 4); continue; }
      const x = w[i - 15]!, y = w[i - 2]!;
      w[i] = w[i - 16]! + (rotate(x, 25) ^ rotate(x, 14) ^ x >>> 3) + w[i - 7]! + (rotate(y, 15) ^ rotate(y, 13) ^ y >>> 10) | 0;
    }
    let [a, b, c, d, e, f, g, h] = state as [number, number, number, number, number, number, number, number];
    for (let i = 0; i < 64; i++) {
      const one = h + (rotate(e, 26) ^ rotate(e, 21) ^ rotate(e, 7)) + (e & f ^ ~e & g) + SHA_K[i]! + w[i]! | 0, two = (rotate(a, 30) ^ rotate(a, 19) ^ rotate(a, 10)) + (a & b ^ a & c ^ b & c) | 0;
      h = g; g = f; f = e; e = d + one | 0; d = c; c = b; b = a; a = one + two | 0;
    }
    [a, b, c, d, e, f, g, h].forEach((x, i) => { state[i] = state[i]! + x | 0; });
  }
  return words(state, false);
}
export function hmac(hash: (bytes: Uint8Array) => Uint8Array, key: Uint8Array, data: Uint8Array): Uint8Array {
  const block = new Uint8Array(64); block.set(key.length > 64 ? hash(key) : key);
  const inner = new Uint8Array(64 + data.length); inner.set(block.map(x => x ^ 0x36)); inner.set(data, 64);
  const digest = hash(inner), outer = new Uint8Array(64 + digest.length); outer.set(block.map(x => x ^ 0x5c)); outer.set(digest, 64); return hash(outer);
}
