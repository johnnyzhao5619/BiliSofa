import { SmbClient, SmbError, type SmbFile, type SmbLogin } from '../../../../packages/media/src/smb-client.ts';
import { partReader, relay, type ShareReader, type RelayItem, type RelaySocket, type RelaySound } from '../../../../packages/media/src/share-relay.ts';
import { patch, planDts, type DtsPlan } from '../../../../packages/media/src/dts-matroska.ts';
import { SoundPool, SoundPort } from '../../../../packages/media/src/dts-sound.ts';
import { shareSockets } from './share-sockets.ts';
import type { DriveAnswer, DriveQuestion, ShareAnswer, ShareRequest } from './nas-share.ts';
/** ADR-123: every connection to a Windows, Mac or NAS share lives here. It reads only, and plays through the TV's own loopback address. */
const PORT = 40326, CONNECT_MS = 5000, ANSWER_MS = 20000, SCAN_MS = 1200, PARALLEL = 48, HEAD = 262144;
const sockets = shareSockets(), random = (length: number) => crypto.getRandomValues(new Uint8Array(length));
let target: { host: string; login: SmbLogin | undefined } | undefined, client: Promise<SmbClient> | undefined, stopServer: (() => void) | undefined, playing: { path: string; item: RelayItem; file: string; plan?: Promise<DtsPlan | undefined> } | undefined;
const need = () => { if (!sockets) throw new SmbError('unsupported'); return sockets; };
async function signIn(host: string, login: SmbLogin | undefined): Promise<SmbClient> {
  const transport = await need().connect(host, CONNECT_MS, ANSWER_MS); try { return await SmbClient.connect(transport, host, login, random); } catch (error) { transport.close(); throw error; }
}
function current(): Promise<SmbClient> {
  if (!target) return Promise.reject(new SmbError('signin'));
  if (!client) { const mine = signIn(target.host, target.login); client = mine; mine.catch(() => { if (client === mine) client = undefined; }); } return client;
}
function drop(): void { void client?.then(c => c.close(), () => {}); client = undefined; }
/** A NAS closes connections that were idle: one new sign-in, then the error counts. */
async function fresh<T>(use: (client: SmbClient) => Promise<T>): Promise<T> {
  try { return await use(await current()); } catch (error) { if (!(error instanceof SmbError) || error.code !== 'network') throw error; drop(); return use(await current()); }
}
/** ADR-125: the playing file, opened once more for its subtitles. */
let text: { path: string; client: SmbClient; file: Promise<SmbFile> } | undefined;
function shut(): void { const old = text; text = undefined; void old?.file.then(file => old.client.release(file), () => {}); }
const split = (path: string): RelayItem => { const at = path.indexOf('/'); return at < 0 ? { share: path, path: '' } : { share: path.slice(0, at), path: path.slice(at + 1).replace(/\//g, '\\') }; };
/** ADR-124: the sound Workers, only while a video with DTS is open. The TV has four cores: these three leave one for the network and the page. */
const SOUND_WORKERS = 3;
let sounds: SoundPool | undefined;
function quiet(): void { sounds?.end(); sounds = undefined; }
function soundOf(mine: NonNullable<typeof playing>): RelaySound {
  return {
    // A file without DTS starts no Worker; when a Worker cannot start, the file goes out as it is and the player says that its sound is DTS.
    plan: (read, size) => mine.plan ??= (async () => {
      let plan: DtsPlan | undefined; try { plan = /\.mkv$/i.test(mine.file) ? await planDts(read, size) : undefined; } catch (error) { delete mine.plan; throw error; }
      if (!plan || playing !== mine) return undefined;
      try { sounds = new SoundPool(Array.from({ length: SOUND_WORKERS }, () => new SoundPort(new Worker('nas-sound-worker.js')))); await sounds.start(); return plan; } catch { if (playing === mine) quiet(); return undefined; }
    })(),
    convert: (track, frames) => playing === mine && sounds ? sounds.convert(track, frames) : Promise.reject(new SmbError('unsupported')),
  };
}
/** ADR-128: a USB drive read through the page. */
const asked = new Map<number, (value: DriveAnswer['value']) => void>(); let questions = 0;
function ask(question: { kind: 'open'; path: string } | { kind: 'read'; file: number; at: number; length: number }): Promise<number[] | Uint8Array> {
  return new Promise((resolve, reject) => { const id = ++questions; asked.set(id, value => { asked.delete(id); if (value) resolve(value); else reject(new SmbError('network')); }); post({ ask: id, ...question }); });
}
const drive: ShareReader = {
  readSize: 1048576,
  open: async (share, path) => { const [file, size] = await ask({ kind: 'open', path: `${share}/${path.replace(/\\/g, '/')}` }) as number[]; return { id: new Uint8Array(0), tree: file!, size: size! }; },
  read: async (file, at, length) => await ask({ kind: 'read', file: file.tree, at, length }) as Uint8Array,
  release: async file => { post({ ask: ++questions, kind: 'close', file: file.tree }); },
};
const post = (message: ShareAnswer | DriveQuestion) => (self as unknown as { postMessage(message: ShareAnswer | DriveQuestion): void }).postMessage(message);
const from = <T>(isDrive: boolean | undefined, use: (reader: ShareReader) => Promise<T>): Promise<T> => isDrive ? use(drive) : fresh(use);
async function answer(request: ShareRequest): Promise<unknown> {
  switch (request.kind) {
    case 'connect': { shut(); drop(); target = { host: request.host, login: request.login }; const c = await current(); return c.server; }
    case 'list': return fresh(async c => { const { share, path } = split(request.path); return share ? c.list(share, path) : (await c.shares()).map(name => ({ name, folder: true, size: 0 })); });
    case 'head': return from(request.usb, async c => { const { share, path } = split(request.path), file = await c.open(share, path); try { const bytes = await c.read(file, 0, HEAD), plan = playing?.file === request.path ? await playing.plan : undefined; return plan ? patch(plan, bytes, 0) : bytes; } finally { await c.release(file); } });
    case 'play': {
      stopServer?.(); quiet(); const path = `/${Array.from(random(16), x => x.toString(16).padStart(2, '0')).join('')}/video.${/\.(\w{1,5})$/.exec(request.path)?.[1]?.toLowerCase() ?? 'bin'}`; const mine: NonNullable<typeof playing> = playing = { path, item: split(request.path), file: request.path }, sound = soundOf(mine);
      // Each request opens the file itself; the first one also renews a connection the NAS has dropped.
      let port = PORT; const serve = (socket: RelaySocket) => { void relay(socket, asked => path === asked ? mine.item : undefined, () => request.usb ? Promise.resolve(drive) : fresh(async c => { await c.shareExists(mine.item.share); return c; }), sound); };
      // A Worker that broke leaves its port taken until the app restarts: the next one takes the port after it.
      for (;; port++) try { stopServer = need().listen(port, serve); break; } catch (error) { if (port >= PORT + 7) throw error; }
      return `http://127.0.0.1:${port}${path}`;
    }
    case 'read': return fresh(async c => {
      if (text?.path !== request.path || text.client !== c) { shut(); const { share, path } = split(request.path); text = { path: request.path, client: c, file: c.open(share, path) }; }
      try { return await partReader(c, await text.file)(request.at, request.length); } catch (error) { shut(); throw error; }
    });
    case 'stop': shut(); stopServer?.(); quiet(); stopServer = playing = undefined; return true;
    case 'find': {
      const s = need(), found: { host: string; name: string }[] = []; let next = 0;
      await Promise.all(Array.from({ length: PARALLEL }, async () => {
        while (next < request.hosts.length) {
          const host = request.hosts[next++]!, transport = await s.connect(host, SCAN_MS, SCAN_MS * 2).catch(() => undefined); if (!transport) continue;
          const name = await SmbClient.greet(transport, host, random).catch(() => ''); transport.close(); found.push({ host, name });
        }
      })); return found.sort((a, b) => request.hosts.indexOf(a.host) - request.hosts.indexOf(b.host));
    }
  }
}
self.onmessage = (event: MessageEvent<(ShareRequest & { id: number }) | DriveAnswer>) => {
  if ('ask' in event.data) { asked.get(event.data.ask)?.(event.data.value); return; }
  const { id } = event.data; void answer(event.data).then(value => post({ id, value }), error => post({ id, issue: error instanceof SmbError ? error.code : 'network' }));
};
