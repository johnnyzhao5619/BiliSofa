import { inside, sortNasEntries, type NasEntry, type NasServer, type Where } from '../../../../packages/contracts/src/nas.ts';
import { listNas } from '../platform/nas-client.ts';
import type { Place, PlaceKind } from '../platform/nas-store.ts';
import { usb } from '../platform/usb.ts';
import { button, el } from '../ui/dom.ts';
import { choose } from './dialogs.ts';
import { trouble, videoRoot } from './home-files.ts';
import { UNSAVED, type Family } from './pin.ts';
interface Level { id: string; title: string; above: string[]; from: string }
/** A tick for each folder: OK ticks, Right goes in, Back comes out again. */
function pickFolders({ shell, store, say }: Family, kind: PlaceKind, device: NasServer, title: string, done: () => void): void {
  shell.openModal('folders', owner => {
    const node = el('section', 'vod-picker'), head = el('h2', '', title), status = el('p'), rows = el('div', 'vod-grid vod-rate-list'), inner = new Map<string, NasEntry>(); let path: Level[] = [], marks: (() => void)[] = [], reading: AbortController | undefined; status.setAttribute('role', 'status');
    const finish = button('folders-back', '完成', () => { void shell.closeOwnedModal(owner); }), media = device.base.startsWith('http:'), covered = (where: Where) => store.places(kind).some(p => p.folder !== where.folder && inside(where, p));
    function line(id: string, place: Place, name: string): HTMLButtonElement {
      const b = button(id, name, () => { if (covered(place)) { say('上一级已经勾选，这里都包括了'); return; } const had = store.chosen(kind, place); if (store.tick(kind, place) === had) say(UNSAVED); for (const mark of marks) mark(); }); b.className = 'pick'; marks.push(() => b.setAttribute('aria-pressed', String(covered(place) || store.chosen(kind, place)))); return b;
    }
    function show(level: Level, items: NasEntry[], focusId = 'folder-0'): void {
      const above = media ? { above: [level.id, ...level.above] } : {}; marks = []; inner.clear(); head.textContent = level.title;
      const folders = sortNasEntries(items, false).filter(e => e.kind === 'folder' && (kind === 'private' || !store.hidden({ device, folder: e.id, ...above })));
      // shortcut: every row at once; draw in steps like product-nas.ts when somebody ticks in folders of thousands.
      // Everything at once may be for children, but not private: “我的 NAS” would be empty.
      rows.replaceChildren(...(kind === 'private' && path.length < 2 ? [] : [line('folder-whole', { device, folder: level.id, title: level.title, ...(media ? { above: level.above } : {}) }, `整个“${level.title}”`)]), ...folders.map((entry, i) => { const id = `folder-${i}`; inner.set(id, entry); return line(id, { device, folder: entry.id, title: entry.title, ...above }, entry.title); }));
      for (const mark of marks) mark(); status.textContent = folders.length ? '确认键勾选，右键打开文件夹，返回键完成' : '这里没有别的文件夹了。确认键勾选，返回键完成'; (rows.querySelector<HTMLElement>(`[data-focus-id="${focusId}"]`) ?? rows.querySelector('button') ?? finish).focus();
    }
    async function load(level: Level | undefined, focusId?: string): Promise<void> {
      reading?.abort(); const { signal } = reading = new AbortController(); status.textContent = '正在打开…'; inner.clear(); /* the rows still belong to the level before */ const list = (folder: string) => listNas(device, folder, signal);
      try {
        const opened = level ? { folder: level.id, items: await list(level.id) } : await videoRoot(device, list); if (signal.aborted) return;
        if (!level) path = [{ id: opened.folder, title, above: [], from: '' }]; show(path.at(-1)!, opened.items, focusId);
      } catch (error) { if (!signal.aborted) status.textContent = trouble(error, device); }
    }
    shell.modalInput(owner, { back() { if (path.length < 2) return false; const { from } = path.pop()!; void load(path.at(-1), from); return true; }, key(event) {
      if (event.keyCode !== 39 && !['ArrowRight', 'Right'].includes(event.key)) return false; const from = (document.activeElement as HTMLElement | null)?.dataset.focusId ?? '', entry = inner.get(from), level = path.at(-1);
      if (entry && level && !event.repeat) { path.push({ id: entry.id, title: entry.title, above: [level.id, ...level.above], from }); void load(path.at(-1)); } return true;
    } });
    owner.add('folders', () => { reading?.abort(); setTimeout(done); }); node.append(head, status, rows, finish); void load(undefined); return node;
  }, 'folders-back');
}
/** Asks where when there is more than one place, then shows its folders. */
export async function addFolders(family: Family, kind: PlaceKind, signal: AbortSignal, done: () => void): Promise<void> {
  const drives = await usb().drives(), nas = family.store.server(), ways = [...(nas ? [[nas, nas.name] as const] : []), ...drives.map((drive, i) => [drive, drives.length > 1 ? `U 盘 ${i + 1}` : 'U 盘'] as const)]; if (signal.aborted) return;
  const open = ([device, name]: readonly [NasServer, string]) => pickFolders(family, kind, device, name, done);
  if (ways.length === 1) open(ways[0]!); else choose(family.shell, 'folders-device', '添加文件夹', ways.length ? '视频在哪里？' : '还没有可用的设备。先在“我的 NAS”里连接 NAS，或把 U 盘插到电视上。', ways.length ? ways.map(way => [way[1], () => open(way)] as const) : [['返回', () => {}]]);
}
