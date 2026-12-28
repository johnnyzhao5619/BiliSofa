import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFoundSubtitles, rankSubtitles, subtitleQuery } from '../../packages/media/src/online-subtitles.ts';
import { subtitleFile, subtitleWords, type SubtitleFile } from '../../packages/media/src/subtitle-file.ts';
import { SubtitleFeed } from '../../packages/media/src/subtitle-feed.ts';
import { NasStore } from '../../apps/tv/src/platform/nas-store.ts';
import { fetchBytes } from '../../apps/tv/src/platform/nas-client.ts';
import { findSubtitles, loadSubtitle } from '../../apps/tv/src/platform/online-subtitles.ts';
const HOST = 'https://subtitle.v.geilijiasu.com/00/AB/', row = (name: string, languages: string[], minutes: number, url = `${HOST}${name.length}ABC.srt`) => ({ url, name, languages, duration: minutes * 60000, ext: 'srt' });
const rows = async (file: SubtitleFile, from = 0) => { const out: string[] = []; for await (const x of file.read(file.track, from)) out.push(`${x.block!.startMs}+${x.block!.durationMs} ${new TextDecoder().decode(x.block!.bytes)}`); return out; };
test('ADR-126 the film’s name is asked for, without the words of the release', () => {
  for (const [title, query] of [['示例电影.Example.Film.2012.1080p.BluRay.x264-ABC.mkv', '示例电影 Example Film 2012'], ['Example Show S01E02 720p HDTV.mkv', 'Example Show S01E02'], ['Example.Show.s1.e2.Name.mkv', 'Example Show s1 e2'], ['[Group] Example Anime - 03 [1080p][HEVC].mkv', 'Example Anime 03'], ['Example 1.11 - Part (1080p BD HEVC FLAC)', 'Example 1 11 Part'], ['2012 (2009) BluRay', '2012 2009'], ['家庭录像', '家庭录像'], ['[只有括号].mkv', '只有括号'], ['1080p.mkv', '1080p']] as const) assert.equal(subtitleQuery(title), query);
  assert.ok(subtitleQuery('长'.repeat(500)).length <= 80);
});
test('ADR-126 only subtitle files of the one known place are taken from an answer', () => {
  const ok = row('a.srt', ['简体'], 100);
  assert.equal(parseFoundSubtitles({ data: [ok, null, 7, { ...ok, url: 'http://subtitle.v.geilijiasu.com/a.srt' }, { ...ok, url: 'https://example.com/a.srt' }, { ...ok, url: `${HOST}../../x.srt?y` }, { ...ok, url: `${HOST}a.exe` }, { ...ok, name: 5 }] }).length, 1);
  assert.deepEqual(parseFoundSubtitles({ data: [{ ...ok, languages: null, duration: -5 }] }), [{ url: ok.url, name: 'a.srt', languages: '', durationMs: 0 }]);
  for (const bad of [undefined, null, 'x', {}, { data: 'x' }]) assert.deepEqual(parseFoundSubtitles(bad), []);
});
test('ADR-126 Chinese and well-timed files come first; only a real match is loaded without asking', () => {
  const found = (list: ReturnType<typeof row>[]) => parseFoundSubtitles({ data: list }), film = 'Example.Film.2012.1080p.BluRay.x264-ABC.mkv', names = (r: { name: string; sure: boolean }[]) => r.map(x => `${x.sure ? '+' : '-'}${x.name}`);
  assert.deepEqual(names(rankSubtitles(found([row('Example.Film.eng.srt', ['英语'], 95), row('Example.Film.CD1.srt', ['简体'], 50), row('Example.Film.720p.srt', ['简体'], 96), row('Example.Film.2012.1080p.BluRay.x264-ABC.srt', ['简体'], 96), row('Other.Name.srt', ['简体'], 96)]), film, 6000000)),
    ['+Example.Film.2012.1080p.BluRay.x264-ABC.srt', '+Example.Film.720p.srt', '-Other.Name.srt', '-Example.Film.eng.srt', '-Example.Film.CD1.srt']);
  assert.deepEqual(names(rankSubtitles(found([row('Example.Show.S01E03.srt', ['简体'], 40), row('Example.Show.srt', ['简体'], 40), row('Example.Show.S01E02.srt', ['简体'], 40)]), 'Example.Show.S01E02.mkv', 2500000)), ['+Example.Show.S01E02.srt', '-Example.Show.srt']);
  assert.ok(rankSubtitles(found([row('示例.srt', ['简体'], 96)]), '示例.mkv', 0).every(x => !x.sure), 'without a length nothing is sure');
});
test('ADR-126 SRT and ASS files in the usual encodings become the lines the feed shows', async () => {
  const srt = '1\r\n00:00:01,500 --> 00:00:03,000\r\n第一句\r\n第二行\r\n\r\n2\r\n00:01:00.5 --> 00:01:02.000 X1:10\r\n<i>later</i>\r\n\r\n3\r\n00:02:00,000 --> 00:01:00,000\r\nbackwards\r\n';
  const plain = subtitleFile(new TextEncoder().encode(`\ufeff${srt}`), 'a')!; assert.equal(plain.track.kind, 'text'); assert.deepEqual(await rows(plain), ['1500+1500 第一句\n第二行', '60500+1500 <i>later</i>']); assert.deepEqual(await rows(plain, 3000), ['60500+1500 <i>later</i>']);
  assert.equal(subtitleWords(Uint8Array.of(0xd6, 0xd0, 0xce, 0xc4)), '中文'); assert.equal(subtitleWords(Uint8Array.of(0xa4, 0xa4, 0xa4, 0xe5), true), '中文'); assert.equal(subtitleWords(Uint8Array.of(0xff, 0xfe, 0x2d, 0x4e)).replace('\ufeff', ''), '中');
  const ass = subtitleFile(new TextEncoder().encode('[Script Info]\nPlayResX: 1920\nPlayResY: 1080\n[V4+ Styles]\nFormat: Name, Fontsize, Alignment\nStyle: Top,40,8\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nComment: 0,0:00:01.00,0:00:02.00,Top,,0,0,0,,no\nDialogue: 3,0:00:05.00,0:00:07.50,Top,,0,0,0,,一，二,三\nDialogue: 0,0:00:01.00,0:00:02.00,Top,,0,0,0,,早\n'), 'b')!;
  assert.equal(ass.track.kind, 'ass'); assert.deepEqual(await rows(ass), ['1000+1000 1,0,Top,,0,0,0,,早', '5000+2500 0,3,Top,,0,0,0,,一，二,三']);
  const feed = new SubtitleFeed(ass, ass.track); feed.at(5500); await new Promise(r => setTimeout(r, 20)); const [now] = feed.at(5600); assert.ok(now && 'line' in now && now.line.align === 8 && now.line.spans[0]!.text === '一，二,三'); assert.equal(feed.script.width, 1920); feed.close();
  for (const bad of ['', '<html>not found</html>', '[Events]\nDialogue: broken', '00:00:01,000 --> 00:00:02,000']) assert.equal(subtitleFile(new TextEncoder().encode(bad), 'x'), undefined);
});
test('ADR-126 only the cleaned name leaves the TV; bad answers end in an error the viewer can read', async t => {
  const asked: [string, RequestInit][] = []; let answer = () => new Response(JSON.stringify({ code: 0, data: [row('Example.Film.srt', ['简体'], 95)] })); t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => { asked.push([url, init]); return answer(); });
  const { signal } = new AbortController(), [found] = await findSubtitles('示例.Example.Film.2012.1080p-ABC.mkv', 6000000, signal); assert.ok(found?.sure);
  assert.equal(asked[0]![0], `https://api-shoulei-ssl.xunlei.com/oracle/subtitle?name=${encodeURIComponent('示例 Example Film 2012')}`); assert.equal(asked[0]![1].credentials, 'omit'); assert.equal(asked[0]![1].referrerPolicy, 'no-referrer'); assert.equal(asked[0]![1].redirect, 'error');
  answer = () => new Response('<html>'); await assert.rejects(findSubtitles('示例', 1, signal), { code: 'invalid' }); await assert.rejects(loadSubtitle(found, signal), { code: 'unsupported' });
  answer = () => new Response('', { status: 503 }); await assert.rejects(loadSubtitle(found, signal), { code: 'network' }); await assert.rejects(loadSubtitle({ ...found, url: 'https://example.com/a.srt' }, signal), { code: 'invalid' });
  answer = () => new Response(new Uint8Array(100)); await assert.rejects(fetchBytes('https://example.com/', signal, 1000, 50, false, {}), { code: 'unsupported' });
});
test('ADR-126 the chosen subtitle is remembered per video, and goes with the records', () => {
  const data = new Map<string, string>(), store = new NasStore({ getItem: k => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); }, removeItem: k => { data.delete(k); } }), video = { url: 'http://192.168.1.20:8200/MediaItems/1.mkv', title: '示例', format: 'MKV', durationMs: 6000000, resolution: '', date: '' } as unknown as Parameters<NasStore['subtitle']>[0];
  const found = parseFoundSubtitles({ data: [row('示例.srt', ['简体', '英语'], 95)] })[0]!; assert.equal(store.view().online, undefined); store.keepSubtitle(video, found); assert.deepEqual(store.subtitle(video), { ...found, shiftMs: 0 });
  store.keepSubtitle(video, found, -1500); assert.equal(store.subtitle(video)?.shiftMs, -1500); for (const bad of ['"5"', '1e9', '0.5', 'null']) { data.set('bilisofa.nas.subtitles.v1', data.get('bilisofa.nas.subtitles.v1')!.replace(/"shiftMs":[^}]*/, `"shiftMs":${bad}`)); assert.equal(store.subtitle(video)?.shiftMs, 0, bad); }
  store.keepSubtitle(video, undefined); assert.equal(store.subtitle(video), undefined); store.keepSubtitle(video, found); store.clearRecords('home'); assert.equal(store.subtitle(video), undefined);
  store.keepView({ resume: 'off', online: true }); store.keepSubtitle(video, found); assert.equal(store.subtitle(video), undefined); assert.equal(store.view().online, true); data.set('bilisofa.nas.subtitles.v1', '[["x",null],5]'); assert.equal(store.subtitle(video), undefined);
});
