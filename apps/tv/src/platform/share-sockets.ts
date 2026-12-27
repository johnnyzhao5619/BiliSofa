import type { SmbTransport } from '../../../../packages/media/src/smb-client.ts';
import { SmbError } from '../../../../packages/media/src/smb-client.ts';
import type { RelaySocket } from '../../../../packages/media/src/share-relay.ts';
/** The part of Samsung's Sockets Extension this app calls itself; it exists in Workers only. */
interface SocketsApi {
  SocketsManager: {
    create(family: string, type: string, flags: number): number; connect(socket: number, address: unknown): void; bind(socket: number, address: unknown): void; listen(socket: number, backlog: number): void; accept4(socket: number, flags: number): number;
    recv(socket: number, bytes: Uint8Array, flags: number): number; send(socket: number, bytes: Uint8Array, flags: number): number; poll(items: PollItem[], timeoutMs: number): number; close(socket: number): void; setSockOpt(socket: number, level: string, option: string, value: number): void; getPeerName(socket: number): unknown;
  };
  NetAddress: new (family: string, bytes: Uint8Array, port: number) => unknown; PollFd: new (socket: number, events: number) => PollItem;
  SockFlags: { SOCK_NONBLOCK: number }; PollFlags: { POLLIN: number; POLLOUT: number };
}
interface PollItem { revents: number }
interface Waiting { socket: number; events: number; until: number; done(ready: boolean): void }
const IDLE_MS = 20;
/** One loop asks the system which sockets are ready; it sleeps only in short steps, so that messages of the page still arrive. */
export class ShareSockets {
  private waiting: Waiting[] = []; private running = false; private readonly turn = new MessageChannel(); private next: (() => void) | undefined;
  constructor(private readonly api: SocketsApi) { this.turn.port1.onmessage = () => this.next?.(); }
  /** Lets a test process end; a Worker is simply terminated. */
  end(): void { this.turn.port1.close(); }
  private async loop(): Promise<void> {
    if (this.running) return; this.running = true;
    while (this.waiting.length) {
      const now = Date.now(), list = this.waiting, items = list.map(w => new this.api.PollFd(w.socket, w.events)); try { this.api.SocketsManager.poll(items, IDLE_MS); } catch { /* the closed socket reports itself on its next call */ }
      const ready = list.filter((w, i) => items[i]!.revents || now > w.until); this.waiting = list.filter(w => !ready.includes(w));
      for (const w of ready) w.done(!!items[list.indexOf(w)]!.revents);
      await new Promise<void>(resolve => { this.next = resolve; this.turn.port2.postMessage(0); });
    }
    this.running = false;
  }
  private wait(socket: number, kind: 'POLLIN' | 'POLLOUT', timeoutMs: number): Promise<boolean> { return new Promise(done => { this.waiting.push({ socket, events: this.api.PollFlags[kind], until: Date.now() + timeoutMs, done }); void this.loop(); }); }
  private close(socket: number): void { this.waiting = this.waiting.filter(w => { if (w.socket !== socket) return true; w.done(false); return false; }); try { this.api.SocketsManager.close(socket); } catch { /* already closed */ } }
  private address(host: string, port: number): unknown { return new this.api.NetAddress('af_inet', Uint8Array.from(host.split('.').map(Number)), port); }
  /** Sends or receives without blocking; "try again" and a lost connection look the same here, so the wait's answer tells them apart. */
  private async transfer(socket: number, kind: 'POLLIN' | 'POLLOUT', bytes: Uint8Array, timeoutMs: number): Promise<number> {
    for (let ready = false; ;) {
      let moved = -1; try { moved = this.api.SocketsManager[kind === 'POLLIN' ? 'recv' : 'send'](socket, bytes, 0); } catch { /* not ready, or lost */ }
      if (moved > 0) return moved; if (moved === 0 || ready) return 0;
      if (!await this.wait(socket, kind, timeoutMs)) return 0; ready = true;
    }
  }
  async open(host: string, port: number, timeoutMs: number): Promise<number | undefined> {
    const M = this.api.SocketsManager, socket = M.create('af_inet', 'sock_stream', this.api.SockFlags.SOCK_NONBLOCK);
    try { M.connect(socket, this.address(host, port)); } catch { /* in progress */ }
    if (await this.wait(socket, 'POLLOUT', timeoutMs)) try { M.getPeerName(socket); return socket; } catch { /* refused */ }
    this.close(socket); return undefined;
  }
  async connect(host: string, timeoutMs: number, answerMs: number): Promise<SmbTransport> {
    const socket = await this.open(host, 445, timeoutMs); if (socket === undefined) throw new SmbError('network');
    return {
      send: async bytes => { for (let at = 0; at < bytes.length;) { const n = await this.transfer(socket, 'POLLOUT', bytes.subarray(at), answerMs); if (!n) throw new SmbError('network'); at += n; } },
      receive: async length => { const out = new Uint8Array(length); for (let at = 0; at < length;) { const n = await this.transfer(socket, 'POLLIN', out.subarray(at), answerMs); if (!n) throw new SmbError('network'); at += n; } return out; },
      close: () => this.close(socket),
    };
  }
  /** Loopback only: nothing else on the network can reach it. */
  listen(port: number, accepted: (socket: RelaySocket) => void): () => void {
    const M = this.api.SocketsManager, server = M.create('af_inet', 'sock_stream', this.api.SockFlags.SOCK_NONBLOCK); let open = true;
    try { M.setSockOpt(server, 'sol_socket', 'so_reuseaddr', 1); M.bind(server, this.address('127.0.0.1', port)); M.listen(server, 8); } catch { this.close(server); throw new SmbError('network'); }
    void (async () => {
      while (open) {
        await this.wait(server, 'POLLIN', 60000); if (!open) return;
        let client: number; try { client = M.accept4(server, this.api.SockFlags.SOCK_NONBLOCK); } catch { continue; }
        if (client < 0) continue; const buffer = new Uint8Array(4096);
        accepted({ receive: async () => buffer.slice(0, await this.transfer(client, 'POLLIN', buffer, 10000)), send: async bytes => { for (let at = 0; at < bytes.length;) { const n = await this.transfer(client, 'POLLOUT', bytes.subarray(at), 600000); if (!n) throw new SmbError('network'); at += n; } }, close: () => this.close(client) });
      }
    })();
    return () => { open = false; this.close(server); };
  }
}
export function shareSockets(): ShareSockets | undefined { const api = (globalThis as unknown as { tizentvwasm?: SocketsApi }).tizentvwasm; return api?.SocketsManager ? new ShareSockets(api) : undefined; }
