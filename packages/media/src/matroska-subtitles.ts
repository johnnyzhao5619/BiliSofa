import { children, vint } from './matroska-tracks.ts';
import { block, laced, uint, type ReadPart } from './dts-matroska.ts';
/** ADR-125: the subtitles of an MKV file, read from the file itself while the TV's player shows the picture. It hops over sound and picture, and keeps nothing. */
const SEGMENT = 0x18538067, SEEK_HEAD = 0x114d9b74, SEEK = 0x4dbb, SEEK_ID = 0x53ab, SEEK_POSITION = 0x53ac, INFO = 0x1549a966, SCALE = 0x2ad7b1, TRACKS = 0x1654ae6b, ENTRY = 0xae, CLUSTER = 0x1f43b675, CUES = 0x1c53bb6b;
const NUMBER = 0xd7, TYPE = 0x83, CODEC = 0x86, SETUP = 0x63a2, LANGUAGE = 0x22b59c, NAME = 0x536e, USUAL = 0x88, VIDEO = 0xe0, WIDTH = 0xb0, HEIGHT = 0xba, SHOWN_WIDTH = 0x54b0, SHOWN_HEIGHT = 0x54ba;
const ENCODINGS = 0x6d80, ENCODING = 0x6240, SCOPE = 0x5032, COMPRESSION = 0x5034, METHOD = 0x4254, SETTINGS = 0x4255, ENCRYPTION = 0x5035;
const POINT = 0xbb, POINT_TIME = 0xb3, POSITIONS = 0xb7, POINT_CLUSTER = 0xf1, POINT_TRACK = 0xf7, POINT_INSIDE = 0xf0, TIME = 0xe7, SIMPLE = 0xa3, GROUP = 0xa0, LASTS = 0x9b;
const HEADER = 24, LARGEST = 4194304, HOP = 65536, AT_ONCE = 524288, GAP_MS = 30000;
/** Where the file says something can be found: the cluster, and for some files the place inside it. */
interface CuePlace { ms: number; at: number; track: number; inside: number }
export type SubtitleKind = 'ass' | 'text' | 'pgs' | 'vobsub';
export interface SubtitleTrack { number: number; kind: SubtitleKind; codec: string; language: string; name: string; usual: boolean; setup: Uint8Array; packed: Uint8Array | 'zlib' | undefined }
/** `durationMs` 0: until something else takes its place. */
export interface SubtitleBlock { startMs: number; durationMs: number; bytes: Uint8Array }
const KINDS: Readonly<Record<string, SubtitleKind>> = { 'S_TEXT/ASS': 'ass', 'S_TEXT/SSA': 'ass', S_ASS: 'ass', S_SSA: 'ass', 'S_TEXT/UTF8': 'text', 'S_HDMV/PGS': 'pgs', S_VOBSUB: 'vobsub' };
async function inflate(bytes: Uint8Array): Promise<Uint8Array> {
  const parts: Uint8Array[] = []; let size = 0; const reader = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > LARGEST) { void reader.cancel(); throw new Error('subtitle'); } parts.push(value); }
  const out = new Uint8Array(size); let at = 0; for (const part of parts) { out.set(part, at); at += part.length; } return out;
}
async function unpack(track: Pick<SubtitleTrack, 'packed'>, bytes: Uint8Array): Promise<Uint8Array> {
  if (track.packed === 'zlib') return inflate(bytes); if (!track.packed) return bytes.slice();
  const out = new Uint8Array(track.packed.length + bytes.length); out.set(track.packed); out.set(bytes, track.packed.length); return out;
}
async function readTrack(bytes: Uint8Array, from: number, to: number): Promise<SubtitleTrack | undefined> {
  let type = 0, number = 0, codec = '', language = '', name = '', usual = true, setup = new Uint8Array(0), packed: SubtitleTrack['packed'], packedSetup = false, closed = false;
  const word = (at: number, end: number) => new TextDecoder().decode(bytes.subarray(at, Math.min(end, at + 240))).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 60);
  for (const x of children(bytes, from, to)) {
    if (x.id === TYPE) type = bytes[x.at]!; else if (x.id === NUMBER) number = uint(bytes, x.at, x.end); else if (x.id === CODEC) codec = word(x.at, x.end); else if (x.id === LANGUAGE) language = word(x.at, x.end).toLowerCase();
    else if (x.id === NAME) name = word(x.at, x.end); else if (x.id === USUAL) usual = uint(bytes, x.at, x.end) !== 0; else if (x.id === SETUP) setup = bytes.slice(x.at, x.end);
    else if (x.id === ENCODINGS) for (const [i, one] of [...children(bytes, x.at, x.end)].entries()) if (one.id === ENCODING) {
      let method = 0, settings = new Uint8Array(0), scope = 1; if (i) closed = true; // two layers: nobody writes them
      for (const y of children(bytes, one.at, one.end)) if (y.id === SCOPE) scope = uint(bytes, y.at, y.end); else if (y.id === ENCRYPTION) closed = true; else if (y.id === COMPRESSION) for (const z of children(bytes, y.at, y.end)) if (z.id === METHOD) method = uint(bytes, z.at, z.end); else if (z.id === SETTINGS) settings = bytes.slice(z.at, z.end);
      if (method !== 0 && method !== 3) closed = true; if (scope & 1) packed = method ? settings : 'zlib'; packedSetup = (scope & 2) !== 0;
    }
  }
  const kind = KINDS[codec]; if (type !== 17 || !kind || !number || closed) return undefined;
  return { number, kind, codec, language, name, usual, packed, setup: packedSetup ? await unpack({ packed: packed ?? 'zlib' }, setup) : setup };
}
export class MatroskaSubtitles {
  tracks: SubtitleTrack[] = [];
  /** The picture's shape; 0 when the file does not say. */
  aspect = 0;
  private msPerTick = 1; private body = 0; private segment = 0; private end = Infinity; private cues = 0; private index: Promise<CuePlace[]> | undefined; private step = 0; private held = new Uint8Array(0); private heldAt = 0;
  /** Where clusters begin, as far as they were met. */
  private readonly met = new Map<number, number>();
  /** `near`: how much one read takes while going on; `far`: after a hop over a large picture, when most of it would be thrown away. */
  private constructor(private readonly source: ReadPart, private readonly near: number, private readonly far: number) {}
  /** Undefined when this is no MKV file. The reads may fail with the source's own error. */
  static async open(source: ReadPart, near = 65536, far = 8192): Promise<MatroskaSubtitles | undefined> {
    const file = new MatroskaSubtitles(source, near, far); let at = 0;
    for (;;) { const x = await file.element(at); if (!x) return undefined; if (x.id === SEGMENT) { file.segment = x.at; file.end = x.end; at = x.at; break; } if (at || x.end === Infinity) return undefined; at = x.end; }
    while (at < file.end) {
      const x = await file.element(at); if (!x) break;
      if (x.id === CLUSTER) { file.body = at; break; } if (x.id === CUES) file.cues = at;
      if ([SEEK_HEAD, INFO, TRACKS].includes(x.id)) {
        const bytes = await file.take(x.at, x.end); if (!bytes) return undefined;
        for (const y of children(bytes, 0, bytes.length)) {
          if (y.id === SCALE) file.msPerTick = uint(bytes, y.at, y.end) / 1e6 || 1;
          else if (y.id === SEEK) { let id = 0, position = 0; for (const z of children(bytes, y.at, y.end)) if (z.id === SEEK_ID) id = uint(bytes, z.at, z.end); else if (z.id === SEEK_POSITION) position = uint(bytes, z.at, z.end); if (id === CUES) file.cues = file.segment + position; }
          else if (y.id === ENTRY && file.tracks.length < 64) {
            const track = await readTrack(bytes, y.at, y.end).catch(() => undefined); if (track) file.tracks.push(track);
            for (const z of children(bytes, y.at, y.end)) if (z.id === VIDEO && !file.aspect) { const size = new Map([...children(bytes, z.at, z.end)].map(v => [v.id, uint(bytes, v.at, Math.min(v.end, v.at + 6))])), w = size.get(SHOWN_WIDTH) || size.get(WIDTH), h = size.get(SHOWN_HEIGHT) || size.get(HEIGHT); if (w && h) file.aspect = w / h; }
          }
        }
      }
      if (x.end === Infinity) return undefined; at = x.end;
    }
    return file;
  }
  /** At least `need` bytes at `at` when the file has them. */
  private async bytes(at: number, need: number): Promise<Uint8Array> {
    const inside = at - this.heldAt; if (inside >= 0 && inside + need <= this.held.length) return this.held.subarray(inside);
    const kept = inside >= 0 && inside < this.held.length ? this.held.slice(inside) : new Uint8Array(0), hop = inside - this.held.length;
    // Going straight on takes more each time, so the reading stays ahead of the film; a hop takes little. Never past the end: some servers refuse such a read altogether.
    const away = hop > HOP || hop < 0; this.step = away ? Math.max(this.near, this.step / 2) : Math.min(Math.max(this.near, this.step * 2), AT_ONCE);
    const from = at + kept.length, length = Math.min(Math.max(need - kept.length, away ? this.far : this.step), this.end - from); if (length <= 0) return kept;
    const more = await this.source(from, length);
    const all = new Uint8Array(kept.length + more.length); all.set(kept); all.set(more, kept.length); this.held = all; this.heldAt = at; return all;
  }
  private async element(at: number): Promise<{ id: number; at: number; end: number } | undefined> {
    const b = await this.bytes(at, HEADER), id = vint(b, 0, b.length, true), size = id && vint(b, id.next, b.length, false);
    return id && size && { id: id.value, at: at + size.next, end: at + size.next + size.value };
  }
  private async take(at: number, end: number): Promise<Uint8Array | undefined> { const length = end - at; if (length > LARGEST) return undefined; const b = await this.bytes(at, length); return b.length < length ? undefined : b.subarray(0, length); }
  private places(): Promise<CuePlace[]> {
    return this.index ??= (async () => {
      const x = this.cues ? await this.element(this.cues) : undefined, bytes = x?.id === CUES ? await this.take(x.at, x.end) : undefined, out: CuePlace[] = []; if (!bytes) return out;
      for (const point of children(bytes, 0, bytes.length)) if (point.id === POINT) {
        let ms = 0; for (const y of children(bytes, point.at, point.end)) if (y.id === POINT_TIME) ms = uint(bytes, y.at, y.end) * this.msPerTick; else if (y.id === POSITIONS) {
          const place: CuePlace = { ms, at: 0, track: 0, inside: -1 }; for (const z of children(bytes, y.at, y.end)) { const value = uint(bytes, z.at, z.end); if (z.id === POINT_CLUSTER) place.at = this.segment + value; else if (z.id === POINT_TRACK) place.track = value; else if (z.id === POINT_INSIDE) place.inside = value; }
          if (place.at) out.push(place);
        }
      } return out.sort((a, b) => a.ms - b.ms);
    })().catch(error => { this.index = undefined; throw error; });
  }
  /** One track's blocks from about `fromMs` on, in file order. An item without a block only tells how far the reading has come (-1: still on the way there). */
  async *read(track: SubtitleTrack, fromMs: number): AsyncGenerator<{ ms: number; block?: SubtitleBlock }> {
    let at = this.body, placed = 0; if (!at) return;
    const nearer = (ms: number, place: number) => { if (ms <= fromMs && ms > placed && place > this.body && place < this.end) { placed = ms; at = place; } };
    const places = await this.places(), own = places.filter(p => p.track === track.number && p.inside >= 0);
    // The file lists every line of this track: straight from one to the next, nothing else is read.
    if (own.length > 1) for (let i = Math.max(0, own.filter(p => p.ms <= fromMs).length - 1), fits = false; ; i++) {
      const p = own[i]; if (!p) return; const c = await this.element(p.at), x = c?.id === CLUSTER ? await this.element(c.at + p.inside) : undefined, pieces = x && (x.id === SIMPLE || x.id === GROUP) ? await this.pieces(x, track, p.ms) : undefined;
      if (!pieces && !fits) break; // a list that does not fit the file is not used
      fits = true; if (!pieces?.length) yield { ms: p.ms }; else for (const piece of pieces) yield { ms: p.ms, block: piece };
    }
    for (const place of places) nearer(place.ms, place.at); for (const [place, ms] of this.met) nearer(ms, place);
    // Without an index the way there goes from cluster to cluster, once.
    for (let next = at; fromMs - placed > GAP_MS && next < this.end;) {
      const x = await this.element(next); if (!x || x.end === Infinity) break;
      if (x.id === CLUSTER) { const ms = await this.clusterMs(x.at); if (ms === undefined || ms > fromMs) break; this.met.set(next, ms); at = next; yield { ms: -1 }; } next = x.end;
    }
    for (let cluster = 0, begins = at; at < this.end;) {
      const x = await this.element(at); if (!x) return;
      if (x.id === CLUSTER) { begins = at; at = x.at; continue; } if (x.end === Infinity) return;
      if (x.id === TIME) { const time = await this.take(x.at, x.end); if (!time) return; cluster = uint(time, 0, time.length); this.met.set(begins, cluster * this.msPerTick); yield { ms: cluster * this.msPerTick }; }
      else if (x.id === SIMPLE || x.id === GROUP) {
        for (const piece of await this.pieces(x, track, undefined, cluster) ?? []) yield { ms: piece.startMs, block: piece };
      }
      at = x.end;
    }
  }
  /** What one block holds of the track; undefined when it is another track's. Its time is `ms`, or counts from its cluster. */
  private async pieces(x: { id: number; at: number; end: number }, track: SubtitleTrack, ms?: number, cluster = 0): Promise<SubtitleBlock[] | undefined> {
    const head = await this.bytes(x.at, Math.min(HEADER, x.end - x.at)), mine = block(head, x.id, 0, Math.min(head.length, x.end - x.at)); if (mine?.track !== track.number) return undefined;
    const bytes = await this.take(x.at, x.end), b = bytes && block(bytes, x.id, 0, bytes.length), out: SubtitleBlock[] = []; if (!bytes || !b) return out;
    let durationMs = 0; if (x.id === GROUP) for (const y of children(bytes, 0, bytes.length)) if (y.id === LASTS) durationMs = uint(bytes, y.at, y.end) * this.msPerTick;
    for (const piece of laced(bytes.subarray(b.data, b.end), b.flags) ?? []) { const whole = await unpack(track, piece).catch(() => undefined); if (whole) out.push({ startMs: ms ?? (cluster + b.ticks) * this.msPerTick, durationMs, bytes: whole }); }
    return out;
  }
  private async clusterMs(at: number): Promise<number | undefined> {
    for (let tries = 0; tries < 3; tries++) { const x = await this.element(at); if (!x || x.end === Infinity) return undefined; if (x.id === TIME) { const time = await this.take(x.at, x.end); return time && uint(time, 0, time.length) * this.msPerTick; } at = x.end; } return undefined;
  }
}
