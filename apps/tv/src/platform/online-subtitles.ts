import { DomainError } from '../../../../packages/contracts/src/index.ts';
import { parseFoundSubtitles, rankSubtitles, subtitleQuery, SUBTITLE_FILES, SUBTITLE_SEARCH, type FoundSubtitle } from '../../../../packages/media/src/online-subtitles.ts';
import { subtitleFile, type SubtitleFile } from '../../../../packages/media/src/subtitle-file.ts';
import { fetchBytes } from './nas-client.ts';
const WAIT_MS = 12000, LIST_LIMIT = 1048576, FILE_LIMIT = 4194304;
/** ADR-126: sends the film's cleaned name, nothing else, to Xunlei's subtitle library. No account, no key. */
export async function findSubtitles(title: string, durationMs: number, signal: AbortSignal): Promise<ReturnType<typeof rankSubtitles>> {
  const name = subtitleQuery(title); if (!name) return [];
  const text = new TextDecoder().decode(await fetchBytes(`${SUBTITLE_SEARCH}?name=${encodeURIComponent(name)}`, signal, WAIT_MS, LIST_LIMIT, false, {}));
  let value: unknown; try { value = JSON.parse(text); } catch { throw new DomainError('invalid'); }
  return rankSubtitles(parseFoundSubtitles(value), title, durationMs);
}
export async function loadSubtitle(found: FoundSubtitle, signal: AbortSignal): Promise<SubtitleFile> {
  if (!found.url.startsWith(SUBTITLE_FILES)) throw new DomainError('invalid');
  const file = subtitleFile(await fetchBytes(found.url, signal, WAIT_MS, FILE_LIMIT, false, {}), found.name, /繁/.test(found.languages)); if (!file) throw new DomainError('unsupported'); return file;
}
