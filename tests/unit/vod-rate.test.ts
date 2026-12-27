import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PlayerCoordinator } from '../../packages/media/src/player.ts';
import { VOD_RATES, type VodRate } from '../../packages/contracts/src/vod-catalog.ts';
import type { PlayerBackend } from '../../packages/contracts/src/index.ts';
function harness(kind: 'vod' | 'live' = 'vod', rate: VodRate = 1) {
  const calls: number[] = []; let complete!: () => void, tick!: (ms: number) => void, result: 'accepted' | 'busy' | 'unsupported' | 'failed' = 'accepted';
  const backend: PlayerBackend = {
    async prepare(_source, onTime, _end, _error) { tick = onTime; }, play() {}, pause() {}, close() {}, screensaver() {},
    seek() { return new Promise(resolve => { complete = resolve; }); },
    setRate(rate) { calls.push(rate); return result; },
  };
  const player = new PlayerCoordinator(backend, undefined, rate);
  return { player, calls, backend, open: () => player.open({ kind, url: 'https://synthetic.invalid/media' }), complete: () => complete(), tick: (ms: number) => tick(ms), result: (value: typeof result) => { result = value; } };
}
test('F06 product rate reports actual command acceptance only and cannot run during prepare/pause/seek or live', async () => {
  const h = harness(); assert.equal(h.player.setRate(2), 'busy'); await h.open(); assert.equal(h.player.acceptedRate, undefined);
  h.player.play(); assert.equal(h.player.setRate(2), 'accepted'); assert.equal(h.player.acceptedRate, 2);
  h.player.pause(); assert.equal(h.player.setRate(1), 'busy'); assert.deepEqual(h.calls, [2]);
  h.player.play(); const seek = h.player.seek(20000); await Promise.resolve(); assert.equal(h.player.setRate(1), 'busy');
  h.complete(); await seek; assert.equal(h.player.acceptedRate, 2); assert.deepEqual(h.calls, [2, 2, 2]);
  h.player.close(); assert.equal(h.player.acceptedRate, undefined);
  const live = harness('live'); await live.open(); live.player.play(); assert.equal(live.player.setRate(2), 'unsupported'); assert.deepEqual(live.calls, []); live.player.close();
});
test('F06 paused seek never starts playback or dispatches speed until explicit continue, and rejected restore stays unknown', async () => {
  const h = harness(); await h.open(); h.player.play(); h.player.setRate(2); h.player.pause();
  const seek = h.player.seek(5000); await Promise.resolve(); h.complete(); await seek;
  assert.equal(h.player.state, 'paused'); assert.equal(h.player.acceptedRate, undefined); assert.deepEqual(h.calls, [2]);
  h.result('unsupported'); h.player.play(); assert.equal(h.player.state, 'playing'); assert.equal(h.player.acceptedRate, undefined); assert.deepEqual(h.calls, [2, 2]); h.player.close();
});
test('F06 late seek completion after close cannot send a new rate command or restore a stale accepted label', async () => {
  const h = harness(); await h.open(); h.player.play(); h.player.setRate(2);
  const seek = h.player.seek(5000); await Promise.resolve(); h.player.close(); h.complete();
  await assert.rejects(seek, { code: 'cancelled' }); assert.equal(h.player.acceptedRate, undefined); assert.deepEqual(h.calls, [2]);
});
test('ADR-122 every offered speed is accepted, others are refused, and a busy decoder gets the speed back on a later tick', async () => {
  const h = harness(); await h.open(); h.player.play(); for (const rate of VOD_RATES) assert.equal(h.player.setRate(rate), 'accepted');
  for (const bad of [0, .25, 3, NaN]) assert.throws(() => h.player.setRate(bad as VodRate), { code: 'invalid' });
  h.player.setRate(1.5); h.calls.length = 0; h.result('busy'); const seek = h.player.seek(5000); await Promise.resolve(); h.complete(); await seek;
  h.tick(5000); assert.equal(h.player.acceptedRate, undefined); h.result('accepted'); h.tick(5100); h.tick(5200); assert.equal(h.player.acceptedRate, 1.5); assert.deepEqual(h.calls, [1.5, 1.5, 1.5]); h.player.close();
});
test('ADR-122 the speed of the previous part is set when the next one plays; a refusal is not repeated', async () => {
  const h = harness('vod', 1.25); await h.open(); assert.deepEqual(h.calls, []); h.player.play(); assert.equal(h.player.acceptedRate, 1.25); h.player.close();
  const refused = harness('vod', 2); await refused.open(); refused.result('unsupported'); refused.player.play(); refused.tick(100); refused.tick(200); assert.deepEqual(refused.calls, [2]); assert.equal(refused.player.acceptedRate, undefined); refused.player.close();
  const live = harness('live', 2); await live.open(); live.player.play(); live.tick(1); assert.deepEqual(live.calls, []); live.player.close();
});
