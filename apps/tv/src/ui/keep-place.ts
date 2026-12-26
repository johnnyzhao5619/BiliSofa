/** R16: runs a layout change while the focused card stays where it is on the screen; its scroller absorbs the shift. */
export function keepPlace(change: () => void): void {
  const card = document.activeElement, scroller = card?.closest<HTMLElement>('#pages,.tv-library-folder'), top = card?.getBoundingClientRect().top ?? 0;
  change();
  if (scroller && card!.isConnected) scroller.scrollTop += card!.getBoundingClientRect().top - top;
}
