import { dtsCore, type DtsConvert, type DtsFrame, type DtsTrack, type Speaker } from './dts-matroska.ts';
/** The functions this app uses of @mediabunny/dts and @mediabunny/ac3 (FFmpeg as WASM). */
export interface DtsModule { HEAPU8: Uint8Array; _init_decoder(): number; _configure_decode_packet(decoder: number, size: number): number; _decode_packet(decoder: number, pts: bigint): number; _get_decoded_format(decoder: number): number; _get_decoded_channels(decoder: number): number; _get_decoded_sample_count(decoder: number): number; _get_decoded_plane_ptr(decoder: number, channel: number): number; _flush_decoder(decoder: number): void }
export interface Ac3Module { HEAPU8: Uint8Array; _init_encoder(codec: number, channels: number, rate: number, bitrate: number): number; _get_encode_input_ptr(encoder: number, bytes: number): number; _encode_frame(encoder: number, pts: bigint): number; _get_encoded_data(encoder: number): number; _close_encoder(encoder: number): void }
const SAMPLES = 512, FLOAT_PLANES = 8, HALF = Math.SQRT1_2, OUT: readonly Speaker[] = ['L', 'R', 'C', 'LFE', 'Ls', 'Rs'];
/** How loud each decoded channel is in each output channel; a stereo mix is lowered so that it cannot clip. */
export function mix(speakers: readonly Speaker[], channels: 2 | 6): number[][] {
  const gains = speakers.map(s => OUT.slice(0, channels).map((o, i) => s === o ? 1 : s === 'S' ? channels === 6 ? i > 3 ? HALF : 0 : 0.5 : channels === 2 && (s === 'C' || s === (i ? 'Rs' : 'Ls')) ? HALF : 0));
  const loudest = Math.max(1, ...Array.from({ length: channels }, (_, i) => gains.reduce((sum, g) => sum + g[i]!, 0))); return gains.map(g => g.map(x => x / loudest));
}
/** ADR-124: one DTS track becomes AC-3. Frames that do not follow each other start afresh; a damaged one is silent. */
export class DtsSound {
  private readonly decoder: number; private encoder = 0; private last = NaN; private pts = 0n; private readonly mixes = new Map<string, number[][]>();
  constructor(private readonly dts: DtsModule, private readonly ac3: Ac3Module, private readonly channels: 2 | 6, private readonly kbps: number) { this.decoder = dts._init_decoder(); if (!this.decoder) throw new Error('DTS decoder'); this.restart(); }
  private input(): Float32Array { const bytes = SAMPLES * 3 * this.channels * 4, at = this.ac3._get_encode_input_ptr(this.encoder, bytes); if (!at) throw new Error('AC-3 memory'); return new Float32Array(this.ac3.HEAPU8.buffer, at, bytes / 4); }
  private restart(): void {
    this.dts._flush_decoder(this.decoder); if (this.encoder) this.ac3._close_encoder(this.encoder);
    this.encoder = this.ac3._init_encoder(0, this.channels, 48000, this.kbps * 1000); if (!this.encoder) throw new Error('AC-3 encoder'); this.pts = 0n; this.input().fill(0);
  }
  convert(frames: readonly DtsFrame[]): Uint8Array[] {
    const made: Uint8Array[] = [];
    for (const { index, bytes } of frames) {
      if (index !== this.last + 1) this.restart(); this.last = index; const slot = (index % 3 + 3) % 3; this.decode(bytes, slot); if (slot !== 2) continue;
      const size = this.ac3._encode_frame(this.encoder, this.pts), at = size > 0 ? this.ac3._get_encoded_data(this.encoder) : 0; this.pts += BigInt(SAMPLES * 3); made.push(this.ac3.HEAPU8.slice(at, at + Math.max(0, size)));
    }
    return made;
  }
  private decode(bytes: Uint8Array, slot: number): void {
    const { dts, decoder, channels } = this, start = slot * SAMPLES * channels, out = this.input().subarray(start, start + SAMPLES * channels); out.fill(0);
    const core = dtsCore(bytes); if (!core) return; const at = dts._configure_decode_packet(decoder, core.size); if (!at) return;
    dts.HEAPU8.set(bytes.subarray(0, core.size), at); dts.HEAPU8[at + 10]! &= ~0x10; // the core only: extensions would change its rate or its channels
    if (dts._decode_packet(decoder, 0n) < 0 || dts._get_decoded_format(decoder) !== FLOAT_PLANES || dts._get_decoded_sample_count(decoder) !== SAMPLES || dts._get_decoded_channels(decoder) !== core.speakers.length) return;
    const key = core.speakers.join(); let gains = this.mixes.get(key); if (!gains) this.mixes.set(key, gains = mix(core.speakers, channels));
    gains.forEach((row, c) => { const plane = new Float32Array(dts.HEAPU8.buffer, dts._get_decoded_plane_ptr(decoder, c), SAMPLES); row.forEach((gain, o) => { if (gain) for (let i = 0; i < SAMPLES; i++) out[i * channels + o]! += plane[i]! * gain; }); });
  }
}
/** What the relay's Worker and the sound Worker say to each other. */
export interface SoundRequest { id: number; track?: DtsTrack; frames?: DtsFrame[] }
export interface SoundAnswer { id: number; sounds?: Uint8Array[]; failed?: true }
/** One sound Worker as the relay sees it. A Worker that broke leaves silence, not a film that waits for it. */
export class SoundPort {
  private last = 0; private ended = false; private readonly waiting = new Map<number, (answer?: SoundAnswer) => void>();
  constructor(private readonly worker: Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror'>) {
    worker.onmessage = (event: MessageEvent<SoundAnswer>) => { const done = this.waiting.get(event.data.id); this.waiting.delete(event.data.id); done?.(event.data); }; worker.onerror = () => this.end();
  }
  ask(request: Omit<SoundRequest, 'id'>): Promise<Uint8Array[]> {
    if (this.ended) return Promise.reject(new Error('sound')); const id = ++this.last;
    return new Promise((resolve, reject) => { this.waiting.set(id, answer => { if (answer && !answer.failed) resolve(answer.sounds ?? []); else reject(new Error('sound')); }); this.worker.postMessage({ id, ...request }); });
  }
  end(): void { this.ended = true; this.worker.terminate(); for (const done of this.waiting.values()) done(); this.waiting.clear(); }
}
// shortcut: about two minutes of one track (7 MB) stay converted; keep more if longer jumps back should be quick too.
const RUN = 8, KEPT = 4096;
/** Several sound Workers share the time line in runs of 8 AC-3 frames. Each run starts one frame early, so that its filters have settled where it takes over.
 * The player asks again for what it already had after a change of speed or a short jump: that comes from `kept`. */
export class SoundPool {
  private readonly kept = new Map<string, Uint8Array>(); private readonly seen = new Map<number, { last: number; clean: number }>();
  constructor(private readonly ports: readonly SoundPort[]) {}
  readonly convert: DtsConvert = async (track, frames) => {
    const group = (index: number) => Math.floor(index / 3), owner = (g: number) => { const n = this.ports.length; return ((Math.floor(g / RUN) + track.number) % n + n) % n; };
    const key = (g: number) => `${track.number}:${g}`, first = frames[0]!.index, last = frames[frames.length - 1]!.index, before = this.seen.get(track.number), ends = frames.filter(f => group(f.index + 1) > group(f.index)).map(f => f.index);
    // After a jump the first group is incomplete or not warmed up: it is played, but not kept.
    const clean = before?.last === first - 1 ? before.clean : Math.ceil(first / 3) + 1; this.seen.set(track.number, { last, clean });
    // The group after these must be there too: otherwise these frames are its warm-up.
    let ready = true; for (let g = group(first); g <= group(last) + 1; g++) ready &&= this.kept.has(key(g));
    if (ready) return ends.map(index => this.kept.get(key(group(index)))!);
    const made = await Promise.all(this.ports.map(async (port, i) => {
      const mine = frames.filter(f => owner(group(f.index)) === i || owner(group(f.index) + 1) === i); if (!mine.length) return [];
      const sounds = await port.ask({ track, frames: mine }); return mine.filter(f => group(f.index + 1) > group(f.index)).map((f, k) => ({ index: f.index, bytes: sounds[k] ?? new Uint8Array(0), wanted: owner(group(f.index)) === i }));
    }));
    return made.flat().filter(x => x.wanted).sort((a, b) => a.index - b.index).map(({ index, bytes }) => {
      const at = key(group(index)), had = this.kept.get(at); if (had) return had; // made again only to warm up the next one
      if (group(index) >= clean) { this.kept.set(at, bytes); if (this.kept.size > KEPT) this.kept.delete(this.kept.keys().next().value!); } return bytes;
    });
  };
  start(): Promise<unknown> { return Promise.all(this.ports.map(port => port.ask({}))); }
  end(): void { for (const port of this.ports) port.end(); }
}
