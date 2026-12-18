// elev.js のテスト（標高タイルは作り物で置き換える）
const test = require('node:test');
const assert = require('node:assert');
const E = require('../elev.js');

const near = (a, b, e) => assert.ok(Math.abs(a - b) <= e, `${a} vs ${b}`);

test('decode：色から標高（0.01m 単位）。(128,0,0) は無効', () => {
  assert.strictEqual(E.decode(0, 0, 0), 0);
  near(E.decode(0, 13, 133), 34.61, 1e-9);           // 3461 → 34.61m
  near(E.decode(0, 233, 121), 597.69, 1e-9);
  assert.strictEqual(E.decode(128, 0, 0), null);
  near(E.decode(255, 255, 146), -1.1, 1e-9);         // 2^24 - 110 → -1.10m
});

test('tilePixel：代々木公園（z15）', () => {
  const t = E.tilePixel(35.6717, 139.6949, 15);
  assert.deepStrictEqual([t.x, t.y], [29099, 12904]);
  assert.ok(t.px >= 0 && t.px <= 255 && t.py >= 0 && t.py <= 255);
  // z14 は z15 の半分
  const u = E.tilePixel(35.6717, 139.6949, 14);
  assert.deepStrictEqual([u.x, u.y], [Math.floor(29099 / 2), Math.floor(12904 / 2)]);
});

test('samplePoints：50m ごと。始点を含む', () => {
  const a = [35.67, 139.70], b = [35.67 + 1000 / 111195, 139.70]; // 北へ約1000m
  const s = E.samplePoints([a, b], 50);
  assert.strictEqual(s.length, 21);
  assert.deepStrictEqual(s[0], a);
  near(s[20][0], b[0], 1e-6);
  assert.strictEqual(E.samplePoints([], 50).length, 0);
  assert.deepStrictEqual(E.samplePoints([a], 50), [a]);
  // 最後に 25m 以上残れば終点も入る。それ未満なら入らない
  const c = [35.67 + 1030 / 111195, 139.70], d = [35.67 + 1010 / 111195, 139.70];
  assert.strictEqual(E.samplePoints([a, c], 50).length, 22);
  assert.strictEqual(E.samplePoints([a, d], 50).length, 21);
});

test('climb：1m 未満の上下は数えない', () => {
  assert.deepStrictEqual(E.climb([10, 10.5, 10.2, 10.9, 10.4]), { up: 0, down: 0 });
  assert.deepStrictEqual(E.climb([10, 12, 15, 13, 13.5, 11]), { up: 5, down: 4 });
  assert.deepStrictEqual(E.climb([0, 1, 2, 3]), { up: 3, down: 0 });
});

test('fillGaps：無効な点を前後の値で埋める', () => {
  assert.deepStrictEqual(E.fillGaps([null, 2, null, 4, null]), [2, 2, 3, 4, 4]);
  assert.strictEqual(E.fillGaps([null, null]), null);
});

test('smooth：前後1点ずつでならす', () => {
  assert.deepStrictEqual(E.smooth([0, 3, 0, 3]), [1.5, 1, 2, 1.5]);
});

// 作り物のタイル：dem5a は緯度が上がるほど高い坂（北へ 1000m で 20m 上る）。北緯 35.675 より北はデータなし
function fakeTiles(opts) {
  opts = opts || {};
  const calls = [];
  const load = (url) => {
    calls.push(url);
    const m = url.match(/xyz\/(\w+)\/(\d+)\/(\d+)\/(\d+)\.png/);
    const src = m[1], z = +m[2], x = +m[3], y = +m[4];
    if (opts.down) return Promise.reject(new Error('offline'));
    const data = new Uint8ClampedArray(256 * 256 * 4);
    for (let py = 0; py < 256; py++) for (let px = 0; px < 256; px++) {
      const n = Math.pow(2, z), fy = y + (py + 0.5) / 256;
      const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * fy / n))) * 180 / Math.PI;
      let h = (lat - 35.67) * 111195 / 1000 * 20 + 30;
      const o = (py * 256 + px) * 4;
      if (src === 'dem5a_png' && lat > 35.675) { data[o] = 128; continue; }
      if (src === 'dem_png') h += 0.5;
      const v = Math.round(h * 100);
      data[o] = (v >> 16) & 255; data[o + 1] = (v >> 8) & 255; data[o + 2] = v & 255; data[o + 3] = 255;
    }
    return Promise.resolve(data);
  };
  load.calls = calls;
  return load;
}

test('profile：北へ 1km の坂。上り約20m、タイルは一度ずつ読む', async () => {
  const a = [35.67, 139.70], b = [35.67 + 1000 / 111195, 139.70];
  const f = fakeTiles();
  const p = await E.profile([a, b], f);
  assert.strictEqual(p.step, 50);
  assert.strictEqual(p.v.length, 21);
  near(p.v[0], 30, 1.5);
  near(p.max, 50, 1.5);
  near(p.up, 20, 2);
  assert.strictEqual(p.down, 0);
  assert.strictEqual(p.src, 'dem5a+dem10b');           // 北半分は 5m データなし → 10m で補う
  assert.strictEqual(new Set(f.calls).size, f.calls.length);
});

test('profile：通信できなければ null', async () => {
  const p = await E.profile([[35.67, 139.70], [35.671, 139.70]], fakeTiles({ down: true }));
  assert.strictEqual(p, null);
});

test('kcal：体重 × 距離。体重が無ければ null', () => {
  assert.strictEqual(E.kcal(65, 10205), 663);
  assert.strictEqual(E.kcal(0, 10000), null);
  assert.strictEqual(E.kcal(null, 10000), null);
});

test('weekGoal：週120分・900kcal の目安', () => {
  const w = E.weekGoal([{ ms: 57.6 * 60000, dist: 10205 }, { ms: 47 * 60000, dist: 8014 }], 65);
  assert.strictEqual(w.minutes, 105);
  assert.strictEqual(w.minOk, false);
  assert.strictEqual(w.minLeft, 16);
  assert.strictEqual(w.kcal, 1184);
  assert.strictEqual(w.kcalOk, true);
  assert.strictEqual(w.kcalLeft, 0);
  assert.strictEqual(w.longest, 58);
  const z = E.weekGoal([], null);
  assert.deepStrictEqual([z.minutes, z.kcal, z.minLeft, z.kcalLeft, z.runs], [0, null, 120, null, 0]);
  assert.strictEqual(E.weekGoal([{ ms: 120 * 60000, dist: 1 }], 60).minOk, true);
});
