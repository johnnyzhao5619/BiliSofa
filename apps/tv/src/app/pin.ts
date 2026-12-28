import type { NasStore } from '../platform/nas-store.ts';
import type { Pin } from '../platform/pin.ts';
import { button, el } from '../ui/dom.ts';
import type { TvShell } from './tv-shell.ts';
/** What private folders and kids mode share (ADR-129). `say` shows a short notice. */
export interface Family { shell: TvShell; store: NasStore; pin: Pin; say(text: string): void }
export const UNSAVED = '没能保存，请重新打开应用后再试';
const IDLE_MS = 20000;
/** Ten digits on the screen: remotes have no number keys any more. `entered` gets every four digits and answers with what is wrong, or nothing. */
function pad(title: string, note: string, entered: (pin: string) => string): HTMLElement {
  const node = el('section', 'pin'), status = el('p', '', note), dots = el('p', 'pin-dots'), keys = el('div', 'pin-keys'); let typed = ''; status.setAttribute('role', 'status');
  const draw = () => { dots.textContent = '●'.repeat(typed.length) + '○'.repeat(4 - typed.length); dots.setAttribute('aria-label', `已输入 ${typed.length} 位，共 4 位`); };
  const digit = (n: number) => button(`pin-${n}`, String(n), () => { typed += n; draw(); if (typed.length < 4) return; const pin = typed; typed = ''; const text = entered(pin); if (text) { status.textContent = text; draw(); } });
  keys.append(...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(digit), el('span'), digit(0), button('pin-delete', '删除', () => { typed = typed.slice(0, -1); draw(); }));
  draw(); node.append(el('h2', '', title), status, dots, keys); node.dataset.initialFocusId = 'pin-5'; return node;
}
/** The right PIN goes on; a wrong one says so, and soon that it takes time. */
export function pinQuestion({ pin: lock }: Family, done: () => void, title = '输入四位密码'): HTMLElement {
  return pad(title, '', pin => { if (lock.check(pin)) { done(); return ''; } const wait = lock.waitMs(); return `${wait ? `试错的次数太多，请等 ${Math.ceil(wait / 1000)} 秒` : '密码不对'}\n忘了密码只能在电视上删除 BiliSofa，再重新安装；登录和观看记录也会一起删除。`; });
}
/** A new PIN is entered twice. */
export function pinChoice({ pin: lock, say }: Family, done: () => void): HTMLElement {
  let first = ''; return pad('设一个四位密码', '打开私密文件夹和退出儿童模式都用这个密码。请记住它。', pin => {
    if (!first) { if (/^(\d)\1+$/.test(pin)) return '四个数字不能都一样：孩子连按几下就会打开'; first = pin; return '再输入一次'; } if (pin !== first) { first = ''; return '两次不一样，请重新设'; } if (!lock.set(pin)) return UNSAVED; say('密码已保存'); done(); return '';
  });
}
/** A child who got here by chance is not left alone with ten digits: after a while without a key the pictures are back. */
const dialog = (family: Family, make: typeof pinQuestion, done: () => void, title?: string) => family.shell.openModal('pin', owner => {
  const node = make(family, () => { void family.shell.back().then(done); }, title); if (!family.store.kids) return node;
  let idle: ReturnType<typeof setTimeout>; const wait = () => { clearTimeout(idle); idle = setTimeout(() => { void family.shell.back(); }, IDLE_MS); }; node.addEventListener('focusin', wait); node.addEventListener('click', wait); owner.add('pin-idle', () => clearTimeout(idle)); wait(); return node;
});
export const askPin = (family: Family, done: () => void, title?: string): void => dialog(family, pinQuestion, done, title);
export const newPin = (family: Family, done: () => void): void => dialog(family, pinChoice, done);
/** Stands before the private folders until the PIN was entered; the first time it is chosen here. */
export function pinPage(family: Family): HTMLElement {
  const node = el('section', 'tv-nas'), keys = (family.pin.known ? pinQuestion : pinChoice)(family, () => { family.store.open = true; void family.shell.navigate({ page: 'private' }, true); }); node.append(keys); node.dataset.initialFocusId = keys.dataset.initialFocusId!; return node;
}
