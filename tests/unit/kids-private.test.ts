import test from 'node:test';
import assert from 'node:assert/strict';
import { inside, type NasServer, type NasVideo } from '../../packages/contracts/src/nas.ts';
import { NasStore } from '../../apps/tv/src/platform/nas-store.ts';
import { Pin } from '../../apps/tv/src/platform/pin.ts';
const HOUR = 3600000, usb: NasServer = { base: 'usb://removable_sda1', control: 'usb://removable_sda1', name: 'USB' }, nas: NasServer = { base: 'http://192.168.1.20:8200', control: 'http://192.168.1.20:8200/ctl', name: 'NAS' };
const memory = () => { const kept = new Map<string, string>(); return { kept, getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } }; };
const film = (path: string): NasVideo => ({ kind: 'video', id: path, title: path.split('/').pop()!, url: `usb://removable_sda1/${path}`, durationMs: 0, resolution: '', format: 'MP4', picture: '', date: '' });
const at = (folder: string) => ({ device: usb, folder, title: folder }), titles = (rows: { video: NasVideo }[]) => rows.map(r => r.video.title);

test('ADR-129 a folder lies in another by its path, or on a media server by the folders over it', () => {
  assert.ok(inside(at('a/b'), at('a'))); assert.ok(inside(at('a'), at('a'))); assert.ok(inside(at('a'), at(''))); assert.ok(!inside(at('ab'), at('a'))); assert.ok(!inside(at('a'), at('a/b')));
  assert.ok(inside({ device: nas, folder: '30', above: ['20'] }, { device: nas, folder: '20' })); assert.ok(!inside({ device: nas, folder: '201' }, { device: nas, folder: '20' })); assert.ok(!inside({ device: nas, folder: 'a/b' }, at('a')));
  assert.ok(inside({ device: { ...usb, base: 'usb://removable_sdb1', control: 'usb://removable_sdb1' }, folder: 'a/b' }, at('a')), 'the same drive under another label');
});
test('ADR-129 what becomes private leaves the children and the records of everybody, and shows its own only while open', () => {
  const store = new NasStore(memory()); store.observe(film('x/in/a'), 700000, HOUR, 'x/in', usb); store.observe(film('y/b'), 600000, HOUR, 'y', usb); store.tick('kids', at('x')); store.tick('kids', at('y'));
  assert.equal(store.tick('private', at('x')), true); assert.deepEqual(titles(store.recent()), ['b']); assert.deepEqual(titles(store.recent('private')), ['a']); assert.deepEqual(store.places('kids').map(p => p.folder), ['y']);
  assert.equal(store.progress(film('x/in/a')).at, 0); store.open = true; assert.equal(store.progress(film('x/in/a')).at, 700000); store.observe(film('x/in/a'), 800000, HOUR, 'x/in', usb); assert.equal(store.progress(film('x/in/a')).at, 800000); store.open = false;
  assert.deepEqual(titles(store.recent()), ['b']); store.forget(); assert.ok(store.hidden(at('x/in')), 'setting the NAS up again does not open it'); assert.deepEqual(store.recent('private'), []); assert.deepEqual(store.places('kids').map(p => p.folder), ['y'], 'a USB folder stays chosen');
});
test('ADR-129 an old record of a media server that cannot be placed leaves the list when a folder becomes private', () => {
  const data = memory(), store = new NasStore(data), video: NasVideo = { ...film('v'), url: 'http://192.168.1.20:8200/MediaItems/v.mkv' };
  data.setItem('bilisofa.nas.recent.v1', JSON.stringify([{ video, folder: '30', device: nas }])); data.setItem('bilisofa.nas.positions.v1', JSON.stringify([])); assert.equal(store.recent().length, 1); store.tick('private', { device: nas, folder: '20', title: 'x', above: ['2'] }); assert.deepEqual(store.recent(), []);
});
test('ADR-129 children have records of their own, and favourites folders of one account', () => {
  const store = new NasStore(memory()), one = film('y/b'); store.observe(one, 600000, HOUR, 'y', usb); store.tick('kids', at('y')); assert.ok(store.forKids(at('y/deep'))); assert.ok(!store.forKids(at('z')));
  assert.ok(store.setKids(true, 'bili_1')); assert.deepEqual(store.recent(), []); store.observe(one, 900000, HOUR, 'y', usb); assert.equal(store.progress(one).at, 900000); store.setKids(false); assert.equal(store.progress(one).at, 600000); store.tick('private', at('y/deep')); assert.ok(!store.forKids(at('y/deep/er')));
  assert.ok(store.tickFavorite({ account: 'bili_1', title: '动画' })); assert.ok(store.tickFavorite({ account: 'bili_2', title: '动画' })); store.keepClip({ bvid: 'BV0000000001', title: 'x', folder: '动画' }); assert.equal(store.clips().length, 1); assert.ok(store.dropFavorites('bili_1')); assert.deepEqual([store.favorites(), store.clips()], [[{ account: 'bili_2', title: '动画' }], []]); assert.ok(!store.tickFavorite({ account: 'bili_2', title: '动画' })); assert.deepEqual(store.favorites(), []);
});
test('ADR-129 the time for children counts down, survives a restart and starts anew when a grown-up says so or on another day', () => {
  let now = new Date(2026, 0, 5, 18).getTime(); const data = memory(), open = () => new NasStore(data, () => now), store = open(); store.spendKids(9e6); assert.equal(store.kidsLeft(), Infinity); store.keepKidsMinutes(30); assert.equal(store.kidsLeft(), 1800000);
  for (let i = 0; i < 60; i++) store.spendKids(1000); assert.equal(store.kidsLeft(), 1740000); assert.equal(open().kidsLeft(), 1740000); store.spendKids(1739500); assert.equal(store.kidsLeft(), 500); store.spendKids(1000); assert.equal(store.kidsLeft(), 0); assert.equal(open().kidsLeft(), 0);
  store.giveKids(15); assert.equal(store.kidsLeft(), 900000); assert.equal(open().kidsLeft(), 900000); store.giveKids(); assert.equal(open().kidsLeft(), 1800000); store.spendKids(1800000); now += 12 * HOUR; assert.equal(store.kidsLeft(), 1800000, 'also while the app stays open');
  store.giveKids(0); assert.equal(open().kidsLeft(), Infinity); store.keepKidsMinutes(45); assert.equal(open().kidsLeft(), Infinity); now += 24 * HOUR; assert.equal(store.kidsLeft(), 2700000); store.spendKids(2000000); store.keepKidsMinutes(30); assert.equal(open().kidsLeft(), 1800000);
  data.setItem('bilisofa.kids-time.v1', JSON.stringify({ day: new Date(now).toDateString(), ms: 0, limit: 7 })); assert.equal(open().kidsLeft(), 1800000, 'only a limit that can be chosen');
  data.setItem('bilisofa.kids-time.v1', '{"day":5,"ms":"x"}'); assert.equal(open().kidsLeft(), 1800000); data.setItem = () => { throw new Error('full'); }; store.giveKids(); store.spendKids(1800000); assert.equal(store.kidsLeft(), 0, 'also when nothing can be kept');
});
test('ADR-129 a tick that cannot be kept is not told as kept, and a ticked folder takes the ticks inside it along', () => {
  const data = memory(), store = new NasStore(data); for (const folder of ['a/b', 'c', 'a']) store.tick('kids', at(folder)); assert.deepEqual(store.places('kids').map(p => p.folder), ['c', 'a']); store.tick('kids', at('a')); assert.deepEqual(store.places('kids').map(p => p.folder), ['c']);
  data.setItem = () => { throw new Error('full'); }; assert.equal(store.tick('private', at('y')), false); assert.equal(store.setKids(true), false); assert.equal(store.tickFavorite({ account: 'a', title: 'b' }), false);
});
test('ADR-129 the PIN is kept as a hash, and guessing has to wait, also after a restart', () => {
  const data = memory(); let now = 1e12; const pin = new Pin(data, () => now); assert.ok(!pin.known); assert.ok(!pin.set('12a4')); assert.ok(pin.set('4826')); assert.ok(![...data.kept.values()].join().includes('4826')); assert.ok(pin.check('4826'));
  for (let i = 0; i < 5; i++) { assert.equal(pin.waitMs(), 0); assert.ok(!pin.check('0000')); } const later = new Pin(data, () => now); assert.equal(later.waitMs(), 60000); assert.ok(!later.check('4826'), 'not even the right one'); now += 60000; assert.ok(!later.check('0000')); assert.equal(later.waitMs(), 60000);
  now -= 1e9; assert.equal(later.waitMs(), 60000, 'a clock set back does not lock for days'); now += 1e9 + 60000; assert.ok(later.check('4826')); assert.ok(!later.check('0000')); assert.equal(later.waitMs(), 0);
});
test('ADR-129 from the first screen children watch with an account whose folders are ticked, the one used last first', () => {
  const store = new NasStore(memory()); assert.equal(store.kidsOwner('bili_1'), ''); store.tickFavorite({ account: 'bili_1', title: 'a' }); store.tickFavorite({ account: 'bili_2', title: 'b' });
  assert.equal(store.kidsOwner(), 'bili_1'); assert.equal(store.kidsOwner('bili_2'), 'bili_2'); assert.equal(store.kidsOwner('bili_3'), 'bili_1'); store.setKids(false, 'bili_2'); assert.equal(store.kidsOwner('bili_3'), 'bili_2');
});
