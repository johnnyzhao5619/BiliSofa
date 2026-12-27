import { children, vint } from './matroska-tracks.ts';
/**
 * ADR-124: an MKV file with its DTS sound exchanged for AC-3 while it is read. Every element keeps its place and length,
 * so the file's index, its size and every picture stay where they are. Three DTS frames of 512 samples make one AC-3 frame.
 */
const SEGMENT = 0x18538067, INFO = 0x1549a966, SCALE = 0x2ad7b1, TRACKS = 0x1654ae6b, ENTRY = 0xae, NUMBER = 0xd7, CODEC = 0x86, DURATION = 0x23e383, AUDIO = 0xe1, CHANNELS = 0x9f, ENCODINGS = 0x6d80;
const CLUSTER = 0x1f43b675, CUES = 0x1c53bb6b, TIME = 0xe7, SIMPLE = 0xa3, GROUP = 0xa0, BLOCK = 0xa1, CRC = 0xbf, VOID = 0xec;
const FRAME_MS = 512 / 48, ENCODER_DELAY_MS = 256 / 48, HEADER = 24, BLOCK_LIMIT = 1048576, SEARCH_STEP = 1048576, SEARCH_LIMIT = 33554432;
const LOOK = [262144, 1048576, 4194304, 16777216];
// shortcut: two DTS tracks per file; more would need choosing the track that plays.
const TRACK_LIMIT = 2;
export type Speaker = 'L' | 'R' | 'C' | 'S' | 'Ls' | 'Rs' | 'LFE';
export interface DtsTrack { number: number; firstMs: number; channels: 2 | 6; kbps: number }
export interface DtsPlan { msPerTick: number; body: number; patches: { at: number; bytes: Uint8Array }[]; tracks: DtsTrack[] }
export interface DtsFrame { index: number; bytes: Uint8Array }
/** Frames in, in order; one AC-3 frame out for each third index (2, 5, 8 …). */
export type DtsConvert = (track: DtsTrack, frames: DtsFrame[]) => Promise<Uint8Array[]>;
export type ReadPart = (at: number, length: number) => Promise<Uint8Array>;
const LAYOUTS: readonly Speaker[][] = [['C'], ['L', 'R'], ['L', 'R'], ['L', 'R'], ['L', 'R'], ['L', 'R', 'C'], ['L', 'R', 'S'], ['L', 'R', 'C', 'S'], ['L', 'R', 'Ls', 'Rs'], ['L', 'R', 'C', 'Ls', 'Rs']];
/** The core of a DTS frame (every DTS-HD frame starts with one); undefined for anything but 512 samples at 48 kHz. */
export function dtsCore(b: Uint8Array): { size: number; speakers: Speaker[] } | undefined {
  if (b.length < 12 || b[0] !== 0x7f || b[1] !== 0xfe || b[2] !== 0x80 || b[3] !== 0x01) return undefined;
  const blocks = (b[4]! & 1) << 6 | b[5]! >> 2, size = ((b[5]! & 3) << 12 | b[6]! << 4 | b[7]! >> 4) + 1, layout = LAYOUTS[(b[7]! & 15) << 2 | b[8]! >> 6];
  if (blocks !== 15 || (b[8]! >> 2 & 15) !== 13 || !layout || size > b.length) return undefined;
  const at = layout.includes('C') ? layout.indexOf('C') + 1 : layout.length > 1 ? 2 : 1; // the decoder's own order: front, centre, bass, surround
  return { size, speakers: b[10]! >> 1 & 3 ? [...layout.slice(0, at), 'LFE', ...layout.slice(at)] : layout };
}
/** The best AC-3 that fits where one DTS frame was: 5.1 needs 384 kbit/s, less room gives stereo. */
function fit(size: number, speakers: readonly Speaker[]): Pick<DtsTrack, 'channels' | 'kbps'> | undefined {
  const pick = (rates: number[]) => rates.find(kbps => kbps * 4 <= size), wide = speakers.filter(s => s !== 'LFE').length > 2 ? pick([448, 384]) : undefined;
  if (wide) return { channels: 6, kbps: wide }; const kbps = pick([320, 256, 224, 192, 160, 128]); return kbps ? { channels: 2, kbps } : undefined;
}
export const uint = (bytes: Uint8Array, at: number, end: number) => { let v = 0; for (; at < end; at++) v = v * 256 + bytes[at]!; return v; };
function blank(out: Uint8Array, at: number, end: number): void {
  const length = end - at; if (!length) return; const n = length - 2 < 127 ? 1 : length < 16000 ? 2 : 4; let size = length - 1 - n;
  out[at] = VOID; for (let i = n; i; i--) { out[at + i] = size % 256; size = Math.floor(size / 256); } out[at + 1]! |= 0x80 >> n - 1;
}
/** Where the first block inside a SimpleBlock or BlockGroup says its track, time and frames. */
export function block(bytes: Uint8Array, id: number, at: number, end: number): { track: number; ticks: number; flags: number; data: number; end: number } | undefined {
  if (id === GROUP) { const inner = vint(bytes, at, end, true), size = inner?.value === BLOCK ? vint(bytes, inner.next, end, false) : undefined; if (!size) return undefined; at = size.next; end = Math.min(end, at + size.value); }
  const track = vint(bytes, at, end, false); if (!track || track.next + 3 > end) return undefined; const p = track.next;
  return { track: track.value, ticks: (bytes[p]! << 8 | bytes[p + 1]!) << 16 >> 16, flags: bytes[p + 2]!, data: p + 3, end };
}
/** One block may carry several frames ("lacing"); undefined when their sizes do not add up. */
export function laced(bytes: Uint8Array, flags: number): Uint8Array[] | undefined {
  const kind = flags & 6; if (!kind) return [bytes]; if (!bytes.length) return undefined;
  const count = bytes[0]! + 1, sizes: number[] = []; let at = 1;
  if (kind === 4) { for (let i = 1; i < count; i++) sizes.push((bytes.length - 1) / count); if (sizes[0]! % 1) return undefined; }
  else for (let i = 1; i < count; i++) {
    if (kind === 2) { let size = 0, b: number | undefined; do { b = bytes[at++]; if (b === undefined) return undefined; size += b; } while (b === 255); sizes.push(size); continue; }
    const size = vint(bytes, at, bytes.length, false); if (!size) return undefined;
    sizes.push(i === 1 ? size.value : sizes[i - 2]! + size.value - (2 ** (7 * (size.next - at) - 1) - 1)); at = size.next;
  }
  const out: Uint8Array[] = []; for (const size of sizes) { if (size < 0 || at + size > bytes.length) return undefined; out.push(bytes.subarray(at, at += size)); }
  out.push(bytes.subarray(at)); return out;
}
interface Found { patches: DtsPlan['patches']; channelsAt: number; first?: Omit<DtsTrack, 'number'> }
/** One look at the first bytes of a file; `done` when more bytes would tell nothing new. */
function look(bytes: Uint8Array): { plan: DtsPlan | undefined; done: boolean } {
  const found = new Map<number, Found>(), patches: DtsPlan['patches'] = []; let msPerTick = 1, body = 0, known = false;
  const result = (done: boolean) => {
    const tracks = [...found].flatMap(([number, f]) => f.first ? [{ number, ...f.first }] : []).slice(0, TRACK_LIMIT);
    return { done, plan: tracks.length ? { msPerTick, body, tracks, patches: [...patches, ...tracks.flatMap(t => { const f = found.get(t.number)!; return f.channelsAt ? [...f.patches, { at: f.channelsAt, bytes: Uint8Array.of(t.channels) }] : f.patches; })] } : undefined };
  };
  const segment = [...children(bytes, 0, bytes.length)].find(x => x.id === SEGMENT); if (!segment) return result(true);
  for (const part of children(bytes, segment.at, segment.end)) {
    if (part.id === INFO) { for (const x of children(bytes, part.at, part.end)) if (x.id === SCALE) msPerTick = uint(bytes, x.at, x.end) / 1e6 || 1; }
    else if (part.id === TRACKS) {
      if (part.end >= bytes.length) return result(false);
      for (const entry of children(bytes, part.at, part.end)) {
        if (entry.id === CRC) patches.push({ at: entry.start, bytes: Uint8Array.of(VOID) }); if (entry.id !== ENTRY) continue;
        let number = 0, dts = false; const mine: Found = { patches: [], channelsAt: 0 }, set = (at: number, value: Uint8Array) => mine.patches.push({ at, bytes: value });
        for (const x of children(bytes, entry.at, entry.end)) {
          if (x.id === NUMBER) number = uint(bytes, x.at, x.end);
          else if (x.id === CODEC) { dts = /^A_DTS/.test(String.fromCharCode(...bytes.subarray(x.at, x.end))); const name = new Uint8Array(x.end - x.at); name.set([...'A_AC3'].slice(0, name.length).map(c => c.charCodeAt(0))); set(x.at, name); }
          else if (x.id === DURATION) { const gone = new Uint8Array(x.end - x.start); blank(gone, 0, gone.length); set(x.start, gone); }
          else if (x.id === AUDIO) { for (const y of children(bytes, x.at, x.end)) if (y.id === CHANNELS) mine.channelsAt = y.end - 1; }
          else if (x.id === ENCODINGS) number = Infinity; // packed or shortened frames: left as they are
        }
        if (dts && number > 0 && number < 127) found.set(number, mine);
      }
      if (!found.size) return result(true); known = true;
    } else if (part.id === CLUSTER && known) {
      body ||= part.start; let cluster = 0;
      for (const x of children(bytes, part.at, part.end)) {
        if (x.id === TIME) cluster = uint(bytes, x.at, x.end); if (x.id !== SIMPLE && x.id !== GROUP || x.end >= bytes.length) continue;
        const b = block(bytes, x.id, x.at, x.end), track = b && found.get(b.track); if (!b || !track || track.first) continue;
        const core = dtsCore(laced(bytes.subarray(b.data, b.end), b.flags)?.[0] ?? new Uint8Array(0)), sound = core && fit(core.size, core.speakers);
        if (sound) track.first = { firstMs: (cluster + b.ticks) * msPerTick, ...sound }; else found.delete(b.track);
        if ([...found.values()].every(f => f.first)) return result(true);
      }
    }
  }
  return result(false);
}
/** Undefined when nothing has to be exchanged: the file then goes out untouched. */
export async function planDts(read: ReadPart, size: number): Promise<DtsPlan | undefined> {
  let bytes = new Uint8Array(0), seen: ReturnType<typeof look> = { plan: undefined, done: false };
  for (const want of LOOK) {
    const more = await read(bytes.length, Math.min(want, size) - bytes.length), all = new Uint8Array(bytes.length + more.length); all.set(bytes); all.set(more, bytes.length); bytes = all;
    seen = look(bytes); if (seen.done || bytes.length >= size || !more.length) break;
  }
  return seen.plan;
}
/** Writes the changed track headers into bytes that were read at `offset`. */
export function patch(plan: DtsPlan, bytes: Uint8Array, offset: number): Uint8Array {
  for (const p of plan.patches) for (let i = 0; i < p.bytes.length; i++) { const at = p.at + i - offset; if (at >= 0 && at < bytes.length) bytes[at] = p.bytes[i]!; }
  return bytes;
}
/** The nearest place at or before `from` where reading the file's structure can begin; undefined when none is near. */
export async function anchor(plan: DtsPlan, read: ReadPart, size: number, from: number): Promise<number | undefined> {
  if (from <= plan.body) return from;
  for (let end = from + 1; end > plan.body && from - end < SEARCH_LIMIT; end -= SEARCH_STEP) {
    const start = Math.max(plan.body, end - SEARCH_STEP), bytes = await read(start, Math.min(size, end + HEADER) - start);
    for (let i = Math.min(end - start, bytes.length) - 1; i >= 0; i--) {
      if (bytes[i] !== 0x1f && bytes[i] !== 0x1c) continue;
      const id = vint(bytes, i, bytes.length, true)?.value; if (id !== CLUSTER && id !== CUES) continue;
      const inside = vint(bytes, i + 4, bytes.length, false), child = inside && bytes[inside.next]; // the same four bytes inside a picture do not go on like this
      if (child !== undefined && (id === CLUSTER ? [TIME, CRC, VOID, 0xa7, 0xab] : [0xbb, CRC, VOID]).includes(child)) return start + i;
    }
  }
  return undefined;
}
export type Part = Uint8Array | Promise<Uint8Array>;
/** Takes the file's bytes in order from an anchor and gives the same number of bytes back; `wanted` is the first one the player asked for. */
export class DtsSwap {
  /** DTS frames that are being converted now. */
  busy = 0;
  private held: Uint8Array = new Uint8Array(0); private pass: number; private cluster = 0; private readonly last = new Map<number, number>();
  constructor(private readonly plan: DtsPlan, private readonly convert: DtsConvert, private position: number, private readonly wanted: number) { this.pass = Math.max(0, plan.body - position); }
  push(bytes: Uint8Array, end: boolean): Part[] {
    const start = this.position; this.position += bytes.length; if (start < this.plan.body) patch(this.plan, bytes, start);
    const all = this.held.length ? new Uint8Array(this.held.length + bytes.length) : bytes, base = start - this.held.length; if (this.held.length) { all.set(this.held); all.set(bytes, this.held.length); }
    const out: Part[] = []; let at = 0;
    for (;;) {
      if (this.pass) { const n = Math.min(this.pass, all.length - at); if (n) out.push(all.subarray(at, at + n)); at += n; this.pass -= n; if (this.pass) break; }
      if (all.length - at < HEADER) { if (end && at < all.length) out.push(all.subarray(at)); if (end) at = all.length; break; }
      const id = vint(all, at, all.length, true), size = id && vint(all, id.next, all.length, false);
      if (!id || !size) { this.pass = Infinity; continue; } // damaged: the rest goes out as it is
      const stop = size.next + size.value; let next = stop - at;
      if (id.value === SEGMENT || id.value === CLUSTER) next = size.next - at;
      else if (id.value === TIME) this.cluster = uint(all, size.next, stop);
      else if (id.value === CRC) all[at] = VOID; // it was computed over the old sound
      else if (id.value === SIMPLE || id.value === GROUP) {
        const track = this.plan.tracks.find(t => t.number === block(all, id.value, size.next, Math.min(stop, all.length))?.track);
        if (track && next <= BLOCK_LIMIT) { if (stop > all.length) { if (end) this.pass = Infinity; else break; continue; } out.push(this.exchange(track, all.subarray(at, stop), id.value, size.next - at, base + stop)); at = stop; continue; }
      }
      this.pass = next;
    }
    this.held = all.slice(at); return out;
  }
  private exchange(track: DtsTrack, element: Uint8Array, id: number, inside: number, end: number): Part {
    const b = block(element, id, inside, element.length)!, list = laced(element.subarray(b.data, b.end), b.flags), cluster = this.cluster, silent = new Uint8Array(element.length); blank(silent, 0, silent.length);
    if (!list || end <= this.wanted) return silent;
    // Times are rounded to whole ticks: a frame that comes about when the next one is due is the next one.
    const place = ((cluster + b.ticks) * this.plan.msPerTick - track.firstMs) / FRAME_MS, due = (this.last.get(track.number) ?? -Infinity) + 1, first = Math.abs(place - due) < 0.75 ? due : Math.round(place);
    this.last.set(track.number, first + list.length - 1);
    this.busy += list.length;
    const frames = list.map((bytes, i) => ({ index: first + i, bytes: bytes.slice(0, dtsCore(bytes)?.size ?? 0) })), sound = this.convert(track, frames).finally(() => { this.busy -= frames.length; }), ends = frames.filter(f => (f.index % 3 + 3) % 3 === 2).map(f => f.index);
    return ends.length ? sound.then(made => { const out = new Uint8Array(element.length); let at = 0; made.forEach((bytes, i) => { at = this.write(out, at, track, cluster, ends[i]!, bytes); }); blank(out, at, out.length); return out; }).catch(() => silent) : (sound.catch(() => {}), silent);
  }
  /** One SimpleBlock with one AC-3 frame, timed at the first of its three DTS frames. */
  private write(out: Uint8Array, at: number, track: DtsTrack, cluster: number, index: number, bytes: Uint8Array): number {
    const size = bytes.length + 4, room = out.length - at - 3 - size; if (!bytes.length || room < 0) return at;
    const ticks = Math.max(-cluster, -32768, Math.round((track.firstMs + (index - 2) * FRAME_MS - ENCODER_DELAY_MS) / this.plan.msPerTick) - cluster);
    out.set([SIMPLE, ...(room === 1 ? [0x20, size >> 8, size & 255] : [0x40 | size >> 8, size & 255]), 0x80 | track.number, ticks >> 8 & 255, ticks & 255, 0x80], at); at += room === 1 ? 8 : 7;
    out.set(bytes, at); return at + bytes.length;
  }
}
