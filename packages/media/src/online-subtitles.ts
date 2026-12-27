/** ADR-126: what to ask a subtitle library for, and which answer fits this video. No network here. */
export interface FoundSubtitle { url: string; name: string; languages: string; durationMs: number }
export const SUBTITLE_SEARCH = 'https://api-shoulei-ssl.xunlei.com/oracle/subtitle', SUBTITLE_FILES = 'https://subtitle.v.geilijiasu.com/';
const QUALITY = /(?:^|[\s[(])(?:2160p|1080[pi]|720p|576p|480p|4k|uhd|blu-?ray|bd(?:rip|remux)?|br-?rip|web(?:-?(?:dl|rip))?|hdtv|hdrip|dvd(?:rip)?|remux|x26[45]|h\.?26[45]|hevc|avc|dts|aac|ac3|flac|10-?bit|hi10p)(?=$|[\s\])\-.])/i;
const EPISODE = /\bS(\d{1,2})[\s.]?E(\d{1,3})\b/i, CHINESE = /[\u4e00-\u9fff]/;
const episode = (name: string) => { const m = EPISODE.exec(name); return m ? `${Number(m[1])}x${Number(m[2])}` : ''; };
const words = (name: string) => new Set(name.toLowerCase().match(/[a-z0-9]{2,}/g) ?? []);
/** The film's name without the release's own words: “示例.Example.2012.1080p.BluRay-ABC.mkv” → “示例 Example 2012”. */
export function subtitleQuery(title: string): string {
  const plain = title.normalize('NFC').replace(/\.(?:mkv|mp4|avi|mov|wmv|ts|m2ts|webm|mpg|flv)$/i, ''), bare = plain.replace(/^\s*(?:\[[^\]]*\]|【[^】]*】)\s*(?=\S)/, '');
  let name = (bare || plain).replace(/[._]+/g, ' '); const part = EPISODE.exec(name), year = /^.*?\S.*?[\s([](?:19|20)\d{2}(?=$|[\s)\]])/.exec(name), rest = QUALITY.exec(name);
  if (part) name = name.slice(0, part.index + part[0].length); else if (year) name = year[0]; else if (rest?.index) name = name.slice(0, rest.index);
  return name.replace(/[[\]()【】（）{}]+/g, ' ').replace(/\s+-\s+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
}
/** Only what the app can show, from the one place files come from. */
export function parseFoundSubtitles(value: unknown): FoundSubtitle[] {
  const rows = (value as { data?: unknown } | null)?.data; if (!Array.isArray(rows)) return [];
  return rows.slice(0, 200).flatMap((row: Record<string, unknown> | null) => {
    const { url, name, languages, duration } = row ?? {}; if (typeof url !== 'string' || typeof name !== 'string' || !/^https:\/\/subtitle\.v\.geilijiasu\.com\/[\w/-]{1,120}\.(?:srt|ass|ssa)$/i.test(url)) return [];
    return [{ url, name: name.trim().slice(0, 200) || '未命名', languages: Array.isArray(languages) ? languages.filter(x => typeof x === 'string').join(' ').slice(0, 40) : '', durationMs: typeof duration === 'number' && duration > 0 && duration < 86400000 ? duration : 0 }];
  });
}
/** Best first. `sure`: good enough to show without asking. The library gives the time of the last line, so it lies a little before the film's end. */
export function rankSubtitles(found: readonly FoundSubtitle[], title: string, durationMs: number): (FoundSubtitle & { sure: boolean })[] {
  const wanted = episode(title), mine = words(title), asked = subtitleQuery(title), named = [...words(asked)].filter(w => !/^(?:the|and|of|s\d+e\d+|\d+)$/.test(w)), own = asked.match(/[\u4e00-\u9fff]{2,}/g) ?? [];
  return found.flatMap((item, i) => {
    const theirs = episode(item.name); if (wanted && theirs && theirs !== wanted) return [];
    const chinese = /[简繁中]/.test(item.languages) || !/[英日韩其]/.test(item.languages) && CHINESE.test(item.name), timed = item.durationMs > 0 && durationMs > 0, fits = timed && item.durationMs < durationMs + 30000 && item.durationMs > durationMs * 0.8;
    const has = words(item.name), shared = [...mine].filter(w => has.has(w)).length / Math.max(1, mine.size), same = named.length > 0 && named.every(w => has.has(w)) || own.some(w => item.name.includes(w));
    const score = (chinese ? /简/.test(item.languages) ? 4 : 3 : 0) + (fits ? 3 : timed ? -3 : 0) + shared * 3 + (same ? 1 : 0);
    return [{ item, i, score, sure: chinese && fits && same && (!wanted || theirs === wanted) }];
  }).sort((a, b) => b.score - a.score || a.i - b.i).slice(0, 30).map(({ item, sure }) => ({ ...item, sure }));
}
