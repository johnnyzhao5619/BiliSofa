import { DomainError, type ErrorCode } from '../../../../packages/contracts/src/index.ts';
import { fileUrl, hostOf, lanHosts, parseShareEntries, shareServer, sharePath, type NasEntry, type NasServer } from '../../../../packages/contracts/src/nas.ts';
import type { SmbIssue } from '../../../../packages/media/src/smb-client.ts';
import type { KeyManagerDataApi } from './keymanager-data-api.ts';
import { keyManagerDataApi } from './samsung.ts';
import { usb, type UsbFile } from './usb.ts';
export interface ShareLogin { host: string; user: string; password: string }
export type ShareRequest = { kind: 'connect'; host: string; login: { user: string; password: string } | undefined } | { kind: 'list' | 'head' | 'play'; path: string; usb?: boolean } | { kind: 'read'; path: string; at: number; length: number } | { kind: 'stop' } | { kind: 'find'; hosts: string[] };
export interface ShareAnswer { id: number; value?: unknown; issue?: SmbIssue }
/** ADR-128. What the worker asks the page: only the page can open files on a USB drive. */
export type DriveQuestion = { ask: number } & ({ kind: 'open'; path: string } | { kind: 'read'; file: number; at: number; length: number } | { kind: 'close'; file: number });
export type DriveAnswer = { ask: number; value?: number[] | Uint8Array };
const ALIAS = 'bilisofa.nas.login.v1', BUDGET_MS = 45000;
const ISSUES: Readonly<Record<SmbIssue, ErrorCode>> = { signin: 'login', denied: 'permission', missing: 'invalid', network: 'network', unsupported: 'unsupported' };
const KEPT = 8;
/** Names and passwords of the shares this TV has signed in to, only in the TV's protected storage; without that storage they last until the app closes. */
export class ShareLogins {
  private readonly session = new Map<string, ShareLogin>();
  constructor(private readonly api: KeyManagerDataApi | undefined) {}
  /** The latest first. The first version kept one sign-in and no list. */
  private stored(): ShareLogin[] {
    try {
      const value: unknown = JSON.parse(String(this.api!.getData({ name: ALIAS })));
      return (Array.isArray(value) ? value : [value]).slice(0, KEPT).flatMap((v: Partial<ShareLogin> | null) => v && typeof v.host === 'string' && typeof v.user === 'string' && typeof v.password === 'string' ? [{ host: v.host, user: v.user, password: v.password }] : []);
    } catch { return []; }
  }
  read(host: string): ShareLogin | undefined { return this.session.get(host) ?? this.stored().find(v => v.host === host); }
  /** Shares that open without asking. */
  hosts(): string[] { return [...new Set([...this.stored().map(v => v.host), ...this.session.keys()])]; }
  /** `remember` off: until the app closes, and an older record of this share goes. */
  async keep(login: ShareLogin, remember = true): Promise<boolean> {
    this.session.set(login.host, login); const others = this.stored().filter(v => v.host !== login.host); return this.write(remember ? [login, ...others].slice(0, KEPT) : others);
  }
  /** One share, or all of them. */
  async forget(host?: string): Promise<boolean> { if (host === undefined) this.session.clear(); else this.session.delete(host); return this.write(host === undefined ? [] : this.stored().filter(v => v.host !== host)); }
  private write(logins: ShareLogin[]): Promise<boolean> {
    try { this.api?.removeData({ name: ALIAS }); } catch { /* nothing kept */ }
    if (!logins.length) return Promise.resolve(true);
    return new Promise(resolve => { const timer = setTimeout(() => resolve(false), 5000), end = (ok: boolean) => () => { clearTimeout(timer); resolve(ok); }; try { this.api!.saveData(ALIAS, JSON.stringify(logins), null, end(true), end(false)); } catch { end(false)(); } });
  }
}
export class NasShare {
  private worker: Worker | undefined; private last = 0; private connected = ''; private readonly pending = new Map<number, (answer: ShareAnswer) => void>();
  constructor(private readonly create: () => Worker, readonly logins: ShareLogins) {}
  private call<T>(request: ShareRequest, signal?: AbortSignal): Promise<T> {
    if (!this.worker) {
      this.worker = this.create(); this.worker.onmessage = (event: MessageEvent<ShareAnswer | DriveQuestion>) => { if ('ask' in event.data) void this.drive(event.data); else this.pending.get(event.data.id)?.(event.data); };
      this.worker.onerror = () => { this.worker?.terminate(); this.worker = undefined; this.connected = ''; for (const [id, done] of this.pending) done({ id, issue: 'network' }); };
    }
    const id = ++this.last; return new Promise((resolve, reject) => {
      const end = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); this.pending.delete(id); }, abort = () => { end(); reject(new DomainError('cancelled')); }, timer = setTimeout(() => { end(); reject(new DomainError('timeout')); }, BUDGET_MS);
      this.pending.set(id, answer => { end(); if (answer.issue) reject(new DomainError(ISSUES[answer.issue])); else resolve(answer.value as T); });
      signal?.addEventListener('abort', abort, { once: true }); if (signal?.aborted) abort(); else this.worker!.postMessage({ ...request, id });
    });
  }
  private readonly files = new Map<number, UsbFile>(); private opened = 0;
  private async drive(question: DriveQuestion): Promise<void> {
    const { worker } = this; let value: DriveAnswer['value'];
    try {
      if (question.kind === 'open') { const at = question.path.indexOf('/'), file = usb().open(`usb://${question.path.slice(0, at)}/${question.path.slice(at + 1).split('/').map(encodeURIComponent).join('/')}`); this.files.set(++this.opened, file); value = [this.opened, file.size]; }
      else if (question.kind === 'read') value = await this.files.get(question.file)?.read(question.at, question.length);
      else { this.files.get(question.file)?.close(); this.files.delete(question.file); }
    } catch { /* no value: the drive is gone */ }
    if (worker === this.worker) worker?.postMessage({ ask: question.ask, ...(value ? { value } : {}) } satisfies DriveAnswer);
  }
  async connect(host: string, login: ShareLogin | undefined, signal?: AbortSignal): Promise<NasServer> {
    this.connected = ''; const name = await this.call<string>({ kind: 'connect', host, login: login && { user: login.user, password: login.password } }, signal); this.connected = host; return shareServer(host, name);
  }
  private async ready(base: string, signal?: AbortSignal): Promise<void> { if (base.startsWith('usb:')) return; const host = hostOf(base); if (this.connected !== host || !this.worker) await this.connect(host, this.logins.read(host), signal); }
  async list(server: NasServer, folder: string, signal: AbortSignal): Promise<NasEntry[]> { await this.ready(server.base, signal); return parseShareEntries(await this.call({ kind: 'list', path: folder }, signal), server.base, folder); }
  async find(own: string, signal: AbortSignal): Promise<NasServer[]> { return (await this.call<{ host: string; name: string }[]>({ kind: 'find', hosts: lanHosts(own) }, signal)).map(x => shareServer(x.host, x.name)); }
  /** The loopback address the TV's player opens for one file; the previous one stops working. */
  async play(url: string, signal: AbortSignal): Promise<string> { await this.ready(url, signal); return this.call({ kind: 'play', path: this.place(url), usb: url.startsWith('usb:') }, signal); }
  private place(url: string): string { const path = sharePath(fileUrl(url)); return url.startsWith('usb:') ? `${hostOf(url)}/${path}` : path; }
  async head(url: string, signal: AbortSignal): Promise<Uint8Array> { await this.ready(url, signal); return this.call({ kind: 'head', path: this.place(url), usb: url.startsWith('usb:') }, signal); }
  /** A piece of a file, for its subtitles; `stop` closes the file. */
  async read(url: string, at: number, length: number, signal: AbortSignal): Promise<Uint8Array> { await this.ready(url, signal); return this.call({ kind: 'read', path: this.place(url), at, length }, signal); }
  async stop(): Promise<void> { if (this.worker) await this.call({ kind: 'stop' }).catch(() => {}); }
}
let shared: NasShare | undefined;
export function nasShare(): NasShare { return shared ??= new NasShare(() => new Worker('nas-share-worker.js'), new ShareLogins(keyManagerDataApi())); }
