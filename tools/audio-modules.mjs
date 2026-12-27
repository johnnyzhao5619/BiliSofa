import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
/** ADR-124: the two pinned FFmpeg builds are published as half CommonJS, half module; this makes them plain modules and checks them against the lock. */
export const audioModules = { name: 'audio-modules', setup(build) {
  build.onLoad({ filter: /[\\/]@mediabunny[\\/](dts|ac3)[\\/]dist[\\/]modules[\\/]build[\\/]\w+\.js$/ }, async ({ path }) => {
    const source = await readFile(path, 'utf8'), lock = JSON.parse(await readFile(new URL('../platform/third-party/mediabunny-audio.lock.json', import.meta.url), 'utf8'));
    const known = lock.packages.find(x => path.replaceAll('\\', '/').endsWith(`${x.name}/${x.runtime}`)); if (!known || createHash('sha256').update(source).digest('hex') !== known.runtimeSha256) throw new Error(`Unknown audio module: ${path}`);
    const contents = source.replace('Object.defineProperty(exports, "__esModule", { value: true });', '').replace('import.meta.url', '""').replace('exports.default = Module;', 'export default Module;');
    if (!contents.includes('export default Module;')) throw new Error('Audio module has another shape'); return { contents, loader: 'js' };
  });
} };
