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

// ---- 差し戻し1回目：mutate 生き残り対策（期待値は仕様と手計算から決定） ----

test('haversine：90度差は R·π/2（1-s の符号を固定）', () => {
  near(R.haversine([0, 0], [90, 0]), 6371000 * Math.PI / 2, 0.01, '90度');
});

test('samplePath：長さ0（同一2点）でも始点を必ず含む', () => {
  const s = R.samplePath([[LAT, LNG], [LAT, LNG]], 50);
  assert.equal(s.length, 1);
  assert.deepEqual(s[0], [LAT, LNG]);
});

test('samplePath：曲がり角をまたぐ区間内の点（第1区間の50m）', () => {
  const coords = [[LAT, LNG], [LAT + north(60), LNG], [LAT + north(60), LNG + east(60)]];
  const s = R.samplePath(coords, 50);
  assert.equal(s.length, 3);
  near(R.haversine(s[1], [LAT + north(50), LNG]), 0, 0.01, '第1区間の50m');
});

test('samplePath：南進・西進・斜め・逆順でも距離と位置が正しい', () => {
  const south = R.samplePath([[LAT, LNG], [LAT - north(100), LNG]], 50);
  near(R.haversine(south[1], [LAT - north(50), LNG]), 0, 0.1, '南進50m');
  near(R.haversine(south[2], [LAT - north(100), LNG]), 0, 0.1, '南進100m');

  const west = R.samplePath([[LAT, LNG], [LAT, LNG - east(100)]], 50);
  near(R.haversine(west[1], [LAT, LNG - east(50)]), 0, 0.1, '西進50m');

  const diag = R.samplePath([[LAT, LNG], [LAT + north(300), LNG], [LAT + north(300), LNG + east(400)]], 50);
  near(R.haversine(diag[6], [LAT + north(300), LNG]), 0, 0.1, '角は300m');
  near(R.haversine(diag[10], [LAT + north(300), LNG + east(200)]), 0, 0.1, '斜め後は500m');

  const back = R.samplePath([[LAT + 0.009, LNG], [LAT, LNG]], 50);
  near(R.haversine(back[1], [LAT + 0.009 - north(50), LNG]), 0, 0.1, '逆順50m');
});

test('pointSegDist：水平な線分への縦距離30m（x方向の符号）', () => {
  const a = [LAT, LNG], b = [LAT, LNG + east(100)];
  const p = [LAT + north(30), LNG + east(50)];
  near(R.pointSegDist(p, a, b), 30, 0.05, '水平線分の真上30m');
});

test('pointSegDist：係数 6371000·π/180 に一致（東へ100m）', () => {
  const a = [LAT - north(50), LNG], b = [LAT + north(50), LNG];
  const p = [LAT, LNG + east(100)];
  near(R.pointSegDist(p, a, b), 100, 0.01, '100m');
});

test('pointInPolygon：斜めの辺でも内外を正しく判定', () => {
  const diamond = [
    [LAT, LNG],
    [LAT + 0.001, LNG + 0.001],
    [LAT + 0.002, LNG],
    [LAT + 0.001, LNG - 0.001],
  ];
  assert.equal(R.pointInPolygon([LAT + 0.0009, LNG + 0.0005], diamond), true, '下側の内側');
  assert.equal(R.pointInPolygon([LAT + 0.0015, LNG], diamond), true, '上側の内側');
  assert.equal(R.pointInPolygon([LAT + 0.0009, LNG + 0.0015], diamond), false, '右の外側');
  assert.equal(R.pointInPolygon([LAT + 0.0009, LNG - 0.0015], diamond), false, '左の外側');
});

test('pointInPolygon：3頂点の三角形も判定できる', () => {
  const tri = [[LAT, LNG], [LAT + 0.002, LNG + 0.002], [LAT + 0.002, LNG - 0.002]];
  assert.equal(R.pointInPolygon([LAT + 0.001, LNG], tri), true, '内側');
  assert.equal(R.pointInPolygon([LAT - 0.001, LNG], tri), false, '下の外側');
});

test('scoreRoute：境界の内側(19.5m/49.5m/14.5m)は含む', () => {
  assert.equal(R.scoreRoute(ROUTE, { ways: [{ tags: { highway: 'footway' }, coords: line(19.5) }] }).pathRatio, 1, 'way 19.5m');
  assert.ok(R.scoreRoute(ROUTE, { waters: [line(49.5)] }).greenRatio > 0.9, 'water 49.5m');
  assert.equal(R.scoreRoute(ROUTE, { signals: [[LAT + north(100), LNG + east(14.5)]] }).signals, 1, 'signal 14.5m');
});

test('scoreRoute：境界の外側(20.5m/50.5m/15.5m)は含まない', () => {
  const way = R.scoreRoute(ROUTE, { ways: [{ tags: { highway: 'footway' }, coords: line(20.5) }] });
  assert.equal(way.pathRatio, 0, 'way 20.5m');
  assert.equal(way.score, 40);
  const water = R.scoreRoute(ROUTE, { waters: [line(50.5)] });
  assert.equal(water.greenRatio, 0, 'water 50.5m');
  assert.equal(water.score, 40);
  const sig = R.scoreRoute(ROUTE, { signals: [[LAT + north(100), LNG + east(15.5)]] });
  assert.equal(sig.signals, 0, 'signal 15.5m');
  assert.equal(sig.score, 40);
});

test('rankRoutes：scoreも目標差も同じなら元の順（安定）', () => {
  const list = [
    { id: 'x', score: 50, lengthM: 4000 },
    { id: 'y', score: 50, lengthM: 4000 },
  ];
  assert.deepEqual(R.rankRoutes(list, 4000).map(o => o.id), ['x', 'y']);
});

const fs = require('node:fs');
const vm = require('node:vm');
const nodePath = require('node:path');

test('ブラウザ読み込み：module が無いとき global に JogRoute が出る', () => {
  const code = fs.readFileSync(nodePath.join(__dirname, '..', 'route-core.js'), 'utf8');
  const sandbox = {};
  vm.runInNewContext(code, sandbox);
  assert.equal(typeof sandbox.JogRoute, 'object');
  assert.equal(typeof sandbox.JogRoute.haversine, 'function');
});

test('samplePath：step=0.5 でも 0.5m ごとの点を返す', () => {
  const s = R.samplePath([[LAT, LNG], [LAT + north(10), LNG]], 0.5);
  assert.equal(s[0][0], LAT);
  assert.equal(s[0][1], LNG);
  near(R.haversine(s[1], [LAT + north(0.5), LNG]), 0, 0.01, '0.5m地点');
  near(R.haversine(s[2], [LAT + north(1), LNG]), 0, 0.01, '1m地点');
});

test('samplePath：西進ルートの s[0] は始点（経度を混同しない）', () => {
  const s = R.samplePath([[LAT, LNG], [LAT, LNG - east(100)]], 50);
  assert.deepEqual(s[0], [LAT, LNG]);
});

test('samplePath：stepが長さを僅かに超えても終点より先へ出ない', () => {
  const start = [LAT, LNG];
  const end = [LAT + north(100), LNG];
  const s = R.samplePath([start, end], 100.0000000005);
  for (const pt of s) {
    assert.ok(R.haversine(start, pt) <= 100.01, `終点を超えた: ${R.haversine(start, pt)}m`);
  }
});

test('pointSegDist：0.5mの短い線分でも中点に垂線を下ろす', () => {
  const a = [LAT, LNG], b = [LAT, LNG + east(0.5)];
  const p = [LAT + north(0.3), LNG + east(0.25)];
  near(R.pointSegDist(p, a, b), 0.3, 0.01, '0.5m線分の中点');
});

test('pointSegDist：線分の手前（t<0）は端点Aまでの距離', () => {
  const a = [LAT, LNG], b = [LAT, LNG + east(100)];
  const p = [LAT + north(30), LNG - east(40)];
  near(R.pointSegDist(p, a, b), 50, 0.05, 'Aの西40m・北30m');
});

test('scoreRoute：緯度0の基準で20m/50m/15mちょうどは含む', () => {
  const route = { coords: [[0, 0], [north(1000), 0]] };
  const way20 = [[-north(20), -east(100)], [-north(20), east(100)]];
  const rWay = R.scoreRoute(route, { ways: [{ tags: { highway: 'footway' }, coords: way20 }] });
  assert.equal(rWay.pathRatio, 1 / 21, '20mちょうどのwayを数える');

  const water50 = [[-north(50), -east(100)], [-north(50), east(100)]];
  const rWater = R.scoreRoute(route, { waters: [water50] });
  assert.equal(rWater.greenRatio, 1 / 21, '50mちょうどの川を緑に数える');

  const rSig = R.scoreRoute(route, { signals: [[-north(15), 0]] });
  assert.equal(rSig.signals, 1, '15mちょうどの信号を数える');
});
