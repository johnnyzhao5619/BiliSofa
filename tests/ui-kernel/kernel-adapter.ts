import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
const adapter = readFileSync('tests/ui-kernel/kernel-adapter-worker.js', 'utf8');
/** Every Worker loads service-bootstrap.js first, so the C side of configureServiceNative is faked here once for all native
 * fixtures: the key order, and a config area at the end of the fixture's own heap. */
const native = `(() => { let m; const keys = () => self.__bilisofaServiceProfile.nativeKeys;
  Object.defineProperty(self, 'Module', { configurable: true, get: () => m, set(v) { m = v; v.HEAPU8 ||= new Uint8Array(16384);
    Object.assign(v, { _service_config_pointer: () => v.HEAPU8.length - 16384, _service_config_capacity: () => 16384, _service_config_count: () => keys().length,
      _service_config_key_word: (i, part) => Number.parseInt(keys()[i].slice(2 + part * 6, 8 + part * 6), 16), _service_config_apply: n => n > 0 ? 1 : 0 }); } }); })();`;
/** ADR-108: serves the test adapter in place of both resident kernels; register before the app loads.
 * The website is already chosen, as on an installed app after its first start.
 * The lane Workers it forwards to are bundled by tests/config/playwright.app.config.ts and served beside the build. */
export const routeKernelAdapter = async (page: Page): Promise<void> => {
  await page.addInitScript(() => { try { if (localStorage.getItem('bilisofa.service-selection.v1') === null) localStorage.setItem('bilisofa.service-selection.v1', 'www.bilibili.com'); } catch {} });
  const bootstrap = readFileSync((process.env.BILISOFA_TEST_ROOT ?? 'dist/bilisofa-configured-app') + '/service-bootstrap.js', 'utf8');
  await page.route('**/service-bootstrap.js', route => route.fulfill({ contentType: 'text/javascript', body: bootstrap + native }));
  for (const name of ['public-kernel-worker.js', 'account-read-kernel-worker.js']) await page.route('**/' + name, route => route.fulfill({ contentType: 'text/javascript', body: adapter }));
};
