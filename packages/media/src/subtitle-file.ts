import type { SubtitleBlock, SubtitleTrack } from './matroska-subtitles.ts';
/** ADR-126: a subtitle file on its own (SRT, ASS, SSA), read the way a film's own subtitles are, so the same feed shows it. */
export interface SubtitleFile { track: SubtitleTrack; read(track: SubtitleTrack, fromMs: number): AsyncGenerator<{ ms: number; block?: SubtitleBlock }> }
const MAX_LINES = 20000, LONGEST_MS = 60000;
/** Chinese files often come in the older encodings; `traditional` says which of the two to try first. */
export function subtitleWords(bytes: Uint8Array, traditional = false): string {
  const wide = bytes[0] === 0xff && bytes[1] === 0xfe ? ['utf-16le'] : bytes[0] === 0xfe && bytes[1] === 0xff ? ['utf-16be'] : [];
  for (const name of [...wide, 'utf-8', ...(traditional ? ['big5', 'gb18030'] : ['gb18030', 'big5'])]) try { return new TextDecoder(name, { fatal: true }).decode(bytes); } catch { /* another encoding */ }
  return new TextDecoder().decode(bytes);
}
const clock = (h: string | undefined, m: string, s: string, part: string) => (Number(h ?? 0) * 3600 + Number(m) * 60 + Number(s)) * 1000 + Math.round(Number(`0.${part}`) * 1000);
function srt(text: string): SubtitleBlock[] {
  const marks = [...text.matchAll(/(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})[,.:](\d{1,3})[ \t]*-->[ \t]*(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})[,.:](\d{1,3})[^\n]*(?:\n|$)/g)].slice(0, MAX_LINES), out: SubtitleBlock[] = [];
  marks.forEach((m, i) => {
    const next = marks[i + 1], body = text.slice(m.index + m[0].length, next?.index), words = (next ? body.replace(/\n?[ \t]*\d+[ \t]*\n?$/, '') : body).trim(), startMs = clock(m[1], m[2]!, m[3]!, m[4]!), durationMs = clock(m[5], m[6]!, m[7]!, m[8]!) - startMs;
    if (words && durationMs > 0) out.push({ startMs, durationMs: Math.min(LONGEST_MS, durationMs), bytes: new TextEncoder().encode(words) });
  }); return out;
}
/** Rows become what an MKV holds: ReadOrder, Layer, Style, Name, margins, Effect, Text. */
function ass(events: string): SubtitleBlock[] {
  let format = ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text']; const out: SubtitleBlock[] = [];
  for (const row of events.split('\n')) {
    const at = row.indexOf(':'), key = row.slice(0, at).trim().toLowerCase(); if (key === 'format') { format = row.slice(at + 1).toLowerCase().split(',').map(x => x.trim()); continue; } if (key !== 'dialogue' || out.length >= MAX_LINES) continue;
    const cells = row.slice(at + 1).split(','), cell = (name: string) => cells[format.indexOf(name)]?.trim() ?? '', time = (name: string) => { const t = /^(\d+):(\d{1,2}):(\d{1,2})[.:](\d{1,3})$/.exec(cell(name)); return t ? clock(t[1], t[2]!, t[3]!, t[4]!) : NaN; };
    const startMs = time('start'), durationMs = time('end') - startMs, words = cells.slice(format.length - 1).join(','); if (!(durationMs > 0)) continue;
    out.push({ startMs, durationMs, bytes: new TextEncoder().encode([out.length, cell('layer'), cell('style'), cell('name'), cell('marginl'), cell('marginr'), cell('marginv'), '', words].join(',')) });
  } return out;
}
/** Undefined when nothing in it can be shown. */
export function subtitleFile(bytes: Uint8Array, name: string, traditional = false): SubtitleFile | undefined {
  const text = subtitleWords(bytes, traditional).replace(/^\ufeff/, '').replace(/\r\n?/g, '\n'), events = /^\[Events\][ \t]*$/im.exec(text), blocks = (events ? ass(text.slice(events.index)) : srt(text)).sort((a, b) => a.startMs - b.startMs); if (!blocks.length) return undefined;
  const track: SubtitleTrack = { number: 0, kind: events ? 'ass' : 'text', codec: '', language: '', name, usual: false, setup: new TextEncoder().encode(events ? text.slice(0, events.index) : ''), packed: undefined };
  return { track, async *read(_track, fromMs) { for (const block of blocks) if (block.startMs + block.durationMs > fromMs) yield { ms: block.startMs, block }; } };
}
