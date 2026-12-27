/** Track names from the first bytes of an MKV file: AVPlay gives only numbers. Reads Tracks and nothing else. */
export interface MatroskaTrack { type: 'AUDIO' | 'TEXT'; codec: string; language: string; name: string; }
const SEGMENT = 0x18538067, TRACKS = 0x1654ae6b, ENTRY = 0xae, TYPE = 0x83, CODEC = 0x86, LANGUAGE = 0x22b59c, NAME = 0x536e;
/** An EBML element id (marker kept) or size (marker removed; Infinity when unknown); undefined when it is damaged or cut off. */
export function vint(bytes: Uint8Array, at: number, to: number, keepMarker: boolean): { value: number; next: number } | undefined {
  const first = bytes[at]; if (!first) return undefined;
  const length = Math.clz32(first) - 23; if (at + length > to) return undefined;
  let value = keepMarker ? first : first & (0xff >> length), open = !keepMarker && value === 0xff >> length;
  for (let i = 1; i < length; i++) { const b = bytes[at + i]!; value = value * 256 + b; if (b !== 0xff) open = false; }
  return { value: open ? Infinity : value, next: at + length };
}
/** Children between two offsets; stops at the first one that is damaged. A size may point past the bytes that were read. */
export function* children(bytes: Uint8Array, from: number, to: number): Generator<{ id: number; start: number; at: number; end: number }> {
  for (let at = from; at < to;) {
    const id = vint(bytes, at, to, true), size = id && vint(bytes, id.next, to, false); if (!id || !size) return;
    const end = Math.min(size.next + size.value, to); yield { id: id.value, start: at, at: size.next, end }; at = end;
  }
}
export function matroskaTracks(bytes: Uint8Array): MatroskaTrack[] {
  const tracks: MatroskaTrack[] = [], word = (at: number, end: number) => new TextDecoder().decode(bytes.subarray(at, Math.min(end, at + 240))).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 60);
  for (const segment of children(bytes, 0, bytes.length)) if (segment.id === SEGMENT) for (const part of children(bytes, segment.at, segment.end)) if (part.id === TRACKS) for (const entry of children(bytes, part.at, part.end)) {
    if (entry.id !== ENTRY || tracks.length >= 64) continue;
    let kind = 0; const track = { codec: '', language: '', name: '' };
    for (const field of children(bytes, entry.at, entry.end)) {
      if (field.id === TYPE) kind = bytes[field.at] ?? 0;
      else if (field.id === CODEC) track.codec = word(field.at, field.end); else if (field.id === LANGUAGE) track.language = word(field.at, field.end); else if (field.id === NAME) track.name = word(field.at, field.end);
    }
    if (kind === 2 || kind === 17) tracks.push({ type: kind === 2 ? 'AUDIO' : 'TEXT', ...track });
  }
  return tracks;
}
