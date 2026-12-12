// R1 route-core.js のテスト（監督が作成。期待値は docs/route-spec.md の例の表）
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../route-core.js');

const LAT = 35.67, LNG = 139.67;
const M_PER_DEG = 6371000 * Math.PI / 180;               // 約111194.9 m
const north = m => m / M_PER_DEG;                         // 北へ m メートル分の緯度
const east = m => m / (M_PER_DEG * Math.cos(LAT * Math.PI / 180)); // 東へ m メートル分の経度
const ROUTE = { coords: [[LAT, LNG], [LAT + 0.009, LNG]] };
const line = dx => [[LAT, LNG + east(dx)], [LAT + 0.009, LNG + east(dx)]];
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} と ${b} の差が ${tol} を超える`);

test('haversine：緯度0.009度は約1000.75m', () => {
  near(R.haversine([LAT, LNG], [LAT + 0.009, LNG]), 1000.75, 0.5, 'haversine');
  assert.equal(R.haversine([LAT, LNG], [LAT, LNG]), 0);
});

test('pathLength：区間の合計。点が1つ以下なら0', () => {
  near(R.pathLength([[LAT, LNG], [LAT + north(100), LNG], [LAT + north(100), LNG + east(50)]]), 150, 0.5, 'L字');
  assert.equal(R.pathLength([[LAT, LNG]]), 0);
  assert.equal(R.pathLength([]), 0);
});

test('samplePath：0, 50, 100 … の位置。長さを超えない', () => {
  const s = R.samplePath(ROUTE.coords, 50);
  assert.equal(s.length, 21);
  assert.deepEqual(s[0], [LAT, LNG]);
  near(R.haversine(s[0], s[20]), 1000, 0.5, '最後の点は1000m');
  near(R.haversine(s[3], s[4]), 50, 0.1, '間隔');
  const s2 = R.samplePath([[LAT, LNG], [LAT + north(60), LNG], [LAT + north(60), LNG + east(60)]], 50);
  assert.equal(s2.length, 3, '120mなら0・50・100の3点');
  near(R.haversine(s2[2], [LAT + north(60), LNG + east(40)]), 0, 0.5, '曲がり角をまたいだ補間');
  assert.equal(R.samplePath([[LAT, LNG]], 50).length, 1, '点1つなら始点だけ');
});

test('pointSegDist / distToPolyline', () => {
  const a = [LAT, LNG], b = [LAT + north(100), LNG];
  near(R.pointSegDist([LAT + north(50), LNG + east(30)], a, b), 30, 0.3, '線分の横');
  near(R.pointSegDist([LAT + north(130), LNG], a, b), 30, 0.3, '線分の先（端点まで）');
  near(R.distToPolyline([LAT + north(50), LNG + east(30)], [a, b]), 30, 0.3, '折れ線');
  near(R.distToPolyline([LAT, LNG + east(40)], [a]), 40, 0.3, '点1つの折れ線');
});

test('pointInPolygon', () => {
  const sq = [[LAT, LNG], [LAT, LNG + 0.001], [LAT + 0.001, LNG + 0.001], [LAT + 0.001, LNG]];
  assert.equal(R.pointInPolygon([LAT + 0.0005, LNG + 0.0005], sq), true);
  assert.equal(R.pointInPolygon([LAT + 0.0015, LNG + 0.0005], sq), false);
  assert.equal(R.pointInPolygon([LAT + 0.0005, LNG - 0.0001], sq), false);
});

test('wayClass', () => {
  for (const h of ['footway', 'path', 'cycleway', 'pedestrian', 'track', 'living_street']) assert.equal(R.wayClass({ highway: h }), 'path', h);
  for (const h of ['motorway', 'motorway_link', 'trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link']) assert.equal(R.wayClass({ highway: h }), 'bigroad', h);
  for (const h of ['residential', 'service', 'unclassified', 'tertiary', 'steps']) assert.equal(R.wayClass({ highway: h }), 'street', h);
  assert.equal(R.wayClass({}), 'street');
  assert.equal(R.wayClass(undefined), 'street');
});

const cases = [
  ['なし', {}, { pathRatio: 0, bigRatio: 0, greenRatio: 0, signals: 0, score: 40 }],
  ['同じ線に footway', { ways: [{ tags: { highway: 'footway' }, coords: line(0) }] }, { pathRatio: 1, score: 55 }],
  ['同じ線に primary', { ways: [{ tags: { highway: 'primary' }, coords: line(0) }] }, { bigRatio: 1, score: 10 }],
  ['0〜約513mを覆う公園', { parks: [[[35.6699, 139.669], [35.6699, 139.671], [35.67452, 139.671], [35.67452, 139.669]]] }, { greenRatio: 11 / 21, score: 58 }],
  ['東30mに川', { waters: [line(30)] }, { greenRatio: 1, score: 75 }],
  ['東80mに川', { waters: [line(80)] }, { greenRatio: 0, score: 40 }],
  ['信号3つ（東5m）と1つ（東40m）', { signals: [[LAT + north(100), LNG + east(5)], [LAT + north(400), LNG + east(5)], [LAT + north(900), LNG + east(5)], [LAT + north(500), LNG + east(40)]] }, { signals: 3, score: 28 }],
  ['東10mに footway・東3mに primary', { ways: [{ tags: { highway: 'footway' }, coords: line(10) }, { tags: { highway: 'primary' }, coords: line(3) }] }, { pathRatio: 0, bigRatio: 1, score: 10 }],
  ['東25mに footway', { ways: [{ tags: { highway: 'footway' }, coords: line(25) }] }, { pathRatio: 0, score: 40 }],
];
for (const [name, osm, want] of cases) {
  test(`scoreRoute：${name}`, () => {
    const r = R.scoreRoute(ROUTE, osm);
    near(r.lengthM, 1000.75, 0.5, 'lengthM');
    assert.equal(r.samples, 21);
    for (const [k, v] of Object.entries(want)) near(r[k], v, 1e-9, k);
  });
}

test('scoreRoute：信号の密度と0〜100の範囲', () => {
  const r = R.scoreRoute(ROUTE, { signals: [[LAT + north(100), LNG]] });
  near(r.signalsPerKm, 1 / 1.00075, 1e-3, 'signalsPerKm');
  const many = Array.from({ length: 40 }, (_, i) => [LAT + north(i * 25), LNG]);
  assert.equal(R.scoreRoute(ROUTE, { ways: [{ tags: { highway: 'primary' }, coords: line(0) }], signals: many }).score, 0, '下限0');
  const best = R.scoreRoute(ROUTE, { ways: [{ tags: { highway: 'footway' }, coords: line(0) }], waters: [line(10)] });
  assert.equal(best.score, 90);
  assert.equal(R.scoreRoute({ coords: [[LAT, LNG]] }, {}).signalsPerKm, 0, '長さ0なら0');
});

test('rankRoutes：点数の高い順 → 目標距離に近い順 → 元の順。元の配列は変えない', () => {
  const list = [
    { id: 'a', score: 50, lengthM: 5000 },
    { id: 'b', score: 70, lengthM: 3000 },
    { id: 'c', score: 50, lengthM: 4100 },
    { id: 'd', score: 50, lengthM: 3900 },
  ];
  const copy = JSON.parse(JSON.stringify(list));
  assert.deepEqual(R.rankRoutes(list, 4000).map(x => x.id), ['b', 'c', 'd', 'a']);
  assert.deepEqual(list, copy);
});

test('samplePath：step省略時は50m', () => {
  const s = R.samplePath(ROUTE.coords);
  assert.equal(s.length, 21);
  near(R.haversine(s[0], s[1]), 50, 0.1, '既定間隔');
});

test('scoreRoute：osmの各項目省略を空として扱う', () => {
  const r = R.scoreRoute(ROUTE, {});
  assert.equal(r.pathRatio, 0);
  assert.equal(r.bigRatio, 0);
  assert.equal(r.greenRatio, 0);
  assert.equal(r.signals, 0);
  const r2 = R.scoreRoute(ROUTE, { ways: [] });
  assert.equal(r2.score, 40);
});

test('scoreRoute：空coordsとosm省略', () => {
  const r = R.scoreRoute({ coords: [] }, {});
  assert.equal(r.lengthM, 0);
  assert.equal(r.samples, 0);
  assert.equal(r.pathRatio, 0);
  assert.equal(r.bigRatio, 0);
  assert.equal(r.greenRatio, 0);
  assert.equal(r.signals, 0);
  assert.equal(r.signalsPerKm, 0);
  assert.equal(r.score, 40);
  const r2 = R.scoreRoute(ROUTE);
  assert.equal(r2.score, 40);
});

test('pointInPolygon：ringが短いときはfalse', () => {
  assert.equal(R.pointInPolygon([35.67, 139.67], []), false);
  assert.equal(R.pointInPolygon([35.67, 139.67], [[35.67, 139.67], [35.68, 139.68]]), false);
});

test('distToPolyline：空・点1つ', () => {
  assert.equal(R.distToPolyline([35.67, 139.67], []), Infinity);
  near(R.distToPolyline([35.67, 139.67], [[35.67, 139.67]]), 0, 1e-9, '同一点');
});

test('scoreRoute：距離ちょうどの境界（20m/50m/15mは含む）', () => {
  const on20 = R.scoreRoute(ROUTE, { ways: [{ tags: { highway: 'footway' }, coords: line(20) }] });
  assert.equal(on20.pathRatio, 1);
  assert.equal(on20.score, 55);
  const on50 = R.scoreRoute(ROUTE, { signals: [[LAT + north(100), LNG + east(15)]] });
  assert.equal(on50.signals, 1);
  const water50 = R.scoreRoute(ROUTE, { waters: [line(50)] });
  assert.ok(water50.greenRatio > 0.9, '50mの川は緑に含む');
});

test('scoreRoute：同距離のwayは先に出た方を採用', () => {
  const r = R.scoreRoute(ROUTE, { ways: [
    { tags: { highway: 'primary' }, coords: line(10) },
    { tags: { highway: 'footway' }, coords: line(10) }
  ] });
  assert.equal(r.bigRatio, 1);
  assert.equal(r.pathRatio, 0);
});

test('scoreRoute：短いルート(1点/0.5m)でも比率と密度が正しい', () => {
  const park = [[LAT-0.001,LNG-0.001],[LAT-0.001,LNG+0.001],[LAT+0.001,LNG+0.001],[LAT+0.001,LNG-0.001]];
  const r1 = R.scoreRoute({ coords: [[LAT + 0.0001, LNG + 0.0001]] }, { parks: [park], ways: [{tags:{highway:'footway'}, coords:[[LAT,LNG],[LAT+0.001,LNG]]}] });
  assert.equal(r1.samples, 1);
  assert.equal(r1.greenRatio, 1);
  assert.equal(r1.pathRatio, 1);
  assert.equal(r1.bigRatio, 0);
  assert.equal(r1.signalsPerKm, 0);
  const r2 = R.scoreRoute({ coords: [[LAT, LNG], [LAT + north(0.5), LNG]] }, { signals: [[LAT, LNG]] });
  assert.equal(r2.samples, 1);
  assert.equal(r2.signals, 1);
  near(r2.signalsPerKm, 2000, 5, 'signalsPerKm 0.5m');
});

test('scoreRoute：1点ルートでbigroad/greenなし/信号密度0の分岐', () => {
  const r = R.scoreRoute({ coords: [[LAT, LNG]] }, { ways: [{tags:{highway:'primary'}, coords:[[LAT,LNG],[LAT+0.001,LNG]]}] });
  assert.equal(r.samples, 1);
  assert.equal(r.bigRatio, 1);
  assert.equal(r.pathRatio, 0);
  assert.equal(r.greenRatio, 0);
  assert.equal(r.signalsPerKm, 0);
});

test('scoreRoute：signalsPerKmはlengthM/1000で計算', () => {
  const r = R.scoreRoute(ROUTE, { signals: [[LAT + north(100), LNG]] });
  near(r.signalsPerKm, 1 / (R.pathLength(ROUTE.coords) / 1000), 1e-9, 'signalsPerKm exact');
});

test('samplePath：step省略時は50m', () => {
  const s = R.samplePath(ROUTE.coords);
  assert.equal(s.length, 21);
  near(R.haversine(s[0], s[1]), 50, 0.1, '既定間隔');
});

test('scoreRoute：osmの各項目省略を空として扱う', () => {
  const r = R.scoreRoute(ROUTE, {});
  assert.equal(r.pathRatio, 0);
  assert.equal(r.bigRatio, 0);
  assert.equal(r.greenRatio, 0);
  assert.equal(r.signals, 0);
  const r2 = R.scoreRoute(ROUTE, { ways: [] });
  assert.equal(r2.score, 40);
});

test('scoreRoute：空coordsとosm省略', () => {
  const r = R.scoreRoute({ coords: [] }, {});
  assert.equal(r.lengthM, 0);
  assert.equal(r.samples, 0);
  assert.equal(r.pathRatio, 0);
  assert.equal(r.bigRatio, 0);
  assert.equal(r.greenRatio, 0);
  assert.equal(r.signals, 0);
  assert.equal(r.signalsPerKm, 0);
  assert.equal(r.score, 40);
  const r2 = R.scoreRoute(ROUTE);
  assert.equal(r2.score, 40);
});

test('pointInPolygon：ringが短いときはfalse', () => {
  assert.equal(R.pointInPolygon([35.67, 139.67], []), false);
  assert.equal(R.pointInPolygon([35.67, 139.67], [[35.67, 139.67], [35.68, 139.68]]), false);
});

test('distToPolyline：空・点1つ', () => {
  assert.equal(R.distToPolyline([35.67, 139.67], []), Infinity);
  near(R.distToPolyline([35.67, 139.67], [[35.67, 139.67]]), 0, 1e-9, '同一点');
});

test('scoreRoute：距離ちょうどの境界（20m/50m/15mは含む）', () => {
  const on20 = R.scoreRoute(ROUTE, { ways: [{ tags: { highway: 'footway' }, coords: line(20) }] });
  assert.equal(on20.pathRatio, 1);
  assert.equal(on20.score, 55);
  const on50 = R.scoreRoute(ROUTE, { signals: [[LAT + north(100), LNG + east(15)]] });
  assert.equal(on50.signals, 1);
  const water50 = R.scoreRoute(ROUTE, { waters: [line(50)] });
  assert.ok(water50.greenRatio > 0.9, '50mの川は緑に含む');
});

test('scoreRoute：同距離のwayは先に出た方を採用', () => {
  const r = R.scoreRoute(ROUTE, { ways: [
    { tags: { highway: 'primary' }, coords: line(10) },
    { tags: { highway: 'footway' }, coords: line(10) }
  ] });
  assert.equal(r.bigRatio, 1);
  assert.equal(r.pathRatio, 0);
});

test('scoreRoute：短いルート(1点/0.5m)でも比率と密度が正しい', () => {
  const park = [[LAT-0.001,LNG-0.001],[LAT-0.001,LNG+0.001],[LAT+0.001,LNG+0.001],[LAT+0.001,LNG-0.001]];
  const r1 = R.scoreRoute({ coords: [[LAT + 0.0001, LNG + 0.0001]] }, { parks: [park], ways: [{tags:{highway:'footway'}, coords:[[LAT,LNG],[LAT+0.001,LNG]]}] });
  assert.equal(r1.samples, 1);
  assert.equal(r1.greenRatio, 1);
  assert.equal(r1.pathRatio, 1);
  assert.equal(r1.bigRatio, 0);
  assert.equal(r1.signalsPerKm, 0);
  const r2 = R.scoreRoute({ coords: [[LAT, LNG], [LAT + north(0.5), LNG]] }, { signals: [[LAT, LNG]] });
  assert.equal(r2.samples, 1);
  assert.equal(r2.signals, 1);
  near(r2.signalsPerKm, 2000, 5, 'signalsPerKm 0.5m');
});

test('scoreRoute：1点ルートでbigroad/greenなし/信号密度0の分岐', () => {
  const r = R.scoreRoute({ coords: [[LAT, LNG]] }, { ways: [{tags:{highway:'primary'}, coords:[[LAT,LNG],[LAT+0.001,LNG]]}] });
  assert.equal(r.samples, 1);
  assert.equal(r.bigRatio, 1);
  assert.equal(r.pathRatio, 0);
  assert.equal(r.greenRatio, 0);
  assert.equal(r.signalsPerKm, 0);
});

test('scoreRoute：signalsPerKmはlengthM/1000で計算', () => {
  const r = R.scoreRoute(ROUTE, { signals: [[LAT + north(100), LNG]] });
  near(r.signalsPerKm, 1 / (R.pathLength(ROUTE.coords) / 1000), 1e-9, 'signalsPerKm exact');
});
