import { DomainError } from '../../../../packages/contracts/src/index.ts';
import { fileUrl, hostOf, isShare, isUsb, nasKey, shareServer, sortNasEntries, type NasEntry, type NasServer, type NasVideo, type Where } from '../../../../packages/contracts/src/nas.ts';
import { connectNas, findNas, listNas } from '../platform/nas-client.ts';
import { nasShare } from '../platform/nas-share.ts';
import { usb } from '../platform/usb.ts';
import type { NasRecent, NasResume, Place } from '../platform/nas-store.ts';
import { diagnosticAddress } from '../platform/samsung.ts';
import { clockTime } from '../ui/content-card.ts';
import type { AppDiagnostics } from './app-diagnostics.ts';
import { choose as chooseFrom } from './dialogs.ts';
import { addFolders } from './folder-picker.ts';
import { coded, filmsOf, folderRun, randomRun, readPlace, trouble, videoRoot } from './home-files.ts';
import { openNasPlayer, type NasRun } from './nas-player.ts';
import { newPin, type Family } from './pin.ts';
import { frameBack, productButton } from './product-frame.ts';
import type { ResourceOwner } from './resource-owner.ts';
import type { TvShell } from './tv-shell.ts';
interface Level { id: string; title: string; focusId: string; }
/** Where the viewer was, kept while the app runs. */
export interface NasMemory { path: Level[]; /** The USB drive being looked at; else the remembered NAS. */ drive?: NasServer | undefined; /** Behind the PIN (ADR-129): the private folders, and which of them is open. */ secret?: { place?: Place | undefined }; }
interface Services { family: Family; feedback: HTMLElement; diagnostics: AppDiagnostics; jumpSeconds: number; playable: boolean; }
const COLUMNS = 4, CHUNK = 120, DRIVES_MS = 3000;
const RESUME: readonly (readonly [NasResume, string])[] = [['continue', '自动从上次的位置继续'], ['ask', '每次先问我'], ['start', '总是从头播放（仍显示看到哪里）'], ['off', '不记录']];
/** ADR-121 我的 NAS: find a DLNA server once, then folders and videos like a file list. ADR-128: the same page shows a USB drive. ADR-129: and, once the PIN was entered, the private folders. */
export function productNas(owner: ResourceOwner, shell: TvShell, memory: NasMemory, services: Services): HTMLElement {
  const node = document.createElement('section'), title = document.createElement('h1'), tools = document.createElement('div'), status = document.createElement('p'), grid = document.createElement('div'), recents = document.createElement('div'), folders = document.createElement('div'), videos = document.createElement('div'), heading = document.createElement('h2');
  node.className = 'tv-nas'; tools.className = 'tv-filters'; status.className = 'tv-status'; status.setAttribute('role', 'status'); heading.textContent = '继续观看'; recents.className = videos.className = 'tv-nas-grid tv-nas-videos'; folders.className = 'tv-nas-grid';
  const { family } = services, { store } = family, { secret } = memory; let server: NasServer | undefined, choosing = false, reading: AbortController | undefined, entries: NasEntry[] = [], shown = 0, marks: (() => void)[] = [];
  const button = (id: string, label: string, action: () => void) => productButton(id, label, () => { if (!owner.signal.aborted) action(); });
  /** A newer read replaces the older one; leaving the page ends both. */
  function begin(): AbortController { reading?.abort(); return reading = new AbortController(); }
  const abort = () => reading?.abort(); owner.signal.addEventListener('abort', abort, { once: true });
  const reason = (error: unknown) => trouble(error, server);
  /** Moves the focus only when the viewer is still on this page's content (or has just arrived). */
  function land(target: HTMLElement | null | undefined): void {
    const active = document.activeElement as HTMLElement | null;
    if (target && node.isConnected && !document.querySelector('#overlays>section') && (!active || active === document.body || node.contains(active) || active.dataset.focusId === 'nav-nas')) target.focus();
  }
  const id = (element: Element | null | undefined) => (element as HTMLElement | null | undefined)?.dataset.focusId;
  /** Lines from top to bottom: the toolbar, then each block in rows of four. Up and Down keep the column. */
  function wire(): void {
    const bar = [...tools.querySelectorAll<HTMLElement>('[data-focus-id]')].filter(b => !b.hidden), blocks = grid.contains(videos) ? [recents, folders, videos] : [grid];
    const rows = blocks.flatMap(block => { const cards = [...block.querySelectorAll<HTMLElement>('button')]; return Array.from({ length: Math.ceil(cards.length / COLUMNS) }, (_, r) => cards.slice(r * COLUMNS, (r + 1) * COLUMNS)); });
    const across = (row: HTMLElement[]) => row.forEach((b, i) => { b.dataset.left = id(row[i - 1]) ?? 'nav-nas'; b.dataset.right = id(row[i + 1]) ?? id(b)!; });
    const near = (row: HTMLElement[] | undefined, i: number) => id(row?.[Math.min(i, row.length - 1)]);
    across(bar); bar.forEach(b => { b.dataset.up = id(b)!; b.dataset.down = id(rows[0]?.[0]) ?? id(b)!; });
    rows.forEach((row, r) => { across(row); row.forEach((b, i) => { b.dataset.up = (r ? near(rows[r - 1], i) : id(bar[0])) ?? id(b)!; b.dataset.down = near(rows[r + 1], i) ?? id(b)!; }); });
  }
  function quality(video: NasVideo): string { const width = Number(video.resolution.split('×')[0]); return width >= 3200 ? '4K' : width >= 1800 ? '1080P' : width >= 1200 ? '720P' : video.resolution; }
  const element = (name: string, className: string) => { const e = document.createElement(name); e.className = className; return e; };
  function symbol(path: string): SVGElement { const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), line = document.createElementNS(icon.namespaceURI, 'path'); icon.setAttribute('viewBox', '0 0 24 24'); icon.setAttribute('aria-hidden', 'true'); line.setAttribute('d', path); icon.append(line); return icon as SVGElement; }
  function folderCard(entry: NasEntry, focusId: string): HTMLButtonElement {
    const b = button(focusId, '', () => { void enter(entry.id, entry.title, focusId); }), name = element('span', 'tv-nas-name'); name.textContent = entry.title;
    b.className = 'tv-nas-item'; b.append(symbol('M3 5h6l2 3h10v11H3Z'), name); return b;
  }
  /** Cover, length, how far it was watched. The NAS draws the cover; without one the play sign stays. */
  function videoCard(video: NasVideo, focusId: string, action: () => void): HTMLButtonElement {
    const b = button(focusId, '', action), cover = element('span', 'tv-nas-cover'), name = element('span', 'tv-nas-name'), detail = element('span', 'tv-nas-detail'), bar = document.createElement('progress');
    b.className = 'tv-nas-video'; name.textContent = video.title; bar.max = video.durationMs || 1; bar.setAttribute('aria-hidden', 'true'); cover.append(symbol('M7 4v16l13-8Z'));
    if (video.picture) { const image = document.createElement('img'); image.alt = ''; image.loading = 'lazy'; image.decoding = 'async'; image.referrerPolicy = 'no-referrer'; image.onerror = () => image.remove(); image.src = video.picture; cover.append(image); }
    if (video.durationMs) { const time = element('span', 'tv-card-time'); time.textContent = clockTime(video.durationMs / 1000); cover.append(time); }
    const mark = () => { const { at, done } = store.progress(video); detail.textContent = [done ? '✓ 看过' : at ? `看到 ${clockTime(at / 1000)}` : '', quality(video), video.format].filter(Boolean).join(' · '); bar.hidden = !at || !video.durationMs; bar.value = at; };
    cover.append(bar); mark(); marks.push(mark); b.append(cover, name, detail); return b;
  }
  /** Which folder is on the screen, and for a media server what it lies in. */
  const here = (path = memory.path): Where => ({ device: server!, folder: path.at(-1)!.id, ...(server!.base.startsWith('http:') ? { above: [...path.slice(0, -1).map(level => level.id).reverse(), ...secret?.place?.above ?? []] } : {}) });
  /** What is private is on no list; behind the PIN everything is. */
  const seen = (folder: string) => !!secret || !store.hidden({ device: server!, folder });
  /** Half-watched videos, on the first page only. */
  function drawRecent(): void {
    const items = (secret ? secret.place ? [] : store.recent('private') : memory.path.length === 1 ? store.recent().filter(r => !store.hidden(r)) : []).slice(0, COLUMNS);
    recents.replaceChildren(...items.map((item, i) => videoCard(item.video, `nas-recent-${i}`, () => { void resume(item); }))); heading.hidden = recents.hidden = !items.length;
  }
  /** A long folder is drawn in steps, the next one when the focus comes near the end. */
  function draw(upTo: number): void {
    for (const [i, entry] of [...entries.entries()].slice(shown, upTo)) if (entry.kind === 'folder') folders.append(folderCard(entry, `nas-item-${i}`)); else videos.append(videoCard(entry, `nas-item-${i}`, () => play(entry)));
    shown = Math.max(shown, Math.min(entries.length, upTo)); wire();
  }
  const near = (event: FocusEvent) => { const index = Number(/^nas-item-(\d+)$/.exec(id(event.target as HTMLElement) ?? '')?.[1] ?? -1); if (index >= 0 && shown < entries.length && index >= shown - COLUMNS * 4) draw(shown + CHUNK); };
  grid.addEventListener('focusin', near);
  const list = (folder: string, signal: AbortSignal) => listNas(server!, folder, signal, (done, total) => { if (!signal.aborted) status.textContent = `正在读取 ${done}/${total}`; });
  function show(items: NasEntry[], focusId?: string): void {
    items = items.filter(e => e.kind !== 'folder' || seen(e.id)); entries = sortNasEntries(items, store.view().order === 'date'); shown = 0; marks = []; for (const block of [folders, videos]) block.replaceChildren(); grid.replaceChildren(heading, recents, folders, videos); drawRecent();
    const films = items.filter(e => e.kind === 'video').length, inner = items.length - films; folders.hidden = !inner; videos.hidden = !films;
    title.textContent = secret || memory.path.length > 1 ? memory.path.at(-1)!.title : root();
    status.textContent = items.length ? [inner ? `${inner} 个文件夹` : '', films ? `${films} 个视频` : ''].filter(Boolean).join(' · ') : '这里没有视频';
    order.textContent = `排序：${store.view().order === 'date' ? '最新' : '名称'}`; tools.replaceChildren(...(items.length ? [random] : []), ...(films > 1 ? [order] : []), refresh, ...(secret ? memory.path.length === 1 ? [unhide] : [] : [records, door, ...places()]));
    draw(Math.max(CHUNK, Number(/^nas-item-(\d+)$/.exec(focusId ?? '')?.[1] ?? 0) + COLUMNS * 4));
    land(focusId && node.querySelector<HTMLElement>(`[data-focus-id="${focusId}"]`) || grid.querySelector<HTMLElement>('button') || refresh);
  }
  /** The password was changed on the other side: ask at once. */
  const again = (error: unknown) => { const ask = !secret && !!server && isShare(server) && coded(error, 'login'); if (ask) shareForm(hostOf(server!.base), '用户名或密码不对，请重新登录'); return ask; };
  async function load(path: Level[], focusId?: string): Promise<void> {
    const { signal } = begin(); choosing = false; status.textContent = '正在打开…'; while (!secret && path.length > 1 && store.hidden(here(path))) path = path.slice(0, -1);
    try {
      const items = await list(path.at(-1)!.id, signal);
      if (signal.aborted) return; memory.path = path; show(items, focusId);
    } catch (error) { if (!signal.aborted && !again(error)) { status.textContent = reason(error); if (!tools.contains(refresh)) tools.replaceChildren(refresh, ...places()); wire(); land(entries.length ? null : refresh); } }
  }
  function enter(folder: string, name: string, from: string): Promise<void> { return load([...memory.path.slice(0, -1), { ...memory.path.at(-1)!, focusId: from }, { id: folder, title: name, focusId: '' }]); }
  async function start(): Promise<void> {
    const { signal } = begin(); choosing = false; title.textContent = root(); status.textContent = isUsb(server!) ? '正在打开…' : '正在连接 NAS…'; tools.replaceChildren(refresh, ...places()); wire(); land(refresh);
    try {
      const { folder, items } = await videoRoot(server!, id => list(id, signal));
      if (signal.aborted) return; memory.path = [{ id: folder, title: server!.name, focusId: '' }]; show(items);
    } catch (error) { if (!signal.aborted && !again(error)) { status.textContent = reason(error); land(refresh); } }
  }
  function open(video: NasVideo, run: NasRun, at?: number, { device, above }: Where = here()): void {
    if (!services.playable) { services.feedback.textContent = '当前平台缺少可用播放器'; return; }
    // The card the viewer started from must still be there on return, so 继续观看 is redrawn only when it was not used.
    const from = recents.contains(document.activeElement);
    openNasPlayer(shell, video, run, { from: at, store, device, above, quiet: !!secret, diagnostics: services.diagnostics, jumpSeconds: services.jumpSeconds, closed: () => { if (owner.signal.aborted) return; for (const mark of marks) mark(); if (!from && grid.contains(recents)) { drawRecent(); wire(); } } });
  }
  function play(video: NasVideo): void {
    const run = folderRun(memory.path.at(-1)!.id, filmsOf(entries), video), { at } = store.progress(video);
    if (store.view().resume !== 'ask' || !at) { open(video, run); return; }
    choose('nas-resume', video.title, [[`从 ${clockTime(at / 1000)} 继续`, () => open(video, run, at)], ['从头播放', () => open(video, run, 0)]]);
  }
  const choose = (modal: string, name: string, options: readonly (readonly [string, () => void])[], current?: number, note = ''): void => chooseFrom(shell, modal, name, note, options.map(([label, action]) => [label, () => { if (!owner.signal.aborted) action(); }] as const), current, current);
  const redraw = () => { for (const mark of marks) mark(); drawRecent(); wire(); };
  const records = button('nas-records', '播放记录', () => {
    const now = store.view().resume;
    choose('nas-records-menu', '播放记录', [...RESUME.map(([value, label]) => [label, () => { store.keepView({ resume: value }); redraw(); }] as const), ['清除全部播放记录', () => { store.clearRecords('home'); services.feedback.textContent = '已清除全部播放记录'; redraw(); }]], RESUME.findIndex(([value]) => value === now), '再次打开看过一半的视频时怎么办。记录只保存在这台电视上。');
  });
  /** Reads the folder again first: its address may have changed, and the next episode comes from it. */
  async function resume(item: NasRecent): Promise<void> {
    const { signal } = begin(), before = status.textContent; status.textContent = '正在打开…';
    try {
      const found = await readPlace(item, signal, (items, device) => { const films = filmsOf(sortNasEntries(items, store.view().order === 'date')), video = films.find(film => nasKey(film) === nasKey(item.video)); return video && { video, films, device }; });
      if (signal.aborted) return; if (found) { status.textContent = before; open(found.video, folderRun(item.folder, found.films, found.video), store.progress(found.video).at, { ...item, device: found.device }); return; }
      store.drop(item.video, secret ? 'private' : 'home'); drawRecent(); wire(); status.textContent = '这个视频已经不在原来的文件夹里'; land(grid.querySelector<HTMLElement>('button') ?? tools.querySelector('button'));
    } catch (error) { if (!signal.aborted) status.textContent = isUsb(item.device) ? '这个视频在 U 盘里，请先插上 U 盘' : trouble(error, item.device); }
  }
  async function playRandom(): Promise<void> {
    const { signal } = begin(), run = randomRun(server!, memory.path.at(-1)!.id, owner.signal, seen, entries), before = status.textContent; status.textContent = '正在随机挑选…';
    try { const first = await run.step(1); if (signal.aborted) return; status.textContent = first ? before : '这里没有可以随机播放的视频'; if (first) open(first, run); }
    catch (error) { if (!signal.aborted) status.textContent = reason(error); }
  }
  const random = button('nas-random', '随机播放', () => { void playRandom(); }), refresh = button('nas-refresh', '刷新', () => reopen());
  const reopen = () => { grid.replaceChildren(); void (memory.path.length ? load(memory.path) : start()); };
  const order = button('nas-order', '', () => { store.keepView({ order: store.view().order === 'date' ? 'name' : 'date' }); show(entries, 'nas-order'); });
  const door = button('nas-private', '私密文件夹', () => { void shell.navigateTop({ page: 'private' }); });
  const add = button('nas-add-private', '＋ 添加文件夹', () => { void addFolders(family, 'private', owner.signal, () => { if (!owner.signal.aborted) vault(); }); }); add.className = 'tv-nas-item';
  const unhide = button('nas-unhide', '取消私密', () => { store.tick('private', secret!.place!); family.say('不再是私密文件夹'); vault(); }), repin = button('nas-pin', '修改密码', () => newPin(family, () => {})), out = button('nas-home', '我的 NAS', () => leave());
  const leave = () => { void shell.navigateTop({ page: 'nas' }); };
  /** The private folders and what was watched of them. */
  function vault(): void {
    begin(); delete secret!.place; memory.path = []; server = undefined; marks = []; entries = []; shown = 0; title.textContent = '私密文件夹'; tools.replaceChildren(out, repin); grid.replaceChildren(heading, recents, folders, videos); drawRecent();
    const all = store.places('private'); folders.replaceChildren(...all.map((place, i) => serverCard(`nas-secret-${i}`, place.title, isUsb(place.device) ? 'U 盘' : place.device.name, () => { void unlock(place); })), add); videos.replaceChildren(); videos.hidden = true; folders.hidden = false;
    status.textContent = all.length ? '这些文件夹不出现在列表、随机播放和继续观看里。离开这一页就会锁上。' : '按“＋ 添加文件夹”，勾选只想自己看的文件夹。勾选后，要在这里输入密码才能看到它们。'; wire(); const first = grid.querySelector<HTMLElement>('button') ?? out; node.dataset.initialFocusId = id(first)!; land(first);
  }
  async function unlock(place: Place): Promise<void> {
    const { signal } = begin(); status.textContent = '正在打开…';
    try { const found = await readPlace(place, signal, (items, device) => ({ items, device })); if (!found || signal.aborted) return; secret!.place = place; server = memory.drive = found.device; memory.path = [{ id: place.folder, title: place.title, focusId: '' }]; show(found.items); } catch (error) { if (!signal.aborted) status.textContent = trouble(error, place.device); }
  }
  const change = button('nas-change', '更换 NAS', () => setup());
  /** The first page of a USB drive goes back to the NAS; the NAS page offers the drives while one is plugged in. */
  let drives: NasServer[] = []; const root = () => server && isUsb(server) ? 'U 盘' : '我的 NAS', places = () => server && isUsb(server) ? [home] : [stick, change];
  const home = button('nas-home', '我的 NAS', () => leaveDrive()), stick = button('nas-usb', 'U 盘', () => { if (drives.length === 1) openDrive(drives[0]!); else choose('nas-drives', '选择 U 盘', drives.map((drive, i) => [`U 盘 ${i + 1}`, () => openDrive(drive)] as const)); }); stick.hidden = true;
  function openDrive(drive: NasServer): void { server = memory.drive = drive; memory.path = []; grid.replaceChildren(); void start(); }
  function leaveDrive(): void { server = store.server(); memory.drive = undefined; memory.path = []; grid.replaceChildren(); if (server) void start(); else setup(); }
  let looking: ReturnType<typeof setTimeout> | undefined;
  async function look(): Promise<void> {
    drives = await usb().drives(); if (owner.signal.aborted) return;
    if (stick.hidden === drives.length > 0) { const here = document.activeElement === stick; stick.hidden = !drives.length; wire(); if (here) land([...tools.querySelectorAll<HTMLElement>('button')].find(b => !b.hidden)); }
    looking = setTimeout(() => { void look(); }, DRIVES_MS);
  }
  function use(found: NasServer): void { server = found; memory.path = []; if (!store.remember(found)) services.feedback.textContent = '没能记住这台 NAS，下次需要重新查找'; void start(); }
  /** A share with a kept sign-in opens at once. */
  function pickServer(found: NasServer): void { const host = hostOf(found.base); if (!isShare(found) || nasShare().logins.read(host)) use(found); else shareForm(host); }
  /** Address, name and password of a Windows, Mac or NAS share; an empty name asks as a guest. A remembered password need not be typed again. */
  function shareForm(host: string, note = '输入那台电脑或 NAS 的用户名和密码；没有密码的共享可以留空。'): void {
    begin(); choosing = true; entries = []; shown = 0; title.textContent = '登录网络共享'; status.textContent = note;
    const field = (focusId: string, label: string, next: string, value: string, type = 'text') => {
      const input = document.createElement('input'); input.type = type; input.value = value; input.placeholder = label; input.maxLength = 120; input.autocomplete = 'off'; input.spellcheck = false; input.className = 'tv-nas-address tv-nas-login'; input.setAttribute('aria-label', label); input.dataset.focusId = focusId; input.dataset.returnFocusId = next; return input;
    };
    const { logins } = nasShare(), known = logins.read(host), address = field('nas-share-address', '地址，例如 192.168.1.20', 'nas-share-user', host), user = field('nas-share-user', '用户名', 'nas-share-password', known?.user ?? ''), password = field('nas-share-password', known ? '密码（已记住，可不填）' : '密码', 'nas-share-connect', '', 'password'); address.inputMode = 'decimal';
    const connect = button('nas-share-connect', '连接', () => {
      const typed = address.value.trim(), name = user.value.trim(); try { fileUrl(`smb://${typed}`); } catch { status.textContent = '请输入家里网络的地址，例如 192.168.1.20'; return; }
      const same = known && typed === known.host && name === known.user && !password.value, { signal } = begin(), login = same ? known : name ? { host: typed, user: name, password: password.value } : undefined; status.textContent = '正在登录…';
      void nasShare().connect(typed, login, signal).then(async found => {
        if (signal.aborted) return; if (login) { if (!await logins.keep(login, remember)) services.feedback.textContent = '没能保存密码，下次打开应用需要重新登录'; } else await logins.forget(typed);
        if (!signal.aborted) use(found);
      }, error => { if (!signal.aborted) status.textContent = coded(error, 'login') ? '用户名或密码不对' : coded(error, 'unsupported') ? '这台设备的网络共享版本太旧或太新，电视连不上' : '连不上，请确认它已开机、开启了文件共享，并且和电视在同一个网络'; });
    });
    let remember = true; const keep = button('nas-share-remember', '记住登录：开', () => { remember = !remember; keep.textContent = `记住登录：${remember ? '开' : '关'}`; keep.setAttribute('aria-pressed', String(remember)); status.textContent = remember ? '用户名和密码会加密保存在这台电视里，下次直接打开。' : '关闭应用后就忘掉，下次需要重新登录。'; }); keep.setAttribute('aria-pressed', 'true');
    grid.replaceChildren(); tools.replaceChildren(address, user, password, connect, keep, button('nas-share-back', '返回', () => setup())); wire(); land(host ? user : address);
  }
  function serverCard(focusId: string, label: string, note: string, choose: () => void): HTMLButtonElement { const b = button(focusId, '', choose), words = element('span', ''), name = element('span', 'tv-nas-name'), detail = element('span', 'tv-nas-detail'); name.textContent = label; detail.textContent = note; words.append(name, detail); b.className = 'tv-nas-item'; b.append(words); return b; }
  function setup(): void {
    begin(); choosing = true; entries = []; shown = 0; title.textContent = '我的 NAS'; status.textContent = '播放家里 NAS 上的视频；把 U 盘插到电视上，这里会出现“U 盘”。媒体服务不用密码；网络共享能看到外接硬盘和 Windows、Mac 的共享文件夹，需要用户名和密码。';
    const search = button('nas-find', '查找 NAS', () => { void scan(); }), manual = button('nas-manual', '手动输入地址', () => {
      const address = document.createElement('input'), connect = button('nas-connect', '连接', () => {
        const { signal } = begin(); status.textContent = '正在连接…';
        void connectNas(address.value, signal).then(found => { if (!signal.aborted) use(found); }, error => { if (!signal.aborted) status.textContent = error instanceof DomainError && error.code === 'invalid' ? '请输入家里网络的地址，例如 192.168.1.20' : reason(error); });
      });
      address.type = 'text'; address.inputMode = 'decimal'; address.maxLength = 40; address.autocomplete = 'off'; address.placeholder = '192.168.1.20'; address.className = 'tv-nas-address'; address.setAttribute('aria-label', 'NAS 地址');
      address.dataset.focusId = 'nas-address'; address.dataset.returnFocusId = 'nas-connect'; tools.replaceChildren(stick, search, share, address, connect, ...kept); wire(); address.focus();
    });
    const share = button('nas-share', '登录网络共享', () => shareForm(server ? hostOf(server.base) : '')), known = nasShare().logins.hosts();
    const kept = server ? [button('nas-cancel', '返回', reopen), button('nas-forget', '清除 NAS 记录', () => { store.forget(); void nasShare().logins.forget(); server = undefined; memory.path = []; services.feedback.textContent = '已清除电视上保存的 NAS 地址、密码和观看位置'; setup(); })] : [];
    async function scan(): Promise<void> {
      const { signal } = begin(); grid.replaceChildren(); status.textContent = '正在查找…'; const own = await diagnosticAddress(); if (signal.aborted) return;
      if (!own) { status.textContent = '读不到电视的网络地址，请手动输入 NAS 地址'; return; }
      try {
        // A missing share search never hides the media servers that answered.
        const [media, shares] = await Promise.all([findNas(own, signal, percent => { if (!signal.aborted) status.textContent = `正在查找 ${percent}%`; }), nasShare().find(own, signal).catch(() => [])]); if (signal.aborted) return;
        const found = [...media, ...shares];
        if (found.length === 1) { pickServer(found[0]!); return; }
        status.textContent = found.length ? shares.length ? '请选择。网络共享能看到外接硬盘，需要用户名和密码' : '找到多台设备，请选择一台' : '没有找到。请确认 NAS 已开机并开启了“多媒体”或“DLNA”服务，也可以手动输入地址';
        const cards = element('div', 'tv-nas-grid');
        cards.append(...found.map((item, i) => { const host = hostOf(item.base); return serverCard(`nas-found-${i}`, item.name, `${isShare(item) ? '网络共享' : '媒体服务'} · ${host}`, () => pickServer(item)); }));
        grid.replaceChildren(cards); wire(); land(grid.querySelector<HTMLElement>('button'));
      } catch { /* a newer action replaced this search */ }
    }
    // Shares with a remembered sign-in open with one press.
    const cards = element('div', 'tv-nas-grid'); cards.append(...known.map((host, i) => serverCard(`nas-known-${i}`, host, '网络共享 · 已记住登录', () => use(shareServer(host, host)))));
    grid.replaceChildren(...(known.length ? [cards] : [])); tools.replaceChildren(stick, search, share, manual, ...kept); wire(); node.dataset.initialFocusId = 'nas-find'; land(search);
  }
  frameBack.set(node, () => {
    if (secret && memory.path.length < 2) { if (secret.place) vault(); else leave(); return true; }
    if (choosing && server) { reopen(); return true; }
    if (memory.path.length < 2) { if (!server || !isUsb(server)) return false; leaveDrive(); return true; }
    const path = memory.path.slice(0, -1); void load(path, path.at(-1)!.focusId); return true;
  });
  node.append(title, tools, status, grid);
  owner.add('nas-page', () => { owner.signal.removeEventListener('abort', abort); grid.removeEventListener('focusin', near); reading?.abort(); clearTimeout(looking); });
  server = memory.drive ?? store.server(); if (!secret) void look();
  if (secret && !secret.place) vault(); else if (!server) setup(); else if (memory.path.length) { title.textContent = memory.path.at(-1)!.title; tools.replaceChildren(refresh, ...(secret ? [] : places())); wire(); void load(memory.path, shell.navigation.current.anchor.focusId); } else void start();
  return node;
}
