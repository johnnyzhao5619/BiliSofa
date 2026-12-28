import { button, el } from '../ui/dom.ts';
import type { TvShell } from './tv-shell.ts';
/** A short list over the page; the choice runs after it has closed, with the focus back where it was. `current`: the marked choice. */
export function choose(shell: TvShell, id: string, title: string, note: string, options: readonly (readonly [string, () => void])[], start = 0, current?: number): void {
  shell.openModal(id, () => {
    const box = el('section', 'vod-picker'), text = el('p', '', note), rows = el('div', 'vod-grid vod-rate-list'); text.hidden = !note;
    rows.append(...options.map(([label, action], i) => { const b = button(`${id}-${i}`, label, () => { void shell.back().then(action); }); if (current !== undefined) b.setAttribute('aria-pressed', String(i === current)); return b; }));
    box.append(el('h2', '', title), text, rows); return box;
  }, `${id}-${start}`);
}
