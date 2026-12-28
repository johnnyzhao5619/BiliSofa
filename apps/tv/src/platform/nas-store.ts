import { MAX_MEDIA_MS } from '../../../../packages/contracts/src/media-limits.ts';
import { DomainError, parseCoverReference, type CoverReference } from '../../../../packages/contracts/src/index.ts';
import { inside, isUsb, nasKey, parseNasServer, parseNasVideo, type NasServer, type NasVideo, type Where } from '../../../../packages/contracts/src/nas.ts';
import { parseFoundSubtitles, type FoundSubtitle } from '../../../../packages/media/src/online-subtitles.ts';
const SERVER = 'bilisofa.nas.server.v1', VIEW = 'bilisofa.nas.view.v1', ONLINE = 'bilisofa.nas.subtitles.v1', PLACES = 'bilisofa.places.v1', KIDS = 'bilisofa.kids.v1', KIDS_TIME = 'bilisofa.kids-time.v1', KIDS_CLIPS = 'bilisofa.kids-clips.v1';
/** What was watched, apart for everybody, for private folders and for kids mode (ADR-129). */
const BOOKS = { home: ['bilisofa.nas.positions.v1', 'bilisofa.nas.recent.v1'], private: ['bilisofa.nas.private-positions.v1', 'bilisofa.nas.private-recent.v1'], kids: ['bilisofa.nas.kids-positions.v1', 'bilisofa.nas.kids-recent.v1'] } as const;
export type Book = keyof typeof BOOKS;
export const MAX_SHIFT_MS = 60000;
const KEEP_SUBTITLES = 100, KEEP = 500, RECENTS = 8, NEAR_END_MS = 60000, MIN_MS = 30000, /* shortcut: 200 chosen folders each, raise it when somebody has more */ KEEP_PLACES = 200, KIDS_TIME_STEP_MS = 5000;
type StorageApi = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export type NasOrder = 'name' | 'date';
export type CaptionSize = 'small' | 'medium' | 'large';
/** What happens with a half-watched video: go on, ask first, start again (still recording), or record nothing. */
export type NasResume = 'continue' | 'ask' | 'start' | 'off';
export interface NasView { order: NasOrder; caption: CaptionSize; resume: NasResume; /** Look for online subtitles by itself; undefined until the viewer first asks for some. */ online?: boolean; }
/** Half-watched videos with their device and folder, so the next episode is still known. */
export interface NasRecent extends Where { video: NasVideo; /** When it was last watched; missing before ADR-129. */ at?: number; }
/** How long children may watch at one time; 0 is without a limit. */
export const KIDS_MINUTES = [0, 15, 30, 45, 60, 90, 120] as const;
export type KidsMinutes = typeof KIDS_MINUTES[number];
/** What was watched today, and the limit if this time has its own. */
interface KidsTime { day: string; ms: number; limit?: KidsMinutes }
/** A folder that is private, or that children may watch. */
export interface Place extends Where { title: string }
export type PlaceKind = 'private' | 'kids';
/** A Bilibili favourites folder for children. shortcut: known by its name, because its number stays inside the account's own session; two folders of one name count as one, and a renamed one has to be ticked again. */
export interface Favorite { account: string; title: string }
/** A Bilibili video children began, for its card; where it stopped is in the profile `kids`. */
/** `parts`: how many parts the list says it has; not kept. */
export interface Clip { bvid: string; title: string; folder: string; cover?: CoverReference; parts?: number }
interface Kids { on: boolean; account: string; minutes: KidsMinutes; favorites: Favorite[] }
const samePlace = (a: Where, b: Where) => a.device.base === b.device.base && a.folder === b.folder, sameFavorite = (a: Favorite, b: Favorite) => a.account === b.account && a.title === b.title;
const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max;
function where(value: Partial<Where> | null | undefined): Where {
  const device = parseNasServer(value?.device), { folder, above } = value!; if (!text(folder, 1024)) throw new DomainError('invalid');
  return { folder, device, ...(Array.isArray(above) && above.length <= 64 && above.every(id => text(id, 1024)) ? { above } : {}) };
}
/** Rows kept on the TV, each checked again; a broken one is left out. */
function rows<T>(value: unknown, max: number, parse: (row: never) => T): T[] { return (Array.isArray(value) ? value : []).slice(0, max).flatMap(row => { try { return [parse(row as never)]; } catch { return []; } }); }
/** Which NAS this TV uses, where each video stopped, and what is private or for children. Kept on the TV only, shared by every viewer, no credentials. */
export class NasStore {
  /** The right PIN was entered and the viewer has not left the private folders since. */
  open = false;
  /** A grown-up changes what children may watch, without leaving kids mode. */
  tending = false;
  constructor(private readonly storage: StorageApi | undefined, private readonly now: () => number = Date.now) {}
  server(): NasServer | undefined { try { return parseNasServer(this.read(SERVER)); } catch { return undefined; } }
  remember(server: NasServer): boolean { return this.write(SERVER, server); }
  /** Also drops what was watched, and the network folders for children. What was private stays so: setting the NAS up again must not open it. */
  forget(): void { this.clearRecords('home', 'private', 'kids'); for (const name of [SERVER, VIEW]) this.gone(name); if (this.places('kids').some(p => !isUsb(p.device))) this.keepPlaces('kids', this.places('kids').filter(p => isUsb(p.device))); }
  private get mine(): Book { return this.kids ? 'kids' : 'home'; }
  /** Where to continue, and whether the video was seen to its end. */
  progress(video: NasVideo): { at: number; done: boolean } {
    const key = nasKey(video), find = (book: Book) => this.positions(book).find(p => p[0] === key)?.[1], at = this.view().resume === 'off' ? undefined : (this.open ? find('private') : undefined) ?? find(this.mine); return { at: at ?? 0, done: at === 0 };
  }
  /** The first half minute and the last minute are no place to continue from; the last minute counts as seen. */
  observe(video: NasVideo, timeMs: number, durationMs: number, folder: string, device: NasServer, above?: string[]): void {
    if (this.view().resume === 'off') return; const place = { folder, device, ...(above ? { above } : {}) }, book = this.hidden(place) ? 'private' : this.mine, [positions, recent] = BOOKS[book];
    const at = Math.floor(timeMs), key = nasKey(video), done = at >= durationMs - NEAR_END_MS; if (at < MIN_MS && !done) return;
    this.write(positions, [[key, done ? 0 : at], ...this.positions(book).filter(p => p[0] !== key)].slice(0, KEEP));
    this.write(recent, [...(done ? [] : [{ video, ...place, at: this.now() }]), ...this.recents(book).filter(r => nasKey(r.video) !== key)].slice(0, RECENTS));
  }
  recent(book = this.mine): NasRecent[] { return this.view().resume === 'off' ? [] : this.recents(book); }
  private recents(book: Book): NasRecent[] {
    return rows(this.read(BOOKS[book][1]), RECENTS, (row: Partial<NasRecent> | null) => { const place = where({ ...row, device: row?.device ?? this.server()! }); /* before ADR-128 only the remembered NAS was written */ return { video: parseNasVideo(row!.video, place.device.base), ...place, ...(Number.isFinite(row!.at) ? { at: row!.at! } : {}) }; });
  }
  /** Every position and 继续观看; the NAS and the settings stay. */
  clearRecords(...books: Book[]): void { for (const name of [...books.flatMap(book => BOOKS[book]), ...(books.includes('home') ? [ONLINE] : []), ...(books.includes('kids') ? [KIDS_CLIPS] : [])]) this.gone(name); }
  /** For a video that is no longer where it was. */
  drop(video: NasVideo, book = this.mine): void { this.write(BOOKS[book][1], this.recents(book).filter(r => nasKey(r.video) !== nasKey(video))); }
  places(kind: PlaceKind): Place[] { return rows((this.read(PLACES) as Partial<Record<PlaceKind, unknown>> | null)?.[kind], KEEP_PLACES, (p: Partial<Place> | null) => { if (!text(p?.title, 300)) throw new DomainError('invalid'); return { ...where(p), title: p.title }; }); }
  private keepPlaces(kind: PlaceKind, places: Place[]): boolean { return this.write(PLACES, { ...this.read(PLACES) as object | null, [kind]: places }); }
  chosen(kind: PlaceKind, place: Where): boolean { return this.places(kind).some(p => samePlace(p, place)); }
  /** Ticks a folder, or takes the tick away; tells whether it is ticked now. What lies in a newly ticked folder needs no tick of its own any more. */
  tick(kind: PlaceKind, place: Place): boolean {
    const before = this.places(kind), had = before.some(p => samePlace(p, place));
    this.keepPlaces(kind, had ? before.filter(p => !samePlace(p, place)) : [...before.filter(p => !inside(p, place)), place]);
    const now = this.chosen(kind, place); if (kind === 'private' && now) this.hide(place); return now; // read back: storage may be full
  }
  /** What becomes private is no longer for children, and what was watched of it goes to the private records. */
  private hide(place: Where): void {
    this.keepPlaces('kids', this.places('kids').filter(p => !inside(p, place)));
    // Before ADR-129 nobody noted what a media server's folder lies in. Such an entry might be from in here, so it leaves the list; where it stopped stays known.
    for (const r of this.recents('home')) if (!r.above && r.device.base === place.device.base && r.device.base.startsWith('http:') && r.folder !== place.folder) this.drop(r.video, 'home');
    for (const book of ['home', 'kids'] as const) for (const item of this.recents(book).filter(r => inside(r, place)).reverse()) {
      const key = nasKey(item.video), kept = this.positions(book).find(p => p[0] === key); this.drop(item.video, book); this.write(BOOKS[book][0], this.positions(book).filter(p => p[0] !== key)); this.drop(item.video, 'private');
      this.write(BOOKS.private[1], [item, ...this.recents('private')].slice(0, RECENTS)); if (kept) this.write(BOOKS.private[0], [kept, ...this.positions('private').filter(p => p[0] !== key)].slice(0, KEEP)); this.keepSubtitle(item.video, undefined);
    }
  }
  hidden(place: Where): boolean { return this.places('private').some(p => inside(place, p)); }
  /** Children see only what was ticked for them, and never what is private. */
  forKids(place: Where): boolean { return !this.hidden(place) && this.places('kids').some(p => inside(place, p)); }
  private kidsSettings(): Kids {
    const v = this.read(KIDS) as Partial<Kids> | null; return { on: v?.on === true, account: text(v?.account, 80) ? v.account : '', minutes: KIDS_MINUTES.includes(v?.minutes!) ? v!.minutes! : 0, favorites: rows(v?.favorites, KEEP_PLACES, (f: Partial<Favorite> | null) => { if (!text(f?.account, 80) || !text(f.title, 120)) throw new DomainError('invalid'); return { account: f.account, title: f.title }; }) };
  }
  private keepKids(change: Partial<Kids>): boolean { return this.write(KIDS, { ...this.kidsSettings(), ...change }); }
  get kids(): boolean { return this.kidsSettings().on; }
  /** The account whose favourites folders children watch. */
  get kidsAccount(): string { return this.kidsSettings().account; }
  /** Whose favourites children watch when nobody is signed in yet: the account used last if some of its folders are ticked, else the one they watched with before, else any with a ticked folder. */
  kidsOwner(last = ''): string { const owners = this.favorites().map(f => f.account); return [last, this.kidsAccount].find(a => owners.includes(a)) ?? owners[0] ?? ''; }
  setKids(on: boolean, account = ''): boolean { return this.keepKids({ on, account }); }
  favorites(): Favorite[] { return this.kidsSettings().favorites; }
  tickFavorite(favorite: Favorite): boolean { const before = this.favorites(), had = before.some(f => sameFavorite(f, favorite)); this.keepKids({ favorites: had ? before.filter(f => !sameFavorite(f, favorite)) : [...before, favorite] }); return this.favorites().some(f => sameFavorite(f, favorite)); }
  /** The account was taken off this TV; tells whether children had something of it. */
  dropFavorites(account: string): boolean { if (!this.favorites().some(f => f.account === account)) return false; this.gone(KIDS_CLIPS); this.keepKids({ favorites: this.favorites().filter(f => f.account !== account) }); return true; }
  clips(): Clip[] { return rows(this.read(KIDS_CLIPS), RECENTS, (c: Partial<Clip> | null) => { if (!c || !/^BV[A-Za-z0-9]{10}$/.test(c.bvid ?? '') || !text(c.title, 120) || !text(c.folder, 120)) throw new DomainError('invalid'); return { bvid: c.bvid!, title: c.title, folder: c.folder, ...(c.cover ? { cover: parseCoverReference(c.cover) } : {}) }; }); }
  keepClip(clip: Clip): void { this.write(KIDS_CLIPS, [clip, ...this.clips().filter(c => c.bvid !== clip.bvid)].slice(0, RECENTS)); }
  private spent: KidsTime | undefined;
  private used(): KidsTime {
    const day = new Date(this.now()).toDateString(), kept = this.spent ?? this.read(KIDS_TIME) as Partial<KidsTime> | null; if (kept?.day !== day) return this.spent = { day, ms: 0 };
    return this.spent = { day, ms: Number.isFinite(kept.ms) ? kept.ms! : 0, ...(KIDS_MINUTES.includes(kept.limit!) ? { limit: kept.limit! } : {}) };
  }
  get kidsMinutes(): KidsMinutes { return this.kidsSettings().minutes; }
  /** What is left of the time children may watch. It stays used up after a restart, until `giveKids` or the next day. */
  kidsLeft(): number { const minutes = this.used().limit ?? this.kidsMinutes; return minutes ? Math.max(0, minutes * 60000 - this.used().ms) : Infinity; }
  spendKids(ms: number): void { const left = this.kidsLeft(); if (left === Infinity) return; const used = this.used(), before = used.ms; used.ms += ms; if (left <= ms || Math.floor(before / KIDS_TIME_STEP_MS) !== Math.floor(used.ms / KIDS_TIME_STEP_MS)) this.write(KIDS_TIME, { ...used, ms: Math.round(used.ms) }); }
  /** The time begins anew: the usual one, or only this once so many minutes, 0 without a limit. */
  giveKids(limit?: KidsMinutes): void { this.spent = { day: this.used().day, ms: 0, ...(limit === undefined ? {} : { limit }) }; this.write(KIDS_TIME, this.spent); }
  /** The usual time. It also holds from now on, unless this time has its own. */
  keepKidsMinutes(minutes: KidsMinutes): void { this.keepKids({ minutes }); if (this.used().limit === undefined) this.giveKids(); }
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
  private positions(book: Book): [string, number][] {
    const value = this.read(BOOKS[book][0]);
    return Array.isArray(value) ? value.slice(0, KEEP).filter((p): p is [string, number] => Array.isArray(p) && typeof p[0] === 'string' && Number.isSafeInteger(p[1]) && p[1] >= 0 && p[1] <= MAX_MEDIA_MS) : [];
  }
  private gone(name: string): void { try { this.storage?.removeItem(name); } catch { /* nothing kept */ } }
  private read(name: string): unknown { try { return JSON.parse(this.storage?.getItem(name) ?? 'null'); } catch { return null; } }
  private write(name: string, value: unknown): boolean { try { this.storage!.setItem(name, JSON.stringify(value)); return true; } catch { return false; } }
}
let shared: NasStore | undefined;
/** One for the whole run: what the PIN opened and the time children used belong to every page. */
export function nasStore(): NasStore { if (shared) return shared; try { return shared = new NasStore(globalThis.localStorage); } catch { return shared = new NasStore(undefined); } }
