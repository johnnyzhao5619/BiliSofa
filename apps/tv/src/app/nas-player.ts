import { DomainError } from '../../../../packages/contracts/src/index.ts';
import type { NasServer, NasVideo } from '../../../../packages/contracts/src/nas.ts';
import type { MediaFailure } from '../../../../packages/contracts/src/media-failure.ts';
import { VOD_RATES, type VodRate } from '../../../../packages/contracts/src/vod-catalog.ts';
import type { MatroskaSubtitles, SubtitleTrack } from '../../../../packages/media/src/matroska-subtitles.ts';
import { OverlayMotionClock } from '../../../../packages/media/src/overlay-clock.ts';
import { SubtitleFeed } from '../../../../packages/media/src/subtitle-feed.ts';
import type { FoundSubtitle } from '../../../../packages/media/src/online-subtitles.ts';
import type { SubtitleFile } from '../../../../packages/media/src/subtitle-file.ts';
import type { MatroskaTrack } from '../../../../packages/media/src/matroska-tracks.ts';
import { MediaSession } from '../../../../packages/media/src/session.ts';
import { SeekPreview } from '../../../../packages/media/src/seek-preview.ts';
import { SeekGesture } from '../../../../packages/media/src/seek-acceleration.ts';
import type { AvplayBackend, FileTrack, TrackType } from '../platform/avplay.ts';
import { MAX_SHIFT_MS, type CaptionSize, type NasStore } from '../platform/nas-store.ts';
import { nasShare } from '../platform/nas-share.ts';
import { besideSubtitles, nasSubtitles, nasTracks } from '../platform/nas-client.ts';
import { usb } from '../platform/usb.ts';
import { findSubtitles, loadSubtitle } from '../platform/online-subtitles.ts';
import { createNasPlayer } from '../platform/samsung.ts';
import { clockTime } from '../ui/content-card.ts';
import { setDisabled, setHidden, setText } from '../ui/dom-write.ts';
import { tell } from '../ui/kids-art.ts';
import { SubtitleView } from '../ui/subtitle-view.ts';
import type { AppDiagnostics } from './app-diagnostics.ts';
import { ICONS, openPlayerSettings, PlayerPresentation, setIcon, setLabel } from './player-presentation.ts';
import { productButton } from './product-frame.ts';
import { openRatePicker } from './rate-picker.ts';
import type { TvShell } from './tv-shell.ts';
import { VodControls } from './vod-controls.ts';
import { nowWatching } from './watching.ts';
/** What plays before and after the current file: a folder in order, or random picks. */
export interface NasRun {
  readonly label: string;
  /** Folder order continues and records where each file stopped; random picks start at the beginning and record nothing. */
  readonly resume: boolean;
  step(direction: 1 | -1): Promise<NasVideo | undefined>;
  /** The whole folder, for the playlist; random picks have none. */
  readonly list?: { readonly folder: string; readonly videos: readonly NasVideo[]; at(): number; choose(index: number): NasVideo };
}
/** `from`: where the first video starts, when the viewer already chose; later ones follow the setting. */
/** `above`: what a media server's folder lies in. `quiet`: no title goes to the subtitle service, for private folders and for children (ADR-129). */
export interface NasPlayerServices { from?: number | undefined; store: NasStore; device: NasServer; above?: string[] | undefined; quiet?: boolean; diagnostics: AppDiagnostics; jumpSeconds: number; closed?(): void; }
const AUTO_SEEK_MS = 1200, SKIP_MS = 4000, MAX_SKIPS = 3;
const AUDIO_ICON = 'M11 5 6 9H2v6h4l5 4zM15 9a4 4 0 0 1 0 6M18 6a8 8 0 0 1 0 12';
const LIST_ICON = 'M4 6h.01M8 6h12M4 12h.01M8 12h12M4 18h.01M8 18h12', SIZES: readonly CaptionSize[] = ['small', 'medium', 'large'], SIZE_NAMES = { small: '小', medium: '中', large: '大' }, SIZE_SCALE = { small: 0.8, medium: 1, large: 1.3 };
const OWN_KINDS = { ass: 'ASS', text: '', pgs: '图形', vobsub: '图形' }, CHINESE = /[中简繁]|\b(?:chs|cht|sc|tc|gb|big5)\b/i;
const SHIFT_MS = 500, READING = '正在读取字幕，请稍后再打开', LOADING = '正在下载字幕';
const SILENT = /^(?:a_)?(dts|dca|true-?hd|mlp)/i;
/** ADR-128: whether the TV's player opens files on a USB drive by itself. Samsung does not say so; once it refuses one, the rest of this run goes through the app. */
let usbDirect = true;
/** The player on the screen, for when the TV puts something else in front, such as its own page for a drive just plugged in. */
export const onScreen: { player?: { leave(): void; back(): void }; closed?: () => void } = {};
export function failureText(failure: MediaFailure | undefined, place = 'NAS'): string {
  if (failure?.reason === 'unsupported') return '电视不支持这个视频的格式';
  if (failure?.reason === 'login' || failure?.reason === 'permission') return '没有权限打开这个文件，请检查网络共享的用户名和密码';
  if (failure?.reason === 'timeout') return `${place} 长时间没有响应`;
  return `没能播放：${place} 连接中断，或电视不支持这个格式`;
}
/** A track as the viewer reads it: the file's own name for it, when the file has one. */
export type NamedTrack = FileTrack & { name?: string };
/** The file header lists every track, AVPlay only those it can use: no DTS sound, and SRT subtitles but not ASS or pictures. Names are used only when both lists match. */
export function nameTracks(tracks: readonly FileTrack[], header: readonly MatroskaTrack[], type: TrackType): { tracks: NamedTrack[]; hidden: number } {
  const all = header.filter(t => t.type === type), usable = type === 'AUDIO' && all.length === tracks.length ? all : all.filter(t => type === 'TEXT' ? t.codec === 'S_TEXT/UTF8' : !SILENT.test(t.codec)), same = usable.length === tracks.length;
  return { tracks: tracks.map((track, i) => same ? { ...track, language: track.language || usable[i]!.language.toLowerCase(), name: usable[i]!.name } : track), hidden: Math.max(0, all.length - tracks.length) };
}
export function trackLabel(track: NamedTrack, position: number): string {
  let language = ''; try { if (track.language && track.language !== 'und') language = new Intl.DisplayNames(['zh-CN'], { type: 'language' }).of(track.language) ?? ''; } catch { /* not a language code */ }
  const codec = /^(mpeg|plain)$/.test(track.codec) ? '' : track.codec.toUpperCase(), words = [...new Set([language, track.name])].filter(Boolean);
  return [...(words.length ? words : [`轨道 ${position + 1}`]), SILENT.test(codec) ? `${codec}（电视可能放不出）` : codec, track.channels ? `${track.channels} 声道` : ''].filter(Boolean).join(' · ');
}
/** The app shows these itself (ADR-125). Without a choice of the viewer: Chinese first, then the file's own default. */
export function usualSubtitle(tracks: readonly SubtitleTrack[]): SubtitleTrack | undefined { return tracks.find(t => /^(?:chi|zho|zh|cmn|yue)\b/.test(t.language) || CHINESE.test(t.name)) ?? tracks.find(t => t.usual) ?? tracks[0]; }
function sameTrack<T extends { language: string; name?: string }>(tracks: readonly T[], wanted: { language: string; name: string; position: number }): T | undefined { return tracks.find(t => t.name && t.name === wanted.name && t.language === wanted.language) ?? tracks.find(t => t.language && t.language === wanted.language) ?? tracks[wanted.position]; }
/** Subtitle rows may carry simple markup; only their words are shown. */
export function subtitleText(raw: string): string { return raw.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>|\{\\[^}]*\}/g, '').trim().slice(0, 500); }
export function openNasPlayer(shell: TvShell, first: NasVideo, run: NasRun, services: NasPlayerServices): void {
  shell.openModal('nas-player', owner => {
    const { store, diagnostics } = services, { kids } = store, quietly = kids || !!services.quiet;
    const panel = document.createElement('section'), title = document.createElement('h2'), timeline = document.createElement('p'), status = document.createElement('p'), controls = document.createElement('div'), content = document.createElement('div'), caption = document.createElement('p');
    panel.className = 'media-panel vod-panel'; timeline.setAttribute('role', 'timer'); status.setAttribute('role', 'status'); caption.className = 'nas-caption'; caption.hidden = true;
    let video = first, session: MediaSession | undefined, backend: AvplayBackend | undefined;
    let busy = true, blocked = false, automatic = true, subtitles = true, rateNow: VodRate = 1, header: MatroskaTrack[] = [], fill = false, failed = false, wokeUp = false, relayed = false, reached = 0, skips = 0, note = '', terminal = '', silent = '', tracksRead = false, fileRead = false, savedAt = 0, choices = 0, shift = 0, kept = 0, known = 0;
    /** `away`: until the app is in front again. `cut`: what was stopped for that. `held`: opened paused and not played yet. `begun`: the open video has told its time. */
    let away: Promise<void> | undefined, arrive = () => {}, cut: { paused: boolean; shift: number } | undefined, held = false, begun = false;
    /** The viewer's track choice goes on to the next episode: same language, else same place in the list. */
    const wantedTracks: Partial<Record<TrackType, { language: string; name: string; position: number }>> = {};
    /** The file's own subtitles: read ahead by `feed`, drawn by `view`. `texts` ends every read of this file. */
    const view = new SubtitleView(), clock = new OverlayMotionClock(); let texts = new AbortController(), file: MatroskaSubtitles | undefined, own: SubtitleTrack | undefined, feed: SubtitleFeed | undefined, online: SubtitleFile | undefined, beside: SubtitleFile[] = [];
    const show = (track: SubtitleTrack | undefined) => { choices++; if (track !== own) shift = 0; feed?.close(); own = track; const source = [online, ...beside].find(b => track && b?.track === track) ?? file; feed = track && source && new SubtitleFeed(source, track); view.clear(); };
    let captionTimer: ReturnType<typeof setTimeout> | undefined, skipTimer: ReturnType<typeof setTimeout> | undefined, autoSeek: ReturnType<typeof setTimeout> | undefined;
    const media = () => session?.snapshot(), length = () => media()?.durationMs || (held ? known : 0), place = () => video.url.startsWith('usb:') ? 'U 盘' : 'NAS';
    const ready = () => { const s = media(); return !busy && !terminal && !!s && !s.seeking && ['playing', 'paused'].includes(s.state); };
    /** A video tells no time before it plays: until then it stands where it was opened. One opened paused has no length either, and a jump opens it anew. */
    const position = () => media()?.timeMs || (begun ? 0 : reached);
    const preview = new SeekPreview(length, position), gesture = new SeekGesture(AUTO_SEEK_MS), stepMs = () => gesture.next(services.jumpSeconds * 1000);
    const disarm = () => { clearTimeout(autoSeek); autoSeek = undefined; gesture.reset(); };
    const clearCaption = () => { clearTimeout(captionTimer); caption.hidden = true; caption.textContent = ''; };
    const quiet = () => { texts.abort(); show(undefined); file = online = undefined; beside = []; clearTimeout(skipTimer); disarm(); preview.cancel(); clearCaption(); };
    const jump = (ms: number) => { clearCaption(); if (held) { const moved = moves(); void open(video, ms, true); kept = moved; return; } void session?.seek(ms).catch(() => {}); };
    const commit = () => { disarm(); if (preview.targetMs !== undefined && ready()) void preview.confirm(async ms => { jump(ms); }); else preview.cancel(); update(); };
    const move = (delta: number) => { if (!ready() || !length()) return false; preview.move(delta); clearTimeout(autoSeek); autoSeek = setTimeout(commit, AUTO_SEEK_MS); update(); return true; };
    /** How far the viewer moved the subtitles; an online one keeps that itself. */
    const moves = () => own && own === online?.track ? 0 : kept || shift;
    const resumeAt = () => run.resume && store.view().resume !== 'start' ? store.progress(video).at : 0;
    /** One decoder at a time: the next file opens only after the previous one confirmed it is closed. */
    async function open(next: NasVideo, from?: number, paused = false): Promise<void> {
      busy = true; cut = undefined; kept = 0; begun = false; quiet(); terminal = ''; note = ''; silent = ''; tracksRead = fileRead = failed = false; if (next !== video) wokeUp = false; update();
      if (session && !(await session.close()).closed) { blocked = true; terminal = '上一个视频没有确认关闭，请重新打开应用'; update(); return; }
      await away; if (owner.signal.aborted) return;
      texts = new AbortController(); if (next !== video) known = 0; video = next; savedAt = 0; header = []; backend = undefined; relayed = false;
      const at = reached = from ?? resumeAt(); if (at) note = `已从 ${clockTime(at / 1000)} 继续`;
      /** A media server's own address; a shared file, and a USB file the TV cannot open or whose DTS sound it cannot play, come through the app. */
      const address = async (signal: AbortSignal): Promise<string> => {
        if (next.url.startsWith('http:')) return next.url;
        if (next.url.startsWith('usb:') && usbDirect && !(await nasTracks(next, signal)).some(track => /^A_DTS/.test(track.codec))) return usb().path(next.url);
        relayed = true; return nasShare().play(next.url, signal);
      };
      const current: MediaSession = new MediaSession({
        run: (signal, start) => new Promise((resolve, reject) => { signal.addEventListener('abort', () => resolve(), { once: true }); address(signal).then(url => { if (!signal.aborted) start({ url, kind: 'vod' }); }, reject); }),
        close: async () => { usb().release(); if (relayed) await nasShare().stop(); },
      }, source => { backend = createNasPlayer(source.url, relayed && next.url.startsWith('usb:')); if (backend) backend.onSubtitle = showCaption; return backend; }, (outcome, closure, failure) => {
        if (current !== session) return;
        diagnostics.add('media', !closure.closed ? 'close_unknown' : outcome === 'ended' ? 'ended' : 'failed'); if (failure) diagnostics.mediaFailure(failure);
        if (owner.signal.aborted) return;
        quiet(); let skipping = false;
        if (!closure.closed) { blocked = true; terminal = '播放器没有确认关闭，请重新打开应用'; }
        else if (outcome === 'ended') { terminal = '播放结束'; if (automatic) { void go(1, true); return; } }
        else if (next.url.startsWith('usb:') && !relayed && reached === at) { usbDirect = false; void open(next, at); return; }
        else if (failure?.reason === 'timeout' && reached === at && !wokeUp) { wokeUp = true; void open(next, at).then(() => { note = `${place()} 硬盘可能正在唤醒，再试一次`; }); return; }
        else if (failure?.reason !== 'unsupported' && Math.abs(reached - at) > 5000) { failed = true; terminal = `播放中断，${place()} 可能断开了连接。按“重试”从 ${clockTime(reached / 1000)} 继续`; }
        else { usbDirect = true; /* the app's own way failed too: the file was at fault, not the TV */ failed = true; terminal = failureText(failure, place()); if (automatic && ++skips < MAX_SKIPS) { terminal += '，即将播放下一个'; skipping = true; skipTimer = setTimeout(() => { void go(1, true); }, SKIP_MS); } }
        update(); if (failed && !skipping) layer.reveal('nas-restart');
      }, 13000, seen => {
        if (seen.timeMs > 0) { reached = seen.timeMs; begun ||= seen.reason === 'tick'; } if (seen.durationMs) known = seen.durationMs; if (seen.timeMs > 5000) skips = 0;
        if (run.resume && seen.durationMs && (seen.reason !== 'tick' || Math.abs(seen.timeMs - savedAt) >= 10000)) { savedAt = seen.timeMs; store.observe(next, seen.timeMs, seen.durationMs, run.list?.folder ?? '', services.device, services.above); }
      });
      session = current; busy = false; held = paused; current.start(at, paused, rateNow); update();
    }
    /** Another app must get the decoder; the player itself stays and goes on from the same place. */
    function leave(): void {
      if (away) return; away = new Promise(done => { arrive = done; }); const state = media()?.state; if (terminal || !session || state === 'closing' || state === 'closed') return; // an `open` on its way waits by itself
      cut = { paused: state === 'paused' || held && state !== 'playing', shift: moves() }; begun = false; quiet(); void session.close(); update();
    }
    function back(): void { away = undefined; arrive(); goOn(); }
    function goOn(): void { const was = cut; if (!was || away || busy || terminal || owner.signal.aborted) return; void open(video, reached, was.paused); kept = was.shift; }
    async function go(direction: 1 | -1, byItself = false): Promise<void> {
      if (busy || blocked || owner.signal.aborted) return;
      if (kids && store.kidsLeft() <= 0) { void shell.restart(); return; } // the time was up, only this video was still to end
      busy = true; clearTimeout(skipTimer); update();
      let next: NasVideo | undefined, failed = false;
      try { next = await run.step(direction); } catch { failed = true; }
      if (owner.signal.aborted) return;
      busy = false;
      if (next) { if (!byItself) skips = 0; await open(next); return; }
      if (byItself && !failed && kids) { void shell.closeOwnedBranch(owner); return; }
      const text = failed ? `暂时读不到 ${place()}，请稍后再试` : direction < 0 ? '前面没有视频了' : '后面没有视频了';
      if (byItself) terminal = failed ? text : '已全部播完'; else note = text;
      update(); goOn();
    }
    function showCaption(raw: string, durationMs: number): void {
      clearCaption(); const text = subtitleText(raw); if (!text || !subtitles || own || owner.signal.aborted) return;
      caption.textContent = text; caption.hidden = false; captionTimer = setTimeout(clearCaption, Math.max(500, Math.min(durationMs || 4000, 15000) / (media()?.acceptedRate ?? 1)));
    }
    const named = (type: TrackType) => nameTracks(backend?.fileTracks(type) ?? [], header, type);
    /** What the TV shows itself, then what only the app can show. */
    const ownTracks = () => [...(file?.tracks ?? []).filter(t => t.kind !== 'text' || !named('TEXT').tracks.length), ...beside.map(b => b.track), ...(online ? [online.track] : [])];
    /** The TV cannot move its own captions in time; for an MKV the app can read and draw the same track. */
    const shownByTv = () => Math.max(0, named('TEXT').tracks.findIndex(t => t.selected)); // unless told otherwise the TV shows the first
    const twin = (at: number) => { const texts = (file?.tracks ?? []).filter(t => t.kind === 'text'); return texts.length === named('TEXT').tracks.length ? texts[at] : undefined; };
    /** `step`: −1 earlier, 1 later, 0 back to how it was written. */
    function retime(step: -1 | 0 | 1): void {
      const next = step && Math.max(-MAX_SHIFT_MS, Math.min(MAX_SHIFT_MS, shift + step * SHIFT_MS)); if (next === shift) return;
      if (!own) { const track = twin(shownByTv()); if (!track) return; clearCaption(); show(track); }
      shift = next; const chosen = own === online?.track && store.subtitle(video); if (chosen) store.keepSubtitle(video, chosen, shift); update();
    }
    function pick(type: TrackType): void {
      const { tracks, hidden: missing } = named(type), more = type === 'TEXT' ? ownTracks() : [], hidden = Math.max(0, missing - more.length + (type === 'TEXT' ? beside.length + (online ? 1 : 0) : 0));
      if (!tracks.length && !more.length && (type === 'AUDIO' || !fileRead)) { note = type === 'TEXT' ? READING : hidden ? '这个视频的声音是 DTS/TrueHD，电视放不出来' : '没有读到可切换的音轨'; update(); return; }
      shell.openModal('nas-tracks', child => {
        const node = document.createElement('section'), heading = document.createElement('h2'), grid = document.createElement('div'); node.className = 'vod-picker'; grid.className = 'vod-grid'; heading.textContent = type === 'TEXT' ? '字幕' : '音轨';
        const others = document.createElement('p'); others.textContent = type === 'AUDIO' ? `另有 ${hidden} 条音轨，电视不支持` : [hidden ? `${tracks.length || more.length ? '另' : ''}有 ${hidden} 条字幕的格式不支持` : tracks.length || more.length ? '' : '这个视频没有内嵌字幕', quietly ? '' : '在线字幕来自迅雷字幕库，查找时会把片名发给它'].filter(Boolean).join('。'); others.hidden = type === 'AUDIO' && !hidden;
        const choose = (track: NamedTrack | undefined) => () => {
          const result = track ? backend?.selectTrack(type, track.index) ?? 'failed' : 'accepted';
          if (track && result === 'accepted') wantedTracks[type] = { language: track.language, name: track.name ?? '', position: tracks.indexOf(track) };
          if (type === 'TEXT' && result === 'accepted') { subtitles = !!track; if (track) store.keepSubtitle(video, undefined); clearCaption(); show(undefined); }
          note = result === 'accepted' ? '' : result === 'busy' ? '请在播放时切换音轨' : '电视没有接受这次切换'; void shell.back();
        };
        const buttons = tracks.map((track, i) => { const b = productButton(`nas-track-${i}`, trackLabel(track, i), choose(track)); b.setAttribute('aria-pressed', String(type === 'AUDIO' ? track.selected : subtitles && (own ? own === twin(i) : track.selected))); return b; });
        buttons.push(...more.map((track, i) => { const at = tracks.length + i, b = productButton(`nas-track-${at}`, trackLabel({ index: 0, language: track.language, name: track.name, codec: OWN_KINDS[track.kind], channels: 0, selected: false }, at), () => { if (track !== online?.track) { wantedTracks.TEXT = { language: track.language, name: track.name, position: at }; store.keepSubtitle(video, undefined); } subtitles = true; clearCaption(); show(track); note = ''; void shell.back(); }); b.setAttribute('aria-pressed', String(track === own)); return b; }));
        if (type === 'TEXT') { const off = productButton('nas-track-off', '关闭字幕', choose(undefined)); off.setAttribute('aria-pressed', String(!subtitles)); buttons.unshift(off);
          const automaticFind = productButton('nas-online-automatic', '', () => { store.keepView({ online: !store.view().online }); setText(automaticFind, findText()); }), findText = () => `没有字幕时自动查找：${store.view().online ? '开' : '关'}`; setText(automaticFind, findText());
          if (subtitles && (own || twin(shownByTv()))) {
            const draw = () => setText(offset, `字幕偏移 ‹ ${shift > 0 ? '+' : ''}${shift / 1000}秒 ›`), offset: HTMLButtonElement = productButton('nas-subtitle-shift', '', () => { retime(0); draw(); }); draw(); offset.className = 'nas-shift'; buttons.push(offset);
            others.textContent += '。字幕偏移：左右键每次0.5秒，＋为延后，确认键归零';
            shell.modalInput(child, { back: () => false, key: event => {
              const step = ['ArrowLeft', 'Left'].includes(event.key) || event.keyCode === 37 ? -1 : ['ArrowRight', 'Right'].includes(event.key) || event.keyCode === 39 ? 1 : 0; if (!step || document.activeElement !== offset) return false;
              retime(step); draw(); return true;
            } });
          }
          if (!quietly) buttons.push(productButton('nas-online', '在线查找字幕', () => { void shell.back().then(() => { if (!owner.signal.aborted) findOnline(); }); }), automaticFind); }
        const back = productButton('nas-tracks-back', '返回', () => { void shell.back(); });
        node.dataset.initialFocusId = (buttons.find(b => b.getAttribute('aria-pressed') === 'true') ?? buttons[0]!).dataset.focusId!;
        grid.append(...buttons); node.append(heading, others, grid, back); return node;
      });
    }
    const onlineIssue = (error: unknown) => error instanceof DomainError && error.code === 'unsupported' ? '这个字幕文件打不开，请换一条' : '字幕库没有回应，请稍后再试';
    async function useOnline(found: FoundSubtitle, words: string, at = 0): Promise<void> {
      const { signal } = texts, current = video, choice = ++choices, loaded = await loadSubtitle(found, signal); if (signal.aborted || choice !== choices) return; // the viewer chose something else meanwhile
      online = loaded; subtitles = true; clearCaption(); show(loaded.track); shift = at; store.keepSubtitle(current, found, at); note = words; update();
    }
    /** Pressed by the viewer: the answers as a list, the best first. From then on videos without subtitles look by themselves. */
    function findOnline(): void {
      const { signal } = texts, current = video, first = store.view().online === undefined; if (first) store.keepView({ online: true });
      shell.openModal('nas-online', child => {
        const node = document.createElement('section'), heading = document.createElement('h2'), state = document.createElement('p'), grid = document.createElement('div'), back = productButton('nas-online-back', '返回', () => { void shell.back(); });
        node.className = 'vod-picker nas-playlist'; grid.className = 'vod-grid vod-rate-list'; heading.textContent = '在线字幕'; state.setAttribute('role', 'status'); state.textContent = '正在查找'; node.dataset.initialFocusId = 'nas-online-back'; node.append(heading, state, grid, back);
        void findSubtitles(current.title, length() || current.durationMs, signal).then(found => {
          if (child.signal.aborted || signal.aborted) return; state.textContent = (found.length ? '选一条试试；对不上可以回来换' : '没有找到这个视频的字幕') + (first ? '。以后没有字幕的视频会自动查找，可在“字幕”里关闭' : '');
          grid.append(...found.map((item, i) => productButton(`nas-online-${i}`, [item.languages, item.name].filter(Boolean).join(' · '), () => { void shell.back().then(() => { if (owner.signal.aborted) return; note = LOADING; update(); useOnline(item, '').catch(error => { if (!signal.aborted && note === LOADING) { note = onlineIssue(error); update(); } }); }); })));
          if (found.length && document.activeElement === back) grid.querySelector('button')!.focus();
        }, error => { if (!child.signal.aborted && !signal.aborted) state.textContent = onlineIssue(error); }); return node;
      });
    }
    /** The one chosen for this video before; else, only for a video without any subtitles, a sure match. */
    async function usualOnline(): Promise<void> {
      const { signal } = texts, current = video, choice = choices, kept = store.subtitle(current); if (!subtitles || quietly) return;
      if (kept) { await useOnline(kept, '', kept.shiftMs); return; } if (!store.view().online || named('TEXT').tracks.length || ownTracks().length) return;
      const best = (await findSubtitles(current.title, length() || current.durationMs, signal)).find(f => f.sure); if (best && !signal.aborted && choice === choices) await useOnline(best, '已自动加载在线字幕，对不上可在“字幕”里换');
    }
    /** Once per file, after the picture runs: the names for the lists, then the viewer's usual tracks. */
    async function readTracks(current: NasVideo): Promise<void> {
      const { signal } = texts, [read, found, files] = await Promise.all([nasTracks(current, owner.signal, relayed), nasSubtitles(current, signal).catch(() => undefined), besideSubtitles(current, signal)]); if (owner.signal.aborted || signal.aborted || video !== current) return;
      if (!ready()) { tracksRead = false; return; } // a seek is running: ask again after it
      header = read; file = found; beside = files; fileRead = true; if (note === READING) note = ''; keepTracks();
      if (kept) { const track = own ?? twin(shownByTv()); if (track && !own) { clearCaption(); show(track); } if (track) shift = kept; kept = 0; }
      const codecs = header.some(t => t.type === 'AUDIO') ? header.filter(t => t.type === 'AUDIO') : backend?.fileTracks('AUDIO') ?? []; // ADR-124: the app turns DTS in an MKV that comes through it into AC-3, so this list no longer shows it there.
      const convertible = video.format === 'MKV' && !relayed && codecs.some(track => /^A_DTS/.test(track.codec));
      silent = codecs.length > 0 && codecs.every(track => SILENT.test(track.codec)) ? `这个视频的声音是 DTS/TrueHD，电视可能放不出声音${convertible ? '；从网络共享打开它就有声音' : ''}` : ''; update();
      usualOnline().catch(() => {}); // the film plays without them
    }
    function keepTracks(): void {
      for (const type of ['AUDIO', 'TEXT'] as const) {
        const wanted = wantedTracks[type], { tracks } = named(type), mine = type === 'TEXT' ? ownTracks() : [];
        if (type === 'TEXT') { const choice = wanted ? sameTrack([...tracks, ...mine], wanted) : beside.length ? usualSubtitle(beside.map(b => b.track)) : tracks.length ? undefined : usualSubtitle(mine), track = mine.find(t => t === choice); if (track) { if (subtitles) { clearCaption(); show(track); } continue; } }
        const track = wanted && sameTrack(tracks, wanted); if (track && !track.selected) backend?.selectTrack(type, track.index);
      }
    }
    function playlist(): void {
      const list = run.list!; if (busy || blocked) return;
      shell.openModal('nas-playlist', () => {
        const node = document.createElement('section'), heading = document.createElement('h2'), grid = document.createElement('div'); node.className = 'vod-picker nas-playlist'; grid.className = 'vod-grid vod-rate-list'; heading.textContent = `播放列表 · ${list.at() + 1} / ${list.videos.length}`;
        grid.append(...list.videos.map((item, i) => { const b = productButton(`nas-play-${i}`, item.title, () => { void shell.back().then(() => { if (i === list.at() && !terminal || owner.signal.aborted) return; skips = 0; void open(list.choose(i)); }); }); b.setAttribute('aria-pressed', String(i === list.at())); return b; }));
        node.dataset.initialFocusId = `nas-play-${list.at()}`; node.append(heading, grid, productButton('nas-playlist-back', '返回', () => { void shell.back(); })); return node;
      });
    }
    const button = (id: string, label: string, action: () => void) => { const b = productButton(id, label, () => { if (!owner.signal.aborted) action(); }); controls.append(b); return b; };
    const previous = button('nas-previous', '上一个', () => { void go(-1); });
    const toggle = button('nas-toggle', '暂停', () => { note = ''; session?.toggle(); update(); });
    const following = button('nas-next', '下一个', () => { void go(1); });
    if (run.list) button('nas-playlist', '播放列表', playlist);
    const audio = button('nas-audio', '音轨', () => pick('AUDIO')), text = button('nas-subtitles', '字幕', () => pick('TEXT'));
    const again = button('nas-restart', '从头播放', () => { note = ''; if (ready()) jump(0); else if (terminal && !blocked && !busy) { wanted = toggle; void open(video, failed ? reached : 0); } });
    const rate = button('nas-rate', '倍速：1×', () => openRatePicker(shell, VOD_RATES, media()?.acceptedRate ?? 1, value => { const result = session?.setRate(value) ?? 'busy'; if (result === 'accepted') rateNow = value; update(); return result; }));
    const picture = button('nas-picture', '画面：原始比例', () => { if (backend?.setFill(!fill)) fill = !fill; else note = '电视没有接受这次画面调整'; update(); });
    const size = button('nas-caption-size', '', () => { store.keepView({ caption: SIZES[(SIZES.indexOf(store.view().caption) + 1) % SIZES.length]! }); captionSize(); });
    const captionSize = () => { const now = store.view().caption; caption.dataset.size = now; setText(size, `字幕大小：${SIZE_NAMES[now]}`); }; captionSize();
    const auto = button('nas-automatic', '自动播放下一个：开', () => { automatic = !automatic; if (!automatic) clearTimeout(skipTimer); update(); });
    content.append(title, timeline, status, controls); const wake = productButton('nas-show-controls', '显示播放控制', () => {}); wake.className = 'vod-wake'; wake.hidden = true; panel.append(content, view.node, caption, wake);
    /** Children get a picture of what happens now, and only the keys that need no words. */
    const mood = document.createElement('p'); let felt: 'busy' | 'sorry' | '' = ''; if (kids) panel.append(mood);
    const presentation: PlayerPresentation = new PlayerPresentation(owner, panel, title, timeline, status, controls, ['nas-previous', 'nas-toggle', 'nas-next', 'nas-playlist', 'nas-audio', 'nas-subtitles', 'nas-restart'],
      { preview: move, confirm: commit, target: () => preview.targetMs, stepMs }, undefined,
      { openSettings: buttons => openPlayerSettings(shell, buttons), iconOnly: ['nas-previous', 'nas-toggle', 'nas-next'], icons: { 'nas-previous': ICONS.previous, 'nas-toggle': ICONS.pause, 'nas-next': ICONS.next, 'nas-playlist': LIST_ICON, 'nas-audio': AUDIO_ICON, 'nas-subtitles': ICONS.subtitles, 'nas-restart': ICONS.restart } });
    const layer = new VodControls(owner, panel, content, wake, () => preview.targetMs === undefined && !presentation.moreOpen && ready(), { toggle: () => { if (!ready()) return false; toggle.click(); return true; }, seek: direction => move(direction * stepMs()) });
    const spare = panel.querySelector<HTMLElement>(`[data-focus-id=${kids ? 'player-timeline' : 'player-more'}]`); if (kids) for (const b of controls.querySelectorAll<HTMLElement>('button')) if (![previous, toggle, following, again].includes(b as HTMLButtonElement)) setHidden(b, true);
    let wanted: HTMLButtonElement | undefined = toggle, parked = panel.querySelector<HTMLElement>('[data-focus-id=player-timeline]');
    shell.modalInput(owner, {
      back() { if (preview.targetMs !== undefined) { disarm(); preview.cancel(); update(); return true; } return presentation.back() || layer.back(); },
      key: event => layer.key(event) || presentation.key(event),
      media(command) {
        if (command === 'stop') { void shell.closeOwnedBranch(owner); return true; }
        if (command === 'forward' || command === 'rewind') { if (!panel.inert && move((command === 'forward' ? 1 : -1) * stepMs())) layer.reveal('player-timeline'); return true; }
        const state = media()?.state; if (!ready() || command === 'play' && state !== 'paused' || command === 'pause' && state !== 'playing') return true;
        toggle.click(); if (state === 'playing') layer.reveal(); return true;
      },
    });
    function update(): void {
      if (owner.signal.aborted) return;
      const s = media(), available = ready(), playing = s?.state === 'playing'; if (playing) held = false;
      // DTS and TrueHD are the usual reason for a picture without sound: say it once the file tells its tracks.
      if (available && playing && !tracksRead && (s?.timeMs ?? 0) > 1500) { tracksRead = true; if (fill) backend?.setFill(true); void readTracks(video); }
      if (feed && s && !s.seeking && !busy && ['playing', 'paused'].includes(s.state)) view.show(feed.script, feed.at(Math.max(0, clock.frame({ source: video.url, timeMs: s.timeMs, durationMs: length(), playing, seeking: false, buffering: !!s.buffering, rate: s.acceptedRate ?? 1 }, performance.now()) - shift)), { aspect: file?.aspect ?? 0, fill, scale: SIZE_SCALE[store.view().caption] }); else view.clear();
      const feels = !kids ? '' : terminal ? 'sorry' : busy || !s || ['loading', 'preparing', 'ready', 'closing'].includes(s.state) || s.buffering ? 'busy' : ''; if (feels !== felt) tell(mood, felt = feels);
      setText(title, video.title);
      setText(status, [terminal || (busy || !s || ['loading', 'preparing', 'ready', 'closing'].includes(s.state) ? '正在打开视频' : s.seeking ? '正在跳转' : s.buffering ? '正在缓冲' : ''), terminal ? '' : silent, note].filter(Boolean).join(' · '));
      for (const b of [previous, following]) setDisabled(b, busy || blocked);
      // Pause stays reachable during a jump: Down from the bar would land on 上一个 and the next OK would change the video.
      setDisabled(toggle, !available && !(s?.seeking && !busy && !terminal)); for (const b of [audio, text]) setDisabled(b, !available);
      setDisabled(rate, !playing || !available); setDisabled(picture, !available); setText(picture, `画面：${fill ? '铺满屏幕' : '原始比例'}`); setLabel(again, failed ? '重试' : '从头播放'); setDisabled(again, busy || blocked || !available && !terminal);
      setLabel(toggle, playing ? '暂停' : '继续'); setIcon(toggle, playing ? ICONS.pause : ICONS.play); setText(rate, `倍速：${s?.acceptedRate ?? 1}×`); setText(auto, `自动播放下一个：${automatic ? '开' : '关'}`);
      presentation.update(position(), length() || known || video.durationMs, available && !!length(), run.label);
      layer.update(!!playing, !available || preview.targetMs !== undefined || presentation.moreOpen);
      // Opening disables the controls: the focus waits on a usable one, then returns to where the viewer was (暂停 at first).
      const active = document.activeElement as HTMLButtonElement | null; if (panel.inert) return;
      if (wanted && active === parked && !wanted.disabled) { const back = wanted; wanted = undefined; back.focus(); return; }
      if (active && active !== document.body && !(panel.contains(active) && (active.disabled || !!active.closest('[hidden]')))) return;
      wanted ??= active && controls.contains(active) ? active : toggle; parked = [toggle, ...(failed ? [again] : []), following, again].find(b => !b.disabled) ?? spare; parked?.focus();
    }
    document.body.classList.add('playing-media'); owner.add('nas-style', () => { document.body.classList.remove('playing-media'); services.closed?.(); });
    const stop = () => { void session?.close(); }; owner.signal.addEventListener('abort', stop, { once: true });
    owner.add('nas-session', async () => { owner.signal.removeEventListener('abort', stop); if (session && !(await session.close()).closed) throw new DomainError('unknown'); });
    const mine = onScreen.player = { leave, back }; owner.add('nas-screen', () => { if (onScreen.player === mine) delete onScreen.player; arrive(); onScreen.closed?.(); }); owner.add('nas-watching', nowWatching({ playing: () => media()?.state === 'playing', left: () => terminal ? 0 : Math.max(0, length() - position()) })); owner.add('nas-timers', quiet); const timer = setInterval(update, 200); owner.add('nas-update', () => clearInterval(timer));
    diagnostics.add('media', 'started'); panel.dataset.initialFocusId = 'nas-toggle'; reached = services.from ?? resumeAt(); void open(first, services.from); return panel;
  });
}
