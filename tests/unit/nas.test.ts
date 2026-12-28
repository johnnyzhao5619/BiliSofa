import test from 'node:test';
import assert from 'node:assert/strict';
import { lanHosts, nasBases, nasBrowseBody, nasDescriptionUrl, nasUrl, parseNasDescription, parseNasListing, parseNasServer, sortNasEntries, type NasVideo } from '../../packages/contracts/src/nas.ts';
import { randomBelow, shuffled } from '../../packages/media/src/shuffle.ts';
import { matroskaTracks } from '../../packages/media/src/matroska-tracks.ts';
import { NasStore } from '../../apps/tv/src/platform/nas-store.ts';
import { AvplayBackend, type AvplayApi } from '../../apps/tv/src/platform/avplay.ts';
import { failureText, nameTracks, subtitleText, trackLabel } from '../../apps/tv/src/app/nas-player.ts';
const BASE = 'http://192.168.1.20:8200';
const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const reply = (didl: string, returned: number, total: number) => `<s:Envelope><s:Body><u:BrowseResponse><Result>${escape(`<DIDL-Lite>${didl}</DIDL-Lite>`)}</Result><NumberReturned>${returned}</NumberReturned><TotalMatches>${total}</TotalMatches></u:BrowseResponse></s:Body></s:Envelope>`;
test('ADR-121 only private IPv4 hosts on the two DLNA ports pass', () => {
  for (const good of ['http://192.168.1.20:8200/a.mp4', 'http://10.0.0.5:9000/x', 'http://172.31.0.1:8200/']) assert.equal(nasUrl(good), good);
  for (const bad of ['https://192.168.1.20:8200/a', 'http://192.168.1.20/a', 'http://192.168.1.20:80/a', 'http://8.8.8.8:8200/a', 'http://172.32.0.1:8200/', 'http://127.0.0.1:8200/', 'http://nas.example:8200/', 'http://u:p@192.168.1.20:8200/', 'file:///a', 'http://192.168.1.20.example.com:8200/']) assert.throws(() => nasUrl(bad), bad);
  assert.throws(() => nasUrl('http://192.168.1.21:8200/a.mp4', BASE)); // another device than the server
  assert.deepEqual(nasBases(' 192.168.1.20 '), [BASE, 'http://192.168.1.20:9000']); assert.deepEqual(nasBases('192.168.1.20:9000'), ['http://192.168.1.20:9000']);
  for (const bad of ['', '192.168.1', '192.168.1.300', '1.2.3.4', '192.168.1.20:445', 'nas.local']) assert.throws(() => nasBases(bad), bad);
  const hosts = lanHosts('192.168.1.7'); assert.equal(hosts.length, 253); assert.ok(!hosts.includes('192.168.1.7')); assert.deepEqual(lanHosts('8.8.8.8'), []);
  assert.equal(nasDescriptionUrl(BASE), BASE + '/rootDesc.xml');
});
test('ADR-121 the ContentDirectory address is read from the description and stays on the same server', () => {
  const service = (type: string, control: string) => `<service><serviceType>urn:schemas-upnp-org:service:${type}:1</serviceType><controlURL>${control}</controlURL></service>`;
  const xml = `<root><device><friendlyName>Home &amp; NAS</friendlyName><serviceList>${service('ConnectionManager', '/a')}${service('ContentDirectory', '/ctl/ContentDir')}</serviceList></device></root>`;
  const server = parseNasDescription(xml, BASE); assert.deepEqual(server, { base: BASE, control: BASE + '/ctl/ContentDir', name: 'Home & NAS' }); assert.deepEqual(parseNasServer(JSON.parse(JSON.stringify(server))), server);
  assert.throws(() => parseNasDescription(xml.replace('/ctl/ContentDir', 'http://192.168.1.99:8200/ctl'), BASE)); assert.throws(() => parseNasDescription('<root/>', BASE));
  assert.throws(() => parseNasServer({ ...server, control: 'http://192.168.1.20:9000/x' })); assert.throws(() => parseNasServer(null));
  assert.ok(nasBrowseBody('A&"<', 0, 5).includes('<ObjectID>A&amp;&quot;&lt;</ObjectID>'));
});
test('ADR-121 a listing keeps folders and playable videos as plain text and drops other rows', () => {
  const didl = `<container id="F$1" parentID="0"><dc:title>第10集 &lt;b&gt;</dc:title></container>
   <item id="V1" parentID="0"><dc:title>片 &amp; 名</dc:title><res protocolInfo="http-get:*:image/jpeg:*">${BASE}/t.jpg</res><res size="9" duration="1:02:03.400" resolution="1920x1080" protocolInfo="http-get:*:video/x-matroska:*">${BASE}/MediaItems/1.mkv?type=3,client=32</res></item>
   <item id="V2"><dc:title>外部地址</dc:title><res protocolInfo="http-get:*:video/mp4:*">http://203.0.113.9:8200/a.mp4</res></item>
   <item id="V3"><dc:title>照片</dc:title><res protocolInfo="http-get:*:image/jpeg:*">${BASE}/p.jpg</res></item>`;
  const page = parseNasListing(reply(didl, 4, 9), BASE);
  assert.deepEqual(page, { returned: 4, total: 9, entries: [{ kind: 'folder', id: 'F$1', title: '第10集 <b>' }, { kind: 'video', id: 'V1', title: '片 & 名', url: BASE + '/MediaItems/1.mkv?type=3,client=32', durationMs: 3723000, resolution: '1920×1080', format: 'MKV', picture: BASE + '/t.jpg', date: '' }] });
  assert.throws(() => parseNasListing('<s:Fault/>', BASE));
  assert.deepEqual(sortNasEntries([{ kind: 'video', id: 'b', title: '第10集' } as NasVideo, { kind: 'video', id: 'a', title: '第2集' } as NasVideo, { kind: 'folder', id: 'f', title: '花絮' }]).map(e => e.id), ['f', 'a', 'b']);
  const dated = (id: string, date: string) => ({ kind: 'video', id, title: id, date }) as NasVideo; assert.deepEqual(sortNasEntries([dated('a', '2026-01-01'), dated('b', '2026-02-01'), dated('c', '')], true).map(e => e.id), ['b', 'a', 'c']);
});
test('ADR-121 random picks reach nested folders, never repeat and end when all were played', async () => {
  const tree: Record<string, { kind: string; id: string }[]> = { root: [{ kind: 'folder', id: 'a' }, { kind: 'folder', id: 'empty' }, { kind: 'video', id: '1' }], a: [{ kind: 'video', id: '2' }, { kind: 'folder', id: 'root' }, { kind: 'video', id: '3' }], empty: [] };
  const played = new Set<string>(); for (let i = 0; i < 3; i++) { const v = await randomBelow('root', async id => tree[id]!, played); assert.ok(v && !played.has(v.id)); played.add(v.id); }
  assert.deepEqual([...played].sort(), ['1', '2', '3']); assert.equal(await randomBelow('root', async id => tree[id]!, played), undefined);
  let reads = 0; assert.equal(await randomBelow('0', async id => { reads++; return [{ kind: 'folder', id: String(Number(id) + 1) }]; }, new Set()), undefined); assert.equal(reads, 60);
  const items = [1, 2, 3, 4, 5]; assert.deepEqual(shuffled(items).sort(), items); assert.deepEqual(shuffled([1, 2, 3], () => 0), [2, 3, 1]); assert.deepEqual(items, [1, 2, 3, 4, 5]);
});
test('ADR-121 progress and 继续观看 are kept in the middle of a video only, survive a rescan and are checked when read', () => {
  const data = new Map<string, string>(), store = new NasStore({ getItem: k => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); }, removeItem: k => { data.delete(k); } }, () => 1000);
  const video: NasVideo = { kind: 'video', id: '1', title: '示例', url: BASE + '/1.mkv', durationMs: 3600000, resolution: '', format: 'MKV', picture: '', date: '' };
  const NAS = { base: BASE, control: BASE + '/c', name: 'n' }; assert.ok(store.remember(NAS));
  store.observe(video, 5000, 3600000, 'f', NAS); assert.deepEqual(store.progress(video), { at: 0, done: false }); assert.deepEqual(store.recent(), []);
  store.observe(video, 600000.7, 3600000, 'f', NAS); assert.deepEqual(store.progress({ ...video, id: 'renumbered' }), { at: 600000, done: false }); assert.deepEqual(store.recent(), [{ video, folder: 'f', device: NAS, at: 1000 }]);
  store.observe({ ...video, title: '另一个' }, 600000, 3600000, 'f', NAS); assert.deepEqual(store.recent().map(r => r.video.title), ['另一个', '示例']);
  store.observe(video, 3590000, 3600000, 'f', NAS); assert.deepEqual(store.progress(video), { at: 0, done: true }); assert.deepEqual(store.recent().map(r => r.video.title), ['另一个']);
  data.set('bilisofa.nas.recent.v1', JSON.stringify([{ video: { ...video, url: 'http://8.8.8.8:8200/a' }, folder: 'f' }, { video: { ...video, picture: 'http://192.168.1.99:8200/a.jpg' }, folder: 'f' }, null, { video, folder: 'f' }])); assert.equal(store.recent().length, 1); store.drop(video); assert.deepEqual(store.recent(), []);
  assert.deepEqual(store.view(), { order: 'name', caption: 'medium', resume: 'continue' }); store.keepView({ order: 'date' }); store.keepView({ caption: 'large' }); assert.deepEqual(store.view(), { order: 'date', caption: 'large', resume: 'continue' });
  store.observe(video, 700000, 3600000, 'f', NAS); store.keepView({ resume: 'off' }); assert.deepEqual([store.progress(video).at, store.recent().length], [0, 0]); store.observe(video, 800000, 3600000, 'f', NAS); store.keepView({ resume: 'start' }); assert.deepEqual([store.progress(video).at, store.recent().length], [700000, 1]); // off records nothing and loses nothing
  store.clearRecords('home'); assert.deepEqual([store.progress(video).at, store.recent().length, store.view().resume, store.server()?.name], [0, 0, 'start', 'n']);
  store.forget(); assert.equal(store.server(), undefined); assert.equal(data.size, 0);
  data.set('bilisofa.nas.server.v1', '{"base":"http://8.8.8.8:8200","control":"http://8.8.8.8:8200/c","name":"x"}'); data.set('bilisofa.nas.positions.v1', '[["示例|3600000",-5],7]'); assert.equal(store.server(), undefined); assert.equal(store.progress(video).at, 0);
  assert.equal(new NasStore(undefined).remember({ base: BASE, control: BASE + '/c', name: 'n' }), false);
});
test('ADR-121 file tracks are listed and switched, and a restart seek keeps the chosen one', async () => {
  let state: ReturnType<AvplayApi['getState']> = 'NONE', listener: Parameters<AvplayApi['setListener']>[0] = {}; const selected: string[] = [], shown: string[] = [], lines: string[] = [];
  const info = (o: object) => JSON.stringify(o), tracks = [{ index: 0, type: 'VIDEO', extra_info: '{}' }, { index: 1, type: 'AUDIO', extra_info: info({ language: 'chi', fourCC: 'AC3', channels: '6' }) }, { index: 2, type: 'AUDIO', extra_info: info({ language: '<b>', fourCC: 'DTS' }) }, { index: 3, type: 'TEXT', extra_info: info({ track_lang: 'eng' }) }];
  const api: AvplayApi = { getState: () => state, open() { state = 'IDLE'; }, setListener(l) { listener = l; }, setDisplayRect() {}, prepareAsync(ok) { state = 'READY'; ok(); }, play() { state = 'PLAYING'; }, pause() { state = 'PAUSED'; }, seekTo(_ms, ok) { ok(); }, stop() { state = 'IDLE'; }, close() { state = 'NONE'; },
    setStreamingProperty() {}, getTotalTrackInfo: () => tracks, getCurrentStreamInfo: () => tracks.slice(0, 2), setSelectTrack(type, index) { selected.push(type + index); }, setDisplayMethod(mode) { shown.push(mode); } };
  const backend = new AvplayBackend(api, { AppCommonScreenSaverState: { SCREEN_SAVER_ON: 1, SCREEN_SAVER_OFF: 0 }, setScreenSaver() {} }, url => url, true);
  backend.onSubtitle = (text, ms) => lines.push(text + ms); const nothing = () => {};
  await backend.prepare({ url: BASE + '/1.mkv', kind: 'vod' }, nothing, nothing, nothing); assert.deepEqual(backend.fileTracks('AUDIO'), []); assert.equal(backend.selectTrack('AUDIO', 2), 'busy');
  backend.play(); assert.deepEqual(backend.fileTracks('AUDIO'), [{ index: 1, language: 'chi', codec: 'ac3', channels: 6, selected: true }, { index: 2, language: '', codec: 'dts', channels: 0, selected: false }]);
  assert.equal(backend.selectTrack('AUDIO', 2), 'accepted'); assert.equal(backend.fileTracks('AUDIO')[1]!.selected, true);
  listener.onsubtitlechange!('1500', '你好', '0'); listener.onsubtitlechange!('1500', 'png', '1'); assert.deepEqual(lines, ['你好1500']);
  backend.pause(); assert.equal(backend.selectTrack('AUDIO', 1), 'busy'); assert.equal(backend.selectTrack('TEXT', 3), 'accepted');
  await backend.seek(60000); backend.play(); assert.deepEqual(selected, ['AUDIO2', 'TEXT3', 'AUDIO2', 'TEXT3']);
  backend.pause(); backend.play(); assert.equal(selected.length, 4); assert.ok(backend.setFill(true)); backend.pause(); await backend.seek(90000); backend.play(); assert.equal(shown.length, 2); // an ordinary pause does not select again
  backend.close();
});
test('ADR-121 track names, subtitle text and failures are plain words', () => {
  assert.equal(trackLabel({ index: 1, language: 'chi', codec: 'ac3', channels: 6, selected: true }, 0), '中文 · AC3 · 6 声道'); assert.match(trackLabel({ index: 2, language: '', codec: 'dts', channels: 0, selected: false }, 1), /^轨道 2 · DTS（电视可能放不出）$/);
  assert.equal(subtitleText('<i>一</i><br/>{\\an8}二'), '一\n二'); assert.match(failureText({ phase: 'prepare', reason: 'unsupported' }), /不支持/); assert.match(failureText(undefined), /没能播放/);
});
/** One EBML element with a one-byte size, or the unknown size a live muxer writes. */
const element = (id: number[], body: number[], unknown = false): number[] => [...id, ...(unknown ? [0xff] : body.length < 127 ? [0x80 | body.length] : [0x40 | body.length >> 8, body.length & 255]), ...body];
const words = (s: string) => [...new TextEncoder().encode(s)];
const entry = (type: number, codec: string, language: string, name: string) => element([0xae], [...element([0x83], [type]), ...element([0x86], words(codec)), ...(language ? element([0x22, 0xb5, 0x9c], words(language)) : []), ...(name ? element([0x53, 0x6e], words(name)) : [])]);
test('ADR-122 the track names of an MKV are read from its first bytes, and damaged bytes give what came before', () => {
  const entries = [...entry(1, 'V_MPEG4/ISO/AVC', '', ''), ...entry(2, 'A_AC3', '', '国语'), ...entry(2, 'A_DTS', 'eng', ''), ...entry(17, 'S_TEXT/ASS', '', '中英字幕'), ...entry(17, 'S_TEXT/UTF8', 'chi', '中文字幕')];
  const file = (unknown: boolean) => Uint8Array.from([...element([0x1a, 0x45, 0xdf, 0xa3], [1, 2, 3]), ...element([0x18, 0x53, 0x80, 0x67], [...element([0xec], [0, 0]), ...element([0x16, 0x54, 0xae, 0x6b], entries)], unknown)]);
  const expected = [{ type: 'AUDIO', codec: 'A_AC3', language: '', name: '国语' }, { type: 'AUDIO', codec: 'A_DTS', language: 'eng', name: '' }, { type: 'TEXT', codec: 'S_TEXT/ASS', language: '', name: '中英字幕' }, { type: 'TEXT', codec: 'S_TEXT/UTF8', language: 'chi', name: '中文字幕' }];
  assert.deepEqual(matroskaTracks(file(false)), expected); assert.deepEqual(matroskaTracks(file(true)), expected);
  const whole = file(false); for (let length = 0; length < whole.length; length++) assert.ok(matroskaTracks(whole.subarray(0, length)).length <= 4);
  assert.deepEqual(matroskaTracks(new Uint8Array(1000)), []); assert.deepEqual(matroskaTracks(Uint8Array.from(words('<html>not a video</html>'))), []);
  const tracks = (type: 'AUDIO' | 'TEXT', count: number) => nameTracks(Array.from({ length: count }, (_, i) => ({ index: i + 1, language: '', codec: '', channels: 0, selected: !i })), matroskaTracks(whole), type);
  assert.deepEqual(tracks('AUDIO', 2).tracks.map(trackLabel), ['国语', '英语']); assert.equal(tracks('AUDIO', 2).hidden, 0);
  assert.deepEqual(tracks('TEXT', 1).tracks.map(trackLabel), ['中文 · 中文字幕']); assert.equal(tracks('TEXT', 1).hidden, 1);
  assert.deepEqual(tracks('AUDIO', 1).tracks.map(trackLabel), ['国语']); assert.equal(tracks('AUDIO', 1).hidden, 1); // the TV does not list DTS at all
  assert.deepEqual(tracks('AUDIO', 3).tracks.map(trackLabel), ['轨道 1', '轨道 2', '轨道 3']); // the lists differ: no guess
});
