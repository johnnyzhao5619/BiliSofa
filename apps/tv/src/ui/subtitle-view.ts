import type { AssScript, AssSpan } from '../../../../packages/media/src/ass.ts';
import type { SubtitleItem } from '../../../../packages/media/src/subtitle-feed.ts';
/** `aspect`: the picture's shape (0: unknown); `fill`: the picture is stretched over the whole screen; `scale`: the viewer's subtitle size. */
export interface SubtitleLook { aspect: number; fill: boolean; scale: number }
/** A style's size is a line's height; the letters of a Chinese font take about this much of it. */
const LETTER = 0.8, MOST = 40;
/** ADR-125: draws a film's own subtitles over the picture: text as text, pictures on canvases. */
export class SubtitleView {
  readonly node = document.createElement('div'); private items: readonly SubtitleItem[] = []; private look = '';
  constructor() { this.node.className = 'nas-subs'; }
  clear(): void { if (this.items.length) this.show(undefined, [], { aspect: 0, fill: false, scale: 1 }); }
  show(script: AssScript | undefined, items: readonly SubtitleItem[], look: SubtitleLook): void {
    const key = JSON.stringify(look); if (key === this.look && items.length === this.items.length && items.every((item, i) => item === this.items[i])) return;
    this.look = key; this.items = items; const { clientWidth: wide, clientHeight: high } = document.documentElement, frame = (aspect: number) => { const w = Math.min(wide, high * aspect), h = w / aspect; return { x: (wide - w) / 2, y: (high - h) / 2, w, h }; };
    const film = look.fill ? { x: 0, y: 0, w: wide, h: high } : frame(look.aspect || wide / high), nodes: HTMLElement[] = [], stacks = new Map<string, HTMLElement>();
    const lines = items.flatMap(item => 'line' in item ? [item.line] : []).sort((a, b) => a.layer - b.layer || a.order - b.order).slice(0, MOST);
    if (script) for (const line of lines) {
      const sx = film.w / script.width, sy = film.h / script.height, node = document.createElement('p'), row = Math.ceil(line.align / 3), side = (line.align - 1) % 3, scale = sy * (line.at ? 1 : look.scale);
      node.append(...line.spans.map(span => letters(span, scale))); node.style.textAlign = ['left', 'center', 'right'][side]!;
      if (line.at) {
        node.className = 'nas-subs-at'; node.style.left = `${film.x + line.at.x * sx}px`; node.style.top = `${film.y + line.at.y * sy}px`; node.style.maxWidth = `${film.w}px`; node.style.transform = `translate(${-50 * side}%,${row === 1 ? -100 : row === 2 ? -50 : 0}%)`; nodes.push(node); continue;
      }
      node.style.padding = `0 ${line.right * sx}px 0 ${line.left * sx}px`;
      // Lines with the same place make room for each other: the first one keeps it.
      const place = `${row}|${line.vertical}`; let stack = stacks.get(place);
      if (!stack) {
        stack = document.createElement('div'); stacks.set(place, stack); nodes.push(stack); stack.className = `nas-subs-stack${row === 1 ? ' nas-subs-low' : ''}`; stack.style.left = `${film.x}px`; stack.style.width = `${film.w}px`;
        if (row === 1) { stack.style.bottom = `${high - film.y - film.h + line.vertical * sy}px`; stack.style.flexDirection = 'column-reverse'; } else if (row === 3) stack.style.top = `${film.y + line.vertical * sy}px`; else { stack.style.top = `${film.y + film.h / 2}px`; stack.style.transform = 'translateY(-50%)'; }
      }
      stack.append(node);
    }
    for (const item of items) if ('picture' in item) {
      // A DVD picture has the film's shape, a Blu-ray one its own full screen.
      const { width, height, images } = item.picture, area = height > 576 ? frame(width / height) : film;
      for (const image of images) {
        const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height; canvas.getContext('2d')?.putImageData(new ImageData(image.pixels, image.width, image.height), 0, 0);
        canvas.className = image.y + image.height / 2 > height / 2 ? 'nas-subs-low' : ''; const { style } = canvas; style.left = `${area.x + image.x * area.w / width}px`; style.top = `${area.y + image.y * area.h / height}px`; style.width = `${image.width * area.w / width}px`; style.height = `${image.height * area.h / height}px`; nodes.push(canvas);
      }
    }
    this.node.replaceChildren(...nodes);
  }
}
function letters({ text, style }: AssSpan, scale: number): HTMLElement {
  const node = document.createElement('span'), css = node.style, edge = style.edge, r = Math.max(style.outline ? 1 : 0, Math.min(8, style.outline * scale)); node.textContent = text;
  css.fontSize = `${Math.max(12, style.size * scale * LETTER)}px`; css.color = style.color; css.fontWeight = style.bold ? '700' : '500'; if (style.italic) css.fontStyle = 'italic';
  css.textDecoration = [style.underline ? 'underline' : '', style.strike ? 'line-through' : ''].filter(Boolean).join(' ') || 'none';
  if (style.boxed) css.background = edge; else if (r) css.textShadow = [[r, 0], [-r, 0], [0, r], [0, -r], [r * 0.7, r * 0.7], [-r * 0.7, r * 0.7], [r * 0.7, -r * 0.7], [-r * 0.7, -r * 0.7]].map(([x, y]) => `${x!.toFixed(1)}px ${y!.toFixed(1)}px 1px ${edge}`).join(',');
  return node;
}
