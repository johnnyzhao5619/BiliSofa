import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { usualSubtitle } from '../../apps/tv/src/app/nas-player.ts';
import { assLine, assScript } from '../../packages/media/src/ass.ts';
import { MatroskaSubtitles, type SubtitleTrack } from '../../packages/media/src/matroska-subtitles.ts';
import { PgsDecoder, vobPicture, vobSetup } from '../../packages/media/src/picture-subtitles.ts';
import { SubtitleFeed } from '../../packages/media/src/subtitle-feed.ts';
// ADR-125: the subtitles that the TV's player cannot show, read from the film's own file.
const size = (n: number) => n < 127 ? [0x80 | n] : n < 16000 ? [0x40 | n >> 8, n & 255] : [0x10 | n >> 24, n >> 16 & 255, n >> 8 & 255, n & 255];
const el = (id: number[], ...body: (number[] | Uint8Array)[]) => { const inside = Buffer.concat(body.map(b => Buffer.from(b))); return Buffer.concat([Buffer.from([...id, ...size(inside.length)]), inside]); };
const words = (s: string) => Buffer.from(s), u16 = (n: number) => [n >> 8 & 255, n & 255], u32 = (n: number) => [n >>> 24, n >> 16 & 255, n >> 8 & 255, n & 255];
const entry = (number: number, type: number, codec: string, language: string, ...more: Buffer[]) => el([0xae], el([0xd7], [number]), el([0x83], [type]), el([0x86], words(codec)), el([0x22, 0xb5, 0x9c], words(language)), ...more);
const packed = (...settings: Buffer[]) => el([0x6d, 0x80], el([0x62, 0x40], el([0x50, 0x34], ...settings))), group = (track: number, ticks: number, lasts: number, data: Uint8Array) => el([0xa0], el([0xa1], [0x80 | track, ...u16(ticks), 0], data), el([0x9b], u32(lasts)));
const HEADER = '[Script Info]\nPlayResX: 1280\nPlayResY: 720\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, Bold, Italic, BorderStyle, Outline, Alignment, MarginL, MarginR, MarginV\nStyle: Default,X,50,&H00FFFFFF,&H00000000,-1,0,1,2,2,10,20,30\nStyle: Top,X,30,&H800000FF,&H00000000,0,0,1,2,8,10,20,30';
/** Two minutes, one cluster every ten seconds with a large picture; subtitles at 1, 61 and 111 s of each track. */
function film(cues: boolean, listed: 'right' | 'wrong' | undefined = undefined): Buffer {
  const at = [1000, 61000, 111000], say = (ms: number) => words(`${ms / 1000},0,Default,,0,0,0,,句${ms / 1000}`);
  const clusters = Array.from({ length: 12 }, (_, i) => el([0x1f, 0x43, 0xb6, 0x75], el([0xe7], u32(i * 10000)), el([0xa3], [0x81, 0, 0, 0x80], new Uint8Array(200000)), ...at.filter(ms => Math.floor(ms / 10000) === i).flatMap(ms => [group(2, ms - i * 10000, 2000, say(ms)), group(3, ms - i * 10000, 2000, deflateSync(say(ms))), group(4, ms - i * 10000, 2000, say(ms).subarray(2))])));
  const tracks = el([0x16, 0x54, 0xae, 0x6b], entry(1, 1, 'V_MPEG4/ISO/AVC', 'und', el([0xe0], el([0xb0], u16(1920)), el([0xba], u16(800)))), entry(2, 17, 'S_TEXT/ASS', 'chi', el([0x63, 0xa2], words(HEADER))), entry(3, 17, 'S_TEXT/SSA', 'eng', el([0x63, 0xa2], words(HEADER)), packed(el([0x42, 0x54], [0]))),
    entry(4, 17, 'S_TEXT/UTF8', 'eng', packed(el([0x42, 0x54], [3]), el([0x42, 0x55], words('1,')))), entry(5, 17, 'S_TEXT/WEBVTT', 'eng'), entry(6, 17, 'S_TEXT/ASS', 'eng', packed(el([0x42, 0x54], [1]))));
  const info = el([0x15, 0x49, 0xa9, 0x66], el([0x2a, 0xd7, 0xb1], [0x0f, 0x42, 0x40])), seekSize = el([0x11, 0x4d, 0x9b, 0x74], el([0x4d, 0xbb], el([0x53, 0xab], [0x1c, 0x53, 0xbb, 0x6b]), el([0x53, 0xac], u32(0)))).length, first = seekSize + info.length + tracks.length, places: number[] = []; let end = first; for (const c of clusters) { places.push(end); end += c.length; }
  const seek = el([0x11, 0x4d, 0x9b, 0x74], el([0x4d, 0xbb], el([0x53, 0xab], cues ? [0x1c, 0x53, 0xbb, 0x6b] : [0x12, 0x54, 0xc3, 0x67]), el([0x53, 0xac], u32(end))));
  return Buffer.concat([el([0x1a, 0x45, 0xdf, 0xa3], [1, 2, 3]), el([0x18, 0x53, 0x80, 0x67], seek, info, tracks, ...clusters, ...(cues ? [el([0x1c, 0x53, 0xbb, 0x6b], ...places.map((p, i) => el([0xbb], el([0xb3], u32(i * 10000)), el([0xb7], el([0xf7], [1]), el([0xf1], u32(p))))), ...(listed ? at : []).map(ms => { const c = clusters[Math.floor(ms / 10000)]!, inside = c.indexOf(Buffer.from([0x80 | 2, ...u16(ms % 10000), 0])) - 4 - 4 - (c[4]! >= 0x80 ? 1 : c[4]! >= 0x40 ? 2 : 4); return el([0xbb], el([0xb3], u32(ms)), el([0xb7], el([0xf7], [2]), el([0xf1], u32(places[Math.floor(ms / 10000)]!)), el([0xf0], u32(listed === 'right' ? inside : 3)))); }))] : []))]);
}
/** As the NAS services do: a range that goes past the end of the file is refused. */
const strict = (bytes: Uint8Array) => { const r = reader(bytes); return { seen: r.seen, read: async (at: number, length: number) => { if (at + length > bytes.length) throw new Error('416'); return r.read(at, length); } }; };
const reader = (bytes: Uint8Array) => { const seen = { reads: 0, bytes: 0 }; return { seen, read: async (at: number, length: number) => { const part = bytes.slice(at, at + length); seen.reads++; seen.bytes += part.length; return part; } }; };
const said = async (file: MatroskaSubtitles, track: SubtitleTrack, from = 0) => { const out: string[] = []; for await (const { block } of file.read(track, from)) if (block) out.push(`${block.startMs}+${block.durationMs} ${Buffer.from(block.bytes)}`); return out; };
test('ADR-125 the usable tracks of an MKV and their lines, plain, zlib or shortened, without reading the pictures', async () => {
  for (const cues of [true, false]) {
    const bytes = film(cues), { read, seen } = reader(bytes), file = (await MatroskaSubtitles.open(read))!; assert.equal(file.aspect, 2.4);
    assert.deepEqual(file.tracks.map(t => [t.number, t.kind, t.language]), [[2, 'ass', 'chi'], [3, 'ass', 'eng'], [4, 'text', 'eng']]); // an unknown format and an unknown packing are left out
    const lines = [1, 61, 111].map(s => `${s * 1000}+2000 ${s},0,Default,,0,0,0,,句${s}`); assert.deepEqual(await said(file, file.tracks[0]!), lines); assert.deepEqual(await said(file, file.tracks[1]!), lines);
    assert.equal((await said(file, file.tracks[2]!))[1], `61000+2000 1,${lines[1]!.slice(13)}`); assert.ok(seen.bytes < bytes.length / 2, String(seen.bytes));
    const fresh = reader(bytes), again = (await MatroskaSubtitles.open(fresh.read))!; assert.deepEqual(await said(again, again.tracks[0]!, 100000), lines.slice(2)); assert.ok(fresh.seen.bytes < 300000 && fresh.seen.reads < 45, JSON.stringify(fresh.seen));
  }
  assert.equal(await MatroskaSubtitles.open(reader(words('<html>not a video</html>')).read), undefined); assert.equal(await MatroskaSubtitles.open(reader(new Uint8Array(5000)).read), undefined);
});
test('ADR-125 a file that lists its lines is read from line to line; a wrong list, and a server that refuses to read past the end, do no harm', async () => {
  const lines = [1, 61, 111].map(s => `${s * 1000}+2000 ${s},0,Default,,0,0,0,,句${s}`), used: number[] = [];
  for (const listed of ['right', 'wrong'] as const) { const { read, seen } = strict(film(true, listed)), file = (await MatroskaSubtitles.open(read, 262144, 262144))!; seen.bytes = 0; assert.deepEqual(await said(file, file.tracks[0]!), lines, listed); assert.deepEqual(await said(file, file.tracks[0]!, 70000), listed === 'right' ? lines.slice(1) : lines.slice(2)); assert.deepEqual(await said(file, file.tracks[1]!), lines); }
  const { read, seen } = strict(film(true, 'right')), file = (await MatroskaSubtitles.open(read))!; await said(file, file.tracks[0]!, 1e9); seen.bytes = seen.reads = 0; assert.deepEqual(await said(file, file.tracks[0]!), lines); used.push(seen.reads); assert.ok(seen.reads <= 8, String(seen.reads));
});
test('ADR-125 cut off or damaged files end the reading, and never hang or throw', async () => {
  const whole = film(true); let state = 7; const random = (n: number) => (state = state * 1103515245 + 12345 & 0x7fffffff) % n;
  for (let i = 0; i < 60; i++) {
    const bytes = i % 2 ? whole.slice(0, random(whole.length)) : Uint8Array.from(whole); if (!(i % 2)) for (let n = 0; n < 40; n++) bytes[n < 30 ? random(1500) : random(bytes.length)] = random(256);
    const { read, seen } = reader(bytes), file = await MatroskaSubtitles.open(read); for (const track of file?.tracks ?? []) await said(file!, track, random(2) * 100000); assert.ok(seen.reads < 4000, String(seen.reads));
  }
});
test('ADR-125 the feed shows what belongs to the moment, reads half a minute ahead, follows a jump and survives a failed read', async () => {
  const bytes = film(true), { read, seen } = reader(bytes); let broken = 0; const file = (await MatroskaSubtitles.open(async (at, length) => { if (broken-- > 0) throw new Error('network'); return read(at, length); }))!, feed = new SubtitleFeed(file, file.tracks[0]!);
  const text = (ms: number) => feed.at(ms).map(i => 'line' in i ? i.line.spans.map(s => s.text).join('') : ''), until = async (ms: number, wanted: string[]) => { for (let i = 0; i < 300; i++) { if (JSON.stringify(text(ms)) === JSON.stringify(wanted)) return; await new Promise(r => setTimeout(r, 10)); } assert.deepEqual(text(ms), wanted); };
  await until(1500, ['句1']); assert.deepEqual(text(3000), []); const early = seen.bytes; await new Promise(r => setTimeout(r, 300)); assert.equal(seen.bytes, early); // waits half a minute ahead
  await until(111500, ['句111']); broken = 1; await until(61500, ['句61']); assert.deepEqual(text(60000), []); feed.close(); assert.deepEqual(feed.at(61500), []);
});
test('ADR-125 ASS lines keep place, layer, style and changes inside the line; drawings and empty lines are left out', () => {
  const script = assScript(HEADER), line = (rest: string) => assLine(script, `4,2,Default,,0,0,0,,${rest}`); assert.deepEqual([script.width, script.height], [1280, 720]);
  const plain = line('一\\N{\\fs30\\c&H00FF00&}二{\\rTop}三')!; assert.deepEqual([plain.order, plain.layer, plain.align, plain.left, plain.right, plain.vertical], [4, 2, 2, 10, 20, 30]);
  assert.deepEqual(plain.spans.map(s => [s.text, s.style.size, s.style.color, s.style.bold]), [['一\n', 50, 'rgba(255,255,255,1)', true], ['二', 30, 'rgba(0,255,0,1)', true], ['三', 30, 'rgba(255,0,0,0.5)', false]]);
  const sign = line('{\\pos(100,200)\\an7\\t(0,100,\\fs90\\c&HFF&)\\alpha&H80&\\i1}招{\\p1}m 0 0 l 1 1{\\p0}牌')!; assert.deepEqual(sign.at, { x: 100, y: 200 }); assert.equal(sign.align, 7); assert.deepEqual(sign.spans.map(s => [s.text, s.style.size, s.style.italic, s.style.color]), [['招', 50, true, 'rgba(255,255,255,0.5)'], ['牌', 50, true, 'rgba(255,255,255,0.5)']]);
  assert.equal(line('{\\fad(100,200)\\a6\\k20\\blur2.5\\frz30\\fscx120\\clip(0,0,1,1)}逗号, 在内')!.spans[0]!.text, '逗号, 在内'); assert.equal(line('{\\a6}上')!.align, 8); assert.equal(line('{\\p1}m 0 0{\\p0}'), undefined); assert.equal(assLine(script, '1,0,Default'), undefined);
  const old = assScript('[V4 Styles]\nFormat: Name, Fontsize, PrimaryColour, Alignment\nStyle: *Default,20,255,6'); assert.deepEqual([old.width, old.height, old.styles.get('Default')?.align, old.styles.get('Default')?.color], [384, 288, 8, 'rgba(255,0,0,1)']);
});
/** One display set: a 4 × 2 picture, its left half white, its right half half-transparent red. */
const part = (type: number, body: number[]) => [type, ...u16(body.length), ...body], shown = (state: number, x: number, y: number, objects: number[]) => Uint8Array.from([...part(0x16, [...u16(1920), ...u16(1080), 16, 0, 1, state, 0, 0, 1, 0, 0, 0, 0, ...u16(x), ...u16(y)]), ...objects, ...part(0x80, [])]);
const PALETTE = part(0x14, [0, 0, 1, 235, 128, 128, 255, 2, 63, 240, 102, 128]), ROWS = [1, 1, 0, 0x82, 2, 0, 0], OBJECT = part(0x15, [0, 0, 0, 0xc0, 0, 0, 18, 0, 4, 0, 2, ...ROWS, ...ROWS]);
test('ADR-125 Blu-ray pictures: colours, runs, a picture shown again, clearing, and damaged data', () => {
  const pgs = new PgsDecoder(), first = pgs.push(shown(0x80, 700, 900, [...PALETTE, ...OBJECT]))!, image = first.images[0]!; assert.deepEqual([first.width, first.height, image.x, image.y, image.width, image.height], [1920, 1080, 700, 900, 4, 2]);
  assert.deepEqual([...image.pixels.slice(0, 4)], [255, 255, 255, 255]); const red = [...image.pixels.slice(28, 32)]; assert.ok(red[0]! > 230 && red[1]! < 20 && red[2]! < 20 && red[3] === 128, String(red));
  assert.deepEqual(pgs.push(shown(0, 10, 20, []))!.images.map(i => [i.x, i.y, i.width]), [[10, 20, 4]]); assert.equal(pgs.push(shown(0x80, 0, 0, []))!.images.length, 0); // a new epoch forgets the old picture
  assert.deepEqual(pgs.push(Uint8Array.from(part(0x16, [...u16(1920), ...u16(1080), 16, 0, 2, 0, 0, 0, 0])))?.images, []); assert.equal(pgs.push(Uint8Array.from(part(0x80, []))), undefined);
  const whole = shown(0x80, 700, 900, [...PALETTE, ...OBJECT]); for (let i = 0; i < whole.length; i++) { new PgsDecoder().push(whole.slice(0, i)); const bad = whole.slice(); bad[i] = 255; new PgsDecoder().push(bad); }
});
test('ADR-125 DVD pictures: both fields, palette, times, and damaged data', () => {
  const setup = vobSetup('size: 720x480\npalette: 000000, ff0000, 00ff00, 0000ff'); assert.deepEqual([setup.width, setup.height, setup.palette[2]], [720, 480, [0, 255, 0]]);
  // Each row: two pixels of colour 1, two of colour 2. The control part follows at byte 8.
  const control = [...u16(0), ...u16(32), 3, 0x32, 0x10, 4, 0xff, 0xf0, 5, 0x06, 0x40, 0x67, 0x19, 0x01, 0x91, 6, ...u16(4), ...u16(6), 1, 255], packet = Uint8Array.from([...u16(38), ...u16(8), 0x9a, 0, 0x9a, 0, ...control, ...u16(176), ...u16(32), 2, 255]);
  const picture = vobPicture(setup, packet)!, image = picture.images[0]!; assert.deepEqual([image.x, image.y, image.width, image.height, picture.startMs, Math.round(picture.endMs!)], [100, 400, 4, 2, 0, 2002]);
  for (const row of [0, 1]) assert.deepEqual([...image.pixels.slice(row * 16, row * 16 + 16)], [255, 0, 0, 255, 255, 0, 0, 255, 0, 255, 0, 255, 0, 255, 0, 255]);
  for (let i = 0; i < packet.length; i++) { vobPicture(setup, packet.slice(0, i)); const bad = packet.slice(); bad[i] = 255; vobPicture(setup, bad); }
});
test('ADR-125 without a choice the Chinese track is shown, then the file’s default', () => {
  const track = (language: string, name: string, usual: boolean) => ({ language, name, usual }) as SubtitleTrack, a = track('eng', '', true), b = track('und', '简英双语', false), c = track('chi', '', false), d = track('jpn', 'Signs', false);
  assert.equal(usualSubtitle([a, b, c]), b); assert.equal(usualSubtitle([a, c]), c); assert.equal(usualSubtitle([d, a]), a); assert.equal(usualSubtitle([d]), d); assert.equal(usualSubtitle([]), undefined);
});
