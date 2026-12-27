import net from 'node:net';
import { createHash, createHmac } from 'node:crypto';
import { md4 } from '../../packages/media/src/smb-crypto.ts';
/** A small SMB 2.1 server for tests, written from MS-SMB2 and MS-NLMP with Node's own hashes: it checks the password and
 * every signature, and drops the connection on any request that could change a file. */
export interface Tree { [name: string]: Tree | Buffer }
export interface FakeOptions { user?: string; password?: string; denied?: string[]; silentGuest?: boolean; maxDialect?: number; credits?: number; largest?: number; shuffle?: boolean }
const u16 = (s: string) => Buffer.from(s, 'utf16le'), hmacMd5 = (key: Uint8Array, ...data: Uint8Array[]) => { const h = createHmac('md5', key); for (const d of data) h.update(d); return h.digest(); };
const STATUS = { ok: 0, more: 0xc0000016, logon: 0xc000006d, denied: 0xc0000022, noShare: 0xc00000cc, noFile: 0xc0000034, noMore: 0x80000006, end: 0xc0000011, overflow: 0x80000005 };
export function smbServer(shares: Record<string, Tree>, options: FakeOptions = {}) {
  const log: string[] = [], sockets = new Set<net.Socket>(), held: (() => void)[] = []; let together = 0; const control = { log, together: () => together, dropAll: () => { for (const s of sockets) s.destroy(); } };
  const server = net.createServer(socket => {
    sockets.add(socket); socket.on('close', () => sockets.delete(socket)); socket.on('error', () => {});
    let buffer = Buffer.alloc(0), key: Buffer | undefined, guest = false, signedIn = false, last = 0, allowance = 1; const challenge = Buffer.from('0123456789abcdef', 'hex');
    const trees = new Map<number, string>(), files = new Map<number, { node: Tree | Buffer; listed: boolean; pipe?: Buffer }>();
    const bad = (why: string) => { log.push('BAD ' + why); socket.destroy(); };
    socket.on('data', part => {
      buffer = Buffer.concat([buffer, part]);
      while (buffer.length >= 4) { const size = buffer.readUInt32BE(0); if (buffer.length < 4 + size) return; const message = Buffer.from(buffer.subarray(4, 4 + size)); buffer = buffer.subarray(4 + size); handle(message); }
    });
    function answer(request: Buffer, status: number, body: Buffer, tree = request.readUInt32LE(36)): void {
      const head = Buffer.alloc(64); head.write('fe534d42', 0, 'hex'); head.writeUInt16LE(64, 4); head.writeUInt32LE(status, 8); head.writeUInt16LE(request.readUInt16LE(12), 12); head.writeUInt16LE(options.credits ?? 32, 14); allowance += options.credits ?? 32; head.writeUInt32LE(1, 16); request.copy(head, 24, 24, 32); head.writeUInt32LE(tree, 36); head.writeBigUInt64LE(77n, 40);
      const all = Buffer.concat([head, body]), size = Buffer.alloc(4); size.writeUInt32BE(all.length); socket.write(Buffer.concat([size, all]));
    }
    const fail = (request: Buffer, status: number) => answer(request, status, Buffer.from([9, 0, 0, 0, 0, 0, 0, 0, 0]));
    function handle(m: Buffer): void {
      const command = m.readUInt16LE(12), b = m.subarray(64); if (m.readUInt32BE(0) !== 0xfe534d42) return bad('protocol');
      if (Number(m.readBigUInt64LE(24)) !== last) return bad(`message id ${m.readBigUInt64LE(24)} expected ${last}`); last += Math.max(1, m.readUInt16LE(6)); allowance -= Math.max(1, m.readUInt16LE(6)); if (allowance < 0) return bad('more than allowed');
      if (signedIn) {
        const signature = Buffer.from(m.subarray(48, 64)), signed = (m.readUInt32LE(16) & 8) !== 0; m.fill(0, 48, 64);
        if (guest ? signed : !signed || !createHmac('sha256', key!).update(m).digest().subarray(0, 16).equals(signature)) { log.push('refused signature'); return fail(m, STATUS.denied); }
      } else if (command > 1) return bad('not signed in');
      if (command === 0) { const body = Buffer.alloc(64); body.writeUInt16LE(65, 0); body.writeUInt16LE(1, 2); body.writeUInt16LE(options.maxDialect ?? 0x210, 4); body.writeUInt32LE(4, 24); for (const at of [28, 32, 36]) body.writeUInt32LE(options.largest ?? 1 << 20, at); return answer(m, 0, body); }
      if (command === 1) {
        const token = m.subarray(b.readUInt16LE(12), b.readUInt16LE(12) + b.readUInt16LE(14)), at = token.indexOf('NTLMSSP\0'), n = token.subarray(at), reply = (status: number, flags: number, data: Buffer) => { const body = Buffer.alloc(8); body.writeUInt16LE(9, 0); body.writeUInt16LE(flags, 2); body.writeUInt16LE(72, 4); body.writeUInt16LE(data.length, 6); answer(m, status, Buffer.concat([body, data])); };
        if (n.readUInt32LE(8) === 1) {
          const name = u16('SAMPLE-PC'), pair = (id: number, value: Buffer) => { const h = Buffer.alloc(4); h.writeUInt16LE(id, 0); h.writeUInt16LE(value.length, 2); return Buffer.concat([h, value]); }, info = Buffer.concat([pair(2, u16('WORKGROUP')), pair(1, name), pair(7, Buffer.from('00a0b1c2d3e4d901', 'hex')), pair(0, Buffer.alloc(0))]), head = Buffer.alloc(56);
          head.write('NTLMSSP\0'); head.writeUInt32LE(2, 8); head.writeUInt32LE(0xa2888215, 20); challenge.copy(head, 24); head.writeUInt16LE(info.length, 40); head.writeUInt16LE(info.length, 42); head.writeUInt32LE(56, 44); return reply(STATUS.more, 0, Buffer.concat([Buffer.from([0xa1, 0x81, 0x80]), head, info]));
        }
        const field = (o: number) => n.subarray(n.readUInt32LE(o + 4), n.readUInt32LE(o + 4) + n.readUInt16LE(o)), nt = field(20), domain = field(28).toString('utf16le'), user = field(36).toString('utf16le'); log.push('user ' + user);
        if (user === 'guest' && options.user === undefined || options.silentGuest && user === 'guest') { guest = signedIn = true; return reply(0, options.silentGuest ? 0 : 1, Buffer.alloc(0)); }
        const owner = hmacMd5(md4(u16(options.password ?? '')), u16(user.toUpperCase() + domain)), proof = hmacMd5(owner, challenge, nt.subarray(16));
        if (user !== options.user || !proof.equals(nt.subarray(0, 16))) return fail(m, STATUS.logon);
        key = hmacMd5(owner, proof); signedIn = true; return reply(0, 0, Buffer.alloc(0));
      }
      if (command === 3) { const share = m.subarray(b.readUInt16LE(4), b.readUInt16LE(4) + b.readUInt16LE(6)).toString('utf16le').split('\\').pop()!; if (share !== 'IPC$' && !(share in shares)) return fail(m, STATUS.noShare); if (options.denied?.includes(share)) return fail(m, STATUS.denied); const id = trees.size + 1; trees.set(id, share); const body = Buffer.alloc(16); body.writeUInt16LE(16, 0); return answer(m, 0, body, id); }
      if (command === 4) return answer(m, 0, Buffer.from([4, 0, 0, 0]));
      if (command === 5) {
        const share = trees.get(m.readUInt32LE(36))!, path = m.subarray(b.readUInt16LE(44), b.readUInt16LE(44) + b.readUInt16LE(46)).toString('utf16le'); if (b.readUInt32LE(36) !== 1 || share !== 'IPC$' && b.readUInt32LE(24) & 0x000d0156) return bad('write access');
        let node: Tree | Buffer | undefined = share === 'IPC$' ? Buffer.alloc(0) : shares[share]; if (share !== 'IPC$') for (const name of path ? path.split('\\') : []) node = node && !Buffer.isBuffer(node) ? node[name] : undefined;
        if (!node) return fail(m, STATUS.noFile); const id = files.size + 1; files.set(id, { node, listed: false }); log.push(`open ${share}/${path}`);
        const body = Buffer.alloc(88); body.writeUInt16LE(89, 0); body.writeBigUInt64LE(BigInt(Buffer.isBuffer(node) ? node.length : 0), 48); body.writeUInt32LE(id, 64); return answer(m, 0, body);
      }
      if (command === 6) { files.delete(b.readUInt32LE(8)); const body = Buffer.alloc(60); body.writeUInt16LE(60, 0); log.push('close'); return answer(m, 0, body); }
      if (command === 8) {
        const file = files.get(b.readUInt32LE(16))!, length = b.readUInt32LE(4), offset = Number(b.readBigUInt64LE(8)); if (length > Math.max(1, m.readUInt16LE(6)) * 65536) return bad('credit charge');
        const data = file.pipe ? file.pipe.subarray(0, length) : (file.node as Buffer).subarray(offset, offset + length); if (file.pipe) file.pipe = file.pipe.subarray(length); if (!data.length) return fail(m, STATUS.end);
        const body = Buffer.alloc(16); body.writeUInt16LE(17, 0); body[2] = 80; body.writeUInt32LE(data.length, 4); const send = () => answer(m, 0, Buffer.concat([body, data])); if (!options.shuffle || file.pipe) return send(); held.push(send); together = Math.max(together, held.length); setTimeout(() => held.pop()?.(), 25); return; // newest first; long enough for all eight to arrive on a busy computer
      }
      if (command === 14) {
        const file = files.get(b.readUInt32LE(8))!; if (file.listed) return fail(m, STATUS.noMore); file.listed = true; const rows = [['.', {}] as const, ['..', {}] as const, ...Object.entries(file.node)].map(([name, node]) => { const title = u16(name), row = Buffer.alloc(64 + title.length + (8 - title.length % 8) % 8); row.writeBigUInt64LE(BigInt(Buffer.isBuffer(node) ? node.length : 0), 40); row.writeUInt32LE(name === 'System Volume Information' ? 22 : Buffer.isBuffer(node) ? 32 : 16, 56); row.writeUInt32LE(title.length, 60); title.copy(row, 64); return row; });
        rows.forEach((row, i) => row.writeUInt32LE(i + 1 < rows.length ? row.length : 0, 0)); const data = Buffer.concat(rows), body = Buffer.alloc(8); body.writeUInt16LE(9, 0); body.writeUInt16LE(72, 2); body.writeUInt32LE(data.length, 4); return answer(m, 0, Buffer.concat([body, data]));
      }
      if (command === 11) {
        const file = files.get(b.readUInt32LE(8))!, input = m.subarray(b.readUInt32LE(24), b.readUInt32LE(24) + b.readUInt32LE(28)), pdu = (type: number, flags: number, stub: Buffer) => { const h = Buffer.alloc(24); h[0] = 5; h[2] = type; h[3] = flags; h[4] = 16; h.writeUInt16LE(24 + stub.length, 8); return Buffer.concat([h, stub]); };
        let out: Buffer;
        if (input[2] === 11) out = pdu(12, 3, Buffer.alloc(40)); else {
          const names = [...Object.keys(shares).map(n => [n, 0] as const), ['IPC$', 0x80000003] as const, ['Printer', 1] as const], n = names.length, head = Buffer.alloc(24 + n * 12), string = (s: string) => { const t = u16(s + '\0'), h = Buffer.alloc(12); h.writeUInt32LE(s.length + 1, 0); h.writeUInt32LE(s.length + 1, 8); return Buffer.concat([h, t, Buffer.alloc(-t.length & 3)]); };
          for (const at of [0, 4]) head.writeUInt32LE(1, at); head.writeUInt32LE(n, 12); head.writeUInt32LE(n, 20); names.forEach(([, kind], i) => head.writeUInt32LE(kind, 24 + i * 12 + 4)); const stub = Buffer.concat([head, ...names.flatMap(([name]) => [string(name), string('')]), Buffer.alloc(12)]);
          // Two fragments, and the tail only through a later read, as Windows does for long lists.
          const whole = Buffer.concat([pdu(2, 1, stub.subarray(0, 40)), pdu(2, 2, stub.subarray(40))]); out = whole.subarray(0, 70); file.pipe = whole.subarray(70);
        }
        const body = Buffer.alloc(48); body.writeUInt16LE(49, 0); body.writeUInt32LE(112, 32); body.writeUInt32LE(out.length, 36); return answer(m, file.pipe ? STATUS.overflow : 0, Buffer.concat([body, out]));
      }
      return bad(`command ${command}`);
    }
  });
  return Object.assign(server, control);
}
export const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
