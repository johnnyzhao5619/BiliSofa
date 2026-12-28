import { KIDS_MINUTES } from '../platform/nas-store.ts';
import { setText } from '../ui/dom-write.ts';
import { button, el } from '../ui/dom.ts';
import { clock, grownUp, setClock, sofa } from '../ui/kids-art.ts';
import { choose } from './dialogs.ts';
import { askPin, newPin, UNSAVED, type Family } from './pin.ts';
import { watched } from './watching.ts';
const TICK_MS = 1000, SOON_MS = 300000, MINUTE_MS = 60000, INTRO_MS = 7000;
/** A video that is nearly over is played to its end: that is where children stop most easily. */
const FINISH_MS = 600000;
const MINUTES_NOTE = '只算真正在播放的时间。时间到了，快放完的会先放完再停；家长输入密码可以再给时间。每天重新算。';
export const limitName = ({ store }: Family, minutes: number = store.kidsMinutes): string => minutes ? `${minutes} 分钟` : '不限时';
export function chooseLimit(family: Family, done: () => void): void {
  const at = KIDS_MINUTES.indexOf(family.store.kidsMinutes); choose(family.shell, 'kids-minutes', '平时每次看多久', MINUTES_NOTE, KIDS_MINUTES.map(minutes => [limitName(family, minutes), () => { family.store.keepKidsMinutes(minutes); done(); }] as const), at, at);
}
/** Every clock on the screen, and until when that is, in words for grown-ups. */
function drawClocks({ store }: Family, root: ParentNode = document): void {
  const left = store.kidsLeft(), now = new Date(); if (left === Infinity) return; for (const face of root.querySelectorAll('.kids-clock')) setClock(face, now, left);
  for (const words of root.querySelectorAll('.kids-until')) setText(words, `看到 ${new Date(now.getTime() + left).toLocaleTimeString('zh-CN', { hour: 'numeric', minute: '2-digit', hour12: false })} 左右，还有 ${Math.ceil(left / MINUTE_MS)} 分钟`);
}
/** The big clock: we watch until here. When a time begins it comes by itself and leaves again. */
export function showClock(family: Family, begins = false): void {
  const { store, shell } = family, left = store.kidsLeft(); if (document.hidden || shell.restartRequired || !store.kids || !left || left === Infinity) return;
  family.say(''); // it would lie over the words
  shell.openModal('kids-clock', owner => {
    const node = el('section', 'kids-time'), b = button('kids-clock-big', '', () => { void shell.back(); }); b.append(clock(true), el('span', 'kids-until')); node.append(b); node.setAttribute('aria-label', '看看还有多久'); drawClocks(family, node);
    if (begins) { const timer = setTimeout(() => { void shell.closeOwnedModal(owner); }, INTRO_MS); owner.add('kids-clock', () => clearTimeout(timer)); } return node;
  }, 'kids-clock-big');
}
/** The clock in the corner of the children's pages; none without a limit. */
export function clockButton(family: Family): HTMLButtonElement[] {
  if (family.store.kidsLeft() === Infinity) return []; const b = button('kids-clock', '', () => showClock(family)); b.className = 'kids-clock-button'; b.setAttribute('aria-label', '看看还有多久'); b.append(clock()); drawClocks(family, b); return [b];
}
/** Children get what was ticked and nothing else until somebody enters the PIN. Going in never asks for it, only the way out does; so the first time one is chosen here. A grown-up who only looked after the choice goes back in with the same time. `account`: whose favourites they watch; `ready` checks it when nobody did yet. */
export function enterKids(family: Family, account: string, ready = async (): Promise<void> => {}): void {
  const { store, shell } = family; if (store.kids) { store.setKids(true, account || store.kidsAccount); void shell.restart(); return; }
  const go = () => { store.giveKids(); if (!store.setKids(true, account)) { family.say(UNSAVED); return; } void shell.restart().then(ready).then(() => showClock(family, true)); }; if (family.pin.known) go(); else newPin(family, go);
}
/** Counts what children really watch: a pause or another app costs nothing. How much is left they see on a clock; nothing pops up over the video. */
export function countKidsTime(family: Family): void {
  const { store, shell } = family, corner = el('div', 'kids-corner'); corner.setAttribute('aria-hidden', 'true'); corner.append(clock()); let before = performance.now(), over = 0; document.body.append(corner);
  const draw = () => {
    const left = store.kids ? store.kidsLeft() : Infinity, wake = document.querySelector<HTMLElement>('.vod-wake'), player = watched();
    corner.classList.toggle('seen', !!player && left > 0 && left < Infinity && (!player.playing() || !wake || wake.hidden || left <= SOON_MS)); if (store.kids) drawClocks(family);
  };
  const tick = () => {
    const now = performance.now(), passed = Math.min(now - before, 2 * TICK_MS), player = watched(); before = now; if (!store.kids || store.tending || document.hidden || shell.restartRequired) return;
    if (player?.playing()) { if (store.kidsLeft() <= 0) over += passed; store.spendKids(passed); }
    if (store.kidsLeft() > 0) { over = 0; return; } if (document.querySelector('.kids-rest')) return;
    const rest = player?.left() ?? 0; if (!rest || rest > FINISH_MS || over > FINISH_MS) void shell.restart().catch(() => {}); // an account being checked: the next second asks again
  };
  setInterval(() => { tick(); draw(); }, TICK_MS); draw();
}
const stopKids = ({ store, shell, say }: Family) => { if (!store.setKids(false)) { say(UNSAVED); return; } void shell.restart().then(() => say('已退出儿童模式')); };
/** The short way out: Back on the children's first page, then the PIN. */
export const leaveKids = (family: Family): void => askPin(family, () => stopKids(family), '输入密码，退出儿童模式');
/** For grown-ups, behind the PIN. Only the last choice leaves kids mode. */
function parentsMenu(family: Family): void {
  const { store, shell } = family, left = store.kidsLeft(), again = () => { void shell.restart().then(() => showClock(family, true)); };
  choose(shell, 'kids-more', '家长设置', '', [
    [`这次看多久 · ${left === Infinity ? '不限时' : `还有 ${Math.ceil(left / MINUTE_MS)} 分钟`}`, () => choose(shell, 'kids-now', '这次看多久', '从现在算起，只管这一次。平时的时长不变。', KIDS_MINUTES.map(minutes => [minutes ? `从现在起看 ${limitName(family, minutes)}` : '不限时', () => { store.giveKids(minutes); again(); }] as const), 1)],
    [`平时每次看多久 · ${limitName(family)}`, () => chooseLimit(family, again)],
    ['选择可以看的', () => { store.tending = true; void shell.navigate({ page: 'kids' }); }],
    ['退出儿童模式', () => stopKids(family)],
  ]);
}
export function parentsLock(family: Family): HTMLButtonElement { const b = button('kids-leave', '家长设置与退出', () => askPin(family, () => parentsMenu(family))); b.className = 'kids-leave'; b.prepend(grownUp('currentColor')); return b; }
/** The time is up: nothing plays until a grown-up enters the PIN, or until the next day. Closing the app does not change that. */
export function restPage(family: Family): HTMLElement {
  const node = el('section', 'kids kids-rest'); node.dataset.initialFocusId = 'kids-leave'; node.append(sofa(true), el('h1', '', '看完啦，休息一会儿吧'), parentsLock(family)); return node;
}
