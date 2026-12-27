import { assLine, assScript, type AssLine } from './ass.ts';
import { PgsDecoder, vobPicture, vobSetup, type SubtitlePicture } from './picture-subtitles.ts';
import type { MatroskaSubtitles, SubtitleBlock, SubtitleTrack } from './matroska-subtitles.ts';
export type SubtitleItem = { startMs: number; endMs: number } & ({ line: AssLine } | { picture: SubtitlePicture });
const BEFORE_MS = 10000, AHEAD_MS = 30000, LOST_MS = 15000, KEEP_MS = 30000, LONGEST_MS = 30000, ENDLESS_MS = 7200000, WAIT_MS = 250, RETRY_MS = 2000, RETRIES = 5, MAX_ITEMS = 5000;
const DIALOGUE = '[V4+ Styles]\nFormat: Name, Fontsize, Outline, Alignment, MarginL, MarginR, MarginV\nStyle: Default,17,1,2,20,20,14';
const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
/** ADR-125: keeps the subtitles around the playing moment ready. It reads half a minute ahead and starts again where the viewer jumps to. */
export class SubtitleFeed {
  readonly script; private items: SubtitleItem[] = []; private run = 0; private from = 0; private until = 0; private now = 0; private settled = false; private readonly vob;
  constructor(private readonly file: Pick<MatroskaSubtitles, 'read'>, private readonly track: SubtitleTrack) {
    const setup = track.kind === 'ass' || track.kind === 'vobsub' ? new TextDecoder().decode(track.setup) : DIALOGUE; this.script = assScript(setup); this.vob = vobSetup(setup);
  }
  /** What is on the screen at this moment of the film. */
  at(nowMs: number): SubtitleItem[] {
    const jumped = nowMs > this.now + LOST_MS; this.now = nowMs; if (!this.run || nowMs < this.from || nowMs > this.until + LOST_MS && (jumped || this.settled)) this.start();
    this.items = this.items.filter(i => i.endMs > nowMs - KEEP_MS); return this.items.filter(i => i.startMs <= nowMs && nowMs < i.endMs);
  }
  close(): void { this.run = -1; this.items = []; }
  private start(): void { if (this.run < 0) return; this.items = []; this.settled = false; this.until = this.from = Math.max(0, this.now - BEFORE_MS); void this.pump(++this.run); }
  private async pump(run: number): Promise<void> {
    for (let failures = 0; run === this.run && failures < RETRIES; failures++) {
      try {
        const pgs = new PgsDecoder(), begin = Math.max(this.from, this.until - BEFORE_MS); this.items = this.items.filter(i => i.startMs < begin);
        for await (const { ms, block } of this.file.read(this.track, begin)) {
          if (run !== this.run) return; if (block) this.add(block, pgs); if (ms > this.until) { this.until = ms; this.settled = true; failures = 0; }
          while (run === this.run && this.until > this.now + AHEAD_MS) await pause(WAIT_MS);
        }
        if (run === this.run) this.until = Infinity; return;
      } catch { await pause(RETRY_MS); } // the network share was busy or gone: go on from the same place
    }
  }
  /** A disc shows one picture at a time. */
  private replace(next: SubtitleItem & { picture: SubtitlePicture }): void { for (const item of this.items) if (item.endMs > next.startMs) item.endMs = next.startMs; if (next.picture.images.length) this.items.push(next); }
  private add(block: SubtitleBlock, pgs: PgsDecoder): void {
    const { startMs, bytes } = block, endMs = startMs + (block.durationMs > 0 && block.durationMs < ENDLESS_MS ? block.durationMs : LONGEST_MS), text = () => new TextDecoder().decode(bytes); if (this.items.length >= MAX_ITEMS) return;
    if (this.track.kind === 'pgs') {
      const picture = pgs.push(bytes); if (!picture) return;
      this.replace({ startMs, endMs, picture });
    } else if (this.track.kind === 'vobsub') { const picture = vobPicture(this.vob, bytes); if (picture) this.replace({ startMs: startMs + (picture.startMs ?? 0), endMs: Math.min(endMs, startMs + (picture.endMs ?? Infinity)), picture }); }
    else {
      const line = assLine(this.script, this.track.kind === 'ass' ? text() : `0,0,Default,,0,0,0,,${text().replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>|\{[^}]*\}/g, '').trim().replace(/\r?\n/g, '\\N')}`); if (line) this.items.push({ startMs, endMs, line });
    }
  }
}
