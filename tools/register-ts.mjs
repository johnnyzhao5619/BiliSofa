import { register } from 'node:module';
register('./ts-loader.mjs', import.meta.url);
// Tests run as an installed app does after its website was chosen: with the packaged service profile active.
const { readFileSync } = await import('node:fs');
const { activateServiceProfile } = await import('../packages/contracts/src/service-configuration.ts');
activateServiceProfile(JSON.parse(readFileSync(new URL('../apps/tv/service-providers/bilibili-web.json', import.meta.url), 'utf8')));
