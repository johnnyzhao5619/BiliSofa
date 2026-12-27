/** ADR-125: Blu-ray (PGS) and DVD (VobSub) subtitles, which are pictures. Damaged data gives no picture, never an error. */
export interface SubtitleImage { x: number; y: number; width: number; height: number; pixels: Uint8ClampedArray<ArrayBuffer> }
/** `width` and `height`: the screen the images were placed on. */
export interface SubtitlePicture { width: number; height: number; images: SubtitleImage[]; startMs?: number; endMs?: number }
const LARGEST = 1920 * 1088, SIDE = 4096;
const byte = (v: number) => Math.min(255, Math.max(0, Math.round(v)));
/** Video-range YCbCr as red, green, blue, opacity; `hd` picks the colours of high-definition video. */
function rgba(y: number, cr: number, cb: number, a: number, hd: boolean): [number, number, number, number] {
  const l = (y - 16) * 1.164, r = cr - 128, b = cb - 128; return hd ? [byte(l + 1.793 * r), byte(l - 0.213 * b - 0.533 * r), byte(l + 2.112 * b), a] : [byte(l + 1.596 * r), byte(l - 0.392 * b - 0.813 * r), byte(l + 2.017 * b), a];
}
interface PgsObject { width: number; height: number; size: number; parts: Uint8Array[] }
/** The state of one PGS track: each block is a display set that builds on the ones before it, until a new epoch starts. */
export class PgsDecoder {
  private readonly palettes = new Map<number, Map<number, readonly number[]>>(); private readonly objects = new Map<number, PgsObject>(); private open = 0;
  /** What is on the screen from this block on; no images clears it. Undefined when the block says nothing about it. */
  push(bytes: Uint8Array): SubtitlePicture | undefined {
    let width = 0, height = 0, palette = 0, placed: { id: number; x: number; y: number; crop: number[] | undefined }[] | undefined;
    for (let at = 0; at + 3 <= bytes.length;) {
      const type = bytes[at]!, end = at + 3 + (bytes[at + 1]! << 8 | bytes[at + 2]!), b = bytes.subarray(at + 3, end), u16 = (i: number) => (b[i] ?? 0) << 8 | (b[i + 1] ?? 0); at = end;
      if (type === 0x16 && b.length >= 11) {
        width = u16(0); height = u16(2); palette = b[9]!; placed = []; if (b[7]! & 0xc0) { this.palettes.clear(); this.objects.clear(); }
        for (let i = 0, p = 11; i < Math.min(b[10]!, 8) && p + 8 <= b.length; i++) { const crop = (b[p + 3]! & 0x80) !== 0; placed.push({ id: u16(p), x: u16(p + 4), y: u16(p + 6), crop: crop && p + 16 <= b.length ? [u16(p + 8), u16(p + 10), u16(p + 12), u16(p + 14)] : undefined }); p += crop ? 16 : 8; }
      } else if (type === 0x14) { const colors = new Map(this.palettes.get(b[0] ?? 0)); for (let p = 2; p + 5 <= b.length; p += 5) colors.set(b[p]!, [b[p + 1]!, b[p + 2]!, b[p + 3]!, b[p + 4]!]); this.palettes.set(b[0] ?? 0, colors); }
      else if (type === 0x15 && b.length >= 4) {
        const id = u16(0); if (b[3]! & 0x80 && b.length >= 11) { if (this.objects.size >= 64) this.objects.clear(); this.objects.set(id, { size: 0, width: u16(7), height: u16(9), parts: [] }); this.open = id; }
        const object = this.objects.get(id), part = b.slice(b[3]! & 0x80 ? 11 : 4); if (object && this.open === id && object.size + part.length <= LARGEST * 2) { object.parts.push(part); object.size += part.length; }
      }
    }
    if (!placed || !width || !height) return undefined;
    const colors = this.palettes.get(palette) ?? new Map<number, readonly number[]>(), table = Array.from({ length: 256 }, (_, i) => { const c = colors.get(i); return c ? rgba(c[0]!, c[1]!, c[2]!, c[3]!, height > 576) : [0, 0, 0, 0] as const; });
    return { width, height, images: placed.flatMap(p => { const o = this.objects.get(p.id), image = o && draw(o, table, p.crop); return image ? [{ ...image, x: p.x, y: p.y }] : []; }) };
  }
}
function draw(o: PgsObject, table: readonly (readonly number[])[], crop: number[] | undefined): Omit<SubtitleImage, 'x' | 'y'> | undefined {
  if (!o.width || !o.height || o.width > SIDE || o.height > SIDE || o.width * o.height > LARGEST) return undefined;
  const data = new Uint8Array(o.size); let filled = 0; for (const part of o.parts) { data.set(part, filled); filled += part.length; }
  const [left = 0, top = 0, wide = o.width, high = o.height] = crop ?? [], width = Math.min(wide, o.width - left), height = Math.min(high, o.height - top); if (width <= 0 || height <= 0) return undefined;
  const pixels = new Uint8ClampedArray(width * height * 4); let x = 0, y = 0;
  for (let at = 0; at < data.length && y < o.height;) {
    let color = data[at++]!, run = 1;
    if (!color) { const flags = data[at++] ?? 0; run = flags & 0x3f; if (flags & 0x40) run = run << 8 | (data[at++] ?? 0); if (flags & 0x80) color = data[at++] ?? 0; if (!flags) { x = 0; y++; continue; } }
    const c = table[color]!; if (c[3] && y >= top && y < top + height) for (let i = Math.max(x, left); i < Math.min(x + run, left + width); i++) pixels.set(c, ((y - top) * width + i - left) * 4); x += run;
  }
  return { width, height, pixels };
}
export interface VobSetup { width: number; height: number; palette: [number, number, number][] }
/** The text the DVD's index file had: `size: 720x480` and sixteen colours. */
export function vobSetup(text: string): VobSetup {
  const size = /^size:\s*(\d{1,4})x(\d{1,4})/m.exec(text), colors = /^palette:\s*([0-9a-f, ]+)/im.exec(text)?.[1]?.split(',').map(x => Number.parseInt(x.trim(), 16)) ?? [];
  // Without a palette: the usual order of transparent, text, edge, edge.
  return { width: Number(size?.[1]) || 720, height: Number(size?.[2]) || 576, palette: Array.from({ length: 16 }, (_, i) => { const c = colors[i]; return c === undefined || Number.isNaN(c) ? i % 4 === 1 ? [255, 255, 255] : [0, 0, 0] : [c >> 16 & 255, c >> 8 & 255, c & 255]; }) };
}
/** One DVD subtitle; `startMs` and `endMs` count from its block. */
export function vobPicture(setup: VobSetup, b: Uint8Array): SubtitlePicture | undefined {
  const u16 = (i: number) => (b[i] ?? 0) << 8 | (b[i + 1] ?? 0), size = Math.min(u16(0), b.length); if (size < 8) return undefined;
  let colors = [0, 1, 2, 3], alphas = [0, 15, 15, 15], area: number[] | undefined, lines: [number, number] | undefined, startMs = 0, endMs: number | undefined;
  for (let at = u16(2), rounds = 0; at + 4 <= size && rounds < 32; rounds++) {
    const when = u16(at) * 1024 / 90, next = u16(at + 2); let p = at + 4;
    commands: while (p < size) switch (b[p++]) {
      case 0: case 1: startMs = when; break; case 2: endMs = when; break;
      case 3: colors = [b[p + 1]! & 15, b[p + 1]! >> 4, b[p]! & 15, b[p]! >> 4]; p += 2; break;
      case 4: { const next = [b[p + 1]! & 15, b[p + 1]! >> 4, b[p]! & 15, b[p]! >> 4]; if (area === undefined || next.some(Boolean)) alphas = next; p += 2; break; }
      case 5: area = [b[p]! << 4 | b[p + 1]! >> 4, (b[p + 1]! & 15) << 8 | b[p + 2]!, b[p + 3]! << 4 | b[p + 4]! >> 4, (b[p + 4]! & 15) << 8 | b[p + 5]!]; p += 6; break;
      case 6: lines = [u16(p), u16(p + 2)]; p += 4; break; case 7: p += Math.max(2, u16(p)); break; default: break commands;
    }
    if (next <= at) break; at = next;
  }
  if (!area || !lines) return undefined; const [x0, x1, y0, y1] = area as [number, number, number, number], width = x1 - x0 + 1, height = y1 - y0 + 1; if (width <= 0 || height <= 0 || width * height > LARGEST) return undefined;
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (const field of [0, 1]) {
    let nibble = lines[field]! * 2; const take = () => { const v = b[nibble >> 1] ?? 0; return nibble++ & 1 ? v & 15 : v >> 4; };
    for (let y = field; y < height && nibble < size * 2; y += 2) {
      for (let x = 0; x < width && nibble < size * 2;) {
        let v = take(); if (v < 4) { v = v << 4 | take(); if (v < 16) { v = v << 4 | take(); if (v < 64) v = v << 4 | take(); } }
        const run = v >> 2 || width - x, i = v & 3, c = setup.palette[colors[i]!]!, a = alphas[i]! * 17; for (let end = Math.min(width, x + run); x < end; x++) if (a) pixels.set([c[0], c[1], c[2], a], (y * width + x) * 4);
      }
      if (nibble & 1) nibble++;
    }
  }
  return { width: setup.width, height: setup.height, images: [{ x: x0, y: y0, width, height, pixels }], startMs, ...(endMs === undefined ? {} : { endMs }) };
}
