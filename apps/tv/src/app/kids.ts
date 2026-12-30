import type { CoverReference } from '../../../../packages/contracts/src/index.ts';
import { inside, nasKey, sortNasEntries, type NasServer, type NasVideo, type Where } from '../../../../packages/contracts/src/nas.ts';
import type { ProfileStore } from '../../../../packages/contracts/src/local-profile.ts';
import type { VodCapabilities } from '../../../../packages/contracts/src/vod-catalog.ts';
import type { VodAccess } from '../../../../packages/contracts/src/vod-runtime.ts';
import { shuffled } from '../../../../packages/media/src/shuffle.ts';
import { CoverArt } from '../platform/cover-art.ts';
import type { Clip } from '../platform/nas-store.ts';
import { createGuestProbePlayer } from '../platform/samsung.ts';
import { button, el, symbol, wire } from '../ui/dom.ts';
import { kidCard, pickButton, tell, watching, type KidCard } from '../ui/kids-art.ts';
import type { AccountWorkspace } from './account-workspace.ts';
import type { AppDiagnostics } from './app-diagnostics.ts';
import { filmsOf, folderRun, randomRun, readPlace, trouble } from './home-files.ts';
import { clockButton, parentsLock } from './kids-time.ts';
import { openNasPlayer } from './nas-player.ts';
import type { Family } from './pin.ts';
import { ICONS } from './player-presentation.ts';
import { ProductLibraryRead } from './product-library-read.ts';
import type { ResourceOwner } from './resource-owner.ts';
import { vodWorkspace } from './vod-workspace.ts';
const COLUMNS = 3, HALF_WATCHED = 3, PAGE_ITEMS = 4, /* shortcut: 100 videos of a favourites folder, the service's own limit of 25 short pages */ PAGES = 25, TRIES = 5, /* shortcut: draw in steps when a children's series has more */ PARTS = 300, BACK = 'M14 5 7 12l7 7M7 12h13';
/** One of the things a grown-up ticked, or a folder in it. `look`: which animal and colour belong to it. */
type Source = { title: string; look: number } & ({ favorite: true; /** One video of several parts, opened like a folder. */ video?: Clip } | { favorite: false; where: Where });
/** What the player opens; without `part` it goes on where the video was left. */
interface Turn { clip: Clip; part?: number }
const numbers = (count = 1) => Array.from({ length: count }, (_, i) => i + 1);
/** Where the child is, and what was asked for while the account was being checked; kept while the app runs. */
export interface KidsMemory { levels: { source: Source; from: string }[]; wanted?: { clip: Clip } | { surprise: Source } }
export interface KidsServices { workspace: AccountWorkspace; profile: ProfileStore; feedback: HTMLElement; diagnostics: AppDiagnostics; vod: { caps: VodCapabilities; open(): Promise<VodAccess> } | undefined; /** Checks the account whose favourites are watched; the page is built anew after that. */ wake(): void }
/** All that children see: what was ticked for them, as big pictures, and a sofa that picks for them. The way out asks for the PIN (ADR-129). */
export function kidsPage(owner: ResourceOwner, family: Family, memory: KidsMemory, services: KidsServices): HTMLElement {
  const { store, shell } = family, { workspace, profile, vod } = services, node = el('section', 'kids'), head = el('header', 'kids-head'), shelf = el('section'), status = el('p', 'status'), art = new CoverArt(), library = new ProductLibraryRead(owner, workspace), keys = new Map<string, { key: string; count: number }>(); status.setAttribute('role', 'status');
  /** `going`: a video is open or the next one is being looked for, and nothing else may read: that would cut the video off. `show`: which of them; what an older one still brings is dropped. `bare`: cards that still wait for a cover. `partly`: how to read on a folder that was left half read. */
  let reading: AbortController | undefined, half: HTMLElement | undefined, going = false, show = 0, bare: { source: Source; kid: KidCard }[] = [], partly: ((focus: string) => void) | undefined;
  const begin = () => { show++; going = false; reading?.abort(); return reading = new AbortController(); }, at = () => memory.levels.at(-1)?.source, awake = () => workspace.state.kind === 'active' && workspace.state.account.id === store.kidsAccount;
  const sources = (): Source[] => [...store.favorites().filter(f => f.account === store.kidsAccount).map(f => ({ favorite: true as const, title: f.title })), ...store.places('kids').filter(p => store.forKids(p)).map(p => ({ favorite: false as const, title: p.title, where: p }))].map((source, look) => ({ ...source, look }));
  const sorry = (why: string) => tell(status, 'sorry', `去叫大人来帮忙。${why}`), offline = () => sorry(!store.kidsAccount ? '还没有登录 B 站账号' : '连不上 B 站，或账号需要重新登录');
  const online = () => { if (!vod) { delete memory.wanted; sorry('这台设备不能播放'); return; } services.wake(); };
  const wear = (kid: KidCard, cover: CoverReference | undefined) => { if (cover) art.attach(cover, kid.card, owner.signal, kid.paint); };
  /** A favourites folder is found by its name; its number is only good for this session. */
  async function folder(title: string, signal?: AbortSignal): Promise<{ key: string; count: number } | undefined> {
    for (let page = 1; !keys.has(title) && page <= PAGES && !signal?.aborted; page++) { const read = await library.read({ kind: 'folders' }, page); for (const item of read.items) if (item.folderKey && !keys.has(item.title)) keys.set(item.title, { key: item.folderKey, count: item.count ?? 0 }); if (read.noMore) break; }
    return keys.get(title);
  }
  async function pageOf(title: string, folderKey: string, page: number): Promise<{ clips: Clip[]; last: boolean }> { const read = await library.read({ kind: 'items', folderKey }, page); return { clips: read.items.flatMap(item => item.target ? [{ bvid: item.target.bvid, title: item.title, folder: title, ...(item.cover ? { cover: item.cover } : {}), ...(item.parts ? { parts: item.parts } : {}) }] : []), last: read.noMore }; }
  /** Where a video of several parts was left. */
  const place = (bvid: string, part?: number) => { const read = profile.bookmarks?.(); return read?.kind === 'ok' ? read.items.find(p => p.bvid === bvid && (!part || p.part === part)) : undefined; };
  /** Plays `turns[n]`; the ones before it can be gone back to. `draw`: what comes after the newest one, or after this part when the sofa picks (`once`). */
  function playClip(turns: Turn[], n: number, draw: () => Promise<Turn | undefined>, once = false): void {
    if (!vod || owner.signal.aborted) return; const { clip, part } = turns[n]!; store.keepClip(clip); tell(status, '');
    shell.openModal('vod-player', child => {
      const mine = ++show; let onward = false; going = true; reading?.abort(); void library.cancel().catch(() => {});
      child.add('kids-seen', () => { if (!onward && mine === show) going = false; setTimeout(refresh); });
      const step = (to: number) => { onward = true; void shell.closeOwnedBranch(child).then(() => { if (mine !== show) return undefined; tell(status, 'busy', '正在打开…'); return turns[to] ?? draw(); }).then(turn => { if (mine !== show) return; going = false; tell(status, ''); if (turn) { turns[to] = turn; playClip(turns, to, draw, once); } else refresh(); }, () => { if (mine !== show) return; going = false; if (!owner.signal.aborted) offline(); }); };
      const goOn = (run: () => void) => { if (store.kidsLeft() <= 0) void shell.restart(); else run(); };
      return vodWorkspace(child, shell, services.feedback, { bvid: clip.bvid, part: part ?? place(clip.bvid)?.part ?? 1 }, profile, services.diagnostics, vod.caps, () => vod.open(), source => createGuestProbePlayer(source.url), undefined, false, undefined, undefined, { goOn, ...(once ? { once } : {}), next: () => step(n + 1), ...(n ? { previous: () => step(n - 1) } : {}) });
    }, 'vod-toggle');
  }
  /** What comes after a video in its folder, read page by page as it is needed. */
  async function* following(clip: Clip): AsyncGenerator<Clip, undefined> { const found = await folder(clip.folder); let past = false; for (let page = 1; found && page <= PAGES; page++) { const read = await pageOf(clip.folder, found.key, page); for (const c of read.clips) if (past) yield c; else past = c.bvid === clip.bvid; if (read.last) break; } return undefined; }
  /** Reading and playing share the account's one lane: a folder still being read would be cut off by the player and look like a lost connection, or cut the player off. So it stops first; `refresh` reads on. */
  const inOrder = (clip: Clip, part?: number, before: Clip[] = []) => { const rest = following(clip); playClip([...before.map(c => ({ clip: c })), { clip, ...(part ? { part } : {}) }], before.length, async () => { const { value } = await rest.next(); return value && { clip: value }; }); };
  /** One job at a time; a hopping sofa while it lasts, a sorry one when it fails or finds nothing. */
  async function run(job: (signal: AbortSignal) => Promise<boolean>, device?: NasServer): Promise<void> {
    if (owner.signal.aborted) return; const { signal } = begin(); tell(status, 'busy', '正在打开…');
    try { const some = await job(signal); if (!signal.aborted) { if (some) tell(status, ''); else sorry('这里没有能看的视频'); } } catch (error) { if (signal.aborted || owner.signal.aborted) return; if (device) sorry(trouble(error, device)); else offline(); }
  }
  /** The sofa takes one of what was ticked, then any video in it and any of its parts, and stays there for the next ones; nothing comes twice. */
  async function surprise(source: Source): Promise<void> {
    if (!source.favorite) { const { where } = source; await run(async signal => !!await readPlace(where, signal, (items, device) => ({ items, device })).then(async found => { if (!found || signal.aborted) return true; const random = randomRun(found.device, where.folder, owner.signal, id => !store.hidden({ device: found.device, folder: id }), found.items), film = await random.step(1); if (film && !signal.aborted) openFilm(film, random, { ...where, device: found.device }); return film; }), where.device); return; }
    if (!awake()) { memory.wanted = { surprise: source }; online(); return; } const { video } = source;
    if (video) { const rest = shuffled(numbers(video.parts)), draw = () => { const part = rest.pop(); return part ? { clip: video, part } : undefined; }; begin(); playClip([draw()!], 0, async () => draw(), true); return; } const seen = new Set<string>();
    const pick = async (signal?: AbortSignal): Promise<Turn | undefined> => { const found = await folder(source.title, signal); if (!found) return undefined; for (const page of shuffled(Array.from({ length: Math.min(PAGES, Math.max(1, Math.ceil(found.count / PAGE_ITEMS))) }, (_, i) => i + 1)).slice(0, TRIES)) for (const clip of shuffled((await pageOf(source.title, found.key, page)).clips)) { const part = shuffled(numbers(clip.parts)).find(n => !seen.has(`${clip.bvid}:${n}`)); if (part) { seen.add(`${clip.bvid}:${part}`); return { clip, ...((clip.parts ?? 1) > 1 ? { part } : {}) }; } } return undefined; };
    await run(async signal => { const turn = await pick(signal); if (turn && !signal.aborted) playClip([turn], 0, () => pick(), true); return !!turn; });
  }
  function openFilm(film: NasVideo, films: Parameters<typeof openNasPlayer>[2], { device, above }: Where): void { if (owner.signal.aborted) return; tell(status, ''); openNasPlayer(shell, film, films, { store, device, above, diagnostics: services.diagnostics, jumpSeconds: 10, closed: () => { setTimeout(refresh); } }); }
  function filmCard(id: string, look: number, film: NasVideo, action: () => void): HTMLButtonElement {
    const kid = kidCard(id, look, film.title, true, action), bar = el('progress'), mark = () => { const { at, done } = store.progress(film); bar.hidden = !at || !film.durationMs; bar.max = film.durationMs || 1; bar.value = at; kid.card.classList.toggle('seen', done); }; bar.setAttribute('aria-hidden', 'true'); mark(); marks.push(mark); kid.cover.append(bar); if (film.picture) kid.paint(film.picture); return kid.card;
  }
  function clipCard(id: string, look: number, clip: Clip, action: () => void): HTMLButtonElement {
    const kid = kidCard(id, look, clip.title, true, action), bar = el('progress'), mark = () => { const seen = place(clip.bvid); bar.hidden = !seen; if (seen) { bar.max = seen.durationMs; bar.value = seen.timeMs; } }; bar.setAttribute('aria-hidden', 'true'); mark(); marks.push(mark); kid.cover.append(bar); wear(kid, clip.cover); return kid.card;
  }
  /** Opens a video of `list`; one of several parts opens like a folder. */
  function seriesCard(id: string, look: number, clip: Clip, list: Clip[]): HTMLButtonElement {
    if ((clip.parts ?? 1) < 2) return clipCard(id, look, clip, () => inOrder(clip, undefined, list.slice(0, list.indexOf(clip)))); const kid = kidCard(id, look, clip.title, false, () => enter({ favorite: true, look, title: clip.title, video: clip }, id)); kid.cover.querySelector('.kid-play')!.replaceWith(el('span', 'kid-count', `${clip.parts} 集`)); wear(kid, clip.cover); return kid.card;
  }
  /** A big number: which part it is, read by children who know no letters yet. */
  function partCard(clip: Clip, part: number): HTMLButtonElement {
    const kid = kidCard(`kid-${part - 1}`, part - 1, `第 ${part} 集`, true, () => inOrder(clip, part)), bar = el('progress'), mark = () => { const seen = place(clip.bvid, part); bar.hidden = !seen; if (seen) { bar.max = seen.durationMs; bar.value = seen.timeMs; } }; bar.setAttribute('aria-hidden', 'true'); mark(); marks.push(mark); kid.cover.querySelector('.animal')!.replaceWith(el('span', 'kid-number', String(part))); kid.cover.append(bar); return kid.card;
  }
  let marks: (() => void)[] = [];
  const look = (find: (source: Source) => boolean) => sources().find(find)?.look ?? 0;
  /** Half-watched videos from both worlds, the latest first. */
  function halfWatched(): HTMLButtonElement[] {
    const all = sources(), films = store.recent('kids').filter(r => store.forKids(r)).map(item => ({ time: item.at ?? 0, draw: (id: string) => filmCard(id, look(s => !s.favorite && inside(item, s.where)), item.video, () => { void run(async signal => {
      const found = await readPlace(item, signal, (items, device) => { const list = filmsOf(sortNasEntries(items, false)), film = list.find(f => nasKey(f) === nasKey(item.video)); return film && { film, list, device }; }); if (signal.aborted) return true;
      if (found) openFilm(found.film, folderRun(item.folder, found.list, found.film), { ...item, device: found.device }); else { store.drop(item.video, 'kids'); refresh(); } return !!found;
    }, item.device); }) }));
    const online = store.clips().flatMap(clip => { const seen = place(clip.bvid), source = all.find(s => s.favorite && s.title === clip.folder); return seen && source ? [{ time: seen.updatedAt, draw: (id: string) => clipCard(id, source.look, clip, () => resume(clip)) }] : []; });
    return [...films, ...online].sort((a, b) => b.time - a.time).slice(0, HALF_WATCHED).map((item, i) => item.draw(`recent-${i}`));
  }
  /** Goes on with the folder it came from, as far as it was read. */
  function resume(clip: Clip): void {
    if (!awake()) { memory.wanted = { clip }; online(); return; }
    inOrder(clip);
  }
  const lines = (box: ParentNode) => { const cards = [...box.querySelectorAll<HTMLElement>('.kid-card')]; return Array.from({ length: Math.ceil(cards.length / COLUMNS) }, (_, i) => cards.slice(i * COLUMNS, (i + 1) * COLUMNS)); };
  const layout = () => wire([[...head.querySelectorAll('button')], ...(half ? lines(half) : []), ...lines(shelf)]);
  const grid = (cards: readonly HTMLElement[]) => { const box = el('div', 'kid-cards'); box.append(...cards); return box; };
  const find = (id: string | undefined) => id ? node.querySelector<HTMLElement>(`[data-focus-id="${id}"]`) : null;
  /** Moves the focus only while the child is on this page, and never away from a chosen card. */
  const land = (id: string | undefined) => { const active = document.activeElement as HTMLElement | null, target = find(id) ?? node.querySelector<HTMLElement>('.kid-card') ?? find('kids-back') ?? find('kids-leave'); if (!node.isConnected) node.dataset.initialFocusId = target!.dataset.focusId!; else if (!document.querySelector('#overlays>section') && (!active || active === document.body || active.dataset.focusId === 'kids-back')) target!.focus(); };
  /** After a video: how far each was watched, and what is half-watched now. */
  function refresh(): void {
    if (owner.signal.aborted) return; const focus = (document.activeElement as HTMLElement | null)?.dataset.focusId; if (at()) { for (const mark of marks) mark(); if (!going && reading?.signal.aborted) partly?.(focus ?? ''); return; }
    const before = half; marks = []; const cards = halfWatched(); half = el('section', 'kids-half'); half.append(el('h2', '', '接着看'), grid(cards)); half.hidden = !cards.length; if (before) before.replaceWith(half); else shelf.before(half); node.classList.toggle('few', !cards.length && lines(shelf).length < 2); layout(); if (before) { land(focus); if (!going) covers(); }
  }
  /** One folder after the other, until the child goes on; without a cover the animal stays. */
  function covers(): void {
    if (going || !bare.length) return; const { signal } = begin(); void (async () => { while (!signal.aborted && bare.length) { const { source, kid } = bare[0]!; try { if (source.favorite) { const found = awake() ? await folder(source.title, signal) : undefined; if (found && !signal.aborted) wear(kid, (await pageOf(source.title, found.key, 1)).clips.find(c => c.cover)?.cover); } else if (source.where.device.base.startsWith('http:')) { const picture = await readPlace(source.where, signal, items => filmsOf(items).find(f => f.picture)?.picture); if (picture && !signal.aborted) kid.paint(picture); } } catch { /* the animal stays */ } if (!signal.aborted) bare.shift(); } })();
  }
  function home(from?: string): void {
    const all = sources(); partly = undefined; head.replaceChildren(pickButton('kids-pick', '帮我选', () => { void surprise(shuffled(sources())[0]!); }), ...clockButton(family), parentsLock(family)); half?.remove(); half = undefined;
    const cards = all.map(source => ({ source, kid: kidCard(`kids-${source.look}`, source.look, source.title, false, () => { enter(source, `kids-${source.look}`); }) })); shelf.replaceChildren(el('h2', '', '选一个来看'), grid(cards.map(({ kid }) => kid.card))); if (!all.length) head.querySelector('.kids-pick')!.remove(); refresh(); land(from ?? 'recent-0'); bare = cards; covers();
  }
  function enter(source: Source, from: string): void { memory.levels.push({ source, from }); if (source.favorite && vod && !awake()) { services.wake(); return; } level(source); }
  function level(source: Source, from?: string): void {
    const back = button('kids-back', '', () => { up(); }); back.className = 'kids-round'; back.setAttribute('aria-label', '返回'); back.append(symbol(BACK)); half?.remove(); half = undefined; marks = []; bare = []; partly = undefined; node.classList.remove('few');
    const again = () => { const b = button('kids-again', '', () => { if (source.favorite && !awake()) online(); else level(source); }); b.className = 'kids-round'; b.setAttribute('aria-label', '重试'); b.append(symbol(ICONS.restart)); back.after(b); layout(); };
    head.replaceChildren(back, pickButton('kids-pick', '从这里选', () => { void surprise(source); }), ...clockButton(family), parentsLock(family)); const box = grid([]); shelf.replaceChildren(el('h1', 'kids-title', source.title), box); layout(); if (node.isConnected) back.focus(); else node.dataset.initialFocusId = 'kids-back';
    if (!source.favorite) { const { where } = source; void run(async signal => {
      const found = await readPlace(where, signal, (items, device) => ({ items, device })); if (!found || signal.aborted) return true; const { device } = found, above = device.base.startsWith('http:') ? { above: [where.folder, ...where.above ?? []] } : {}, items = sortNasEntries(found.items, false).filter(e => e.kind === 'video' || !store.hidden({ device, folder: e.id, ...above })), films = filmsOf(items);
      // shortcut: every card at once; draw in steps like product-nas.ts when a children's folder holds many hundreds.
      box.append(...items.map((item, i) => { const id = `kid-${i}`; if (item.kind === 'video') return filmCard(id, i, item, () => openFilm(item, folderRun(where.folder, films, item), { ...where, device })); return kidCard(id, i, item.title, false, () => enter({ favorite: false, look: i, title: item.title, where: { device, folder: item.id, ...above } }, id)).card; })); layout(); land(from ?? 'kid-0'); return items.length > 0;
    }, where.device).then(() => { if (!box.children.length && !owner.signal.aborted && at() === source) again(); }); return; }
    if (!awake()) { offline(); again(); return; }
    if (source.video) { const { video } = source, left = place(video.bvid)?.part; begin(); box.append(...numbers(Math.min(PARTS, video.parts ?? 1)).map(part => partCard(video, part))); layout(); land(from ?? (left ? `kid-${left - 1}` : 'kid-0')); return; }
    partly = focus => level(source, focus); const list: Clip[] = []; let landed = false; void run(async signal => {
      const found = await folder(source.title, signal); if (signal.aborted) return true; for (let page = 1; found && page <= PAGES; page++) { const read = await pageOf(source.title, found.key, page); if (signal.aborted) return true; box.append(...read.clips.map((clip, i) => seriesCard(`kid-${list.length + i}`, list.length + i, clip, list))); list.push(...read.clips); layout(); if (list.length) tell(status, ''); if (!landed && list.length && (!from || find(from))) { landed = true; land(from ?? 'kid-0'); } if (read.last) break; } partly = undefined; if (!landed && list.length) land(from); return list.length > 0;
    }).then(() => { if (!box.children.length && !owner.signal.aborted && at() === source) again(); });
  }
  function up(): boolean { const left = memory.levels.pop(); if (!left) return false; begin(); tell(status, ''); const source = at(); if (source) level(source, left.from); else home(left.from); return true; }
  shell.pageInput(owner, { back: up, key: () => false });
  // Moving on puts the sorry sofa away.
  node.addEventListener('focusin', event => { if (status.classList.contains('sorry') && !['kids-back', 'kids-again'].includes((event.target as HTMLElement).dataset.focusId ?? '')) tell(status, ''); });
  owner.add('kids-page', () => { reading?.abort(); art.close(); }); watching(node); node.append(head, shelf, status);
  // What was ticked may have changed since.
  memory.levels = memory.levels.filter(({ source }) => source.favorite ? sources().some(s => s.favorite && s.title === (source.video?.folder ?? source.title)) : store.forKids(source.where)); const source = at(), { wanted } = memory; delete memory.wanted; if (source) level(source); else home();
  if (wanted) setTimeout(() => { if (owner.signal.aborted) return; if (!awake()) offline(); else if ('clip' in wanted) resume(wanted.clip); else void surprise(wanted.surprise); });
  return node;
}
