/**
 * ADR-125: ASS/SSA subtitles as positioned pieces of text. Kept: styles, place, layers, size, weight, colours, transparency.
 * shortcut: no karaoke, fades, turning, clipping, drawings or fonts from the file; a moving line stays where it starts. Add them if a film's signs need it.
 */
export interface AssStyle { size: number; bold: boolean; italic: boolean; underline: boolean; strike: boolean; color: string; edge: string; outline: number; boxed: boolean; align: number; left: number; right: number; vertical: number }
export interface AssScript { width: number; height: number; styles: Map<string, AssStyle> }
export interface AssSpan { text: string; style: AssStyle }
export interface AssLine { order: number; layer: number; align: number; left: number; right: number; vertical: number; at?: { x: number; y: number }; spans: AssSpan[] }
const PLAIN: AssStyle = { size: 18, bold: false, italic: false, underline: false, strike: false, color: 'rgba(255,255,255,1)', edge: 'rgba(0,0,0,1)', outline: 2, boxed: false, align: 2, left: 10, right: 10, vertical: 10 };
const MAX_STYLES = 500, MAX_TEXT = 2000;
const number = (value: string | undefined, fallback: number, least = 0, most = 100000) => { const n = Number.parseFloat(value ?? ''); return Number.isFinite(n) ? Math.min(most, Math.max(least, n)) : fallback; };
/** &HAABBGGRR or the decimal number of old SSA files; the first pair is transparency. */
function color(value: string | undefined, fallback: string, alpha?: number): string {
  const text = (value ?? '').trim(), hex = /^&?H?([0-9a-f]{1,8})&?$/i.exec(text), n = /^-?\d+$/.test(text) && !/h/i.test(text) ? Number(text) >>> 0 : hex ? Number.parseInt(hex[1]!, 16) : NaN; if (Number.isNaN(n)) return fallback;
  return `rgba(${n & 255},${n >>> 8 & 255},${n >>> 16 & 255},${alpha ?? Math.round((255 - (n >>> 24)) / 255 * 100) / 100})`;
}
const faded = (value: string, alpha: number) => value.replace(/[\d.]+\)$/, `${alpha})`), alphaOf = (value: string) => Number(/([\d.]+)\)$/.exec(value)?.[1] ?? 1);
const oldAlign = (n: number) => (n & 3 || 2) + (n & 4 ? 6 : n & 8 ? 3 : 0);
export function assScript(text: string): AssScript {
  const script: AssScript = { width: 0, height: 0, styles: new Map() }; let section = '', format: string[] = [];
  for (const row of text.split(/\r?\n/)) {
    const line = row.trim(), head = /^\[(.+)\]$/.exec(line); if (head) { section = head[1]!.toLowerCase(); continue; }
    const at = line.indexOf(':'), key = line.slice(0, at).trim().toLowerCase(), value = line.slice(at + 1).trim(); if (at < 0) continue;
    if (section === 'script info') { if (key === 'playresx') script.width = number(value, 0); else if (key === 'playresy') script.height = number(value, 0); }
    else if (/^v4\+? styles$/.test(section)) {
      if (key === 'format') { format = value.toLowerCase().split(',').map(x => x.trim()); continue; } if (key !== 'style' || script.styles.size >= MAX_STYLES) continue;
      const cells = value.split(','), cell = (name: string) => { const i = format.indexOf(name); return i < 0 ? undefined : cells[i]?.trim(); }, old = section === 'v4 styles', on = (name: string) => number(cell(name), 0, -1) !== 0, align = number(cell('alignment'), 2, 1, 11);
      const boxed = cell('borderstyle') === '3';
      script.styles.set(cell('name')?.replace(/^\*/, '') ?? '', { size: number(cell('fontsize'), PLAIN.size, 1, 2000), bold: on('bold'), italic: on('italic'), underline: on('underline'), strike: on('strikeout'), color: color(cell('primarycolour'), PLAIN.color), edge: color(cell(old ? 'backcolour' : 'outlinecolour'), PLAIN.edge), outline: number(cell('outline'), PLAIN.outline, 0, 50), boxed, align: old ? oldAlign(align) : Math.min(9, align), left: number(cell('marginl'), 10), right: number(cell('marginr'), 10), vertical: number(cell('marginv'), 10) });
    }
  }
  // The format's own rule for a missing size: 384 × 288, or the other side in 4:3.
  if (!script.width && !script.height) { script.width = 384; script.height = 288; } script.width ||= Math.round(script.height * 4 / 3); script.height ||= Math.round(script.width * 3 / 4); return script;
}
/** The line of one block: ReadOrder, Layer, Style, Name, MarginL, MarginR, MarginV, Effect, Text. Undefined when nothing of it can be shown. */
export function assLine(script: AssScript, row: string): AssLine | undefined {
  const cells: string[] = []; let from = 0; for (let i = 0; i < 8; i++) { const comma = row.indexOf(',', from); if (comma < 0) return undefined; cells.push(row.slice(from, comma)); from = comma + 1; }
  const text = row.slice(from, from + 20000), named = (name: string) => script.styles.get(name.trim().replace(/^\*/, '')) ?? script.styles.get('Default') ?? PLAIN, base = named(cells[2]!), margin = (i: number, fallback: number) => number(cells[i], 0) || fallback;
  const line: AssLine = { order: number(cells[0], 0, 0, 1e9), layer: number(cells[1], 0, 0, 1e6), align: base.align, left: margin(4, base.left), right: margin(5, base.right), vertical: margin(6, base.vertical), spans: [] };
  let style = base, drawing = false, aligned = false, length = 0;
  for (const part of text.split(/(\{[^}]*\})/)) {
    if (!/^\{.*\}$/s.test(part)) {
      const words = drawing ? '' : part.replace(/\\N/g, '\n').replace(/\\n/g, ' ').replace(/\\h/g, '\u00a0').slice(0, MAX_TEXT - length); length += words.length; if (words) line.spans.push({ text: words, style }); continue;
    }
    // \t(…) and other animations hold tags of their own: what they would change later is left out.
    for (const [, tag, inside, plain] of part.slice(1, -1).replace(/\\t\((?:[^()]|\([^()]*\))*\)?/g, '').matchAll(/\\(\d?[a-z]+?)(?:\(([^)]*)\)?|((?<=\\(?:fn|r))[^\\]*|[-+&\d.][^\\]*)?)(?=\\|$|\s)/gi)) {
      const value = (inside ?? plain ?? '').trim(), n = Number.parseFloat(value), change = (next: Partial<AssStyle>) => { style = { ...style, ...next }; };
      switch (tag!.toLowerCase()) {
        case 'pos': case 'move': { const [x, y] = value.split(',').map(Number); if (!line.at && Number.isFinite(x) && Number.isFinite(y)) line.at = { x: x!, y: y! }; break; }
        case 'an': if (n >= 1 && n <= 9 && !aligned) { line.align = Math.floor(n); aligned = true; } break;
        case 'a': if (n >= 1 && n <= 11 && !aligned) { line.align = oldAlign(Math.floor(n)); aligned = true; } break;
        case 'c': case '1c': change({ color: color(value, base.color, alphaOf(style.color)) }); break;
        case '3c': change({ edge: color(value, base.edge, alphaOf(style.edge)) }); break;
        case 'alpha': case '1a': case '3a': { const hex = /([0-9a-f]{1,2})&?$/i.exec(value), alpha = hex ? Math.round((255 - Number.parseInt(hex[1]!, 16)) / 255 * 100) / 100 : undefined; change({ ...(tag !== '3a' ? { color: faded(style.color, alpha ?? alphaOf(base.color)) } : {}), ...(tag !== '1a' ? { edge: faded(style.edge, alpha ?? alphaOf(base.edge)) } : {}) }); break; }
        case 'fs': change({ size: /^[-+]/.test(value) ? Math.max(1, style.size * (1 + n / 10)) : n > 0 ? Math.min(n, 2000) : base.size }); break;
        case 'b': change({ bold: value ? n === 1 || n >= 600 : base.bold }); break; case 'i': change({ italic: value ? n !== 0 : base.italic }); break;
        case 'u': change({ underline: value ? n !== 0 : base.underline }); break; case 's': change({ strike: value ? n !== 0 : base.strike }); break;
        case 'bord': change({ outline: Number.isFinite(n) ? Math.min(50, Math.max(0, n)) : base.outline }); break;
        case 'r': style = value ? named(value) : base; break; case 'p': drawing = n > 0; break;
      }
    }
  }
  return line.spans.some(s => s.text.trim()) ? line : undefined;
}
