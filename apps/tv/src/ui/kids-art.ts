import { button, el, symbol, wire } from './dom.ts';
/** Pictures for children who cannot read yet: a sofa that looks at what is chosen, and an animal for everything without a cover. All drawn for FilmSofa and shared with it (ADR-129). */
type Shape = readonly [tag: 'circle' | 'rect' | 'path', fill: string, ...numbers: (number | string)[]];
const NAMES = { circle: ['cx', 'cy', 'r'], rect: ['x', 'y', 'width', 'height', 'rx'], path: ['d'] } as const, INK = '#14213d', WHITE = '#ffffff', PLAY = 'M8 5v14l11-7Z', FOLDER = 'M3 5h7l2 3h9v12H3Z';
const make = <K extends keyof SVGElementTagNameMap>(tag: K, attributes: Record<string, string>): SVGElementTagNameMap[K] => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [name, value] of Object.entries(attributes)) e.setAttribute(name, value); return e; };
const shapes = (all: readonly Shape[]) => all.map(([tag, fill, ...numbers]) => make(tag, { fill, stroke: 'none', ...Object.fromEntries(numbers.map((n, i) => [NAMES[tag][i]!, String(n)])) }));
const drawing = (viewBox: string, className: string, ...parts: SVGElement[]) => { const svg = make('svg', { viewBox, class: className, 'aria-hidden': 'true' }); svg.append(...parts); return svg; };
const eyes = (x1: number, x2: number, y: number, r: number): Shape[] => [['circle', INK, x1, y, r], ['circle', INK, x2, y, r]];
const ANIMALS: readonly (readonly Shape[])[] = [
  /* bear */ [['circle', '#a4602b', 24, 28, 15], ['circle', '#a4602b', 76, 28, 15], ['circle', '#e9b98a', 24, 28, 7], ['circle', '#e9b98a', 76, 28, 7], ['circle', '#a4602b', 50, 55, 37], ['circle', '#f3d3a7', 50, 68, 17], ...eyes(36, 64, 48, 5), ['circle', INK, 50, 62, 6]],
  /* cat */ [['path', '#fff3e4', 'M15 52 18 9 47 28Z'], ['path', '#fff3e4', 'M85 52 82 9 53 28Z'], ['circle', '#fff3e4', 50, 57, 36], ['path', '#ff9db0', 'M23 32 24 19 34 26Z'], ['path', '#ff9db0', 'M77 32 76 19 66 26Z'], ...eyes(36, 64, 53, 6), ['path', '#ff7f8f', 'M44 65h12l-6 7Z']],
  /* frog */ [['circle', '#24945a', 28, 27, 17], ['circle', '#24945a', 72, 27, 17], ['circle', '#24945a', 50, 60, 37], ['circle', WHITE, 28, 25, 11], ['circle', WHITE, 72, 25, 11], ...eyes(28, 72, 26, 5.5), ['path', '#0f5e37', 'M26 62Q50 72 74 62 70 86 50 86 30 86 26 62Z']],
  /* rabbit */ [['path', WHITE, 'M42 36C20 34 20 2 31 1 44 0 46 22 46 36Z'], ['path', WHITE, 'M58 36C80 34 80 2 69 1 56 0 54 22 54 36Z'], ['path', '#ffb3cc', 'M39 29C29 26 28 9 32 8 38 8 40 20 41 29Z'], ['path', '#ffb3cc', 'M61 29C71 26 72 9 68 8 62 8 60 20 59 29Z'], ['circle', WHITE, 50, 63, 34], ...eyes(38, 62, 58, 5.5), ['path', '#ff6f9c', 'M44 69h12l-6 7Z']],
  /* penguin */ [['circle', '#22325c', 50, 52, 41], ['circle', WHITE, 36, 53, 19], ['circle', WHITE, 64, 53, 19], ['circle', WHITE, 50, 70, 21], ...eyes(38, 62, 48, 5.5), ['path', '#ff9f1c', 'M39 59h22L50 71Z']],
  /* owl */ [['path', '#6a42bd', 'M12 8 40 22 22 44Z'], ['path', '#6a42bd', 'M88 8 60 22 78 44Z'], ['circle', '#6a42bd', 50, 55, 39], ['circle', WHITE, 33, 47, 18], ['circle', WHITE, 67, 47, 18], ...eyes(35, 65, 47, 8), ['path', '#ffb02e', 'M42 60h16l-8 13Z']],
];
export const LOOKS = ANIMALS.length;
/** The sofa from the app's own picture, awake or fast asleep. */
export function sofa(asleep = false): SVGSVGElement {
  const pupils = make('g', { class: 'sofa-look' }), lids = make('g', { class: 'sofa-eyes' }); pupils.append(...shapes([...eyes(96, 144, 58, 10), ['circle', WHITE, 100, 54, 3.5], ['circle', WHITE, 148, 54, 3.5]])); lids.append(...shapes([['circle', WHITE, 96, 58, 20], ['circle', WHITE, 144, 58, 20]]), pupils);
  const sorry = make('g', { class: 'sofa-sorry' }); sorry.append(...shapes([['rect', '#f2981f', 102, 82, 36, 20], ['path', '#7a3608', 'M103 101Q120 80 137 101 130 95 120 95 110 95 103 101Z'], ['path', '#7a3608', 'M72 38 100 27 101 32 74 43Z'], ['path', '#7a3608', 'M168 38 140 27 139 32 166 43Z']]));
  if (asleep) lids.replaceChildren(...shapes([['path', INK, 'M76 56Q96 76 116 56 96 66 76 56Z'], ['path', INK, 'M124 56Q144 76 164 56 144 66 124 56Z'], ['path', WHITE, 'M206 34h20v5l-13 14h13v6h-21v-5l13-14h-12Z'], ['path', WHITE, 'M224 6h13v4l-8 9h8v4h-14v-4l8-9h-7Z']]));
  return drawing('0 0 240 172', asleep ? 'sofa asleep' : 'sofa', ...shapes([['rect', '#8a4b12', 38, 146, 16, 22, 6], ['rect', '#8a4b12', 186, 146, 16, 22, 6], ['rect', '#f2981f', 38, 8, 164, 124, 34], ['rect', '#ffc14d', 40, 104, 160, 46, 18], ['rect', '#ffb02e', 4, 66, 54, 88, 25], ['rect', '#ffb02e', 182, 66, 54, 88, 25], ['path', '#7a3608', 'M104 84Q120 94 136 84 134 101 120 101 106 101 104 84Z']]), sorry, lids);
}
/** The sofa's eyes go to whatever is chosen on this page. */
export function watching(page: HTMLElement): void {
  page.addEventListener('focusin', event => {
    const look = page.querySelector<SVGGElement>('.sofa-look'); if (!look) return; const from = look.ownerSVGElement!.getBoundingClientRect(), to = (event.target as HTMLElement).getBoundingClientRect(), x = to.left + to.width / 2 - from.left - from.width / 2, y = to.top + to.height / 2 - from.top - from.height / 2, far = Math.hypot(x, y) || 1;
    look.style.transform = (event.target as HTMLElement).contains(look) ? '' : `translate(${(8 * x / far).toFixed(1)}px, ${(8 * y / far).toFixed(1)}px)`;
  });
}
/** A present: the sofa picks a surprise. */
const gift = () => drawing('0 0 100 100', 'gift', ...shapes([['path', '#ff5d6c', 'M50 28C30 2 8 20 22 30L50 32Z'], ['path', '#ff5d6c', 'M50 28C70 2 92 20 78 30L50 32Z'], ['rect', '#2a72c8', 12, 46, 76, 48, 8], ['rect', '#3f8ce6', 6, 29, 88, 22, 7], ['rect', '#ff5d6c', 42, 29, 16, 65, 0]]));
/** A grown-up with a child by the hand: go and get somebody. */
export const grownUp = (colour = '#2a72c8') => drawing('0 0 100 100', 'grown-up', ...shapes([['circle', colour, 36, 17, 14], ['rect', colour, 19, 34, 34, 62, 15], ['circle', '#ff7f50', 76, 48, 11], ['rect', '#ff7f50', 63, 61, 26, 35, 12], ['path', colour, 'M46 44 70 66 65 73 42 56Z']]));
/** The sofa with a present: it picks a video. */
export function pickButton(id: string, words: string, action: () => void): HTMLButtonElement {
  const b = button(id, '', action), bubble = el('span', 'kids-bubble'); b.className = 'kids-pick'; bubble.append(gift(), el('span', 'kids-help', words)); b.append(sofa(), bubble); return b;
}
/** What happens now, as a picture with the words below for grown-ups: a sofa that hops while something opens, or a sorry one that sends for help. */
export function tell(status: HTMLElement, mood: 'busy' | 'sorry' | '', words = ''): void { status.className = `status ${mood}`; status.replaceChildren(...(mood ? [sofa(), ...(mood === 'sorry' ? [grownUp()] : []), el('span', '', words)] : [])); }
const LEFT_R = 18.5, HOUR_MS = 3600000;
/** A real clock. What is left of the time is coloured from the minute hand on, and the hand eats it up: small children watch the colour, bigger ones learn the hands. */
export function clock(numbers = false): SVGSVGElement {
  const at = (hour: number, r: number) => [50 + r * Math.sin(hour * Math.PI / 6), 50 - r * Math.cos(hour * Math.PI / 6)].map(n => n.toFixed(2)) as [string, string], hours = Array.from({ length: 12 }, (_, i) => i + 1);
  const marks = hours.map(hour => { if (!numbers) { const [cx, cy] = at(hour, 42.5); return make('circle', { cx, cy, r: hour % 3 ? '1.4' : '2.8', fill: INK, stroke: 'none' }); } const [x, y] = at(hour, 42), text = make('text', { x, y, dy: '.35em', 'text-anchor': 'middle', fill: INK, stroke: 'none' }); text.textContent = String(hour); return text; });
  const hand = (name: string, end: number, width: string, stroke: string) => make('path', { class: name, d: `M50 54V${end}`, stroke, 'stroke-width': width });
  return drawing('0 0 100 100', 'kids-clock', ...shapes([['circle', INK, 50, 50, 50], ['circle', WHITE, 50, 50, 47.5]]), make('circle', { class: 'clock-left', cx: '50', cy: '50', r: String(LEFT_R), fill: 'none', stroke: '#ffc21f', 'stroke-width': String(2 * LEFT_R) }), ...marks, hand('clock-minute', 14, '3.2', INK), hand('clock-hour', 30, '5.5', '#2a72c8'), ...shapes([['circle', INK, 50, 50, 4]]));
}
/** shortcut: more than an hour looks like a whole one; a second ring when children need to tell 90 minutes from 60. */
export function setClock(face: Element, now: Date, leftMs: number): void {
  const minute = now.getMinutes() + now.getSeconds() / 60, turn = (name: string, degrees: number) => face.querySelector(name)!.setAttribute('transform', `rotate(${degrees.toFixed(1)} 50 50)`);
  turn('.clock-minute', minute * 6); turn('.clock-hour', (now.getHours() % 12 + minute / 60) * 30); turn('.clock-left', minute * 6 - 90); face.querySelector('.clock-left')!.setAttribute('stroke-dasharray', `${(Math.max(0, Math.min(1, leftMs / HOUR_MS)) * 2 * Math.PI * LEFT_R).toFixed(1)} 999`);
}
/** Back on the first page: the sofa keeps watching, or the light goes off. The way out for grown-ups is small and in the corner: children need not look at it. */
export function leaveQuestion(stay: () => void, leave: () => void, parents: () => void): HTMLElement {
  const node = el('section', 'kids-exit'), choice = (id: string, words: string, picture: SVGSVGElement, action: () => void) => { const b = button(id, '', action); b.append(picture, el('span', '', words)); return b; };
  const on = choice('exit-1', '继续看', sofa(), stay), off = choice('exit-0', '关掉 BiliSofa', sofa(true), leave), out = choice('exit-2', '退出儿童模式（家长）', grownUp('currentColor'), parents); out.className = 'kids-leave'; wire([[on, off], [out]]); off.dataset.right = 'exit-2'; out.dataset.left = out.dataset.up = 'exit-0'; node.append(on, off, out); node.dataset.initialFocusId = 'exit-1'; node.setAttribute('aria-label', '不看了吗？'); return node;
}
export interface KidCard { card: HTMLButtonElement; cover: HTMLElement; paint(picture: string): void }
/** A big card: the cover if there is one, else the animal that belongs to its place. A video has a play sign; everything that opens looks like a pile with a folder on it. `look` also gives the colour. */
export function kidCard(id: string, look: number, title: string, video: boolean, action: () => void): KidCard {
  const card = button(id, '', action), cover = el('span', 'kid-cover'), at = Math.max(0, look) % LOOKS; card.className = video ? 'kid-card' : 'kid-card kid-pile'; card.dataset.look = String(at); cover.append(drawing('0 0 100 100', 'animal', ...shapes(ANIMALS[at]!)));
  const paint = (url: string) => { const image = el('img'); image.alt = ''; image.decoding = 'async'; image.referrerPolicy = 'no-referrer'; image.onerror = () => image.remove(); image.src = url; cover.prepend(image); };
  const badge = el('span', 'kid-play'); badge.append(symbol(video ? PLAY : FOLDER)); cover.append(badge); card.append(cover, el('span', 'row-name', title)); return { card, cover, paint };
}
