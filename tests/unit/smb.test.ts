import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { build } from 'esbuild';
import { hmac, md4, md5, sha256 } from '../../packages/media/src/smb-crypto.ts';
import { ntlmAnswer, SmbClient, SmbError, type SmbLogin, type SmbTransport } from '../../packages/media/src/smb-client.ts';
import { byteRange, relay } from '../../packages/media/src/share-relay.ts';
import { parseNasServer, parseNasVideo, parseShareEntries, sharePath, shareServer, shareUrl } from '../../packages/contracts/src/nas.ts';
import { NasShare, ShareLogins, type ShareAnswer } from '../../apps/tv/src/platform/nas-share.ts';
import { ShareSockets } from '../../apps/tv/src/platform/share-sockets.ts';
import { smbServer, type FakeOptions, type Tree } from './smb-server.ts';
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex'), random = (n: number) => new Uint8Array(randomBytes(n));
async function transport(port: number): Promise<SmbTransport> {
  const socket = net.connect(port, '127.0.0.1'); await new Promise((ok, no) => { socket.once('connect', ok); socket.once('error', no); });
  let data = Buffer.alloc(0), wake = () => {}, dead = false; socket.on('data', d => { data = Buffer.concat([data, d]); wake(); }); socket.on('close', () => { dead = true; wake(); }); socket.on('error', () => {});
  return { send: async b => { socket.write(b); }, receive: async n => { while (data.length < n) { if (dead) throw new SmbError('network'); await new Promise<void>(r => { wake = r; }); } const out = new Uint8Array(data.subarray(0, n)); data = data.subarray(n); return out; }, close: () => socket.destroy() };
}
const FILM = randomBytes(700000), SHARES: Record<string, Tree> = { SampleDisk: { 电影: { '第1集.mkv': FILM, 'note.txt': Buffer.from('x') }, 'System Volume Information': {}, '.hidden': {} }, Public: {} };
async function served(options: FakeOptions, use: (connect: (login?: SmbLogin) => Promise<SmbClient>, server: ReturnType<typeof smbServer>) => Promise<void>): Promise<void> {
  const server = smbServer(SHARES, options); await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok));
  try { await use(async login => SmbClient.connect(await transport((server.address() as net.AddressInfo).port), '192.168.1.20', login, random), server); assert.ok(!server.log.some(l => l.startsWith('BAD')), server.log.join()); } finally { server.dropAll(); server.close(); }
}
test('ADR-123 hashes agree with the platform and with the published NTLMv2 example', () => {
  for (let n = 0; n < 150; n++) { const b = randomBytes(n); assert.equal(hex(md5(b)), createHash('md5').update(b).digest('hex')); assert.equal(hex(sha256(b)), createHash('sha256').update(b).digest('hex')); assert.equal(hex(hmac(sha256, b, b)), createHmac('sha256', b).update(b).digest('hex')); }
  assert.equal(hex(md4(new TextEncoder().encode('abc'))), 'a448017aaf21d8525fc10ae87aa6729d'); // RFC 1320
  // MS-NLMP 4.2.4: User/Password/Domain, both challenges fixed, time 0.
  const info = Buffer.concat([Buffer.from([2, 0, 12, 0]), Buffer.from('Domain', 'utf16le'), Buffer.from([1, 0, 12, 0]), Buffer.from('Server', 'utf16le'), Buffer.from([7, 0, 8, 0]), Buffer.alloc(8), Buffer.alloc(4)]);
  const token = Buffer.alloc(48 + info.length); token.write('NTLMSSP\0'); token.writeUInt32LE(2, 8); token.write('0123456789abcdef', 24, 'hex'); token.writeUInt16LE(info.length, 40); token.writeUInt32LE(48, 44); info.copy(token, 48);
  const { message, key } = ntlmAnswer(token, { user: 'Domain\\User', password: 'Password' }, new Uint8Array(8).fill(0xaa), 0), m = Buffer.from(message), nt = m.subarray(m.readUInt32LE(24), m.readUInt32LE(24) + m.readUInt16LE(20));
  const owner = Buffer.from('0c868a403bfd7a93a3001ef22ef02e3f', 'hex'), proof = createHmac('md5', owner).update(Buffer.from('0123456789abcdef', 'hex')).update(nt.subarray(16)).digest();
  assert.equal(hex(nt.subarray(0, 16)), hex(proof)); assert.equal(hex(key), createHmac('md5', owner).update(proof).digest('hex')); // the published NTOWFv2 key for this user
  for (let n = 0; n < token.length; n++) assert.throws(() => ntlmAnswer(token.subarray(0, n), { user: 'a', password: '' }, new Uint8Array(8), 0), SmbError);
});
test('ADR-123 a named account signs in, lists shares and folders and reads any part of a file; nothing asks to write', async () => {
  await served({ user: 'viewer', password: '密码 1!', denied: ['Public'] }, async (connect, server) => {
    const client = await connect({ user: 'viewer', password: '密码 1!' }); assert.equal(client.server, 'SAMPLE-PC');
    assert.deepEqual(await client.shares(), ['SampleDisk', 'Public']); // no IPC$ and no printer
    assert.deepEqual(await client.list('SampleDisk', ''), [{ name: '电影', folder: true, size: 0 }]);
    assert.deepEqual((await client.list('SampleDisk', '电影')).map(e => [e.name, e.size]), [['第1集.mkv', 700000], ['note.txt', 1]]);
    const file = await client.open('SampleDisk', '电影\\第1集.mkv'); assert.equal(file.size, 700000);
    const parts: Uint8Array[] = []; for (let at = 0; at < file.size;) { const p = await client.read(file, at, 1 << 20); parts.push(p); at += p.length; } assert.ok(Buffer.concat(parts).equals(FILM));
    assert.equal((await client.read(file, 700000, 10)).length, 0); await client.release(file);
    await assert.rejects(client.list('Public', ''), { code: 'denied' }); await assert.rejects(client.list('Gone', ''), { code: 'missing' }); await assert.rejects(client.open('SampleDisk', 'none.mkv'), { code: 'missing' });
    server.dropAll(); await assert.rejects(client.list('SampleDisk', ''), { code: 'network' });
  });
});
test('ADR-123 a wrong password is refused; guests work with and without the guest mark and never sign', async () => {
  await served({ user: 'viewer', password: 'right' }, async connect => { await assert.rejects(connect({ user: 'viewer', password: 'wrong' }), { code: 'signin' }); await assert.rejects(connect(), { code: 'signin' }); });
  for (const silentGuest of [false, true]) await served({ silentGuest }, async connect => { assert.equal((await (await connect()).list('SampleDisk', '')).length, 1); });
  await served({ user: 'viewer', password: '', maxDialect: 0x202 }, async connect => { const c = await connect({ user: 'viewer', password: '' }), f = await c.open('SampleDisk', '电影\\第1集.mkv'); assert.equal((await c.read(f, 0, 1 << 20)).length, 65536); });
});
test('ADR-123 the loopback relay answers ranges of its one file and refuses every other address', async () => {
  assert.deepEqual(byteRange('bytes=10-19', 100), { from: 10, to: 19, partial: true }); assert.deepEqual(byteRange('bytes=90-', 100), { from: 90, to: 99, partial: true }); assert.deepEqual(byteRange('bytes=-5', 100), { from: 95, to: 99, partial: true });
  for (const bad of ['bytes=100-', 'bytes=5-2', 'bytes=-', 'bytes=0-1,3-4', 'items=0-1']) assert.equal(byteRange(bad, 100), undefined, bad);
  await served({ user: 'v', password: 'p' }, async connect => {
    const client = await connect({ user: 'v', password: 'p' });
    const ask = async (head: string) => { const out: Uint8Array[] = []; let given = false, closed = false; await relay({ receive: async () => given ? new Uint8Array(0) : (given = true, new TextEncoder().encode(head)), send: async b => { out.push(b); }, close: () => { closed = true; } }, t => t === '/key/video.mkv' ? { share: 'SampleDisk', path: '电影\\第1集.mkv' } : undefined, async () => client); assert.ok(closed); const all = Buffer.concat(out), at = all.indexOf('\r\n\r\n'); return { head: all.subarray(0, at).toString(), body: all.subarray(at + 4) }; };
    const all = await ask('GET /key/video.mkv HTTP/1.1\r\nHost: x\r\n\r\n'); assert.match(all.head, /^HTTP\/1\.1 200 OK\r\nContent-Type: video\/x-matroska\r\nContent-Length: 700000/); assert.ok(all.body.equals(FILM));
    const some = await ask('GET /key/video.mkv HTTP/1.1\r\nrange: bytes=300000-600000\r\n\r\n'); assert.match(some.head, /^HTTP\/1\.1 206[\s\S]*Content-Range: bytes 300000-600000\/700000/); assert.ok(some.body.equals(FILM.subarray(300000, 600001)));
    assert.match((await ask('HEAD /key/video.mkv HTTP/1.1\r\n\r\n')).head, /Content-Length: 700000/); assert.match((await ask('GET /key/video.mkv HTTP/1.1\r\nRange: bytes=700000-\r\n\r\n')).head, /^HTTP\/1\.1 416/);
    assert.match((await ask('GET /other HTTP/1.1\r\n\r\n')).head, /^HTTP\/1\.1 404/); assert.match((await ask('PUT /key/video.mkv HTTP/1.1\r\n\r\n')).head, /^HTTP\/1\.1 405/); assert.equal((await ask('x'.repeat(20000))).head, '');
  });
});
test('ADR-123 several reads travel together, answers may come in any order, and the server\'s allowance is kept', async () => {
  const whole = async (client: SmbClient) => { const out: Uint8Array[] = []; let given = false; await relay({ receive: async () => given ? new Uint8Array(0) : (given = true, new TextEncoder().encode('GET /f HTTP/1.1\r\nRange: bytes=5-\r\n\r\n')), send: async b => { out.push(b); }, close: () => {} }, () => ({ share: 'SampleDisk', path: '电影\\第1集.mkv' }), async () => client); const all = Buffer.concat(out); return all.subarray(all.indexOf('\r\n\r\n') + 4); };
  for (const options of [{ shuffle: true, largest: 65536 }, { shuffle: true, credits: 1 }, { shuffle: true, credits: 3 }, { shuffle: true, maxDialect: 0x202 }] as FakeOptions[]) await served({ user: 'v', password: 'p', ...options }, async (connect, server) => {
    const client = await connect({ user: 'v', password: 'p' }); assert.ok((await whole(client)).equals(FILM.subarray(5)), JSON.stringify(options)); if (options.largest) assert.equal(server.together(), 8);
    const file = await client.open('SampleDisk', '电影\\第1集.mkv'), reads = [0, 1, 2].map(n => client.read(file, n * 65536, 65536)); server.dropAll();
    for (const x of await Promise.allSettled(reads)) assert.equal(x.status === 'rejected' && (x.reason as SmbError).code, 'network'); await assert.rejects(client.list('SampleDisk', ''), { code: 'network' });
  });
});
test('ADR-123 share addresses stay on private hosts; rows become folders and videos', () => {
  const server = shareServer('192.168.1.20', ' SAMPLE\u0001PC '); assert.deepEqual(server, { base: 'smb://192.168.1.20', control: 'smb://192.168.1.20', name: 'SAMPLE PC' }); assert.deepEqual(parseNasServer(JSON.parse(JSON.stringify(server))), server);
  for (const bad of ['smb://8.8.8.8/a', 'smb://u:p@192.168.1.20/a', 'smb://192.168.1.20:445/a', 'smb://nas/a', 'http://192.168.1.20/a', 'smb://192.168.1.20/%zz', 'smb://192.168.1.20/a?b']) assert.throws(() => shareUrl(bad), bad);
  const rows = parseShareEntries([{ name: '合集', folder: true }, { name: '100% #1?.mkv', folder: false }, { name: 'a.srt', folder: false }, { name: '@Recycle', folder: true }, { name: 'a/b', folder: true }, null], server.base, 'SampleDisk/电影');
  assert.deepEqual(rows.map(r => [r.kind, r.id, r.title]), [['folder', 'SampleDisk/电影/合集', '合集'], ['video', 'SampleDisk/电影/100% #1?.mkv', '100% #1?']]);
  const video = rows[1]!; assert.ok(video.kind === 'video'); assert.equal(sharePath(video.url), 'SampleDisk/电影/100% #1?.mkv'); assert.deepEqual(parseNasVideo(JSON.parse(JSON.stringify(video)), server.base), video); assert.throws(() => parseNasVideo(video, 'smb://192.168.1.21'));
  assert.deepEqual(parseShareEntries([{ name: 'SampleDisk', folder: true }], server.base, ''), [{ kind: 'folder', id: 'SampleDisk', title: 'SampleDisk' }]);
});
test('ADR-123 the password goes only to protected storage and to the worker, and a restarted app signs in again by itself', async () => {
  const kept = new Map<string, string>(), api = { saveData: (n: string, d: string, _p: null, ok: () => void) => { kept.set(n, d); ok(); }, getData: (a: { name: string }) => { const v = kept.get(a.name); if (v === undefined) throw Object.assign(new Error(), { name: 'NotFoundError' }); return v; }, removeData: (a: { name: string }) => { kept.delete(a.name); } };
  const asked: Record<string, unknown>[] = [], worker = () => { const w = { onmessage: undefined as ((e: { data: ShareAnswer }) => void) | undefined, terminate() {}, postMessage(m: Record<string, unknown> & { id: number }) { asked.push(m); queueMicrotask(() => w.onmessage?.({ data: m.kind === 'list' && m.path === 'Private' ? { id: m.id, issue: 'denied' } : { id: m.id, value: m.kind === 'connect' ? 'SAMPLE-PC' : [] } })); } }; return w as unknown as Worker; };
  const login = { host: '192.168.1.20', user: 'viewer', password: 'secret' }, logins = new ShareLogins(api), signal = new AbortController().signal; assert.equal(await logins.keep(login), true); assert.deepEqual(logins.read('192.168.1.20'), login); assert.equal(logins.read('192.168.1.21'), undefined);
  const share = new NasShare(worker, logins), server = shareServer('192.168.1.20', 'x'); await share.list(server, 'SampleDisk', signal); await share.list(server, 'SampleDisk', signal);
  assert.deepEqual(asked.map(m => m.kind), ['connect', 'list', 'list']); assert.deepEqual(asked[0]!.login, { user: 'viewer', password: 'secret' }); await assert.rejects(share.list(server, 'Private', signal), { code: 'permission' });
  await assert.rejects(share.list(server, 'x', AbortSignal.abort()), { code: 'cancelled' }); await logins.forget(); assert.equal(kept.size, 0);
  // Without protected storage a sign-in lasts until the app closes, so a dropped connection still comes back.
  const none = new ShareLogins(undefined); assert.equal(await none.keep(login), false); assert.deepEqual(none.read(login.host), login);
});
test('ADR-123 several shares stay signed in; one can be kept for this run only, and the first version’s single record still opens', async () => {
  const kept = new Map<string, string>(), api = { saveData: (n: string, d: string, _p: null, ok: () => void) => { assert.ok(!kept.has(n)); kept.set(n, d); ok(); }, getData: (a: { name: string }) => { const v = kept.get(a.name); if (v === undefined) throw new Error(); return v; }, removeData: (a: { name: string }) => { kept.delete(a.name); } };
  const at = (n: number, password = 'secret') => ({ host: `192.168.1.${n}`, user: 'viewer', password }), restarted = () => new ShareLogins(api);
  kept.set('bilisofa.nas.login.v1', JSON.stringify(at(20))); assert.deepEqual(restarted().read('192.168.1.20'), at(20));
  const logins = restarted(); await logins.keep(at(21)); await logins.keep(at(20, 'changed')); assert.deepEqual(restarted().hosts(), ['192.168.1.20', '192.168.1.21']); assert.equal(restarted().read('192.168.1.20')?.password, 'changed');
  await logins.keep(at(21), false); assert.deepEqual(logins.read('192.168.1.21'), at(21)); assert.deepEqual(restarted().hosts(), ['192.168.1.20']);
  for (let n = 30; n < 40; n++) await logins.keep(at(n)); assert.equal(restarted().hosts().length, 8); await logins.forget('192.168.1.39'); assert.equal(restarted().read('192.168.1.39'), undefined); assert.equal(logins.read('192.168.1.39'), undefined);
  await logins.forget(); assert.equal(kept.size, 0); assert.deepEqual(logins.hosts(), []);
});
test('ADR-123 TV sockets: partial transfers, "try again", a refused address and a closed peer', async () => {
  // A stand-in for Samsung's synchronous interface: every other call answers "try again", and one call moves at most 3 bytes.
  const inbox = new Map<number, number[]>(), sent: number[] = [], closed: number[] = []; let last = 0, again = false, peerGone = false; const refused = new Set<number>(), busy = () => { again = !again; if (again) throw new Error('EAGAIN'); };
  const api = {
    SocketsManager: {
      create: () => ++last, connect: (s: number, a: { bytes: Uint8Array }) => { if (a.bytes[3] === 9) refused.add(s); throw new Error('EINPROGRESS'); }, getPeerName: (s: number) => { if (refused.has(s)) throw new Error('ENOTCONN'); }, bind: () => {}, listen: () => {}, setSockOpt: () => {}, close: (s: number) => { closed.push(s); },
      accept4: () => { throw new Error('EAGAIN'); }, poll: (items: { events: number; socket: number; revents: number }[]) => { for (const i of items) if (i.events === 4 || inbox.get(i.socket)?.length || peerGone) i.revents = i.events; return 0; },
      recv: (s: number, b: Uint8Array) => { busy(); const data = (inbox.get(s) ?? []).splice(0, Math.min(3, b.length)); if (!data.length && !peerGone) throw new Error('EAGAIN'); b.set(data); return data.length; }, send: (_s: number, b: Uint8Array) => { busy(); const part = b.subarray(0, 3); sent.push(...part); return part.length; },
    },
    NetAddress: class { constructor(readonly family: string, readonly bytes: Uint8Array, readonly port: number) {} }, PollFd: class { revents = 0; constructor(readonly socket: number, readonly events: number) {} }, SockFlags: { SOCK_NONBLOCK: 1 }, PollFlags: { POLLIN: 1, POLLOUT: 4 },
  };
  const sockets = new ShareSockets(api as unknown as ConstructorParameters<typeof ShareSockets>[0]);
  try {
    await assert.rejects(sockets.connect('192.168.1.9', 100, 100), { code: 'network' }); assert.deepEqual(closed, [1]);
    const link = await sockets.connect('192.168.1.20', 100, 60); await link.send(Uint8Array.from([1, 2, 3, 4, 5, 6, 7])); assert.deepEqual(sent, [1, 2, 3, 4, 5, 6, 7]);
    inbox.set(2, [9, 8, 7, 6, 5]); assert.deepEqual([...await link.receive(5)], [9, 8, 7, 6, 5]);
    await assert.rejects(link.receive(1), { code: 'network' }); // silent for 60 ms
    peerGone = true; await assert.rejects(link.receive(1), { code: 'network' }); link.close(); assert.deepEqual(closed, [1, 2]);
    const stop = sockets.listen(40326, () => {}); stop(); assert.deepEqual(closed, [1, 2, 3]);
  } finally { sockets.end(); }
});
test('ADR-125 the share worker reads pieces of the playing file through one open file and closes it with the video', async () => {
  // The worker as it is built, with this computer's sockets in place of the TV's.
  const made = await build({ entryPoints: ['apps/tv/src/platform/nas-share-worker.ts'], bundle: true, write: false, format: 'iife', platform: 'neutral', plugins: [{ name: 'sockets', setup(b) { b.onResolve({ filter: /share-sockets\.ts$/ }, () => ({ path: 'sockets', namespace: 'test' })); b.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ contents: `import { SmbError } from './packages/media/src/smb-client.ts'; self.SmbError = SmbError; export const shareSockets = () => self.sockets;`, resolveDir: process.cwd() })); } }] });
  await served({ user: 'viewer', password: 'secret' }, async (_connect, server) => {
    const answers = new Map<number, ShareAnswer>(), self: Record<string, unknown> = { postMessage: (m: ShareAnswer) => answers.set(m.id, m), sockets: { connect: async () => { const t = await transport((server.address() as net.AddressInfo).port); return { ...t, receive: (n: number) => t.receive(n).catch(() => { throw new (self.SmbError as typeof SmbError)('network'); }) }; }, listen: () => () => {} } }; new Function('self', 'postMessage', made.outputFiles[0]!.text)(self, self.postMessage);
    let id = 0; const ask = async (request: object) => { const mine = ++id; (self.onmessage as (e: { data: object }) => void)({ data: { ...request, id: mine } }); while (!answers.has(mine)) await new Promise(r => setTimeout(r, 5)); return answers.get(mine)!; };
    const path = 'SampleDisk/电影/第1集.mkv', count = (what: string) => server.log.filter(l => l.startsWith(what)).length; assert.equal((await ask({ kind: 'connect', host: '192.168.1.20', login: { user: 'viewer', password: 'secret' } })).issue, undefined);
    for (const [at, length] of [[0, 1000], [300000, 200000], [699990, 100]] as const) assert.deepEqual(Buffer.from((await ask({ kind: 'read', path, at, length })).value as Uint8Array), FILM.subarray(at, at + length));
    assert.deepEqual([count('open'), count('close')], [1, 0]);
    assert.equal((await ask({ kind: 'read', path: 'SampleDisk/none.mkv', at: 0, length: 10 })).issue, 'missing'); assert.equal(((await ask({ kind: 'read', path, at: 5, length: 5 })).value as Uint8Array).length, 5);
    server.dropAll(); assert.equal(((await ask({ kind: 'read', path, at: 5, length: 5 })).value as Uint8Array).length, 5); // the NAS closed an idle connection
    const closed = count('close'); await ask({ kind: 'stop' }); for (let i = 0; i < 100 && count('close') === closed; i++) await new Promise(r => setTimeout(r, 5)); assert.equal(count('close'), closed + 1);
  });
});
