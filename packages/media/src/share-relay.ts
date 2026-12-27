import { anchor, DtsSwap, type DtsConvert, type DtsPlan, type Part, type ReadPart } from './dts-matroska.ts';
import type { SmbClient, SmbFile } from './smb-client.ts';
/** One accepted loopback connection of the TV's own player. */
export interface RelaySocket { receive(): Promise<Uint8Array>; send(bytes: Uint8Array): Promise<void>; close(): void }
export type ShareReader = Pick<SmbClient, 'open' | 'read' | 'release' | 'readSize'>;
export interface RelayItem { share: string; path: string }
/** ADR-124: `plan` says whether this file's sound has to be exchanged. */
export interface RelaySound { plan(read: ReadPart, size: number): Promise<DtsPlan | undefined>; convert: DtsConvert }
const HEAD_LIMIT = 16384, AHEAD = 8, HELD = 8388608, BUSY = 96;
const TYPES: Readonly<Record<string, string>> = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', mkv: 'video/x-matroska', webm: 'video/webm', avi: 'video/x-msvideo', ts: 'video/mp2t', m2ts: 'video/mp2t', mts: 'video/mp2t', mpg: 'video/mpeg', mpeg: 'video/mpeg', wmv: 'video/x-ms-wmv', flv: 'video/x-flv' };
/** `bytes=a-b`, `bytes=a-` or `bytes=-n` of a file; undefined when it asks for nothing inside it. */
export function byteRange(value: string | undefined, size: number): { from: number; to: number; partial: boolean } | undefined {
  if (value === undefined) return { from: 0, to: size - 1, partial: false };
  const m = /^bytes=(\d*)-(\d*)$/.exec(value.trim()); if (!m || !m[1] && !m[2]) return undefined;
  const from = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2])), to = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return from <= to && from < size ? { from, to, partial: true } : undefined;
}
/** Reads any length; the share answers at most `readSize` at a time. */
export function partReader(reader: ShareReader, file: SmbFile): ReadPart {
  return async (at, length) => { const out = new Uint8Array(length); let done = 0; while (done < length) { const bytes = await reader.read(file, at + done, Math.min(reader.readSize, length - done)); if (!bytes.length) break; out.set(bytes, done); done += bytes.length; } return out.subarray(0, done); };
}
/** The file from `at` on. Up to `wanted` the next pieces are already on their way while one goes out; after it, one small piece at a time. */
async function* pieces(reader: ShareReader, file: SmbFile, at: number, wanted: number, last: number): AsyncGenerator<Uint8Array> {
  const queue: { length: number; bytes: Promise<Uint8Array> }[] = [];
  for (let next = at; at <= last;) {
    while (next <= last && (next <= wanted ? queue.length < AHEAD : !queue.length)) { const length = Math.min(reader.readSize, next <= wanted ? wanted - next + 1 : 65536, last - next + 1), bytes = reader.read(file, next, length); bytes.catch(() => {}); queue.push({ length, bytes }); next += length; }
    const piece = queue.shift()!, bytes = await piece.bytes; if (!bytes.length) return; at += bytes.length;
    if (bytes.length < piece.length) { queue.length = 0; next = at; } // a short answer: what follows starts elsewhere
    yield bytes;
  }
}
/** ADR-123: answers one request of the TV's player with bytes of one file on the share. `find` knows only the addresses this app gave out. */
export async function relay(socket: RelaySocket, find: (target: string) => RelayItem | undefined, reader: () => Promise<ShareReader>, sound?: RelaySound): Promise<void> {
  let file: SmbFile | undefined, from: ShareReader | undefined, over = false, more = () => {};
  try {
    let text = '';
    while (!text.includes('\r\n\r\n')) { const part = await socket.receive(); if (!part.length || text.length + part.length > HEAD_LIMIT) return; for (const x of part) text += String.fromCharCode(x); }
    const [first = '', ...rest] = text.split('\r\n'), [method, target = ''] = first.split(' ');
    const answer = (status: string, headers: string[] = []) => socket.send(new TextEncoder().encode(`HTTP/1.1 ${status}\r\n${[...headers, 'Accept-Ranges: bytes', 'Connection: close'].join('\r\n')}\r\n\r\n`));
    const item = find(target); if (!item || method !== 'GET' && method !== 'HEAD') { await answer(item ? '405 Method Not Allowed' : '404 Not Found', ['Content-Length: 0']); return; }
    try { from = await reader(); file = await from.open(item.share, item.path); } catch { await answer('502 Bad Gateway', ['Content-Length: 0']); return; }
    const range = byteRange(rest.map(line => /^range:(.*)$/i.exec(line)?.[1]).find(x => x !== undefined), file.size);
    const read = partReader(from, file), plan = await sound?.plan(read, file.size);
    if (!range) { await answer('416 Range Not Satisfiable', [`Content-Range: bytes */${file.size}`, 'Content-Length: 0']); return; }
    await answer(range.partial ? '206 Partial Content' : '200 OK', [`Content-Type: ${TYPES[item.path.split('.').pop()!.toLowerCase()] ?? 'application/octet-stream'}`, `Content-Length: ${range.to - range.from + 1}`, ...(range.partial ? [`Content-Range: bytes ${range.from}-${range.to}/${file.size}`] : [])]);
    if (method === 'HEAD') return;
    const start = plan && await anchor(plan, read, file.size, range.from);
    if (!plan || start === undefined) { for await (const bytes of pieces(from, file, range.from, range.to, range.to)) await socket.send(bytes); return; }
    const swap = new DtsSwap(plan, sound!.convert, start, range.from); let at = start, taken = start;
    // Reading runs ahead of sending, about a second of sound: enough work for every sound Worker, little to throw away after a jump.
    const queue: { length: number; parts: Part[] }[] = []; let held = 0, ended = false, wake = () => {};
    void (async () => {
      try {
        for await (const bytes of pieces(from, file, start, range.to, file.size - 1)) {
          if (over) return; taken += bytes.length; held += bytes.length; queue.push({ length: bytes.length, parts: swap.push(bytes, taken >= file.size) }); wake();
          while (!over && (held > HELD || swap.busy > BUSY * plan.tracks.length || taken > range.to && queue.length)) await new Promise<void>(r => { more = r; }); if (over) return;
        }
      } catch { /* the sender below sees the end */ } finally { ended = true; wake(); }
    })();
    for (;;) {
      while (!queue.length) { if (ended) return; await new Promise<void>(r => { wake = r; }); }
      const piece = queue.shift()!;
      for (const part of piece.parts) {
        const ready = await part, send = ready.subarray(Math.max(0, range.from - at), Math.max(0, range.to + 1 - at)); at += ready.length; more();
        if (send.length) await socket.send(send); if (at > range.to) return;
      }
      held -= piece.length; more();
    }
  } catch { /* the player closed the connection, or the share is gone: the player sees the end */ }
  finally { over = true; more(); socket.close(); if (file) await from!.release(file); }
}
