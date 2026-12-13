// route-api.js のテスト（通信は見本 tests/fixtures/*.json で置き換える）
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const Core = require('../route-core.js');
const Api = require('../route-api.js');

const HOME = [35.6702, 139.7027];
const GYOEN = [35.6852, 139.7101];

function fixture(name) {
  return JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', name + '.json'), 'utf8'));
}
function res(json) { return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(json) }); }

// 見本を返す fetch。OSRM は記録順、Overpass は問い合わせ文で対応づける
function replayFetch(name, opt) {
  opt = opt || {};
  const log = fixture(name);
  const osrm = log.filter(l => l.kind === 'osrm');
  const op = log.filter(l => l.kind === 'overpass');
  let oi = 0;
  const calls = [];
  const f = (url, init) => {
    calls.push(url);
    if (url.includes('overpass')) {
      if (opt.overpassDown) return Promise.reject(new Error('down'));
      // 見本は記録時の問い合わせ文。制限時間（timeout:NN）の違いは無視して照合する
      const norm = q => q.replace(/\[timeout:\d+\]/, '');
      const body = norm(decodeURIComponent(init.body.replace(/^data=/, '')));
      const hit = op.find(o => norm(o.query) === body);
      return hit ? res(hit.json) : Promise.reject(new Error('no fixture'));
    }
    if (opt.osrmDown) return Promise.reject(new Error('down'));
    return res(osrm[oi++].json);
  };
  f.calls = calls;
  return f;
}

test('destPoint と bearingOf：東へ 1000 m', () => {
  const p = Api.destPoint(HOME, 90, 1000);
  assert.ok(Math.abs(Core.haversine(HOME, p) - 1000) < 0.5);
  assert.ok(Math.abs(Api.bearingOf(HOME, p) - 90) < 0.1);
  const n = Api.destPoint(HOME, 0, 500);
  assert.ok(n[0] > HOME[0] && Math.abs(n[1] - HOME[1]) < 1e-9);
});

test('planVias：同じ地点なら周回コースを4方向', () => {
  const plans = Api.planVias(HOME, HOME, 5000);
  assert.strictEqual(plans.length, 4);
  assert.deepStrictEqual(plans.map(p => p.label), ['北まわり', '東まわり', '南まわり', '西まわり']);
  const r = 5000 / 3 / 1.25;
  plans.forEach(p => {
    assert.strictEqual(p.points.length, 4);
    assert.deepStrictEqual(p.points[0], HOME);
    assert.deepStrictEqual(p.points[3], HOME);
    assert.ok(Math.abs(Core.haversine(HOME, p.points[1]) - r) < 1);
    assert.ok(Math.abs(Core.haversine(HOME, p.points[2]) - r) < 1);
    assert.strictEqual(p.alt, false);
  });
  // 北まわりの経由点は北西と北東
  const [, w1, w2] = plans[0].points;
  assert.ok(w1[0] > HOME[0] && w1[1] < HOME[1]);
  assert.ok(w2[0] > HOME[0] && w2[1] > HOME[1]);
});

test('planVias：目標距離を省くと周回は 5 km', () => {
  const r = 5000 / 3 / 1.25;
  assert.ok(Math.abs(Core.haversine(HOME, Api.planVias(HOME, HOME)[0].points[1]) - r) < 1);
});

test('planVias：別の地点。目標が長ければ左右に回り道を足す', () => {
  const d = Core.haversine(HOME, GYOEN);
  const only = Api.planVias(HOME, GYOEN, 0);
  assert.strictEqual(only.length, 1);
  assert.strictEqual(only[0].alt, true);
  assert.deepStrictEqual(only[0].points, [HOME, GYOEN]);
  const three = Api.planVias(HOME, GYOEN, 4000);
  assert.deepStrictEqual(three.map(p => p.label), ['最短', '左まわり', '右まわり']);
  // 経由点を通る直線距離 ≒ 4000 / 1.25
  three.slice(1).forEach(p => {
    const L = Core.haversine(p.points[0], p.points[1]) + Core.haversine(p.points[1], p.points[2]);
    assert.ok(Math.abs(L - 4000 / 1.25) < 5, L);
  });
  // 左まわりは進行方向の左側（原宿→新宿御苑は北北東向きなので西寄り）
  assert.ok(three[1].points[1][1] < three[2].points[1][1]);
  // 直線の 1.15 倍以下なら回り道はつくらない
  assert.strictEqual(Api.planVias(HOME, GYOEN, d * 1.1 * 1.25).length, 1);
});

test('osrmUrl：経度,緯度の順で、別ルートは alternatives', () => {
  const u = Api.osrmUrl([[35.1, 139.2], [35.3, 139.4]], true);
  assert.ok(u.startsWith('https://routing.openstreetmap.de/routed-foot/route/v1/driving/139.2,35.1;139.4,35.3?'));
  assert.ok(u.includes('geometries=geojson') && u.includes('overview=full'));
  assert.ok(u.includes('alternatives=3'));
  assert.ok(!Api.osrmUrl([[35.1, 139.2], [35.3, 139.4]], false).includes('alternatives'));
});

test('parseOsrm：座標を [緯度,経度] に直す。失敗は空', () => {
  const r = Api.parseOsrm({ code: 'Ok', routes: [{ distance: 12, duration: 9, geometry: { coordinates: [[139.1, 35.1], [139.2, 35.2]] } }] });
  assert.deepStrictEqual(r, [{ coords: [[35.1, 139.1], [35.2, 139.2]], distance: 12, duration: 9 }]);
  assert.deepStrictEqual(Api.parseOsrm({ code: 'NoRoute' }), []);
  assert.deepStrictEqual(Api.parseOsrm(null), []);
});

test('overpassQuery：コースの周りだけを問い合わせる', () => {
  const q = Api.overpassQuery([{ coords: [HOME, Api.destPoint(HOME, 0, 300)] }]);
  assert.ok(q.startsWith('[out:json]'));
  assert.ok(q.endsWith('out geom qt;'));
  assert.ok(q.includes('way["highway"~') && q.includes('(around:25,35.6702,139.7027,'));
  assert.ok(q.includes('traffic_signals"](around:20,'));
  assert.ok(q.includes('leisure"~"^(park|garden)$"](around:60,'));
  assert.ok(!/service/.test(q));
  // 100 m おき＋終点 → 0,100,200,300 の4点
  const pts = q.match(/around:25,([^)]*)\)/)[1].split(',');
  assert.strictEqual(pts.length, 8);
});

test('parseOverpass：歩道を除き、公園・水辺・信号を取り出す', () => {
  const g = (...pts) => pts.map(([lat, lon]) => ({ lat, lon }));
  const ring = g([0, 0], [0, 1], [1, 1], [0, 0]);
  const osm = Api.parseOverpass({ elements: [
    { type: 'way', id: 1, tags: { highway: 'footway' }, geometry: g([0, 0], [0, 1]) },
    { type: 'way', id: 1, tags: { highway: 'footway' }, geometry: g([0, 0], [0, 1]) },
    { type: 'way', id: 2, tags: { highway: 'footway', footway: 'sidewalk' }, geometry: g([0, 0], [0, 1]) },
    { type: 'way', id: 3, tags: { highway: 'footway', footway: 'crossing' }, geometry: g([0, 0], [0, 1]) },
    { type: 'way', id: 4, tags: { highway: 'primary', name: 'x' }, geometry: g([0, 0], [1, 0]) },
    { type: 'way', id: 5, tags: { leisure: 'park' }, geometry: ring },
    { type: 'way', id: 6, tags: { leisure: 'park' }, geometry: g([0, 0], [0, 1], [1, 1]) },
    { type: 'way', id: 7, tags: { waterway: 'river' }, geometry: g([2, 2], [3, 3]) },
    { type: 'way', id: 8, tags: { natural: 'water' }, geometry: g([4, 4], [4, 5], [5, 5], [4, 4]) },
    { type: 'relation', id: 9, tags: { leisure: 'park' }, members: [
      { type: 'way', role: 'outer', geometry: ring },
      { type: 'way', role: 'inner', geometry: ring },
      { type: 'way', role: 'outer', geometry: g([0, 0], [1, 1]) }] },
    { type: 'node', id: 10, lat: 7, lon: 8, tags: { highway: 'traffic_signals' } },
    { type: 'way', id: 11, tags: { highway: 'path' }, geometry: g([9, 9]) }
  ] });
  assert.deepStrictEqual(osm.ways, [
    { tags: { highway: 'footway' }, coords: [[0, 0], [0, 1]] },
    { tags: { highway: 'primary' }, coords: [[0, 0], [1, 0]] }
  ]);
  assert.strictEqual(osm.parks.length, 2);
  assert.strictEqual(osm.waters.length, 2);
  assert.deepStrictEqual(osm.signals, [[7, 8]]);
  assert.deepStrictEqual(Api.parseOverpass(null), { ways: [], parks: [], waters: [], signals: [] });
});

test('dedupe：ほぼ同じコースは1本に', () => {
  const a = { coords: [HOME, Api.destPoint(HOME, 0, 1000)], distance: 1000 };
  const b = { coords: [Api.destPoint(HOME, 90, 10), Api.destPoint(Api.destPoint(HOME, 90, 10), 0, 1000)], distance: 1010 };
  const c = { coords: [HOME, Api.destPoint(HOME, 90, 1000)], distance: 1000 };
  assert.deepStrictEqual(Api.dedupe([a, b, c]), [a, c]);
});

test('findRoutes：周回（代々木公園の近く、5 km）', async () => {
  const f = replayFetch('yoyogi-loop');
  const r = await Api.findRoutes(HOME, HOME, 5000, { fetch: f });
  assert.strictEqual(r.osmOk, true);
  assert.strictEqual(r.targetM, 5000);
  assert.strictEqual(r.routes.length, 4);
  assert.strictEqual(r.routes[0].label, '西まわり');
  for (let i = 1; i < r.routes.length; i++) assert.ok(r.routes[i - 1].score >= r.routes[i].score);
  r.routes.forEach(x => {
    assert.ok(x.osmOk);
    assert.ok(x.lengthM > 5000 * 0.6 && x.lengthM < 5000 * 1.5);
    assert.ok(x.coords.length > 10);
    assert.ok(x.samples > 50);
  });
  assert.ok(r.routes[0].greenRatio > 0.2);
  assert.strictEqual(f.calls.filter(u => !u.includes('overpass')).length, 4);
});

test('findRoutes：別の地点。目標に合わない最短ルートは外す', async () => {
  const r = await Api.findRoutes(HOME, GYOEN, 4000, { fetch: replayFetch('harajuku-gyoen') });
  assert.deepStrictEqual(r.routes.map(x => x.label).sort(), ['右まわり', '左まわり']);
  r.routes.forEach(x => assert.ok(x.lengthM > 3500 && x.lengthM < 4500));
});

test('findRoutes：地図データが取れなくても候補は返す', async () => {
  const msgs = [];
  const f = replayFetch('yoyogi-loop', { overpassDown: true });
  const r = await Api.findRoutes(HOME, HOME, 5000, { fetch: f, onProgress: m => msgs.push(m), sleep: () => Promise.resolve() });
  assert.strictEqual(r.osmOk, false);
  r.routes.forEach(x => { assert.strictEqual(x.score, 40); assert.strictEqual(x.osmOk, false); });
  // 1本ごとに 3 サーバー × 2 周
  assert.strictEqual(f.calls.filter(u => u.includes('overpass')).length, 4 * 6);
  assert.ok(msgs.some(m => m.includes('ルートを探しています')));
  assert.ok(msgs.some(m => m.includes('道の様子を調べています')));
});

test('findRoutes：ルートが1本も取れなければエラー', async () => {
  await assert.rejects(Api.findRoutes(HOME, HOME, 5000, { fetch: replayFetch('yoyogi-loop', { osrmDown: true }) }), /ルートが見つかりませんでした/);
});

test('findRoutes：Overpass の失敗（HTTPエラー・中身のエラー）は次のサーバーへ', async () => {
  const route = { code: 'Ok', routes: [{ distance: 5000, duration: 3000, geometry: { coordinates: [[139.7027, 35.6702], [139.7027, 35.7]] } }] };
  const used = [];
  const f = (url) => {
    if (!url.includes('overpass')) return res(route);
    used.push(url);
    if (used.length === 1) return Promise.resolve({ ok: false, status: 429, json: () => Promise.resolve({}) });
    if (used.length === 2) return res({ elements: [], remark: 'runtime error: Query timed out' });
    return res({ elements: [{ type: 'node', id: 1, lat: 35.68, lon: 139.7027, tags: { highway: 'traffic_signals' } }] });
  };
  const waits = [];
  const r = await Api.findRoutes(HOME, HOME, 5000, { fetch: f, sleep: ms => { waits.push(ms); return Promise.resolve(); } });
  assert.deepStrictEqual(used, Api.OVERPASS);
  assert.deepStrictEqual(waits, [1500, 1500]);
  assert.strictEqual(r.routes[0].osmOk, true);
  assert.ok(r.routes[0].signals >= 1);
});

test('planVias：中継地点を置いた順に通る', () => {
  const v1 = Api.destPoint(HOME, 0, 800), v2 = Api.destPoint(HOME, 90, 800);
  const plans = Api.planVias(HOME, HOME, 0, [v1, v2]);
  assert.strictEqual(plans.length, 1);
  assert.deepStrictEqual(plans[0].points, [HOME, v1, v2, HOME]);
  assert.strictEqual(plans[0].label, '中継地点どおり');
  assert.strictEqual(plans[0].alt, false);
  // 直線で約 2.73 km。目標がそれ以下なら寄り道はつくらない
  assert.strictEqual(Api.planVias(HOME, HOME, 2730 * 1.25, [v1, v2]).length, 1);
});

test('planVias：中継地点ありで目標が長ければ、いちばん長い区間で左右に寄り道', () => {
  const v1 = Api.destPoint(HOME, 0, 300), far = Api.destPoint(HOME, 0, 2000);
  const plans = Api.planVias(HOME, far, 5000, [v1]);
  assert.deepStrictEqual(plans.map(p => p.label), ['中継地点どおり', '中継地点＋左に寄り道', '中継地点＋右に寄り道']);
  plans.slice(1).forEach(p => {
    // 寄り道の点は v1 と ゴールの間（いちばん長い区間）に入る
    assert.strictEqual(p.points.length, 4);
    assert.deepStrictEqual(p.points[1], v1);
    assert.deepStrictEqual(p.points[3], far);
    let L = 0; for (let i = 0; i + 1 < p.points.length; i++) L += Core.haversine(p.points[i], p.points[i + 1]);
    assert.ok(Math.abs(L - 5000 / 1.25) < 5, L);
  });
  // 北向きの区間なので、左は西・右は東
  assert.ok(plans[1].points[2][1] < HOME[1] && plans[2].points[2][1] > HOME[1]);
});

test('findRoutes：中継地点を OSRM に渡し、長さが目標と違っても外さない', async () => {
  const urls = [];
  const coords = [[139.7027, 35.6702], [139.7027, 35.69], [139.7027, 35.6702]];
  const f = (url) => {
    if (url.includes('overpass')) return res({ elements: [] });
    urls.push(url);
    return res({ code: 'Ok', routes: [{ distance: 9000, duration: 6000, geometry: { coordinates: coords } }] });
  };
  const v = [35.69, 139.7027];
  const r = await Api.findRoutes(HOME, HOME, 3000, { fetch: f, vias: [v] });
  assert.strictEqual(urls.length, 1);
  assert.ok(urls[0].includes('139.7027,35.6702;139.7027,35.69;139.7027,35.6702?'));
  assert.ok(!urls[0].includes('alternatives'));
  assert.strictEqual(r.routes.length, 1);
  assert.strictEqual(r.routes[0].label, '中継地点どおり');
});

test('scoreRoutes：点数がつかなかった候補を取り直せる', async () => {
  const log = fixture('yoyogi-loop');
  const first = await Api.findRoutes(HOME, HOME, 5000, { fetch: replayFetch('yoyogi-loop', { overpassDown: true }), sleep: () => Promise.resolve() });
  assert.strictEqual(first.osmOk, false);
  const again = await Api.scoreRoutes(first.routes, first.targetM, { fetch: replayFetch('yoyogi-loop') });
  assert.strictEqual(again.osmOk, true);
  assert.strictEqual(again.routes[0].label, '西まわり');
  again.routes.forEach(x => assert.ok(x.osmOk));
  assert.ok(log.length > 0);
});

test('overpassQuery：サーバー側の制限時間は 60 秒', () => {
  assert.ok(Api.overpassQuery([{ coords: [HOME, GYOEN] }]).startsWith('[out:json][timeout:60];'));
});
