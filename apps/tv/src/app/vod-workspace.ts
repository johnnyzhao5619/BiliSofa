import { openRatePicker } from './rate-picker.ts';
import {PlayerInteractions,actionValue} from './player-interactions.ts';
import {PlayerPresentation,ICONS,openPlayerSettings,setLabel,setIcon} from './player-presentation.ts';
import {setAttr,setDisabled,setHidden,setText} from '../ui/dom-write.ts';
import { tell } from '../ui/kids-art.ts';
import { nowWatching } from './watching.ts';
import {rememberResume,forgetResume} from './resume-memory.ts';
import {SeekGesture} from '../../../../packages/media/src/seek-acceleration.ts';
import {Countdown,nextUpIndex} from '../../../../packages/media/src/next-up.ts';
import {vodPreference} from '../../../../packages/media/src/vod-track-preference.ts';
import { DomainError, type MediaSource } from '../../../../packages/contracts/src/index.ts';
import { vodChoiceSupported, type VodCapabilities, type VodChoice, type VodCollectionEntry, type VodItem, type RepeatMode } from '../../../../packages/contracts/src/vod-catalog.ts';
import type { VodAccess, VodReadResult } from '../../../../packages/contracts/src/vod-runtime.ts';
import type { ProfileStore } from '../../../../packages/contracts/src/local-profile.ts';
import type { QueueStore } from '../../../../packages/contracts/src/local-queue.ts';
import { VodPlayback } from '../../../../packages/media/src/vod-playback.ts';
import { defaultVodChoice, VodCatalogMedia } from '../../../../packages/media/src/vod-catalog-media.ts';
import { SeekPreview } from '../../../../packages/media/src/seek-preview.ts';
import { playableVodSegment } from '../../../../packages/media/src/vod-sequence.ts';
import type { OwnedPlayerBackend } from '../../../../packages/media/src/session.ts';
import { LocalPlayback } from './local-playback.ts';
import { queueWriteMessage } from './queue-feedback.ts';
import type { ResourceOwner } from './resource-owner.ts';
import type { TvShell } from './tv-shell.ts';
import type { AppDiagnostics } from './app-diagnostics.ts';
import { VodOverlays } from './vod-overlays.ts';
import {videoInteractions} from './video-interactions.ts';
import { vodComments } from './vod-comments.ts';
import { VodControls } from './vod-controls.ts';
import { playbackFailureText } from './user-messages.ts';
import { RECONNECT_LIMIT, reconnectPlan } from './reconnect-policy.ts';
import { clockTime } from '../ui/content-card.ts';
import { MAX_MEDIA_MS } from '../../../../packages/contracts/src/media-limits.ts';
function button(id: string, label: string, action: () => void): HTMLButtonElement {
  const b = document.createElement('button'); b.dataset.focusId = id; b.textContent = label; b.addEventListener('click', action); return b;
}
const failure = playbackFailureText;
/** A hidden-layer or media-key seek gesture commits once after the remote is idle (ADR-088). */
const AUTO_SEEK_MS = 1200;
/** Kids mode (ADR-129): what comes after the last part, and a check of the time left before anything new starts. `previous`: the video before this one, if there was one. `once`: only this part, the next one is drawn by lot. */
export interface KidsPlayback { once?: true; next(): void; previous?(): void; goOn(run: () => void): void }
/** What children can press: nothing that needs words, shows other people's or writes to the account. */
const KIDS_KEYS = ['vod-previous', 'vod-toggle', 'vod-next', 'vod-replay', 'player-timeline'];
/** Whole VOD workspace: one focus owner, public catalogs, actual media ticks,
 * immutable part/list sequence, and the page's fixed local identity partition. */
export function vodWorkspace(owner: ResourceOwner, shell: TvShell, feedback: HTMLElement, query: { bvid: string; part: number },
  profile: ProfileStore, diagnostics: AppDiagnostics, caps: VodCapabilities, open: () => Promise<VodAccess>,
  backend: (source: MediaSource) => OwnedPlayerBackend | undefined, queue?: QueueStore, episodeMode = false, initialPosition?:number, queueNavigation?:{label:string;continuous:boolean;next?:(continuous:boolean)=>void}, kids?: KidsPlayback): HTMLElement {
  if(initialPosition!==undefined&&(!Number.isSafeInteger(initialPosition)||initialPosition<0||initialPosition>MAX_MEDIA_MS))throw new DomainError('invalid');
  const panel = document.createElement('section'); panel.className = 'media-panel vod-panel';
  const title = document.createElement('h2'), timeline = document.createElement('p'), status = document.createElement('p'), controls = document.createElement('div'), resume = document.createElement('div');
  timeline.setAttribute('role', 'timer'); status.setAttribute('role', 'status'); status.textContent = '正在读取视频详情和可用轨道'; title.textContent = '视频播放';
  let access: VodAccess | undefined, catalog: VodReadResult | undefined, choice: VodChoice | undefined, player: VodPlayback | undefined;
  let defaultFocusPending=true,wasStuck=false;
  let playlist: VodItem[] = [], sequence = 'parts', busy = true, started = false, epoch = 0, continuous = queueNavigation?.continuous??(profile.readContinuous?.() ?? true), repeat: RepeatMode = 'off', terminal = '', advice = '', note = '', reconnects = 0, reconnectAt = -Infinity;
  const settings = profile.read(), jump = settings.kind === 'ok' ? settings.value.preferences.jumpSeconds : 10;
  const preview = new SeekPreview(() => player?.snapshot().media?.durationMs ?? 0, () => player?.snapshot().media?.timeMs ?? 0);
  let opening = Promise.resolve().then(open).then(value => access = value); void opening.catch(() => {});
  /** An access that can still read: one that timed out, was cut off or never opened is replaced (ADR-110), and with `fresh` any, as if the player were opened anew. */
  function renew(fresh = false): Promise<VodAccess> {
    if (!fresh && access && access.usable?.() !== false) return opening;
    const stale = access; access = undefined;
    opening = Promise.resolve(stale?.close()).catch(() => {}).then(() => { owner.assertOpen(); return open(); }).then(value => access = value); void opening.catch(() => {});
    return opening;
  }
  /** Playback failed and everything is released: 播放 tries again, and the other videos can be reached. */
  const stuck = () => !busy && !!terminal && terminal !== '播放结束' && player?.snapshot().restartRequired !== true;
  owner.add('vod-access', async () => { try { await opening; } catch { return; } await access!.close(); });
  const abortPlayer = () => { void player?.close().catch(() => {}); };
  owner.signal.addEventListener('abort', abortPlayer, { once: true });
  owner.add('vod-player', async () => { owner.signal.removeEventListener('abort', abortPlayer); if (player && !(await player.close()).closed) throw new DomainError('unknown'); });
  document.body.classList.add('playing-media'); owner.add('vod-style', () => { document.body.classList.remove('playing-media'); });
  const overlays = new VodOverlays(owner, shell, panel, () => ({ ...(access ? { access } : {}), ...(catalog ? { catalog } : {}), ...(player?.snapshot().media ? { media: player.snapshot().media! } : {}) }), !!kids);
  const back = button('vod-back', '返回原卡', () => { void shell.closeOwnedModal(owner); });
  back.hidden=true;
  const toggle = button('vod-toggle', '暂停 / 继续', () => { if (stuck()) { if (kids) kids.goOn(retry); else retry(); return; } advice = note = ''; player?.toggle(); });
  const earlier = button('vod-earlier', `预览后退 ${jump} 秒`, () => { preview.move(-jump * 1000); update(); });
  earlier.hidden=true;
  const later = button('vod-later', `预览前进 ${jump} 秒`, () => { preview.move(jump * 1000); update(); });
  later.hidden=true;
  let autoSeek: ReturnType<typeof setTimeout> | undefined;
  // One seek gesture accelerates 10→30→60 s (ADR-090) and still commits once.
  const gesture = new SeekGesture(AUTO_SEEK_MS), step = () => gesture.next(jump * 1000);
  const disarm = () => { clearTimeout(autoSeek); autoSeek = undefined; gesture.reset(); };
  owner.add('vod-auto-seek', disarm);
  const commit = button('vod-seek-confirm', '确认跳转', () => { disarm(); void preview.confirm(ms => player!.seek(ms)).catch(error => { if (!owner.signal.aborted) status.textContent = failure(error); }); update(); });
  const cancel = button('vod-seek-cancel', '取消预览', () => { disarm(); preview.cancel(); update(); });
  // Re-arming only restarts the idle timer; the gesture (and its acceleration) ends on commit/cancel.
  const arm = () => { clearTimeout(autoSeek); autoSeek = setTimeout(() => { autoSeek = undefined; if (!owner.signal.aborted && preview.targetMs !== undefined && !commit.disabled) commit.click(); }, AUTO_SEEK_MS); };
  const directSeek = (direction: -1 | 1): boolean => { if (earlier.disabled) return false; preview.move(direction * step()); arm(); update(); return true; };
  const tracks = button('vod-tracks', '画质 / 编码 / 音轨', () => trackPicker());
  const overlaySettings = button('vod-overlays', '弹幕 / 字幕', () => overlays?.settings('subtitles')); overlaySettings.hidden = !overlays;
  // 0.47: danmaku details have their own entry in ⚙; the main-row “字幕” opens subtitles only.
  const danmakuSettings = button('vod-danmaku-settings', '弹幕设置', () => overlays?.settings('danmaku')); danmakuSettings.hidden = !overlays;
  const comments = button('vod-comments', '评论', () => {
    const id = catalog?.catalog.id; if (!id || !access?.comments) return;
    vodComments(shell, () => access!.comments!(id), () => !owner.signal.aborted && catalog?.catalog.id === id);
  }); comments.hidden = !overlays;
  const interactions = button('vod-interactions','账号互动 / 投币 / 三连',()=>{const id=catalog?.catalog.id;if(!id||!access?.interactions)return;videoInteractions(shell,()=>access!.interactions!(id),()=>!owner.signal.aborted&&catalog?.catalog.id===id);});interactions.hidden=!overlays;
  const instant=new PlayerInteractions(owner,id=>access!.interactions!(id),()=>{advice=instant?.message??'';update();});
  let actionCatalog='',quickValues:{like?:boolean|null;follow?:boolean|null;'watch-later'?:boolean|null}={};
  const quick=(kind:'like'|'follow'|'watch-later',label:string)=>{const b=button('vod-action-'+kind,label,()=>{const id=catalog?.catalog.id;if(!id||!access?.interactions)return;if(instant){instant.bind(id);instant.toggle(kind);return;}videoInteractions(shell,()=>access!.interactions!(id),()=>!owner.signal.aborted&&catalog?.catalog.id===id,kind,value=>{if(owner.signal.aborted||catalog?.catalog.id!==id)return;quickValues=value?{like:value.liked,follow:value.followed,'watch-later':value.watchLater}:{};update();});});b.hidden=false;return b;};
  const like=quick('like','点赞'),follow=quick('follow','关注UP'),watch=quick('watch-later','稍后再看');
  const parts = button('vod-parts', '选择分P', () => {
    if (!catalog) return;
    const items = catalog.detail.parts.map(item => ({ title: `P${item.part} · ${item.title}`, item }));
    const playing = player?.snapshot().item;
    itemPicker('选择分P', items, (index, item) => withResume(item, position => sequence === 'parts' ? select(index, position) : restart(items.map(e => e.item), index, 'parts', position)), items.findIndex(e => e.item.bvid === playing?.bvid && e.item.part === playing?.part));
  });
  const collection = button('vod-collection', episodeMode ? '选择集数' : '合集', () => {
    const entries = catalog?.detail.collection?.entries; if (!entries) return;
    itemPicker(catalog!.detail.collection!.title, entries, async (selected, item) => {
      const segment = playableVodSegment(entries, selected);
      await withResume(item, position => restart(segment.items, segment.index, 'collection', position));
    }, entries.findIndex(e => e.item?.bvid === player?.snapshot().item.bvid && e.item?.part === player?.snapshot().item.part));
  });
  const previous = button('vod-previous', '上一P', () => { const s = player?.snapshot(); if (kids && (kids.once || !s?.index)) { if (kids.previous) kids.goOn(kids.previous); return; } if (s && s.index > 0) void withResume(playlist[s.index - 1]!, position => select(s.index - 1, position)); });
  previous.hidden = !!queueNavigation;
  const danmaku = button('vod-overlay-dm', '弹幕', () => { overlays?.toggleDanmaku(); update(); });
  danmaku.hidden = !overlays;
  const next = button('vod-next', '下一P', () => { if(kids){const s=player?.snapshot();kids.goOn(()=>{if(!kids.once&&s&&s.index+1<s.length)void select(s.index+1);else kids.next();});return;}if(queueNavigation){queueNavigation.next?.(continuous);return;}const s = player?.snapshot(); if (s) { const i = s.index + 1 < s.length ? s.index + 1 : 0; void withResume(playlist[i]!, position => select(i, position)); } });
  // The workspace chains the next item itself after a countdown (ADR-090), so the player never sequences.
  const continuousButton = button('vod-continuous', '连播：关闭', () => { continuous = !continuous; if (!queueNavigation && profile.rememberContinuous?.(continuous) !== 'saved') feedback.textContent = '连播设置本次已生效，可能未保存；下次播放时请再确认'; if (!continuous) clearNextUp(); player?.mode(false, repeat); update(); });
  const repeatButton = button('vod-repeat', '循环：关闭', () => { repeat = repeat === 'off' ? 'one' : repeat === 'one' ? queueNavigation?'off':'all' : 'off'; player?.mode(false, repeat); update(); });
  const rate = button('vod-rate', '倍速：1×', () => openRatePicker(shell, caps.rates, player?.snapshot().media?.acceptedRate ?? 1, value => { const result = player?.setRate(value) ?? 'busy'; if (result === 'accepted') advice = ''; update(); return result; }));
  const replay = button('vod-replay', '从头重播', () => { const s = player?.snapshot(); if (s) void select(s.index); });
  const enqueue = button('vod-enqueue', '加入当前分P到本机队列', () => {
    const item = player?.snapshot().item;
    if (item && queue) feedback.textContent = queueWriteMessage(queue.add({ bvid: item.bvid, title: catalog?.detail.title ?? item.title,part:item.part }));
  });
  parts.hidden = enqueue.hidden = episodeMode;
  const content = document.createElement('div'), wake = button('vod-show-controls', '显示播放控制', () => {}); wake.className = 'vod-wake'; wake.hidden = true;
  wake.setAttribute('aria-label', '播放控制已隐藏，按确认或方向键显示；返回离开播放');
  let presentation:PlayerPresentation|undefined;
  const canHide = () => preview.targetMs===undefined && !presentation?.moreOpen && !busy && !terminal && !!player && !player.snapshot().moving && !player.snapshot().media?.seeking && !player.snapshot().media?.buffering && ['playing', 'paused'].includes(player.snapshot().media?.state ?? '');
  const controlLayer = overlays ? new VodControls(owner, panel, content, wake, canHide, { toggle: () => { if (toggle.disabled || !player) return false; advice = note = ''; player.toggle(); update(); return true; }, seek: directSeek }) : undefined;
  // Back already hides the layer; the extra button only cost a focus stop.
  const hide = button('vod-hide-controls', '隐藏控制栏', () => { controlLayer?.hide(); }); hide.hidden = true;
  toggle.dataset.ariaFixed = '1'; toggle.setAttribute('aria-label', '暂停 / 继续'); overlaySettings.textContent = '字幕'; overlaySettings.dataset.ariaFixed = '1'; overlaySettings.setAttribute('aria-label', '字幕设置'); interactions.textContent = '收藏夹';
  controls.append(back, replay, previous, toggle, next, parts, danmaku, overlaySettings, comments, like, follow, watch, earlier, later, commit, cancel, tracks, danmakuSettings, rate, continuousButton, repeatButton, collection, interactions, enqueue, hide);
  content.append(title, timeline, status, resume, controls); panel.append(content, wake);
  const mood = document.createElement('p'); let felt: 'busy' | 'sorry' | '' = ''; if (kids) panel.append(mood);
  const primaryIds = ['vod-back','vod-replay','vod-toggle','vod-previous','vod-next','vod-parts','vod-overlay-dm','vod-overlays','vod-comments','vod-action-like','vod-action-follow','vod-action-watch-later','vod-earlier','vod-later','vod-seek-confirm','vod-seek-cancel'];
  // ADR-113: Down on the main row opens 画质 · 倍速 · 弹幕 · 字幕 · 连播; ⚙ keeps every setting.
  const polish = { openSettings: (buttons: HTMLButtonElement[]) => openPlayerSettings(shell, buttons), quick: [{ id: 'vod-tracks', label: '画质', picker: true, icon: ICONS.quality }, { id: 'vod-rate', picker: true, icon: ICONS.rate }, { id: 'vod-overlay-dm', icon: ICONS.danmaku }, { id: 'vod-overlays', label: '字幕', picker: true, icon: ICONS.subtitles }, { id: 'vod-continuous', icon: ICONS.repeat }], icons: { 'vod-toggle': ICONS.pause, 'vod-previous': ICONS.previous, 'vod-next': ICONS.next, 'vod-parts': ICONS.parts, 'vod-overlay-dm': ICONS.danmaku, 'vod-overlays': ICONS.subtitles, 'vod-comments': ICONS.comments, 'vod-action-like': ICONS.like, 'vod-action-follow': ICONS.follow, 'vod-action-watch-later': ICONS.later }, iconOnly: ['vod-previous', 'vod-toggle', 'vod-next', 'vod-action-like', 'vod-action-follow', 'vod-action-watch-later'] };
  presentation=new PlayerPresentation(owner,panel,title,timeline,status,controls,primaryIds,{preview:delta=>{if(!earlier.disabled){preview.move(delta);if(autoSeek)arm();update();}},confirm:()=>{if(!commit.disabled)commit.click();},target:()=>preview.targetMs,stepMs:step},resume,kids?{...polish,quick:[]}:polish);
  const kidsKeys = () => { if (kids) for (const b of controls.querySelectorAll<HTMLElement>('button')) if (!KIDS_KEYS.includes(b.dataset.focusId!)) setHidden(b, true); };
  shell.modalInput(owner, { back() { if (nextUp?.active) { cancelNextUp(); return true; } if (preview.targetMs !== undefined) { disarm(); preview.cancel(); update(); return true; } if(presentation?.back())return true;return controlLayer?.back() ?? false; }, key(event) { return controlLayer?.key(event)||presentation?.key(event)||false; },
    media(command) {
      // Stop leaves like Back-to-exit (ADR-088 D2); other keys act on the playing item even under a panel.
      if (command === 'stop') { void shell.closeOwnedBranch(owner); return true; }
      if (command === 'forward' || command === 'rewind') { if (!panel.inert && directSeek(command === 'forward' ? 1 : -1)) controlLayer?.reveal('player-timeline'); return true; }
      if (stuck() && command !== 'pause') { toggle.click(); return true; }
      const state = player?.snapshot().media?.state;
      if (toggle.disabled || !player || command === 'play' && state !== 'paused' || command === 'pause' && state !== 'playing') return true;
      advice = note = ''; player.toggle(); if (state === 'playing') controlLayer?.reveal(); update(); return true;
    } });
  // Rewriting an unchanged live region makes Voice Guide repeat it every tick.
  function say(text: string): void { if (status.textContent !== text) status.textContent = text; }
  function join(...parts: string[]): string { return parts.filter(Boolean).join(' · '); }
  function update(): void {
    if (owner.signal.aborted) return;
    const s = player?.snapshot(), media = s?.media, available = !busy && !s?.moving && !s?.stopped && !!media && !media.seeking && ['playing', 'paused'].includes(media.state);
    const broken = stuck(); if (broken !== wasStuck) { wasStuck = broken; if (broken) defaultFocusPending = true; }
    const preparing = !!media && !s?.stopped && ['idle', 'preparing', 'ready'].includes(media.state);
    // P1-2b (ADR-113 #5): this runs every 200 ms; each control is written only when its value changes.
    setDisabled(toggle, !available && !broken); for (const control of [tracks, overlaySettings, comments]) setDisabled(control, !available);
    setDisabled(earlier, !available || !media?.durationMs); setDisabled(later, !available || !media?.durationMs);
    setText(interactions,'收藏夹');setAttr(interactions,'title',access?.interactions?'读取当前账号实际状态，选择后预览确认':'请先在管理账号中使用已保存账号');
    if(actionCatalog!==(catalog?.catalog.id??'')){actionCatalog=catalog?.catalog.id??'';quickValues={};instant?.bind(actionCatalog);}
    if(instant&&available&&access?.interactions&&!kids)instant.preload();
    setDisabled(interactions, !available || !access?.interactions || !!instant?.busy);
    for(const b of [like,follow,watch])setHidden(b,preview.targetMs!==undefined||!access?.interactions);
    setHidden(rate,preview.targetMs!==undefined);
    for(const [b,kind,label,on]of [[like,'like','点赞','已点赞'],[follow,'follow','关注UP','已关注UP'],[watch,'watch-later','稍后再看','已加入稍后再看']]as const){setDisabled(b,!available||!access?.interactions||!!instant?.busy&&!instant.snapshot);const value=instant?actionValue(instant.snapshot,kind):quickValues[kind];setAttr(b,'aria-busy',String(instant?.busy??false));setAttr(b,'aria-disabled',String(b.disabled||instant?.busy||false));setLabel(b,value===true?on:label);setAttr(b,'aria-pressed',typeof value==='boolean'?String(value):undefined);}
    setDisabled(collection, !available || !catalog?.detail.collection?.entries.length);
    setDisabled(parts, !available || (catalog?.detail.parts.length ?? 0) < 2);
    setDisabled(next, !available && !broken || !kids && (queueNavigation?!queueNavigation.next:!s || s.index + 1 >= s.length && repeat !== 'all'));
    setDisabled(rate, !available || media?.state !== 'playing' || !caps.rates.includes(2));
    for (const b of [commit, cancel]) setDisabled(b, !available || preview.targetMs === undefined);
    for (const b of [continuousButton, repeatButton]) setDisabled(b, !started || busy || s?.restartRequired === true);
    setDisabled(enqueue, !queue || !s || busy); if(s)setText(enqueue,`加入本机队列 · P${s.item.part}`); setHidden(replay, !s?.stopped || terminal !== '播放结束' || s.restartRequired);
    setText(continuousButton, `连播：${continuous ? '开启' : '关闭'}`); setText(repeatButton, `循环：${repeat === 'one' ? '单项' : repeat === 'all' ? '列表' : '关闭'}`);
    setText(rate, `倍速：${media?.acceptedRate ?? 1}×`);
    {let heading = catalog ? `${catalog.detail.title} · ${episodeMode ? s?.item.title ?? catalog.catalog.item.title : `P${s?.item.part ?? catalog.catalog.item.part}`}` : title.textContent ?? '';
    if(queueNavigation)heading=queueNavigation.label+' · '+(catalog?heading:'视频播放');setText(title, heading);}
    setText(timeline, media ? `${(media.timeMs / 1000).toFixed(1)} / ${(media.durationMs / 1000).toFixed(1)} 秒${preview.targetMs === undefined ? '' : ` · 预览 ${(preview.targetMs / 1000).toFixed(1)} 秒（确认后跳转）`}` : '');
    if (terminal) say(terminal);
    // ADR-110: name the stage instead of one line for the whole start. A player that exists but has not
    // shown a frame (idle/preparing/ready) is buffering. The fallback note has its own slot, so account
    // interaction messages sit beside it instead of replacing it.
    else if (busy || s?.moving || media?.state === 'loading' || preparing) say(advice && advice.includes('重试') ? advice : join(!catalog ? '正在读取视频信息' : media?.buffering || preparing ? '缓冲中' : '正在获取播放源', note));
    else if (!started) say('是否继续本分P上次在电视观看的位置？');
    else say(media?.seeking ? '正在跳转' : join(note, advice) || (media?.state === 'paused' ? '已暂停' : media?.state === 'playing' ? ('') : '正在准备'));
    if (controls.contains(document.activeElement) && (document.activeElement as HTMLButtonElement).disabled && !(instant?.busy&&[like,follow,watch].includes(document.activeElement as HTMLButtonElement))) ((toggle.disabled?wake:toggle)).focus();
    for (const b of [commit, cancel]) setHidden(b, preview.targetMs===undefined);
    if (kids) { const feels = terminal && terminal !== '播放结束' ? 'sorry' : busy || s?.moving || media?.state === 'loading' || preparing || media?.buffering ? 'busy' : ''; if (feels !== felt) tell(mood, felt = feels); kidsKeys(); }
    presentation?.update(media?.timeMs??0,media?.durationMs??0,!!available,episodeMode?'番剧影视':catalog?.detail.owner??'');
    if(defaultFocusPending&&(available||broken)&&!panel.inert){defaultFocusPending=false;const active=document.activeElement as HTMLElement|null;if(active===document.body||active===wake||active?.dataset.focusId==='player-timeline'||active===toggle)toggle.focus();}
    setDisabled(hide, !available);
    {
      const playing = media?.state === 'playing', on = !!overlays?.danmakuEnabled();
      setLabel(toggle, playing ? '暂停' : '播放'); setIcon(toggle, playing ? ICONS.pause : ICONS.play);
      setLabel(danmaku, on ? '弹幕 开' : '弹幕 关'); setAttr(danmaku, 'aria-pressed', String(on));
      setDisabled(previous, !available && !broken || !(kids?.once ? 0 : s?.index) && !kids?.previous);
    }
    // R24: a pending account read or the 从头播放 offer only holds off the idle timer; forcing the row back would swallow Back.
    controlLayer?.update(media?.state === 'playing' && !instant?.busy && !startOver, !started || busy || !!terminal || !!s?.moving || !!media?.seeking || !!media?.buffering || media?.state === 'loading' || media?.state === 'error' || media?.state === 'closed' || !!presentation?.moreOpen || preview.targetMs!==undefined);
    // The start-over offer appears with the first frame, not with the start command.
    if (pendingStartOver && !startOver && media?.state === 'playing' && !s?.moving) showStartOver();
  }
  /** ADR-113: a saved local position is where playback continues, with no prompt (自动续播 on); off means from 0. */
  function resumeAt(item: { bvid: string; part: number; durationMs: number }): number {
    const saved = settings.kind === 'ok' && settings.value.preferences.resumePrompt ? profile.readPart(item.bvid, item.part) : undefined;
    return saved?.kind === 'ok' && saved.value && saved.value.timeMs < item.durationMs ? saved.value.timeMs : 0;
  }
  async function withResume(item: VodItem, run: (position: number) => Promise<void>): Promise<void> {
    const position = resumeAt(item); await run(position); offerStartOver(position);
  }
  // ADR-113: the offer waits for the first frame (pending), then shows 从头播放 focused for 8 s.
  let pendingStartOver = 0, startOver: HTMLButtonElement | undefined, startOverTimer: ReturnType<typeof setTimeout> | undefined;
  owner.add('vod-start-over', () => clearTimeout(startOverTimer));
  function clearStartOver(): void { clearTimeout(startOverTimer); startOverTimer = undefined; startOver = undefined; pendingStartOver = 0; if (resume.querySelector('[data-focus-id=vod-start-over]')) resume.replaceChildren(); }
  /** After continuing from saved progress: once the first frame shows, 从头播放 is one seek to 0 (never a fresh read). */
  function offerStartOver(fromMs: number): void { clearStartOver(); if (!kids && !owner.signal.aborted && fromMs > 0) pendingStartOver = fromMs; }
  function showStartOver(): void {
    const fromMs = pendingStartOver; pendingStartOver = 0;
    const info = document.createElement('span'); info.textContent = `已从 ${clockTime(fromMs / 1000)} 继续`;
    const again = button('vod-start-over', '从头播放', () => { clearStartOver(); void player?.seek(0).catch(() => {}); update(); });
    resume.replaceChildren(info, again); startOver = again; controlLayer?.reveal('vod-start-over'); if (!panel.inert) again.focus();
    startOverTimer = setTimeout(() => { const focused = document.activeElement === again; clearStartOver(); if (focused && !panel.inert) toggle.focus(); update(); }, 8000);
  }
  async function select(index: number, position = 0): Promise<void> {
    if (!player || busy || owner.signal.aborted) return;
    const broken = stuck(); clearNextUp(); busy = true; terminal = advice = note = ''; preview.cancel(); update();
    if (broken) return again(index, position, true);
    try { await player.select(index, position); } catch (error) { if (!owner.signal.aborted) terminal = failure(error); }
    finally { busy = false; update(); }
  }
  function stopped(error: unknown): void { if (!owner.signal.aborted) { busy = false; terminal = failure(error); update(); } }
  /** Once more with a fresh source read. */
  async function again(index: number, position: number, fresh = false): Promise<void> {
    const ticket = epoch; catalog = undefined;
    try { await renew(fresh); if (ticket === epoch) await restart(playlist, index, sequence, position); } catch (error) { stopped(error); }
  }
  /** 播放 after a failure goes on where it stopped; when not even the video's details came, it starts over. */
  function retry(): void {
    const s = player?.snapshot(); if (s) { void select(s.index, Math.round(s.media?.resumeMs ?? 0)); return; }
    busy = true; terminal = ''; update(); void load(renew(true));
  }
  async function restart(items: VodItem[], index: number, kind: string, position = 0): Promise<void> {
    if (owner.signal.aborted) return;
    clearNextUp(); busy = true; preview.cancel(); const ticket = ++epoch;
    if (player && !(await player.close()).closed) { terminal = failure(new DomainError('unknown')); busy = false; update(); return; }
    if (owner.signal.aborted || ticket !== epoch) return;
    playlist = items; sequence = kind; terminal = advice = note = ''; started = true; clearStartOver(); resume.replaceChildren();
    player = new VodPlayback(playlist, index, (item, selected, finished) => {
      let recorder: LocalPlayback | undefined;
      return new VodCatalogMedia(access!, item, selected, caps, () => catalog, (result, value, fallback) => {
        if (owner.signal.aborted || ticket !== epoch) throw new DomainError('cancelled');
        // One recorder per try: a recorder ends with its media session, and an automatic retry opens a new one.
        recorder = new LocalPlayback(profile, item.bvid, diagnostics, () => { feedback.textContent = '本地续播保存未确认，可在设置中核查'; }, undefined, item.part);
        recorder.label({title:result.detail.title,partTitle:result.catalog.item.title});
        catalog = result; choice = value;if(!fallback&&(selected||!profile.readTracks?.()))profile.rememberTracks?.(vodPreference(result.catalog,value));note=fallback?'已自动选择相近的可用画质 / 音轨':'';advice=''; update();
      }, backend, finished, value => recorder?.observe(value),()=>profile.readTracks?.(),
      kind => { if (owner.signal.aborted || ticket !== epoch) return; advice = kind === 'line' ? '已切换备用线路，正在重试' : '已降低画质，正在重试'; update(); });
    }, (outcome, closure, fault) => {
      diagnostics.add('media', closure.closed ? outcome === 'ended' ? 'ended' : 'failed' : 'close_unknown'); if (fault) diagnostics.mediaFailure(fault);
      if (!owner.signal.aborted && ticket === epoch) { if(outcome==='ended'&&closure.closed&&queueNavigation&&continuous&&queueNavigation.next){queueNavigation.next(continuous);return;}
        if(outcome==='ended'&&closure.closed&&!queueNavigation){const ended=player?.snapshot(),at=ended&&!kids?.once?nextUpIndex(ended.index,ended.length,continuous,repeat):undefined;terminal='播放结束';update();if(kids){kids.goOn(()=>{if(at!==undefined)void select(at);else kids.next();});return;}if(at!==undefined)startNextUp(at);return;}terminal = !closure.closed ? failure(new DomainError('unknown')) : outcome === 'ended' ? '播放结束' : failure(new DomainError(fault?.reason ?? 'network')); if (outcome !== 'ended' && reconnect(closure.closed, fault?.reason)) return; update(); }
    });
    player.mode(false, repeat); player.start(position); diagnostics.add('media', 'started'); busy = false;defaultFocusPending=true;update();
  }
  /** ADR-100: a transient network/timeout failure reopens the same item with a fresh source read (B站 may
   * hand out another node) a little before the last position, at most twice in two minutes. */
  function reconnect(closed: boolean, reason: string | undefined): boolean {
    const s = player?.snapshot(); if (!s || owner.signal.aborted) return false;
    // The failed media may already have reset its clock; resumeMs is this item's last observed (or requested) position.
    const now = performance.now(), plan = reconnectPlan(reason, closed, reconnects, reconnectAt, now, s.media?.resumeMs ?? 0); if (!plan) return false;
    reconnects = plan.attempt; reconnectAt = now; catalog = undefined;
    const { index } = s, ticket = epoch;
    terminal = ''; advice = `网络波动，正在重新连接…（${plan.attempt}/${RECONNECT_LIMIT}）`; update(); diagnostics.add('media', 'reconnect_scheduled');
    setTimeout(() => { if (!owner.signal.aborted && ticket === epoch) void again(index, plan.resumeMs); }, plan.delayMs);
    return true;
  }
  function itemPicker(label: string, entries: VodCollectionEntry[], picked: (index: number, item: VodItem) => Promise<void>, current = -1): void {
    shell.openModal('vod-items', child => {
      const node = document.createElement('section'); node.className = 'vod-picker'; const heading = document.createElement('h2'), grid = document.createElement('div'), paging = document.createElement('p'); heading.textContent = label; grid.className = 'vod-grid';
      let page = current > 0 ? Math.floor(current / 4) : 0;
      const previous = button('vod-items-prev', '上一页', () => { page--; render(); }), nextPage = button('vod-items-next', '下一页', () => { page++; render(); });
      const goBack = button('vod-items-back', '返回播放', () => { void shell.back(); });
      function render(): void {
        grid.replaceChildren(); paging.textContent = `${page + 1} / ${Math.max(1, Math.ceil(entries.length / 4))} 页`;
        entries.slice(page * 4, page * 4 + 4).forEach((entry, i) => {
          const playingHere = page * 4 + i === current;
          const b = button(`vod-item-${i}`, entry.title + (entry.item ? playingHere ? ' · 正在播放' : '' : ' · 暂不可播放'), () => {
            if (child.signal.aborted || !entry.item) return;
            void shell.back().then(() => { if (!owner.signal.aborted) return picked(page * 4 + i, entry.item!); }).catch(error => { if (!owner.signal.aborted) { terminal = failure(error); update(); } });
          }); b.disabled = !entry.item; b.setAttribute('aria-pressed', String(playingHere)); grid.append(b);
        }); previous.disabled = page === 0; nextPage.disabled = (page + 1) * 4 >= entries.length;
        // Back closes the panel; the button and single-page paging remain only as an empty-page fallback.
        const single = entries.length <= 4, enabled = grid.querySelector<HTMLButtonElement>('button:not(:disabled)');
        paging.hidden = previous.hidden = nextPage.hidden = single; goBack.hidden = !!enabled;
        (grid.querySelector<HTMLButtonElement>('button[aria-pressed=true]:not(:disabled)') ?? enabled ?? goBack).focus();
      }
      node.append(heading, paging, grid, goBack, previous, nextPage); render(); return node;
    }, current >= 0 ? `vod-item-${current % 4}` : 'vod-item-0');
  }
  function trackPicker(): void {
    if (!catalog || !choice) return;
    const snapshot = catalog, selected = { ...choice };
    shell.openModal('vod-tracks', child => {
      const node = document.createElement('section'); node.className = 'vod-picker'; const heading = document.createElement('h2'), grid = document.createElement('div'), paging = document.createElement('p'); heading.textContent = '画质与音轨'; grid.className = 'vod-grid';
      const pageOf = (wantAudio: boolean) => { const list = wantAudio ? snapshot.catalog.audios : snapshot.catalog.videos, at = list.findIndex(e => e.key === (wantAudio ? selected.audioKey : selected.videoKey)); return at > 0 ? Math.floor(at / 4) : 0; };
      let audio = false, page = pageOf(false);
      const goBack = button('vod-tracks-back', '返回播放', () => { void shell.back(); });
      const tab = button('vod-track-tab', '切换到音轨', () => { audio = !audio; page = pageOf(audio); render(); });
      const previous = button('vod-tracks-prev', '上一页', () => { page--; render(); }), nextPage = button('vod-tracks-next', '下一页', () => { page++; render(); });
      function render(): void {
        const entries = audio ? snapshot.catalog.audios : snapshot.catalog.videos; grid.replaceChildren();
        tab.textContent = audio ? '切换到画质 / 编码' : '切换到音轨'; paging.textContent = `${audio ? '音轨' : '画质 / 编码'} · ${page + 1} / ${Math.ceil(entries.length / 4)} 页`;
        entries.slice(page * 4, page * 4 + 4).forEach((entry, i) => {
          const proposed = { ...selected, [audio ? 'audioKey' : 'videoKey']: entry.key }, supported = vodChoiceSupported(snapshot.catalog, proposed, caps);
          const b = button(`vod-track-${i}`, entry.label + (supported ? '' : ' · 不可用'), () => {
            if (child.signal.aborted || !supported || !player) return;
            void shell.back().then(async () => {
              if (owner.signal.aborted) return; busy = true; preview.cancel(); update();
              try { await player!.selectTracks(proposed); } finally { busy = false; update(); }
            }).catch(error => { if (!owner.signal.aborted) { terminal = failure(error); update(); } });
          }); b.disabled = !supported; b.setAttribute('aria-pressed', String(entry.key === (audio ? selected.audioKey : selected.videoKey)));
          // Codec/size/frame rate stay available as secondary detail, not the choice itself.
          if ('width' in entry) { const detail = document.createElement('span'); detail.className = 'vod-track-detail'; detail.textContent = ` ${entry.codec.toUpperCase()} · ${entry.width}×${entry.height} · ${entry.fps}fps`; b.append(detail); }
          grid.append(b);
        }); previous.disabled = page === 0; nextPage.disabled = (page + 1) * 4 >= entries.length;
        const single = entries.length <= 4, enabled = grid.querySelector<HTMLButtonElement>('button:not(:disabled)');
        paging.hidden = previous.hidden = nextPage.hidden = single; goBack.hidden = !!enabled;
        (grid.querySelector<HTMLButtonElement>('button[aria-pressed=true]:not(:disabled)') ?? enabled ?? goBack).focus();
      }
      node.append(heading, paging, grid, goBack, tab, previous, nextPage); render(); return node;
    }, `vod-track-${snapshot.catalog.videos.findIndex(e => e.key === selected.videoKey) % 4 >= 0 ? snapshot.catalog.videos.findIndex(e => e.key === selected.videoKey) % 4 : 0}`);
  }
  let nextUp: Countdown | undefined;
  owner.add('vod-next-up', () => { nextUp?.cancel(); });
  function clearNextUp(): void { nextUp?.cancel(); nextUp = undefined; if (resume.querySelector('[data-focus-id=vod-next-now]')) resume.replaceChildren(); }
  function cancelNextUp(): void { clearNextUp(); update(); (replay.hidden ? toggle : replay).focus(); }
  /** Same-sequence continuation after a cancellable 5 s countdown (ADR-090 E1). */
  function startNextUp(at: number): void {
    const item = playlist[at]; if (!item || owner.signal.aborted) return;
    const info = document.createElement('p'), name = episodeMode ? item.title : `P${item.part} · ${item.title}`;
    info.className = 'tv-next-up'; info.setAttribute('role', 'status');
    const now = button('vod-next-now', '立即播放', () => { nextUp?.now(); }), stop = button('vod-next-cancel', '取消', () => { cancelNextUp(); });
    nextUp = new Countdown(5, left => { info.textContent = `即将播放：${name} · ${left} 秒`; }, () => { nextUp = undefined; resume.replaceChildren(); void select(at); });
    resume.replaceChildren(info, now, stop); nextUp.start(); update(); if (!panel.inert) now.focus();
  }
  owner.add('vod-watching', nowWatching({ playing: () => player?.snapshot().media?.state === 'playing', left: () => { const media = player?.snapshot().media; return terminal || !media ? 0 : Math.max(0, media.durationMs - media.timeMs); } }));
  const timer = setInterval(update, 200); owner.add('vod-timer', () => clearInterval(timer));
  // Registered last so it runs before the player closes: Home (document hidden) keeps the real position for G4; a normal exit forgets it.
  if (!episodeMode && !queueNavigation && !kids) owner.add('vod-resume-memory', () => {
    const s = player?.snapshot(), media = s?.media;
    if (document.hidden && s && media && media.timeMs > 0 && media.durationMs > media.timeMs) rememberResume({ bvid: s.item.bvid, part: s.item.part, title: catalog ? `${catalog.detail.title} · P${s.item.part}` : `P${s.item.part}`, timeMs: Math.floor(media.timeMs), durationMs: Math.floor(media.durationMs) });
    else forgetResume();
  });
  async function load(ready: Promise<VodAccess>): Promise<void> { try {
    const value = await ready; if (owner.signal.aborted) return;
    catalog = await value.read(query, owner.signal); if (owner.signal.aborted) return;
    defaultVodChoice(catalog, caps);
    const part = catalog.catalog.item;
    const initialEntries = episodeMode ? catalog.detail.collection?.entries : undefined;
    const initialIndex = initialEntries?.findIndex(e => e.item?.bvid === part.bvid && e.item.part === part.part) ?? -1;
    const initial = initialEntries && initialIndex >= 0 ? playableVodSegment(initialEntries, initialIndex) : { items: catalog.detail.parts, index: part.part - 1 };
    const kind = episodeMode ? 'collection' : 'parts';
    busy = false;
    // ADR-113: an explicit position (a card or the detail page) or the saved one; never a prompt.
    const at = initialPosition !== undefined ? (initialPosition < part.durationMs ? initialPosition : 0) : resumeAt(part);
    await restart(initial.items, initial.index, kind, at); offerStartOver(at);
  } catch (error) { if (!owner.signal.aborted) diagnostics.mediaFailure({ phase: 'source', reason: error instanceof DomainError ? error.code : 'unknown' }); stopped(error); } }
  void load(opening);
  panel.dataset.initialFocusId='vod-toggle';
  update(); return panel;
}
