import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
// @ts-expect-error a build tool without types
import { audioModules } from '../../tools/audio-modules.mjs';
import { anchor, DtsSwap, dtsCore, laced, planDts, type DtsConvert, type DtsPlan } from '../../packages/media/src/dts-matroska.ts';
import { DtsSound, mix, SoundPool, SoundPort, type Ac3Module, type DtsModule } from '../../packages/media/src/dts-sound.ts';
import { children, matroskaTracks } from '../../packages/media/src/matroska-tracks.ts';
import { relay, type ShareReader } from '../../packages/media/src/share-relay.ts';
type Encoder = DtsModule & Ac3Module;
type Ac3Decoder = Encoder & { _init_decoder(codec: number): number; _send_decode_packet(d: number, pts: bigint): number; _receive_decoded_frame(d: number): number };
async function load<T>(name: string): Promise<T> {
  const made = await build({ entryPoints: [`node_modules/@mediabunny/${name}/dist/modules/build/${name}.js`], bundle: true, write: false, format: 'esm', platform: 'neutral', plugins: [audioModules] });
  return ((await import(`data:text/javascript;base64,${Buffer.from(made.outputFiles[0]!.contents).toString('base64')}`)) as { default(): Promise<T> }).default();
}
const dts = await load<Encoder>('dts'), ac3 = await load<Ac3Decoder>('ac3');
const TONES = [300, 500, 700, 60, 1100, 1300], SPEAKERS = { 2: ['L', 'R'], 6: ['L', 'R', 'C', 'LFE', 'Ls', 'Rs'] };
/** DTS frames with another tone in each channel. */
function tones(count: number, channels: 2 | 6, bitrate: number): Uint8Array[] {
  const encoder = (dts._init_encoder as unknown as (channels: number, rate: number, bitrate: number) => number)(channels, 48000, bitrate), out: Uint8Array[] = []; assert.ok(encoder);
  for (let f = 0; f < count; f++) {
    const at = dts._get_encode_input_ptr(encoder, 512 * channels * 4), input = new Float32Array(dts.HEAPU8.buffer, at, 512 * channels);
    for (let i = 0; i < 512; i++) for (let c = 0; c < channels; c++) input[i * channels + c] = 0.3 * Math.sin(2 * Math.PI * TONES[c]! * (f * 512 + i) / 48000);
    const size = dts._encode_frame(encoder, BigInt(f * 512)); assert.ok(size > 0); const p = dts._get_encoded_data(encoder); out.push(dts.HEAPU8.slice(p, p + size));
  } return out;
}
const size = (n: number) => n < 127 ? [0x80 | n] : n < 16000 ? [0x40 | n >> 8, n & 255] : [0x10 | n >> 24, n >> 16 & 255, n >> 8 & 255, n & 255];
const el = (id: number[], ...body: (number[] | Uint8Array)[]) => { const inside = Buffer.concat(body.map(b => Buffer.from(b))); return Buffer.concat([Buffer.from([...id, ...size(inside.length)]), inside]); };
const text = (s: string) => Buffer.from(s, 'latin1'), CLUSTER = [0x1f, 0x43, 0xb6, 0x75], seconds = 4;
const entry = (number: number, type: number, codec: string, ...more: Buffer[]) => el([0xae], el([0xd7], [number]), el([0x83], [type]), el([0x86], text(codec)), ...more);
type Style = 'single' | 'group' | 'fixed' | 'xiph' | 'ebml';
/** A film of `seconds`: one-second clusters, 25 pictures a second and DTS frames written the way different programs do. */
function film(frames: Uint8Array[], style: Style, codec = 'A_DTS'): Buffer {
  const noise = (n: number, seed: number) => Uint8Array.from({ length: n }, (_, i) => (i * 7919 + seed * 104729) % 251), clusters: Buffer[] = []; let next = 0;
  const block = (track: number, ticks: number, flags: number, data: Uint8Array | Buffer) => Buffer.concat([Buffer.from([0x80 | track, ticks >> 8 & 255, ticks & 255, flags]), data]);
  for (let s = 0; s < seconds; s++) {
    const items: Buffer[] = [];
    for (let p = 0; p < 25; p++) {
      const data = noise(p ? 900 : 5000, s * 25 + p); if (p === 3) data.set([0x1f, 0x43, 0xb6, 0x75, 0x80, 0x01], 40); // looks like a cluster, is a picture
      items.push(el([0xa3], block(1, p * 40, 0, data)));
      while (next < frames.length && next * 512 / 48 < s * 1000 + p * 40 + 40) {
        const many = style === 'single' || style === 'group' ? 1 : 4, some = frames.slice(next, next + many), ticks = Math.round(next * 512 / 48) - s * 1000, all = Buffer.concat(some);
        if (style === 'single') items.push(el([0xa3], block(2, ticks, 0x80, all))); else if (style === 'group') items.push(el([0xa0], el([0xa1], block(2, ticks, 0, all)), el([0x9b], [11])));
        else { const sizes = style === 'fixed' ? [] : style === 'xiph' ? some.slice(1).flatMap(f => [...Array(Math.floor(f.length / 255)).fill(255) as number[], f.length % 255]) : [...size(some[0]!.length), ...some.slice(2).map(() => 0xbf)]; items.push(el([0xa3], block(2, ticks, { fixed: 4, xiph: 2, ebml: 6 }[style], Buffer.concat([Buffer.from([some.length - 1, ...sizes]), all])))); }
        next += some.length;
      }
    }
    clusters.push(el(CLUSTER, el([0xe7], [s * 1000 >> 8, s * 1000 & 255]), el([0xbf], [1, 2, 3, 4]), ...items));
  }
  const tracks = el([0x16, 0x54, 0xae, 0x6b], entry(1, 1, 'V_MPEG4/ISO/AVC'), entry(2, 2, codec, el([0x23, 0xe3, 0x83], [0xa2, 0xc2, 0xab]), el([0xe1], el([0x9f], [6]))), entry(3, 17, 'S_TEXT/UTF8'));
  return Buffer.concat([el([0x1a, 0x45, 0xdf, 0xa3], []), el([0x18, 0x53, 0x80, 0x67], el([0x15, 0x49, 0xa9, 0x66], el([0x2a, 0xd7, 0xb1], [0x0f, 0x42, 0x40])), tracks, ...clusters, el([0x1c, 0x53, 0xbb, 0x6b], el([0xbb], el([0xb3], [0]))), el([0x12, 0x54, 0xc3, 0x67], noise(60, 1)))]);
}
const reader = (file: Uint8Array) => async (at: number, length: number) => file.slice(at, at + length);
function blocks(file: Uint8Array): { track: number; ms: number; data: Uint8Array }[] {
  const out: { track: number; ms: number; data: Uint8Array }[] = [];
  for (const s of children(file, 0, file.length)) if (s.id === 0x18538067) for (const c of children(file, s.at, s.end)) if (c.id === 0x1f43b675) { let base = 0; for (const x of children(file, c.at, c.end)) { if (x.id === 0xe7) base = file[x.at]! << 8 | file[x.at + 1]!; if (x.id === 0xa3) out.push({ track: file[x.at]! & 127, ms: base + ((file[x.at + 1]! << 8 | file[x.at + 2]!) << 16 >> 16), data: file.subarray(x.at + 4, x.end) }); } assert.equal([...children(file, c.at, c.end)].at(-1)!.end, c.end); }
  return out;
}
async function whole(file: Uint8Array, plan: DtsPlan, convert: DtsConvert, piece = 4096): Promise<Uint8Array> { const swap = new DtsSwap(plan, convert, 0, 0), out: Uint8Array[] = []; for (let at = 0; at < file.length; at += piece) for (const part of swap.push(file.slice(at, at + piece), at + piece >= file.length)) out.push(await part); return Buffer.concat(out); }
/** Which tone each channel of the AC-3 frames carries. */
function heard(frames: Uint8Array[], channels: number): number[] {
  const decoder = ac3._init_decoder(0), planes: number[][] = Array.from({ length: channels }, () => []); assert.ok(decoder);
  for (const f of frames) { const at = ac3._configure_decode_packet(decoder, f.length); ac3.HEAPU8.set(f, at); assert.equal(ac3._send_decode_packet(decoder, 0n), 0); while (ac3._receive_decoded_frame(decoder) === 1) { assert.equal(ac3._get_decoded_channels(decoder), channels); const n = ac3._get_decoded_sample_count(decoder); for (let c = 0; c < channels; c++) planes[c]!.push(...new Float32Array(ac3.HEAPU8.buffer, ac3._get_decoded_plane_ptr(decoder, c), n)); } }
  return planes.map(p => { const part = p.slice(24000, 48000), power = (hz: number) => { let a = 0, b = 0; part.forEach((x, i) => { a += x * Math.cos(2 * Math.PI * hz * i / 48000); b += x * Math.sin(2 * Math.PI * hz * i / 48000); }); return Math.hypot(a, b); }; const best = [...TONES].sort((x, y) => power(y) - power(x))[0]!; assert.ok(power(best) > 300, 'silence'); return best; });
}
const surround = tones(seconds * 94, 6, 1509000);
test('ADR-124 every way of writing DTS blocks becomes AC-3 of the same length, at the right times, with every channel in its place', async () => {
  assert.deepEqual(dtsCore(surround[0]!)!.speakers, SPEAKERS[6]);
  for (const style of ['single', 'group', 'fixed', 'xiph', 'ebml'] as const) {
    const file = film(surround, style), plan = (await planDts(reader(file), file.length))!, sound = new DtsSound(dts, ac3, 6, 448), out = await whole(file, plan, async (_track, frames) => sound.convert(frames));
    assert.deepEqual(plan.tracks, [{ number: 2, firstMs: 0, channels: 6, kbps: 448 }]); assert.equal(out.length, file.length); assert.deepEqual(matroskaTracks(out).map(t => t.codec), ['A_AC3', 'S_TEXT/UTF8']);
    for (const s of children(out, 0, out.length)) if (s.id === 0x18538067) for (const c of children(out, s.at, s.end)) if (c.id === 0x1f43b675) for (const x of children(out, c.at, c.end)) assert.ok([0xe7, 0xa3, 0xec].includes(x.id));
    const before = blocks(file).filter(b => b.track === 1), after = blocks(out), pictures = after.filter(b => b.track === 1), audio = after.filter(b => b.track === 2);
    assert.equal(pictures.length, seconds * 25); assert.deepEqual(pictures, before); assert.equal(audio.length, Math.floor(surround.length / 3));
    audio.forEach((b, i) => { assert.equal(b.data.length, 1792); assert.ok(Math.abs(b.ms - Math.max(0, i * 32 - 5.33)) <= 0.51, `${style} ${i} ${b.ms}`); });
    if (style !== 'xiph') assert.deepEqual(heard(audio.map(b => b.data), 6), TONES);
  }
});
test('ADR-124 a film without DTS, with another rate or with packed frames is left alone', async () => {
  const file = film(surround, 'single', 'A_AC3'); assert.equal(await planDts(reader(file), file.length), undefined);
  const other = film(surround.map(f => { const g = f.slice(); g[8] = g[8]! & ~0x3c | 8 << 2; return g; }), 'single'); assert.equal(await planDts(reader(other), other.length), undefined);
  assert.equal(await planDts(reader(new Uint8Array(500)), 500), undefined); assert.equal(laced(Uint8Array.of(3, 255), 2), undefined); assert.equal(dtsCore(Uint8Array.of(0x64, 0x58, 0x20, 0x25, 0, 0, 0, 0, 0, 0, 0, 0)), undefined);
});
test('ADR-124 a low-rate track becomes stereo that cannot clip; a damaged frame is silent and the next ones go on', async () => {
  const low = tones(12, 6, 754500), file = film(low, 'single'), plan = (await planDts(reader(file), file.length))!; assert.equal(plan.tracks[0]!.channels, 2); assert.ok(plan.tracks[0]!.kbps * 4 <= low[0]!.length);
  for (const out of [0, 1]) assert.ok(mix(SPEAKERS[6] as never, 2).reduce((sum, g) => sum + g[out]!, 0) <= 1.0001);
  const sound = new DtsSound(dts, ac3, 2, plan.tracks[0]!.kbps), made = sound.convert(low.map((bytes, index) => ({ index, bytes: index === 4 ? new Uint8Array(0) : bytes }))); assert.deepEqual(made.map(x => x.length), Array(4).fill(plan.tracks[0]!.kbps * 4));
  assert.deepEqual(heard(new DtsSound(dts, ac3, 2, 320).convert(tones(150, 2, 1509000).map((bytes, index) => ({ index, bytes }))), 2), TONES.slice(0, 2));
});
test('ADR-124 the relay answers from any position with the bytes of the same exchanged film', async () => {
  const fake: DtsConvert = async (track, frames) => frames.filter(f => f.index % 3 === 2).map(f => new Uint8Array(track.kbps * 4).fill(f.index % 256));
  for (const style of ['single', 'ebml'] as const) {
    const file = film(surround, style), plan = (await planDts(reader(file), file.length))!, all = await whole(file, plan, fake); let read = 0, open = 0, late = 0;
    const share = { readSize: 65536, open: async () => { open++; return { size: file.length }; }, release: async () => { open--; }, read: async (_file: unknown, at: number, length: number) => { if (!open) late++; read += length; await new Promise(r => setImmediate(r)); return file.slice(at, at + length); } } as unknown as ShareReader;
    const ask = async (range: string) => { const out: Uint8Array[] = []; let given = false; await relay({ receive: async () => given ? new Uint8Array(0) : (given = true, new TextEncoder().encode(`GET /x HTTP/1.1\r\nRange: bytes=${range}\r\n\r\n`)), send: async bytes => { out.push(bytes.slice()); }, close: () => {} }, () => ({ share: 'a', path: 'b.mkv' }), async () => share, { plan: async () => plan, convert: fake }); const raw = Buffer.concat(out); return raw.subarray(raw.indexOf('\r\n\r\n') + 4); };
    const wrong: string[] = [], same = async (from: number, to: number) => { if (!(await ask(`${from}-${to}`)).equals(all.subarray(from, to + 1))) wrong.push(`${from}-${to}`); };
    for (const from of [0, 1, plan.body - 1, plan.body, file.length - 90, file.length - 1]) await same(from, file.length - 1);
    for (let i = 0; i < 120; i++) { const from = (i * 48271 * 7) % file.length; await same(from, Math.min(file.length - 1, from + (i * 7919) % 90000)); }
    await new Promise(r => setTimeout(r, 20)); assert.deepEqual(wrong, []); assert.equal(late, 0, 'reads after the file was closed'); read = 0; await same(0, 999); assert.ok(read < 140000, `${read} bytes read for 1000`);
    const picture = file.indexOf(Buffer.from([0x1f, 0x43, 0xb6, 0x75, 0x80, 0x01])); assert.notEqual(await anchor(plan, reader(file), file.length, picture + 5), picture);
  }
});
test('ADR-124 when the sound Worker breaks, the film goes on in silence with every picture in place', async () => {
  const file = film(surround, 'fixed'), plan = (await planDts(reader(file), file.length))!; let asked = 0;
  const worker = { onmessage: null, onerror: null, terminate() {}, postMessage(m: { id: number; frames: { index: number }[] }) { if (++asked === 20) queueMicrotask(() => (worker.onerror as unknown as () => void)()); if (asked < 20) queueMicrotask(() => (worker.onmessage as unknown as (e: object) => void)({ data: { id: m.id, sounds: m.frames.filter(f => f.index % 3 === 2).map(() => new Uint8Array(1792)) } })); } }, port = new SoundPort(worker);
  const out = await whole(file, plan, (track, frames) => port.ask({ track, frames })), after = blocks(out); assert.equal(out.length, file.length);
  assert.deepEqual(after.filter(b => b.track === 1), blocks(file).filter(b => b.track === 1)); const heardUntil = after.filter(b => b.track === 2).length; assert.ok(heardUntil >= 20 && heardUntil <= 26, `${heardUntil}`);
});
test('ADR-124 three Workers sound like one: the joins between their runs cannot be heard', async () => {
  const port = () => { const mine = new DtsSound(dts, ac3, 6, 448), worker = { onmessage: null, onerror: null, terminate() {}, postMessage(m: { id: number; frames: never }) { const sounds = mine.convert(m.frames); queueMicrotask(() => (worker.onmessage as unknown as (e: object) => void)({ data: { id: m.id, sounds } })); } }; return new SoundPort(worker); };
  const track = { number: 2, firstMs: 0, channels: 6 as const, kbps: 448 }, frames = surround.map((bytes, index) => ({ index, bytes })), one = new DtsSound(dts, ac3, 6, 448).convert(frames), pool = new SoundPool([port(), port(), port()]), three: Uint8Array[] = [];
  for (let at = 0; at < frames.length; at += 5) three.push(...await pool.convert(track, frames.slice(at, at + 5))); assert.equal(three.length, one.length); assert.deepEqual(heard(three, 6), TONES);
  const planes = (list: Uint8Array[]) => { const d = ac3._init_decoder(0), out: number[] = []; for (const f of list) { ac3.HEAPU8.set(f, ac3._configure_decode_packet(d, f.length)); ac3._send_decode_packet(d, 0n); ac3._receive_decoded_frame(d); out.push(...new Float32Array(ac3.HEAPU8.buffer, ac3._get_decoded_plane_ptr(d, 0), 1536)); } return out; };
  const a = planes(one), b = planes(three); let worst = 0; for (let i = 3072; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i]! - b[i]!)); assert.ok(worst < 0.003, `largest difference ${worst}`); // the tone itself is 0.3
});
test('ADR-124 what was converted once is not converted again after a jump or a speed change, and the seam cannot be heard', async () => {
  let sent = 0; const port = () => { const mine = new DtsSound(dts, ac3, 6, 448), worker = { onmessage: null, onerror: null, terminate() {}, postMessage(m: { id: number; frames: { index: number }[] }) { sent += m.frames.length; const sounds = mine.convert(m.frames as never); queueMicrotask(() => (worker.onmessage as unknown as (e: object) => void)({ data: { id: m.id, sounds } })); } }; return new SoundPort(worker); };
  const track = { number: 2, firstMs: 0, channels: 6 as const, kbps: 448 }, frames = surround.map((bytes, index) => ({ index, bytes })), pool = new SoundPool([port(), port(), port()]);
  const run = async (from: number, to: number) => { sent = 0; const out: Uint8Array[] = []; for (let at = from; at < to; at++) out.push(...await pool.convert(track, frames.slice(at, at + 1))); return out; };
  const half = await run(0, 180), whole = await run(0, frames.length); assert.ok(sent < (frames.length - 180) * 1.3 + 12, `sent ${sent}`); assert.equal(whole.length, Math.floor(frames.length / 3)); assert.deepEqual(whole.slice(1, 59), half.slice(1, 59));
  const again = await run(0, frames.length); assert.ok(sent <= 12, `sent again ${sent}`); assert.deepEqual(again.slice(1, -1), whole.slice(1, -1)); // the last group has no next one: it is made anew
  const fresh = new SoundPool([port(), port(), port()]), plain: Uint8Array[] = []; for (const f of frames) plain.push(...await fresh.convert(track, [f]));
  const planes = (list: Uint8Array[]) => { const d = ac3._init_decoder(0), out: number[] = []; for (const f of list) { ac3.HEAPU8.set(f, ac3._configure_decode_packet(d, f.length)); ac3._send_decode_packet(d, 0n); ac3._receive_decoded_frame(d); out.push(...new Float32Array(ac3.HEAPU8.buffer, ac3._get_decoded_plane_ptr(d, 0), 1536)); } return out; };
  const a = planes(plain), b = planes(whole); let worst = 0; for (let i = 3072; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i]! - b[i]!)); assert.ok(worst < 0.003, `largest difference ${worst}`);
  // A jump into the middle of a group: its first, incomplete frame must not be kept for later.
  const jump = new SoundPool([port(), port(), port()]); for (let at = 100; at < 140; at++) await jump.convert(track, [frames[at]!]);
  const through: Uint8Array[] = []; for (const f of frames.slice(0, 180)) through.push(...await jump.convert(track, [f])); const c = planes(through); worst = 0; for (let i = 3072; i < c.length; i++) worst = Math.max(worst, Math.abs(a[i]! - c[i]!)); assert.ok(worst < 0.003, `after a jump ${worst}`);
});
test('ADR-124 only the original DTS core reaches the decoder: later extensions are cut off and switched off', () => {
  const seen: Uint8Array[] = [], spy = { ...dts, get HEAPU8() { return dts.HEAPU8; }, _configure_decode_packet: (d: number, size: number) => { const at = dts._configure_decode_packet(d, size); spyAt = [at, size]; return at; }, _decode_packet: (d: number, pts: bigint) => { seen.push(dts.HEAPU8.slice(spyAt[0], spyAt[0]! + spyAt[1]!)); return dts._decode_packet(d, pts); } } as DtsModule; let spyAt: number[] = [0, 0];
  // As in a DTS-HD file: the core says that it carries an extension, and a lossless part (64 58 20 25) follows it.
  const frames = surround.slice(0, 9).map((core, index) => { const bytes = new Uint8Array(core.length + 64); bytes.set(core); bytes[10]! |= 0x10; bytes.set([0x64, 0x58, 0x20, 0x25], core.length); return { index, bytes }; });
  assert.equal(new DtsSound(spy, ac3, 6, 448).convert(frames).length, 3); assert.equal(seen.length, 9);
  seen.forEach((bytes, i) => { assert.equal(bytes.length, surround[i]!.length); assert.equal(bytes[10]! & 0x10, 0); assert.equal(Buffer.from(bytes).includes(Buffer.from([0x64, 0x58, 0x20, 0x25])), false); });
});
