export function shuffled<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const list = [...items];
  for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [list[i], list[j]] = [list[j]!, list[i]!]; }
  return list;
}
interface Entry { kind: string; id: string; }
const MAX_READS = 60;
/** A random, not yet played video below a folder. Each level is entered in random order, so a long series does not crowd out
 * the rest and no full scan is needed. `undefined`: everything reachable was played. */
export async function randomBelow<T extends Entry>(folder: string, list: (id: string) => Promise<readonly T[]>, played: ReadonlySet<string>, random: () => number = Math.random): Promise<T | undefined> {
  const open = [shuffled(await list(folder), random)], seen = new Set([folder]);
  // shortcut: one pick opens at most 60 folders, raise it if a library nests more empty folders than that.
  for (let reads = 1; open.length;) {
    const entry = open.at(-1)!.pop();
    if (!entry) { open.pop(); continue; }
    if (entry.kind !== 'folder') { if (!played.has(entry.id)) return entry; continue; }
    if (seen.has(entry.id)) continue;
    if (++reads > MAX_READS) return undefined;
    seen.add(entry.id); open.push(shuffled(await list(entry.id), random));
  }
  return undefined;
}
