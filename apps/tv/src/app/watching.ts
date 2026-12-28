/** What the player on the screen does now, for the children's clock (ADR-129). Both players tell it; `left` is 0 when nothing more comes. */
export interface Watched { playing(): boolean; left(): number }
let now: Watched | undefined;
export const watched = (): Watched | undefined => now;
/** Returns how to end it; a newer player keeps its own. */
export function nowWatching(player: Watched): () => void { now = player; return () => { if (now === player) now = undefined; }; }
