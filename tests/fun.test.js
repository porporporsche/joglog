// fun.js のテスト（作り物の記録だけを使う）。時刻は日本時間で数える
process.env.TZ = 'Asia/Tokyo';
const test = require('node:test');
const assert = require('node:assert');
const F = require('../fun.js');

const at = (m, d, h) => new Date(2026, m - 1, d, h || 7).getTime();
const run = (m, d, km, min, extra) => Object.assign({ start: at(m, d), dist: Math.round(km * 1000), ms: Math.round(min * 60000) }, extra || {});
const NOW = at(12, 18, 13); // 金曜

test('weekStart：月曜0時', () => {
  assert.strictEqual(F.weekStart(at(12, 18)), new Date(2026, 11, 14, 0).getTime());
  assert.strictEqual(F.weekStart(at(12, 14, 0)), new Date(2026, 11, 14, 0).getTime());
  assert.strictEqual(F.weekStart(at(12, 13, 23)), new Date(2026, 11, 7, 0).getTime());
});

test('weekly：週ごとの距離・時間・120分', () => {
  const h = [run(12, 15, 10, 58), run(12, 16, 8, 70), run(12, 12, 8, 47), run(12, 1, 0.3, 3)];
  const w = F.weekly(h, NOW, 3, ['2026-11-30']);
  assert.deepStrictEqual(w.map(x => x.key), ['2026-11-30', '2026-12-07', '2026-12-14']);
  assert.deepStrictEqual(w.map(x => x.runs), [0, 1, 2]);            // 500m 未満は数えない
  assert.deepStrictEqual(w.map(x => x.ok120), [false, false, true]);
  assert.deepStrictEqual(w.map(x => x.rest), [true, false, false]);
  assert.strictEqual(w[2].current, true);
  assert.ok(Math.abs(w[2].km - 18) < 1e-9);
});

test('streak：今週まだ走っていなくても途切れない。休養の週もつながる', () => {
  const h = [run(12, 12, 8, 47), run(12, 5, 3, 22), run(11, 23, 8, 48)];
  assert.deepStrictEqual(F.streak(h, NOW, []), { weeks: 3, thisWeekDone: false, thisWeekRest: false }); // 11/23・11/30・12/7 の週
  assert.strictEqual(F.streak(h, NOW, ['2026-11-30', '2026-12-14']).weeks, 4);
  assert.strictEqual(F.streak(h.concat([run(12, 15, 10, 58)]), NOW, []).weeks, 4);
  assert.strictEqual(F.streak([run(12, 12, 8, 47), run(11, 23, 8, 48)], NOW, []).weeks, 1); // 11/30 の週が空いて途切れる
  assert.strictEqual(F.streak([], NOW, []).weeks, 0);
});

test('milestones：月の目標は直近4週（大会を除く）から。最長の次は+2km', () => {
  const h = [run(11, 23, 8, 48), run(11, 29, 21.8, 146), run(12, 5, 3, 22), run(12, 12, 8, 47), run(12, 15, 10.2, 58), run(11, 18, 6, 42)];
  const m = F.milestones(h, NOW, { raceKm: 21.0975 });
  assert.deepStrictEqual(m.map(x => x.id), ['month', 'long', 'w120']);
  // 直近4週（11/16〜12/13、大会を除く）= 6+8+3+8 = 25km → 25/4*4.3*1.1 = 29.6 → 30km
  assert.strictEqual(m[0].goal, 30);
  assert.ok(Math.abs(m[0].now - 21.2) < 1e-9);
  assert.strictEqual(m[1].goal, 12);
  assert.strictEqual(m[2].now, 0);
  assert.strictEqual(F.milestones([], NOW, {}).find(x => x.id === 'month').goal, 30);
});

test('badges：帯ごとの最速・最長・坂・同じペース・120分・連続', () => {
  const old = [run(11, 3, 10.1, 67), run(11, 23, 8, 48), run(12, 5, 3, 22), run(12, 12, 8, 47)];
  const rec = run(12, 15, 10.2, 58);
  const h = old.concat([rec, run(11, 30, 2, 70)]);
  const b = F.badges(rec, h, { elevUp: 39, splits: [368, 339, 333, 334, 345, 338] });
  assert.deepStrictEqual(b.map(x => x.id), ['best', 'longest', 'climb', 'even', 'streak']);
  assert.strictEqual(b[0].title, '10km以上で');
  // 120分に届いた回と、連続（3週以上）の最初の回
  const wk = [run(11, 30, 4, 30), run(12, 7, 4, 30), run(12, 14, 4, 70)];
  const r2 = run(12, 16, 4, 60);
  const b2 = F.badges(r2, wk.concat([r2]), {});
  assert.ok(b2.some(x => x.id === 'w120'));
  assert.ok(!b2.some(x => x.id === 'streak'));                  // 今週2回目なので出さない
  const b3 = F.badges(wk[2], wk, {});
  assert.ok(b3.some(x => x.id === 'streak' && x.title === '3週'));
  // 帯の記録が1回だけなら最速は出さない。坂は30m未満なら出さない
  const only = run(12, 15, 5, 30);
  assert.deepStrictEqual(F.badges(only, [only], { elevUp: 29 }), []);
});

test('compare：前回との差と後半の落ち込み', () => {
  const prev = run(12, 12, 8, 47.4), rec = run(12, 15, 10.2, 57.6);
  const c = F.compare(rec, [rec, prev, run(12, 5, 3, 22)], [360, 340, 330, 330]);
  assert.strictEqual(c.prev, prev);
  assert.strictEqual(c.paceDiff, Math.round(57.6 * 60 / 10.2 - 47.4 * 60 / 8));
  assert.strictEqual(c.distDiff, 2200);
  assert.strictEqual(c.fade, -20);
  assert.deepStrictEqual(F.compare(rec, [rec], null), { prev: null, fade: null });
});

test('journey：東海道の今いる場所と次の宿場', () => {
  const j = F.journey(125);
  assert.strictEqual(j.prev.name, '原');
  assert.strictEqual(j.next.name, '吉原');
  assert.ok(Math.abs(j.remain - 5.8) < 1e-9);
  assert.strictEqual(j.passed, 13);
  assert.strictEqual(j.lap, 1);
  assert.strictEqual(F.journey(0).prev.name, '日本橋');
  const g = F.journey(F.TOKAIDO_KM + 10);
  assert.strictEqual(g.lap, 2);
  assert.strictEqual(g.prev.name, '品川');
  assert.strictEqual(F.TOKAIDO.length, 55);                      // 日本橋＋53宿＋京都
  for (let i = 1; i < F.TOKAIDO.length; i++) assert.ok(F.TOKAIDO[i][1] > F.TOKAIDO[i - 1][1]);
});

test('cells と explore：100mのマス、ホーム、すすめる方向', () => {
  const H = [35.67, 139.67];
  const east = [H, [35.67, 139.67 + 2000 / (111320 * Math.cos(35.67 * Math.PI / 180))]];
  const north = [H, [35.67 + 2000 / 111320, 139.67]];
  const r1 = { start: at(11, 1), dist: 2000, ms: 6e5, pts: east.map(p => p.concat([0])) };
  const r2 = { start: at(12, 2), dist: 2000, ms: 6e5, pts: north.map(p => p.concat([0])) };
  const r3 = { start: at(12, 3), dist: 2000, ms: 6e5, pts: east.map(p => p.concat([0])) };
  assert.deepStrictEqual(F.home([r1, r2, r3]), H);
  const m = F.cells([r1, r3], 35.67);
  assert.ok(Object.keys(m).length >= 20 && Object.keys(m).length <= 23);
  assert.ok(Object.values(m).every(t => t === r1.start));          // 最初に通った時刻
  const e = F.explore([r1, r2, r3], NOW);
  assert.strictEqual(e.cells, Object.keys(F.cells([r1, r2], 35.67)).length);
  assert.ok(e.newMonth >= 19 && e.newMonth <= 22);                // 12月に初めて通ったのは北の道だけ
  assert.ok(e.dirs.find(d => d.dir === '東').cells > 0 && e.dirs.find(d => d.dir === '北').cells > 0);
  assert.strictEqual(e.suggest.dir, '北東');                       // 走っていない方向のうち最初
  assert.ok(Math.abs(F.hav(H, e.suggest.via) - 1500) < 1);
  assert.strictEqual(F.explore([], NOW), null);
});
