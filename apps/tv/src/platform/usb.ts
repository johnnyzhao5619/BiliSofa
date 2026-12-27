import { DomainError } from '../../../../packages/contracts/src/index.ts';
import { fileUrl, hostOf, parseShareEntries, sharePath, usbServer, type NasEntry, type NasServer } from '../../../../packages/contracts/src/nas.ts';
interface FileHandle { seek(offset: number, whence?: 'BEGIN' | 'END'): number; readData(size: number): Uint8Array; readDataNonBlocking?(done: (bytes: Uint8Array) => void, failed: () => void, size: number): void; close(): void }
/** The part of the TV's file system this app uses. It never writes. */
export interface FilesystemApi {
  listStorages(done: (storages: { label?: unknown; type?: unknown; state?: unknown }[]) => void, failed: () => void): void;
  listDirectory(path: string, done: (names: string[]) => void, failed: () => void): void;
  isDirectory(path: string): boolean; openFile(path: string, mode: 'r'): FileHandle; toURI(path: string): string;
}
export interface UsbFile { readonly size: number; read(at: number, length: number): Promise<Uint8Array>; close(): void }
const LIST_MS = 15000;
/** ADR-128: USB sticks and disks plugged into the TV, read only. */
export class Usb {
  private last: { url: string; file: UsbFile } | undefined;
  constructor(private readonly api: FilesystemApi | undefined) {}
  /** The drives plugged in at this moment; none when the TV does not tell. */
  drives(): Promise<NasServer[]> {
    return new Promise(resolve => {
      const timer = setTimeout(() => resolve([]), LIST_MS), end = (drives: NasServer[]) => { clearTimeout(timer); resolve(drives); };
      try {
        this.api!.listStorages(all => end(all.flatMap(s => { try { return s.type === 'EXTERNAL' && s.state === 'MOUNTED' && typeof s.label === 'string' ? [usbServer(s.label)] : []; } catch { return []; } })), () => end([]));
      } catch { end([]); }
    });
  }
  async list(drive: NasServer, folder: string): Promise<NasEntry[]> {
    const path = [hostOf(drive.base), ...(folder ? [folder] : [])].join('/'), names = await new Promise<string[]>((resolve, reject) => {
      const timer = setTimeout(() => reject(new DomainError('timeout')), LIST_MS), end = (use: () => void) => { clearTimeout(timer); use(); };
      try { this.api!.listDirectory(path, found => end(() => resolve(found)), () => end(() => reject(new DomainError('network')))); } catch { end(() => reject(new DomainError('network'))); }
    });
    const inner = (name: string) => { try { return this.api!.isDirectory(`${path}/${name}`); } catch { return false; } };
    return parseShareEntries(names.map(name => ({ name, folder: inner(name) })), drive.base, folder);
  }
  /** Where the TV's own player finds the file. Only the drive's place comes from the TV: its answer for a whole path may be written with escapes. */
  path(url: string): string { const place = this.api!.toURI(hostOf(fileUrl(url))).replace(/^file:\/\//, '').replace(/\/$/, ''); if (!place.startsWith('/')) throw new DomainError('unsupported'); return `${place}/${sharePath(url)}`; }
  /** Reads one after the other: the file has a single reading place. */
  open(url: string): UsbFile {
    let handle: FileHandle; try { handle = this.api!.openFile(`${hostOf(fileUrl(url))}/${sharePath(url)}`, 'r'); } catch { throw new DomainError('network'); }
    let size: number; try { size = handle.seek(0, 'END'); if (!Number.isSafeInteger(size) || size < 0) throw new Error(); } catch { handle.close(); throw new DomainError('network'); }
    let turn: Promise<unknown> = Promise.resolve(), open = true;
    const once = (at: number, wanted: number) => new Promise<Uint8Array>((resolve, reject) => {
      const failed = () => reject(new DomainError('network')); if (!open) { failed(); return; }
      try { handle.seek(at, 'BEGIN'); if (handle.readDataNonBlocking) handle.readDataNonBlocking(resolve, failed, wanted); else resolve(handle.readData(wanted)); } catch { failed(); }
    });
    /** The TV may give less than asked for: go on until the piece is whole. */
    const whole = async (at: number, length: number) => {
      const wanted = Math.max(0, Math.min(length, size - at)), all = new Uint8Array(wanted); let done = 0;
      while (done < wanted) { const part = await once(at + done, wanted - done); if (!part.length || part.length > wanted - done) throw new DomainError('network'); if (part.length === wanted) return part; all.set(part, done); done += part.length; } return all;
    };
    return {
      size,
      read: (at, length) => { const mine = turn.then(() => whole(at, length)); turn = mine.catch(() => {}); return mine; },
      close: () => { if (!open) return; open = false; void turn.then(() => { try { handle.close(); } catch { /* the drive is gone */ } }); },
    };
  }
  /** A piece of a file, for its tracks and subtitles; the last file stays open for the next piece. */
  async read(url: string, at: number, length: number): Promise<Uint8Array> {
    if (this.last?.url !== url) { this.release(); this.last = { url, file: this.open(url) }; }
    return this.last!.file.read(at, length);
  }
  release(): void { this.last?.file.close(); this.last = undefined; }
}
let shared: Usb | undefined;
export function usb(): Usb { return shared ??= new Usb((globalThis as unknown as { tizen?: { filesystem?: FilesystemApi } }).tizen?.filesystem); }
