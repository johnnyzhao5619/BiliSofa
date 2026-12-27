import type { VodRate } from '../../../../packages/contracts/src/vod-catalog.ts';
import { productButton } from './product-frame.ts';
import type { TvShell } from './tv-shell.ts';
const focusId = (rate: VodRate) => 'vod-rate-' + String(rate).replace('.', '_');
/** One speed list for Bilibili and NAS videos (ADR-122). It closes only once the player took the speed. */
export function openRatePicker(shell: TvShell, rates: readonly VodRate[], current: VodRate, choose: (rate: VodRate) => 'accepted' | 'unsupported' | 'busy' | 'failed'): void {
  shell.openModal('vod-rate-picker', owner => {
    const node = document.createElement('section'), heading = document.createElement('h2'), note = document.createElement('p'), grid = document.createElement('div');
    node.className = 'vod-picker vod-rate-picker'; heading.textContent = '播放倍速'; note.textContent = '选择后立即生效。'; note.setAttribute('role', 'status');
    grid.className = 'vod-grid vod-rate-list'; grid.setAttribute('role', 'radiogroup'); grid.setAttribute('aria-label', '播放倍速');
    grid.append(...rates.map(rate => {
      const b = productButton(focusId(rate), rate === 1 ? '正常 (1×)' : `${rate}×`, () => {
        if (owner.signal.aborted) return; const result = choose(rate); if (result === 'accepted') { void shell.back(); return; }
        note.textContent = result === 'unsupported' ? '这个视频不支持所选倍速；保持原倍速' : '当前暂不能调整倍速；保持原倍速';
      });
      b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(rate === current)); b.setAttribute('aria-pressed', String(rate === current)); return b;
    }));
    node.append(heading, note, grid); return node;
  }, focusId(current));
}
