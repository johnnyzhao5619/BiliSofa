import { isUsb } from '../../../../packages/contracts/src/nas.ts';
import { button, el, wire } from '../ui/dom.ts';
import { sofa } from '../ui/kids-art.ts';
import type { AccountWorkspace } from './account-workspace.ts';
import { addFolders } from './folder-picker.ts';
import { chooseLimit, enterKids, limitName } from './kids-time.ts';
import { newPin, type Family } from './pin.ts';
import { ProductLibraryRead } from './product-library-read.ts';
import type { ResourceOwner } from './resource-owner.ts';
const COLUMNS = 4, FOLDER_PAGES = 25;
/** For grown-ups: what children may watch, how long, and the big button that starts it (ADR-129). */
export function kidsSetup(owner: ResourceOwner, family: Family, workspace: AccountWorkspace): HTMLElement {
  const { store } = family, { state } = workspace, account = state?.kind === 'active' ? state.account.id : '', node = el('section', 'tv-nas kids-setup'), tools = el('div', 'tv-filters'), hero = el('header', 'kids-hero'), words = el('div'), how = el('p'), online = el('p', 'tv-status'), favorites = el('div', 'tv-nas-grid'), places = el('div', 'tv-nas-grid'), titles: string[] = []; online.setAttribute('role', 'status');
  const act = (id: string, label: string, action: () => void) => button(id, label, () => { if (!owner.signal.aborted) action(); }), start = act('kids-start', store.kids ? '选好了' : '进入儿童模式', () => enterKids(family, account)), lock = act('kids-pin', '', () => newPin(family, draw)), minutes = act('kids-limit', '', () => chooseLimit(family, draw)); start.className = 'tv-primary';
  const add = act('kids-add', '＋ 添加文件夹', () => { void addFolders(family, 'kids', owner.signal, draw); }); add.className = 'tv-nas-item';
  const card = (id: string, name: string, on: boolean, action: () => void) => { const b = act(id, '', action); b.className = 'tv-nas-item pick'; b.append(el('span', 'tv-nas-name', name)); b.setAttribute('aria-pressed', String(on)); return b; };
  /** Every row again, with the focus where it was. */
  function draw(): void {
    if (owner.signal.aborted) return; const focus = (document.activeElement as HTMLElement | null)?.dataset.focusId, ticked = store.favorites().filter(f => f.account === account), homes = store.places('kids'), known = [...new Set([...titles, ...ticked.map(f => f.title)])];
    start.disabled = !ticked.length && !homes.length; how.textContent = start.disabled ? '先在下面勾选孩子可以看的，再按“进入儿童模式”。' : '进入不用密码。要退出时，在孩子的第一页按返回键，选“退出儿童模式”，再输入密码。'; lock.textContent = family.pin.known ? '修改退出密码' : '设置退出密码'; minutes.textContent = `平时每次看多久 · ${limitName(family)}`;
    favorites.replaceChildren(...known.map((title, i) => card(`kids-favorite-${i}`, title, ticked.some(f => f.title === title), () => { store.tickFavorite({ account, title }); draw(); }))); favorites.hidden = !known.length;
    places.replaceChildren(...homes.map((place, i) => { const b = card(`kids-place-${i}`, place.title, true, () => { store.tick('kids', place); draw(); }); b.append(el('span', 'tv-nas-detail', isUsb(place.device) ? 'U 盘' : place.device.name)); return b; }), add);
    const lines = [[start, minutes, lock].filter(b => !b.disabled), ...[favorites, places].flatMap(box => { const cards = [...box.querySelectorAll('button')]; return Array.from({ length: Math.ceil(cards.length / COLUMNS) }, (_, i) => cards.slice(i * COLUMNS, (i + 1) * COLUMNS)); })];
    wire(lines); if (!store.kids) for (const [first] of lines) first!.dataset.left = 'nav-kids';
    const active = document.activeElement; if (focus && node.isConnected && (!active || active === document.body)) (node.querySelector<HTMLElement>(`[data-focus-id="${focus}"]:not(:disabled)`) ?? add).focus();
  }
  async function readFavorites(): Promise<void> {
    if (!account) { online.textContent = '要给孩子看 B 站视频，先在“设置”里登录账号，再把视频放进一个收藏夹。'; return; } const read = new ProductLibraryRead(owner, workspace); online.textContent = '正在读取收藏夹…';
    try { for (let page = 1; page <= FOLDER_PAGES; page++) { const result = await read.read({ kind: 'folders' }, page); if (owner.signal.aborted) return; titles.push(...result.items.map(item => item.title)); draw(); if (result.noMore) break; } online.textContent = titles.length ? '按确认键勾选。以后往这个收藏夹里加视频，孩子也能看到。' : '这个账号还没有收藏夹。'; }
    catch { if (!owner.signal.aborted) online.textContent = '暂时读不到收藏夹，请稍后再打开这一页。已经勾选的不受影响。'; }
  }
  tools.append(start, minutes, lock); words.append(el('h1', '', '儿童模式'), el('p', '', '孩子只能看到你勾选的视频，没有推荐、搜索、评论和弹幕。关掉应用再打开也一样。'), how, tools); hero.append(sofa(), words); node.append(hero, el('h2', '', 'B 站收藏夹'), online, favorites, el('h2', '', '家里的文件夹'), places);
  draw(); node.dataset.initialFocusId = start.disabled ? 'kids-limit' : 'kids-start'; void readFavorites(); return node;
}
