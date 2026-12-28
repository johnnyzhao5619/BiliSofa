import { DomainError } from '../../../../packages/contracts/src/index.ts';
import { isUsb, NAS_ROOT, isShare, type NasEntry, type NasServer, type NasVideo, type Where } from '../../../../packages/contracts/src/nas.ts';
import { randomBelow } from '../../../../packages/media/src/shuffle.ts';
import { listNas } from '../platform/nas-client.ts';
import { usb } from '../platform/usb.ts';
import type { NasRun } from './nas-player.ts';
/** What the page 我的 NAS and the children's page both do with folders of a NAS or a USB drive. */
const VIDEOS = /^(视频|影片|影像|videos?|movies?)$/i, BY_FOLDER = /^(文件夹|資料夾|folders?|by folder)$/i;
export const coded = (error: unknown, code: string): boolean => error instanceof DomainError && error.code === code;
export const filmsOf = (items: readonly NasEntry[]): NasVideo[] => items.filter((e): e is NasVideo => e.kind === 'video');
export function trouble(error: unknown, device: NasServer | undefined): string {
  return device && isUsb(device) ? 'U 盘读不到，请确认它还插在电视上' : coded(error, 'login') ? '用户名或密码不对，请重新登录' : coded(error, 'permission') ? '这个用户没有权限打开这个文件夹' : coded(error, 'timeout') ? 'NAS 没有响应，硬盘可能刚从休眠中唤醒，请再试一次' : coded(error, 'unsupported') ? '这个地址没有可用的媒体服务' : '连不上 NAS，请确认它已开机，并且和电视在同一个网络';
}
/** Servers open on 音乐/视频/图片 and views by date or title; go straight to the video folders. */
export async function videoRoot(device: NasServer, list: (folder: string) => Promise<NasEntry[]>): Promise<{ folder: string; items: NasEntry[] }> {
  const plain = isShare(device) || isUsb(device); let folder = plain ? '' : NAS_ROOT, items = await list(folder);
  for (let depth = 0; depth < 5 && !plain; depth++) {
    const next = items.find(e => e.kind === 'folder' && (depth === 0 && VIDEOS.test(e.title) || depth > 0 && BY_FOLDER.test(e.title))) ?? (items.length === 1 && items[0]!.kind === 'folder' ? items[0] : undefined);
    if (!next) break;
    folder = next.id; items = await list(folder);
  }
  return { folder, items };
}
/** A USB drive may come back under another name, so every drive with that folder is asked, the same one first. `found` looks at each folder read; nothing found gives `undefined`. */
export async function readPlace<T>({ device, folder }: Where, signal: AbortSignal, found: (items: NasEntry[], device: NasServer) => T | undefined): Promise<T | undefined> {
  const same = (d: NasServer) => Number(d.base === device.base), all = isUsb(device) ? (await usb().drives()).sort((a, b) => same(b) - same(a)) : [device]; let failure: unknown = new DomainError('network'), read = false;
  for (const each of all) try { const items = await listNas(each, folder, signal); if (signal.aborted) return undefined; read = true; const value = found(items, each); if (value !== undefined) return value; } catch (error) { failure = error; }
  if (!read && !signal.aborted) throw failure; return undefined;
}
export function folderRun(folder: string, films: readonly NasVideo[], first: NasVideo): NasRun {
  let at = films.indexOf(first);
  return { get label() { return `${at + 1} / ${films.length}`; }, resume: true, step: async direction => { const next = films[at + direction]; if (next) at += direction; return next; }, list: { folder, videos: films, at: () => at, choose: index => films[at = index]! } };
}
/** Random picks below a folder, each once. `allowed` keeps folders out; `signal` ends with the page, not with the button. */
export function randomRun(device: NasServer, folder: string, signal: AbortSignal, allowed: (folder: string) => boolean, items?: readonly NasEntry[]): NasRun {
  const kept = (list: readonly NasEntry[]) => list.filter(e => e.kind !== 'folder' || allowed(e.id)), known = new Map<string, Promise<NasEntry[]>>(items ? [[folder, Promise.resolve(kept(items))]] : []), played = new Set<string>(), history: NasVideo[] = []; let at = -1;
  const read = (key: string) => { let value = known.get(key); if (!value) { value = listNas(device, key, signal).then(kept, (error: unknown) => { if (coded(error, 'permission')) return []; throw error; }); value.catch(() => known.delete(key)); known.set(key, value); } return value; };
  return { label: '随机播放', resume: false, step: async direction => {
    if (direction < 0) return at > 0 ? history[--at] : undefined;
    if (at + 1 < history.length) return history[++at];
    const next = await randomBelow(folder, read, played) as NasVideo | undefined;
    if (next) { played.add(next.id); history.push(next); at = history.length - 1; }
    return next;
  } };
}
