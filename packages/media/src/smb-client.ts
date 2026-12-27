import { hmac, md4, md5, sha256 } from './smb-crypto.ts';
/** ADR-123: a read-only SMB 2.0.2/2.1 client. It has no request that writes, renames or deletes. */
export type SmbIssue = 'signin' | 'denied' | 'missing' | 'network' | 'unsupported';
export class SmbError extends Error { constructor(readonly code: SmbIssue, readonly status = 0) { super(`${code} ${status.toString(16)}`); } }
export interface SmbTransport { send(bytes: Uint8Array): Promise<void>; receive(length: number): Promise<Uint8Array>; close(): void }
export interface SmbLogin { user: string; password: string }
export interface SmbEntry { name: string; folder: boolean; size: number }
export interface SmbFile { id: Uint8Array; tree: number; size: number }
const COMMAND = { negotiate: 0, session: 1, tree: 3, untree: 4, create: 5, close: 6, read: 8, ioctl: 11, list: 14 } as const;
const MORE = 0xc0000016, PENDING = 0x103, OVERFLOW = 0x80000005, NO_MORE = 0x80000006, END = 0xc0000011, MAX_MESSAGE = 1 << 21, MAX_ENTRIES = 5000;
const utf16 = (s: string): Uint8Array => { const out = new Uint8Array(s.length * 2), v = new DataView(out.buffer); for (let i = 0; i < s.length; i++) v.setUint16(i * 2, s.charCodeAt(i), true); return out; };
const text = (b: Uint8Array): string => { let s = ''; for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode(b[i]! | b[i + 1]! << 8); return s; };
const join = (...parts: (Uint8Array | number[])[]): Uint8Array => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
/** The fixed part of a request: [offset, byte length, value]. */
function fixed(size: number, fields: [number, 1 | 2 | 4 | 8, number][]): Uint8Array {
  const out = new Uint8Array(size), v = view(out);
  for (const [at, length, value] of fields) if (length === 8) v.setBigUint64(at, BigInt(value), true); else if (length === 4) v.setUint32(at, value, true); else if (length === 2) v.setUint16(at, value, true); else out[at] = value;
  return out;
}
/** A range the server names, refused when it lies outside its message. */
function part(message: Uint8Array, offset: number, length: number): Uint8Array { if (offset + length > message.length) throw new SmbError('unsupported'); return message.subarray(offset, offset + length); }
const der = (tag: number, ...body: (Uint8Array | number[])[]): Uint8Array => { const b = join(...body); return join([tag], b.length < 128 ? [b.length] : b.length < 256 ? [0x81, b.length] : [0x82, b.length >> 8, b.length & 255], b); };
const NTLM_OID = [0x06, 0x0a, 0x2b, 0x06, 0x01, 0x04, 0x01, 0x82, 0x37, 0x02, 0x02, 0x0a], SPNEGO_OID = [0x06, 0x06, 0x2b, 0x06, 0x01, 0x05, 0x05, 0x02], SIGNATURE = [0x4e, 0x54, 0x4c, 0x4d, 0x53, 0x53, 0x50, 0];
const FLAGS = 0xa0888215 | 0; // Unicode, target, sign, NTLM, always sign, extended security, target info, 128 and 56 bit
const hello = () => der(0x60, SPNEGO_OID, der(0xa0, der(0x30, der(0xa0, der(0x30, NTLM_OID)), der(0xa2, der(0x04, SIGNATURE, fixed(24, [[0, 4, 1], [4, 4, FLAGS >>> 0]]))))));
/** The server's challenge with the clock and computer name it sends along (MS-NLMP 2.2.1.2). */
function targetInfo(token: Uint8Array): { challenge: Uint8Array; info: Uint8Array; time: Uint8Array | undefined; name: string } {
  const start = token.findIndex((_, i) => SIGNATURE.every((x, k) => token[i + k] === x)); if (start < 0) throw new SmbError('unsupported');
  const message = token.subarray(start), v = view(message); if (message.length < 48 || v.getUint32(8, true) !== 2) throw new SmbError('unsupported');
  const info = part(message, v.getUint32(44, true), v.getUint16(40, true)); let time: Uint8Array | undefined, name = '';
  for (let at = 0; at + 4 <= info.length;) { const id = info[at]! | info[at + 1]! << 8, length = info[at + 2]! | info[at + 3]! << 8, value = info.slice(at + 4, at + 4 + length); if (!id) break; if (id === 7 && length === 8) time = value; if (id === 1) name = text(value).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 40); at += 4 + length; }
  return { challenge: message.slice(24, 32), info, time, name };
}
/** NTLMv2 answer to the server's challenge (MS-NLMP 3.3.2) and the session key for signing. */
export function ntlmAnswer(token: Uint8Array, login: SmbLogin, random: Uint8Array, now: number): { message: Uint8Array; key: Uint8Array } {
  const { challenge: server, info, time: clock } = targetInfo(token), time = clock ?? fixed(8, []); if (!clock) view(time).setBigUint64(0, (BigInt(now) + 11644473600000n) * 10000n, true);
  const slash = login.user.indexOf('\\'), domain = slash > 0 ? login.user.slice(0, slash) : '', user = login.user.slice(slash + 1);
  const owner = hmac(md5, md4(utf16(login.password)), utf16(user.toUpperCase() + domain)), body = join([1, 1, 0, 0, 0, 0, 0, 0], time, random, [0, 0, 0, 0], info, [0, 0, 0, 0]);
  const proof = hmac(md5, owner, join(server, body)), parts = [new Uint8Array(24), join(proof, body), utf16(domain), utf16(user), utf16('TV'), new Uint8Array(0)];
  const head = fixed(64, [[8, 4, 3], [60, 4, FLAGS >>> 0]]); head.set(SIGNATURE); let at = 64;
  parts.forEach((p, i) => { const h = view(head); h.setUint16(12 + i * 8, p.length, true); h.setUint16(14 + i * 8, p.length, true); h.setUint32(16 + i * 8, at, true); at += p.length; });
  return { message: join(head, ...parts), key: hmac(md5, owner, proof) };
}
/** Share names from a NetrShareEnum level 1 answer: disk shares only, without the hidden `$` ones. */
export function shareNames(stub: Uint8Array): string[] {
  const v = view(stub), count = v.getUint32(12, true); if (count > 1000) throw new SmbError('unsupported');
  const kinds = Array.from({ length: count }, (_, i) => v.getUint32(24 + i * 12 + 4, true)); let at = 24 + count * 12; const out: string[] = [];
  const next = () => { const length = v.getUint32(at + 8, true) * 2, value = text(part(stub, at + 12, length)).replace(/\0+$/, ''); at = at + 12 + length + 3 & ~3; return value; };
  for (const kind of kinds) { const name = next(); next(); if ((kind & 0xfffffff) === 0 && !name.endsWith('$')) out.push(name); }
  return out;
}
interface Answer { status: number; message: Uint8Array; body: Uint8Array; tree: number }
interface Asked { charge: number; allowed: number[]; resolve(answer: Answer): void; reject(error: unknown): void }
export class SmbClient {
  private message = 0; private session = new Uint8Array(8); private key: Uint8Array | undefined; private largest = 65536; private credits = 1; private busy = 0; private large = false; private lost = false; private queue: Promise<unknown> = Promise.resolve(); private readonly waiting = new Map<number, Asked>(); private answered: (() => void) | undefined;
  private constructor(private readonly transport: SmbTransport, private readonly host: string) {}
  /** The computer's own name, or nothing. */
  server = '';
  /** Only asks who is there, without signing in. */
  static async greet(transport: SmbTransport, host: string, random: (length: number) => Uint8Array): Promise<string> { const client = new SmbClient(transport, host); await client.begin(random); return client.server; }
  static async connect(transport: SmbTransport, host: string, login: SmbLogin | undefined, random: (length: number) => Uint8Array): Promise<SmbClient> {
    const client = new SmbClient(transport, host), challenge = await client.begin(random), answer = ntlmAnswer(challenge, login ?? { user: 'guest', password: '' }, random(8), Date.now());
    const last = await client.setup(der(0xa1, der(0x30, der(0xa2, der(0x04, answer.message))))); if (last.status) throw new SmbError('signin', last.status);
    // Guests never sign: some servers (Samba 4 on a NAS) give a guest session without saying so and refuse a signature.
    // A named account that the server turned into a guest has a wrong name or password.
    if (login) { if (view(last.body).getUint16(2, true) & 3) throw new SmbError('signin'); client.key = answer.key; }
    return client;
  }
  private setup(token: Uint8Array) { return this.request(COMMAND.session, join(fixed(24, [[0, 2, 25], [3, 1, 1], [12, 2, 88], [14, 2, token.length]]), token), 0, [MORE]); }
  private async begin(random: (length: number) => Uint8Array): Promise<Uint8Array> {
    const { body } = await this.request(COMMAND.negotiate, join(fixed(36, [[0, 2, 36], [2, 2, 2], [4, 2, 1]]).map((x, i) => i >= 12 && i < 28 ? random(1)[0]! : x), [0x02, 0x02, 0x10, 0x02]));
    const n = view(body), dialect = n.getUint16(4, true); if (dialect !== 0x202 && dialect !== 0x210) throw new SmbError('unsupported');
    this.large = dialect === 0x210 && (n.getUint32(24, true) & 4) !== 0; this.largest = this.large ? Math.min(n.getUint32(32, true), 1 << 18) : 65536;
    const first = await this.setup(hello()), b = view(first.body); this.session = first.message.slice(40, 48);
    if (first.status !== MORE) throw new SmbError('unsupported');
    const token = part(first.message, b.getUint16(4, true), b.getUint16(6, true)); this.server = targetInfo(token).name; return token;
  }
  close(): void { this.transport.close(); }
  /** Sends in order without waiting for earlier answers (a round trip over Wi-Fi costs more than a piece of film); answers are matched by message number. */
  private request(command: number, body: Uint8Array, tree = 0, allowed: number[] = [], length = 0): Promise<Answer> {
    const charge = Math.max(1, Math.ceil(length / 65536));
    const sent = this.queue.then(async () => {
      // The server allows only so many blocks at once; with nothing on the way no further allowance can come.
      while (!this.lost && this.waiting.size && this.credits < charge) await new Promise<void>(resolve => { this.answered = resolve; });
      if (this.lost) throw new SmbError('network');
      const head = fixed(64, [[4, 2, 64], [6, 2, this.large ? charge : 0], [12, 2, command], [14, 2, 64], [16, 4, this.key ? 8 : 0], [24, 8, this.message], [36, 4, tree]]);
      head.set([0xfe, 0x53, 0x4d, 0x42]); head.set(this.session, 40); const id = this.message; this.message += this.large ? charge : 1;
      const packet = join(head, body); if (this.key) packet.set(hmac(sha256, this.key, packet).subarray(0, 16), 48);
      const answer = new Promise<Answer>((resolve, reject) => { this.waiting.set(id, { charge, allowed, resolve, reject }); }); answer.catch(() => {}); this.credits -= charge; this.busy += charge;
      if (this.waiting.size === 1) void this.receive();
      try { await this.transport.send(join([0, packet.length >> 16, packet.length >> 8 & 255, packet.length & 255], packet)); } catch (error) { this.fail(error); }
      return { answer };
    });
    this.queue = sent.catch(() => {}); return sent.then(x => x.answer);
  }
  /** After a lost or unreadable connection nothing on it can be trusted; the caller signs in again. */
  private fail(error: unknown): void { this.lost = true; const all = [...this.waiting.values()]; this.waiting.clear(); this.answered?.(); for (const w of all) w.reject(error); }
  private async receive(): Promise<void> {
    try {
      while (this.waiting.size) {
        const size = await this.transport.receive(4), total = size[1]! << 16 | size[2]! << 8 | size[3]!; if (size[0] || total < 68 || total > MAX_MESSAGE) throw new SmbError('unsupported');
        // shortcut: answers are not checked against the session key (cost per video byte), add when a share holds more than films
        const message = await this.transport.receive(total), v = view(message); if (message[0] !== 0xfe || message[1] !== 0x53) throw new SmbError('unsupported');
        this.credits += v.getUint16(14, true); const status = v.getUint32(8, true), id = Number(v.getBigUint64(24, true)), asked = this.waiting.get(id);
        if (asked && status !== PENDING) {
          this.waiting.delete(id); this.busy -= asked.charge;
          if (status && !asked.allowed.includes(status)) asked.reject(new SmbError([0xc000006d, 0xc000006e, 0xc0000064, 0xc000006a, 0xc0000072, 0xc0000234, 0xc0000071].includes(status) ? 'signin' : status === 0xc0000022 ? 'denied' : [0xc0000034, 0xc000003a, 0xc00000cc, 0xc000000f, 0xc0000203].includes(status) ? 'missing' : 'network', status));
          else asked.resolve({ status, message, body: message.subarray(64), tree: v.getUint32(36, true) });
        }
        this.answered?.();
      }
    } catch (error) { this.fail(error); }
  }
  private async tree(share: string): Promise<number> {
    const path = utf16(`\\\\${this.host}\\${share}`);
    return (await this.request(COMMAND.tree, join(fixed(8, [[0, 2, 9], [4, 2, 72], [6, 2, path.length]]), path))).tree;
  }
  private async create(tree: number, path: string, access: number, options: number): Promise<SmbFile> {
    const name = utf16(path), { body } = await this.request(COMMAND.create, join(fixed(56, [[0, 2, 57], [4, 4, 2], [24, 4, access], [32, 4, 7], [36, 4, 1], [40, 4, options], [44, 2, 120], [46, 2, name.length]]), name.length ? name : [0]), tree);
    return { id: body.slice(64, 80), tree, size: Number(view(body).getBigUint64(48, true)) };
  }
  async release(file: SmbFile, tree = true): Promise<void> {
    await this.request(COMMAND.close, join(fixed(8, [[0, 2, 24]]), file.id), file.tree).catch(() => {});
    if (tree) await this.request(COMMAND.untree, fixed(4, [[0, 2, 4]]), file.tree).catch(() => {});
  }
  /** A cheap question that shows whether the connection still lives. */
  async shareExists(share: string): Promise<void> { await this.request(COMMAND.untree, fixed(4, [[0, 2, 4]]), await this.tree(share)); }
  async open(share: string, path: string): Promise<SmbFile> { return this.create(await this.tree(share), path, 0x120089, 0x40); }
  /** The most bytes one read brings. */
  get readSize(): number { return Math.min(this.largest, this.large ? Math.max(1, this.credits + this.busy) * 65536 : 65536); }
  async read(file: SmbFile, offset: number, length: number): Promise<Uint8Array> {
    const size = Math.min(length, this.readSize);
    const { status, message, body } = await this.request(COMMAND.read, join(fixed(48, [[0, 2, 49], [2, 1, 0x50], [4, 4, size], [8, 8, offset]]).map((x, i) => i >= 16 && i < 32 ? file.id[i - 16]! : x), [0]), file.tree, [END, OVERFLOW], size);
    return status === END ? new Uint8Array(0) : part(message, body[2]!, view(body).getUint32(4, true));
  }
  async list(share: string, path: string): Promise<SmbEntry[]> {
    const folder = await this.create(await this.tree(share), path, 0x120089, 0x21), out: SmbEntry[] = [];
    try {
      while (out.length < MAX_ENTRIES) {
        const { status, message, body } = await this.request(COMMAND.list, join(fixed(32, [[0, 2, 33], [2, 1, 1], [24, 2, 96], [26, 2, 2], [28, 4, 65536]]).map((x, i) => i >= 8 && i < 24 ? folder.id[i - 8]! : x), utf16('*')), folder.tree, [NO_MORE], 65536);
        if (status === NO_MORE) break;
        const data = part(message, view(body).getUint16(2, true), view(body).getUint32(4, true)), v = view(data);
        for (let at = 0; at + 64 <= data.length;) {
          const attributes = v.getUint32(at + 56, true), name = text(part(data, at + 64, v.getUint32(at + 60, true)));
          if (!name.startsWith('.') && !(attributes & 6)) out.push({ name, folder: (attributes & 16) !== 0, size: Number(v.getBigUint64(at + 40, true)) });
          const next = v.getUint32(at, true); if (!next) break; at += next;
        }
      }
    } finally { await this.release(folder); }
    return out;
  }
  async shares(): Promise<string[]> {
    const pipe = await this.create(await this.tree('IPC$'), 'srvsvc', 0x12019f, 0x40);
    try {
      const call = async (type: number, stub: Uint8Array) => {
        const input = join(fixed(16, [[0, 1, 5], [2, 1, type], [3, 1, 3], [4, 4, 16], [8, 2, 16 + stub.length], [12, 4, 1]]), stub);
        const { message, body } = await this.request(COMMAND.ioctl, join(fixed(56, [[0, 2, 57], [4, 4, 0x11c017], [24, 4, 120], [28, 4, input.length], [36, 4, 120], [44, 4, 65536], [48, 4, 1]]).map((x, i) => i >= 8 && i < 24 ? pipe.id[i - 8]! : x), input), pipe.tree, [OVERFLOW], 65536);
        let all: Uint8Array = part(message, view(body).getUint32(32, true), view(body).getUint32(36, true)), stubs: Uint8Array = new Uint8Array(0);
        for (let at = 0; ;) {
          while (all.length < at + 24 || all.length < at + view(all).getUint16(at + 8, true)) { const more = await this.read(pipe, 0, 65536); if (!more.length || all.length > 1 << 20) throw new SmbError('unsupported'); all = join(all, more); }
          const size = view(all).getUint16(at + 8, true); if (size < 24 || all[at + 2] === 3 || all[at + 2] === 13) throw new SmbError('unsupported');
          stubs = join(stubs, all.subarray(at + 24, at + size)); if (all[at + 3]! & 2) return stubs; at += size;
        }
      };
      await call(11, join([0xb8, 0x10, 0xb8, 0x10, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0], [0xc8, 0x4f, 0x32, 0x4b, 0x70, 0x16, 0xd3, 0x01, 0x12, 0x78, 0x5a, 0x47, 0xbf, 0x6e, 0xe1, 0x88, 3, 0, 0, 0], [0x04, 0x5d, 0x88, 0x8a, 0xeb, 0x1c, 0xc9, 0x11, 0x9f, 0xe8, 0x08, 0x00, 0x2b, 0x10, 0x48, 0x60, 2, 0, 0, 0]));
      const name = utf16(`\\\\${this.host}\0`), chars = name.length / 2, stub = join(fixed(16, [[0, 4, 0x20000], [4, 4, chars], [12, 4, chars]]), name, new Uint8Array(-name.length & 3), fixed(32, [[0, 4, 1], [4, 4, 1], [8, 4, 0x20004], [20, 4, 0xffffffff], [24, 4, 0x20008]]));
      return shareNames(await call(0, join(fixed(8, [[0, 4, stub.length], [6, 2, 15]]), stub)));
    } finally { await this.release(pipe); }
  }
}
