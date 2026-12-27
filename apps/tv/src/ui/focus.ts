export class FocusRouter {
  private restore: string[] = [];
  private root: HTMLElement;
  constructor(private readonly document: Document, root: HTMLElement) { this.root = root; }
  targets(): HTMLElement[] {
    return [...this.root.querySelectorAll<HTMLElement>('[data-focus-id]')].filter(el => this.usable(el));
  }
  private usable(el: HTMLElement): boolean { return !el.closest('[hidden], [inert]') && !el.matches(':disabled') && el.getClientRects().length > 0; }
  initial(id?: string): void {
    const targets = this.targets();
    (targets.find(el => el.dataset.focusId === id) ?? targets[0])?.focus();
  }
  /** The browser leaves a half-hidden control as it is and jumps a hidden one to the middle; scroll just enough to show it whole. */
  private go(target: HTMLElement | undefined): void { target?.focus({ preventScroll: true }); if (target?.isConnected) target.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
  /** Up and Down between [data-focus-row] rows go by what is on the screen: the nearest whole item of the next row that
   * has any, never an item's number. Passing through several rows keeps the column the viewer started from. */
  private column: { at: HTMLElement; x: number } | undefined;
  private acrossRows(active: HTMLElement, row: HTMLElement, step: -1 | 1): void {
    const middle = (el: HTMLElement) => { const r = el.getBoundingClientRect(); return r.x + r.width / 2; };
    const x = this.column?.at === active ? this.column.x : middle(active);
    const rows = [...this.root.querySelectorAll<HTMLElement>('[data-focus-row]')].filter(el => el.getClientRects().length).sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
    for (let i = rows.indexOf(row) + step; rows[i]; i += step) {
      const items = [rows[i]!, ...rows[i]!.querySelectorAll<HTMLElement>('[data-focus-id]')].filter(el => el.dataset.focusId && this.usable(el));
      const whole = items.filter(el => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= this.document.documentElement.clientWidth; });
      const target = (whole.length ? whole : items).sort((a, b) => Math.abs(middle(a) - x) - Math.abs(middle(b) - x))[0];
      if (target) { this.go(target); this.column = { at: target, x }; return; }
    }
  }
  move(direction: 'left' | 'right' | 'up' | 'down'): void {
    const active = this.document.activeElement as HTMLElement | null;
    const row = direction === 'up' || direction === 'down' ? active?.closest<HTMLElement>('[data-focus-row]') : undefined;
    if (active && row && this.root.contains(row)) { this.acrossRows(active, row, direction === 'up' ? -1 : 1); return; }
    // P1-2b (ADR-113 #5): an explicit neighbour is looked up by id; only geometric moves scan and measure the whole layer.
    const named = active && this.root.contains(active) && active.dataset.focusId && this.usable(active) ? active.dataset[direction] : undefined;
    if (named) { this.go([...this.root.querySelectorAll<HTMLElement>(`[data-focus-id="${CSS.escape(named)}"]`)].find(el => this.usable(el))); return; }
    const targets = this.targets();
    if (!active || !targets.includes(active)) { this.initial(); return; }
    const explicit = active.dataset[direction];
    if (explicit) { this.go(targets.find(el => el.dataset.focusId === explicit)); return; }
    const rect = active.getBoundingClientRect();
    const cx = rect.x + rect.width / 2, cy = rect.y + rect.height / 2;
    let best: HTMLElement | undefined, score = Infinity;
    for (const target of targets) {
      if (target === active) continue;
      const r = target.getBoundingClientRect();
      const dx = r.x + r.width / 2 - cx, dy = r.y + r.height / 2 - cy;
      const primary = direction === 'left' ? -dx : direction === 'right' ? dx : direction === 'up' ? -dy : dy;
      const secondary = direction === 'left' || direction === 'right' ? Math.abs(dy) : Math.abs(dx);
      const distance = primary + secondary * 3;
      if (primary > 1 && distance < score) { best = target; score = distance; }
    }
    this.go(best);
  }
  enterModal(modal: HTMLElement): void {
    this.restore.push((this.document.activeElement as HTMLElement | null)?.dataset.focusId ?? '');
    this.root = modal; this.initial();
  }
  leaveModal(root: HTMLElement): void { this.root = root; this.initial(this.restore.pop()); }
}
