import { MAX_MEDIA_MS } from '../../../../packages/contracts/src/media-limits.ts';
import { nasKey, parseNasServer, parseNasVideo, type NasServer, type NasVideo } from '../../../../packages/contracts/src/nas.ts';
import { parseFoundSubtitles, type FoundSubtitle } from '../../../../packages/media/src/online-subtitles.ts';
const SERVER = 'bilisofa.nas.server.v1', POSITIONS = 'bilisofa.nas.positions.v1', RECENT = 'bilisofa.nas.recent.v1', VIEW = 'bilisofa.nas.view.v1', ONLINE = 'bilisofa.nas.subtitles.v1';
export const MAX_SHIFT_MS = 60000;
const KEEP_SUBTITLES = 100, KEEP = 500, RECENTS = 8, NEAR_END_MS = 60000, MIN_MS = 30000;
type StorageApi = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export type NasOrder = 'name' | 'date';
export type CaptionSize = 'small' | 'medium' | 'large';
/** What happens with a half-watched video: go on, ask first, start again (still recording), or record nothing. */
export type NasResume = 'continue' | 'ask' | 'start' | 'off';
export interface NasView { order: NasOrder; caption: CaptionSize; resume: NasResume; /** Look for online subtitles by itself; undefined until the viewer first asks for some. */ online?: boolean; }
/** Half-watched videos with their device and folder, so the next episode is still known. */
export interface NasRecent { video: NasVideo; folder: string; device: NasServer; }
/** Which NAS this TV uses and where each video stopped. Kept on the TV only, shared by every viewer, no credentials. */
export class NasStore {
  constructor(private readonly storage: StorageApi | undefined) {}
  server(): NasServer | undefined { try { return parseNasServer(this.read(SERVER)); } catch { return undefined; } }
  remember(server: NasServer): boolean { return this.write(SERVER, server); }
  /** Also drops what was watched. */
  forget(): void { for (const name of [SERVER, POSITIONS, RECENT, VIEW, ONLINE]) try { this.storage?.removeItem(name); } catch { /* nothing kept */ } }
  /** Where to continue, and whether the video was seen to its end. */
  progress(video: NasVideo): { at: number; done: boolean } { if (this.view().resume === 'off') return { at: 0, done: false }; const at = this.positions().find(p => p[0] === nasKey(video))?.[1]; return { at: at ?? 0, done: at === 0 }; }
  /** The first half minute and the last minute are no place to continue from; the last minute counts as seen. */
  observe(video: NasVideo, timeMs: number, durationMs: number, folder: string, device: NasServer): void {
    if (this.view().resume === 'off') return;
    const at = Math.floor(timeMs), key = nasKey(video), done = at >= durationMs - NEAR_END_MS; if (at < MIN_MS && !done) return;
    this.write(POSITIONS, [[key, done ? 0 : at], ...this.positions().filter(p => p[0] !== key)].slice(0, KEEP));
    this.write(RECENT, [...(done ? [] : [{ video, folder, device }]), ...this.recent().filter(r => nasKey(r.video) !== key)].slice(0, RECENTS));
  }
  recent(): NasRecent[] {
    if (this.view().resume === 'off') return [];
    const rows = this.read(RECENT); if (!Array.isArray(rows)) return [];
    return rows.slice(0, RECENTS).flatMap((row: Partial<NasRecent> | null) => { try { const device = parseNasServer(row?.device ?? this.server()); /* before ADR-128 only the remembered NAS was written */ return typeof row!.folder === 'string' && row!.folder.length <= 1024 ? [{ video: parseNasVideo(row!.video, device.base), folder: row!.folder, device }] : []; } catch { return []; } });
  }
  /** Every position and 继续观看; the NAS and the settings stay. */
  clearRecords(): void { for (const name of [POSITIONS, RECENT, ONLINE]) try { this.storage?.removeItem(name); } catch { /* nothing kept */ } }
  /** For a video that is no longer on the NAS. */
  drop(video: NasVideo): void { this.write(RECENT, this.recent().filter(r => nasKey(r.video) !== nasKey(video))); }
  view(): NasView { const v = this.read(VIEW) as Partial<NasView> | null; return { order: v?.order === 'date' ? 'date' : 'name', caption: v?.caption === 'small' || v?.caption === 'large' ? v.caption : 'medium', resume: v?.resume === 'ask' || v?.resume === 'start' || v?.resume === 'off' ? v.resume : 'continue', ...(typeof v?.online === 'boolean' ? { online: v.online } : {}) }; }
  /** The online subtitle last chosen for a video, and how much later than written the viewer wants it. */
  subtitle(video: NasVideo): (FoundSubtitle & { shiftMs: number }) | undefined {
    const row = this.subtitles().find(r => r[0] === nasKey(video)), found = row && parseFoundSubtitles({ data: [{ ...row[1], languages: [row[1].languages], duration: row[1].durationMs }] })[0], shift = row?.[1].shiftMs;
    return found && { ...found, shiftMs: Number.isInteger(shift) && Math.abs(shift!) <= MAX_SHIFT_MS ? shift! : 0 };
  }
  keepSubtitle(video: NasVideo, found: FoundSubtitle | undefined, shiftMs = 0): void {
    const key = nasKey(video), rest = this.subtitles().filter(r => r[0] !== key); if (found ? this.view().resume !== 'off' : rest.length < this.subtitles().length) this.write(ONLINE, [...(found ? [[key, { url: found.url, name: found.name, languages: found.languages, durationMs: found.durationMs, shiftMs }]] : []), ...rest].slice(0, KEEP_SUBTITLES));
  }
  private subtitles(): [string, FoundSubtitle & { shiftMs?: number }][] { const rows = this.read(ONLINE); return Array.isArray(rows) ? rows.slice(0, KEEP_SUBTITLES).filter((r): r is [string, FoundSubtitle & { shiftMs?: number }] => Array.isArray(r) && typeof r[0] === 'string' && !!r[1] && typeof r[1] === 'object') : []; }
  keepView(change: Partial<NasView>): void { this.write(VIEW, { ...this.view(), ...change }); }
  private positions(): [string, number][] {
    const value = this.read(POSITIONS);
    return Array.isArray(value) ? value.slice(0, KEEP).filter((p): p is [string, number] => Array.isArray(p) && typeof p[0] === 'string' && Number.isSafeInteger(p[1]) && p[1] >= 0 && p[1] <= MAX_MEDIA_MS) : [];
  }
  private read(name: string): unknown { try { return JSON.parse(this.storage?.getItem(name) ?? 'null'); } catch { return null; } }
  private write(name: string, value: unknown): boolean { try { this.storage!.setItem(name, JSON.stringify(value)); return true; } catch { return false; } }
}
export function nasStore(): NasStore { try { return new NasStore(globalThis.localStorage); } catch { return new NasStore(undefined); } }
