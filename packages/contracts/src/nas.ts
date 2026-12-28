import { DomainError } from './index.ts';
import { MAX_MEDIA_MS } from './media-limits.ts';
/** ADR-121, ADR-123, ADR-128: a DLNA media server or a shared folder on the viewer's own network, or a USB drive in the TV. Network
 * addresses are private IPv4 hosts only, media servers one of two fixed ports (the QNAP/MiniDLNA service and Twonky), and everything a
 * device sends is plain data: bounded, never markup. */
const DESCRIPTIONS: Readonly<Record<string, string>> = { 8200: '/rootDesc.xml', 9000: '/dev0/desc.xml' };
export const NAS_PORTS = Object.keys(DESCRIPTIONS).map(Number);
export const NAS_ROOT = '0';
export const NAS_XML_LIMIT = 8 * 1024 * 1024;
export interface NasServer { base: string; control: string; name: string; }
export interface NasFolder { kind: 'folder'; id: string; title: string; }
export interface NasVideo { kind: 'video'; id: string; title: string; url: string; durationMs: number; resolution: string; format: string; /** Cover address, or nothing. */ picture: string; /** When the file was added, sortable text, or nothing. */ date: string; /** Subtitle files that lie beside it; `name` is what their name adds to the video's. */ beside?: { url: string; name: string }[]; }
export type NasEntry = NasFolder | NasVideo;
export interface NasListing { entries: NasEntry[]; returned: number; total: number; }
function privateHost(host: string): boolean {
  const parts = /^(?:\d{1,3}\.){3}\d{1,3}$/.test(host) ? host.split('.').map(Number) : [];
  if (parts.length !== 4 || parts.some(n => n > 255)) return false;
  const [a, b] = parts as [number, number];
  return a === 10 || a === 192 && b === 168 || a === 172 && b >= 16 && b <= 31;
}
/** The only addresses this app may open; returns the normalized URL. */
export function nasUrl(value: string, base?: string): string {
  if (base && !base.startsWith('http:')) return fileUrl(value, base);
  let url: URL; try { url = new URL(value, base); } catch { throw new DomainError('invalid'); }
  if (value.length > 2048 || url.protocol !== 'http:' || url.username || url.password || !privateHost(url.hostname) || !(url.port in DESCRIPTIONS)) throw new DomainError('invalid');
  if (base !== undefined && url.hostname !== new URL(base).hostname) throw new DomainError('invalid');
  return url.href;
}
/** What the viewer typed: an address alone, or with one of the two ports. Answers the servers to try. */
export function nasBases(typed: string): string[] {
  const match = /^(?:http:\/\/)?([\d.]{7,15})(?::(\d{4}))?\/?$/i.exec(typed.trim());
  if (!match || !privateHost(match[1]!) || match[2] && !(match[2] in DESCRIPTIONS)) throw new DomainError('invalid');
  return (match[2] ? [match[2]] : NAS_PORTS).map(port => `http://${match[1]}:${port}`);
}
/** Every other address of the TV's own /24, the usual size of a home network. */
export function lanHosts(address: string): string[] {
  if (!privateHost(address)) return [];
  const own = address.split('.').map(Number), prefix = own.slice(0, 3).join('.');
  return Array.from({ length: 254 }, (_, i) => i + 1).filter(n => n !== own[3]).map(n => `${prefix}.${n}`);
}
/** A file in a shared folder (`smb://address/folder/file`) or on a USB drive (`usb://drive/folder/file`): this app's own notation.
 * It is taken apart here, because browsers before Chrome 130 do not understand such addresses. */
function own(value: string): { kind: string; host: string; path: string } {
  const [, kind, host, path = ''] = /^(smb|usb):\/\/([A-Za-z0-9_.-]{1,64})(\/[^?#]*)?$/.exec(value) ?? [];
  try { if (kind && (kind === 'usb' || privateHost(host!)) && !/(^|\/)\.{1,2}(\/|$)/.test(decodeURIComponent(path))) return { kind, host: host!, path }; } catch { /* a broken escape */ }
  throw new DomainError('invalid');
}
export function fileUrl(value: string, base?: string): string {
  const { kind, host } = own(value); if (base !== undefined) { const of = own(base); if (kind !== of.kind || host !== of.host) throw new DomainError('invalid'); }
  return value;
}
export const isShare = (server: Pick<NasServer, 'base'>): boolean => server.base.startsWith('smb:');
export const isUsb = (server: Pick<NasServer, 'base'>): boolean => server.base.startsWith('usb:');
/** Where a folder is. A media server numbers its folders, and a number does not say what it lies in: `above` lists the folders over it. */
export interface Where { device: NasServer; folder: string; above?: string[] }
/** Is it this folder, or one somewhere in it? The same name is enough for the device: a drive comes back under another label, a computer under another address. */
export function inside({ device, folder, above }: Where, outer: Where): boolean {
  const kind = (server: NasServer) => server.base.split(':')[0]; if (device.base !== outer.device.base && (kind(device) !== kind(outer.device) || device.name !== outer.device.name)) return false;
  return folder === outer.folder || (device.base.startsWith('http:') ? !!above?.includes(outer.folder) : !outer.folder || folder.startsWith(`${outer.folder}/`));
}
/** The address of a network device, or the drive's own label. */
export const hostOf = (address: string): string => address.startsWith('http:') ? new URL(address).hostname : own(address).host;
export function shareServer(host: string, name: string): NasServer { return parseNasServer({ base: `smb://${host}`, control: `smb://${host}`, name: plain(name, 80) || host }); }
export function usbServer(label: string): NasServer { return parseNasServer({ base: `usb://${label}`, control: `usb://${label}`, name: 'USB' }); }
/** `share/folder/file` of an address. */
export const sharePath = (url: string): string => own(url).path.slice(1).split('/').map(decodeURIComponent).join('/');
const FILMS = /\.(mp4|m4v|mov|mkv|webm|avi|ts|m2ts|mts|mpg|mpeg|wmv|flv|rmvb|rm|vob|3gp)$/i;
const WORDS = /^(.*?)\.(srt|ass|ssa)$/i, MAX_BESIDE = 8;
/** Folders and videos of one folder, each video with the subtitle files named after it; everything else, and the system's own folders, stay out. */
export function parseShareEntries(rows: unknown, base: string, folder: string): NasEntry[] {
  if (!Array.isArray(rows)) throw new DomainError('invalid');
  const files = rows.flatMap((row: { name?: unknown; folder?: unknown } | null) => { const name = row?.name; return typeof name !== 'string' || !name || name.length > 255 || /[/\\\u0000]/.test(name) || /^([@#$.]|System Volume Information$)/.test(name) ? [] : [{ name, folder: row!.folder === true }]; });
  const address = (id: string) => fileUrl(`${base}/${id.split('/').map(encodeURIComponent).join('/')}`, base), texts = files.filter(f => !f.folder && WORDS.test(f.name));
  return files.flatMap(({ name, folder: inner }): NasEntry[] => {
    const id = folder ? `${folder}/${name}` : name, title = plain(name, 300); if (id.length > 1024 || !title) return [];
    if (inner) return [{ kind: 'folder', id, title }];
    const type = FILMS.exec(name)?.[1]; if (!type || !folder && base.startsWith('smb:')) return [];
    const stem = name.slice(0, -type.length - 1).toLowerCase(), beside = texts.filter(f => { const text = f.name.toLowerCase(); return text.startsWith(stem) && /^[ ._-]/.test(text.slice(stem.length)); }).slice(0, MAX_BESIDE)
      .map(f => ({ url: address(folder ? `${folder}/${f.name}` : f.name), name: plain(WORDS.exec(f.name)![1]!.slice(stem.length).replace(/^[ ._-]+/, ''), 60) }));
    return [{ kind: 'video', id, title: title.slice(0, -type.length - 1) || title, url: address(id), durationMs: 0, resolution: '', format: type.toUpperCase(), picture: '', date: '', ...(beside.length ? { beside } : {}) }];
  });
}
export function nasDescriptionUrl(base: string): string { const port = new URL(nasUrl(base)).port; return nasUrl(DESCRIPTIONS[port]!, base); }
const NAMED: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decode(value: string): string {
  return value.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(amp|lt|gt|quot|apos));/gi, (all, dec: string, hex: string, name: string) => {
    if (name) return NAMED[name.toLowerCase()]!;
    const code = dec ? Number(dec) : parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : all;
  });
}
const plain = (value: string, max: number) => decode(value).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
const tag = (xml: string, name: string) => new RegExp(`<${name}(?:\\s[^>]*)?>([^<]*)</${name}>`).exec(xml)?.[1];
const attribute = (tagText: string, name: string) => { const raw = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tagText)?.[1]; return raw === undefined ? undefined : decode(raw); };
function bounded(xml: string): string { if (typeof xml !== 'string' || !xml || xml.length > NAS_XML_LIMIT) throw new DomainError('invalid'); return xml; }
export function parseNasDescription(xml: string, base: string): NasServer {
  const service = [...bounded(xml).matchAll(/<service>([\s\S]*?)<\/service>/g)].map(m => m[1]!).find(s => /service:ContentDirectory:/.test(tag(s, 'serviceType') ?? ''));
  const control = service && tag(service, 'controlURL');
  if (!control) throw new DomainError('unsupported');
  return parseNasServer({ base, control: nasUrl(plain(control, 512), nasDescriptionUrl(base)), name: plain(tag(xml, 'friendlyName') ?? '', 80) || 'NAS' });
}
/** Also guards the copy kept on the TV. */
export function parseNasServer(value: unknown): NasServer {
  const v = value as Partial<NasServer> | null;
  if (!v || typeof v !== 'object' || typeof v.base !== 'string' || typeof v.control !== 'string' || typeof v.name !== 'string' || !v.name || v.name.length > 80) throw new DomainError('invalid');
  if (!v.base.startsWith('http:')) { const { kind, host, path } = own(v.base), base = `${kind}://${host}`; if (path.length > 1 || v.control !== base) throw new DomainError('invalid'); return { base, control: base, name: v.name }; }
  const base = nasUrl(v.base).replace(/\/$/, ''), control = nasUrl(v.control, base);
  if (new URL(base).origin !== base || new URL(control).origin !== base) throw new DomainError('invalid');
  return { base, control, name: v.name };
}
const escape = (value: string) => value.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
export const NAS_BROWSE_ACTION = '"urn:schemas-upnp-org:service:ContentDirectory:1#Browse"';
export function nasBrowseBody(id: string, start: number, count: number): string {
  return `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:Browse xmlns:u="urn:schemas-upnp-org:service:ContentDirectory:1"><ObjectID>${escape(id)}</ObjectID><BrowseFlag>BrowseDirectChildren</BrowseFlag><Filter>dc:title,dc:date,res,res@size,res@duration,res@resolution</Filter><StartingIndex>${start}</StartingIndex><RequestedCount>${count}</RequestedCount><SortCriteria></SortCriteria></u:Browse></s:Body></s:Envelope>`;
}
function duration(value: string | undefined): number {
  const m = /^(\d{1,3}):(\d{1,2}):(\d{1,2})(?:\.\d+)?$/.exec(value ?? '');
  const ms = m ? (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000 : 0;
  return ms <= MAX_MEDIA_MS ? ms : 0;
}
const FORMATS: Readonly<Record<string, string>> = { 'x-matroska': 'MKV', 'x-msvideo': 'AVI', 'vnd.rn-realvideo': 'RMVB', quicktime: 'MOV', 'x-ms-wmv': 'WMV', mpeg: 'MPG', 'x-flv': 'FLV' };
/** One Browse reply. A row without a usable video address is left out; `returned` still counts it for paging. */
export function parseNasListing(xml: string, base: string): NasListing {
  const result = /<Result(?:\s[^>]*)?>([^<]*)<\/Result>/.exec(bounded(xml))?.[1];
  if (result === undefined) throw new DomainError('invalid');
  const count = (name: string) => { const n = Number(tag(xml, name)); return Number.isSafeInteger(n) && n >= 0 ? n : 0; };
  const entries: NasEntry[] = [];
  for (const [, kind, head, body] of decode(result).matchAll(/<(container|item)\b([^>]*)>([\s\S]*?)<\/\1>/g)) {
    const id = attribute(head!, 'id'), title = plain(tag(body!, 'dc:title') ?? '', 300);
    if (!id || id.length > 512 || !title) continue;
    if (kind === 'container') { entries.push({ kind: 'folder', id, title }); continue; }
    let picture = '', video: NasVideo | undefined;
    for (const [, res, address] of body!.matchAll(/<res\b([^>]*)>([^<]*)<\/res>/g)) {
      const [, sort, name] = /^http-get:[^:]*:(video|image)\/([\w.+-]{1,40})/i.exec(attribute(res!, 'protocolInfo') ?? '') ?? [], mime = name?.toLowerCase();
      if (!mime || (sort!.toLowerCase() === 'image' ? picture : video)) continue;
      let url: string; try { url = nasUrl(decode(address!).trim(), base); } catch { continue; }
      if (sort!.toLowerCase() === 'image') { picture = url; continue; }
      const size = /^\d{2,5}x\d{2,5}$/.exec(attribute(res!, 'resolution') ?? '')?.[0];
      video = { kind: 'video', id, title, url, durationMs: duration(attribute(res!, 'duration')), resolution: size?.replace('x', '×') ?? '', format: FORMATS[mime] ?? mime.replace(/^(x-|vnd\.)/, '').toUpperCase().slice(0, 12), picture: '', date: /^\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\d)?/.exec(tag(body!, 'dc:date') ?? '')?.[0] ?? '' };
    }
    if (video) entries.push({ ...video, picture });
  }
  return { entries, returned: count('NumberReturned'), total: count('TotalMatches') };
}
/** Title and length survive a rescan on the NAS, which renumbers the ids. */
export const nasKey = (video: NasVideo): string => `${video.title}|${video.durationMs || video.id}`;
/** A video kept on the TV, checked again like one the server just sent. */
export function parseNasVideo(value: unknown, base: string): NasVideo {
  const v = value as Partial<NasVideo> | null, text = (raw: unknown, max: number) => { if (typeof raw !== 'string' || raw.length > max) throw new DomainError('invalid'); return raw; };
  if (!v || typeof v !== 'object' || !v.id || !v.title || !Number.isSafeInteger(v.durationMs) || v.durationMs! < 0 || v.durationMs! > MAX_MEDIA_MS) throw new DomainError('invalid');
  return { kind: 'video', id: text(v.id, 1024), title: text(v.title, 300), url: nasUrl(text(v.url, 8192), base), durationMs: v.durationMs!, resolution: text(v.resolution, 16), format: text(v.format, 16), picture: v.picture ? nasUrl(text(v.picture, 2048), base) : '', date: text(v.date, 32) };
}
/** Folders first, then videos, each in the order a person expects (第2集 before 第10集). */
export function sortNasEntries(entries: readonly NasEntry[], newestFirst = false): NasEntry[] {
  const order = new Intl.Collator(['zh-CN', 'en'], { numeric: true });
  return [...entries].sort((a, b) => a.kind === b.kind ? newestFirst && a.kind === 'video' && b.kind === 'video' && a.date !== b.date ? (a.date < b.date ? 1 : -1) : order.compare(a.title, b.title) : a.kind === 'folder' ? -1 : 1);
}
