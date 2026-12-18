// fun.js — 楽しく続けるための計算（バッジ・前回との比較・連続週・東海道の旅・走ったマス）
// ブラウザでは window.JogFun、Node では require で同じオブジェクト。画面には触らない。
(function (root) {
  var DAY = 864e5;

  function rad(d) { return d * Math.PI / 180; }
  function hav(a, b) {
    var dLat = rad(b[0] - a[0]), dLng = rad(b[1] - a[1]);
    var s = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(s)));
  }
  function bearing(a, b) {
    var y = Math.sin(rad(b[1] - a[1])) * Math.cos(rad(b[0]));
    var x = Math.cos(rad(a[0])) * Math.sin(rad(b[0])) - Math.sin(rad(a[0])) * Math.cos(rad(b[0])) * Math.cos(rad(b[1] - a[1]));
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }
  function dest(p, brg, dist) {
    var d = dist / 6371000, b = rad(brg), la = rad(p[0]), lo = rad(p[1]);
    var la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(b));
    var lo2 = lo + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2));
    return [la2 * 180 / Math.PI, lo2 * 180 / Math.PI];
  }

  // その日を含む週の月曜 0時（端末の時刻）
  function weekStart(ts) {
    var d = new Date(ts); d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return d.getTime();
  }
  function ymd(ts) { var d = new Date(ts); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function isRun(r) { return r && r.dist >= 500 && r.ms > 0; }
  function addWeeks(ts, n) { var d = new Date(ts); d.setDate(d.getDate() + 7 * n); return d.getTime(); }

  /* ---------- 案B：つづける ---------- */
  // 週ごとの集計（古い順に n 週）。restWeeks：休養の週として記録した週の月曜（yyyy-mm-dd）の一覧
  function weekly(history, now, n, restWeeks) {
    var rest = {}; (restWeeks || []).forEach(function (k) { rest[k] = 1; });
    var mon = weekStart(now), out = [];
    for (var i = n - 1; i >= 0; i--) {
      var a = addWeeks(mon, -i), b = addWeeks(a, 1), km = 0, min = 0, cnt = 0;
      history.forEach(function (r) { if (isRun(r) && r.start >= a && r.start < b) { km += r.dist / 1000; min += r.ms / 60000; cnt++; } });
      out.push({ mon: a, key: ymd(a), km: km, min: Math.round(min), runs: cnt, rest: !!rest[ymd(a)], ok120: min >= 120, current: i === 0 });
    }
    return out;
  }
  // 連続週：走った週か休養の週が続いた数。今週まだ走っていなければ、先週までで数える（途切れではない）
  function streak(history, now, restWeeks) {
    var ws = weekly(history, now, 104, restWeeks), n = 0, i = ws.length - 1;
    var cur = ws[i], curDone = cur.runs > 0 || cur.rest;
    if (!curDone) i--;
    for (; i >= 0; i--) { if (ws[i].runs > 0 || ws[i].rest) n++; else break; }
    return { weeks: n, thisWeekDone: curDone, thisWeekRest: cur.rest };
  }
  // 次の小さな目標
  function milestones(history, now, opts) {
    opts = opts || {};
    var runs = history.filter(isRun), out = [];
    var d = new Date(now), m0 = new Date(d.getFullYear(), d.getMonth(), 1).getTime(), m1 = new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
    var mkm = 0;
    runs.forEach(function (r) { if (r.start >= m0 && r.start < m1) mkm += r.dist / 1000; });
    // 月の目標：直近4週（今週を除く・大会の記録を除く）の週平均 × 4.3週 × 1.1 を10km単位に切り上げ
    var raceM0 = opts.raceKm ? opts.raceKm * 1000 * 0.95 : Infinity, mon = weekStart(now), a4 = addWeeks(mon, -4), k4 = 0;
    runs.forEach(function (r) { if (r.start >= a4 && r.start < mon && r.dist < raceM0) k4 += r.dist / 1000; });
    var goal = opts.monthGoal || Math.max(30, Math.ceil(k4 / 4 * 4.3 * 1.1 / 10) * 10);
    out.push({ id: 'month', label: '今月 ' + goal + 'km', now: mkm, goal: goal, done: mkm >= goal, unit: 'km' });
    // 大会を除いた最長距離の次の一歩（+2km）
    var raceM = opts.raceKm ? opts.raceKm * 1000 * 0.95 : Infinity;
    var longest = runs.filter(function (r) { return r.dist < raceM; }).reduce(function (m, r) { return Math.max(m, r.dist); }, 0) / 1000;
    var next = Math.max(5, Math.floor(longest) + 2);
    out.push({ id: 'long', label: 'ゆっくり ' + next + 'km', now: longest, goal: next, done: false, unit: 'km' });
    // 週120分を4週つづける
    var ws = weekly(history, now, 8), run4 = 0;
    for (var i = ws.length - 1; i >= 0; i--) { if (ws[i].ok120) run4++; else if (!ws[i].current) break; }
    out.push({ id: 'w120', label: '週120分を4週つづける', now: Math.min(4, run4), goal: 4, done: run4 >= 4, unit: '週' });
    return out;
  }

  /* ---------- 案A：走ったあと ---------- */
  var BANDS = [3, 5, 10, 15, 21.0975];
  function bandLabel(b) { return b === 21.0975 ? 'ハーフ' : b + 'km'; }
  // その記録で取れたバッジ。opts：{ elevUp, splits:[秒/km…], restWeeks }
  function badges(rec, history, opts) {
    opts = opts || {};
    var out = [], runs = history.filter(isRun), pace = rec.ms / rec.dist;
    // 距離の帯ごとの最速（その帯の記録が2回以上あるときだけ）
    for (var i = BANDS.length - 1; i >= 0; i--) {
      var b = BANDS[i] * 1000 * 0.98;
      if (rec.dist < b) continue;
      var same = runs.filter(function (r) { return r.dist >= b; });
      if (same.length >= 2 && same.every(function (r) { return r === rec || r.ms / r.dist > pace; })) {
        out.push({ id: 'best', kind: 'gold', title: bandLabel(BANDS[i]) + '以上で', sub: 'いちばん速い' });
      }
      break;
    }
    if (runs.length >= 2 && runs.every(function (r) { return r === rec || r.dist < rec.dist; })) out.push({ id: 'longest', kind: 'gold', title: 'いちばん長い', sub: (rec.dist / 1000).toFixed(1) + 'km' });
    if (opts.elevUp >= 30) out.push({ id: 'climb', kind: 'warm', title: '坂をのぼった', sub: '+' + Math.round(opts.elevUp) + 'm' });
    var sp = opts.splits || [];
    if (sp.length >= 5) {
      var mx = Math.max.apply(null, sp.slice(1)), mn = Math.min.apply(null, sp.slice(1));
      if (mx - mn <= 30) out.push({ id: 'even', kind: 'cool', title: 'ずっと', sub: '同じペース' });
    }
    // この記録で今週120分に届いた
    var a = weekStart(rec.start), b2 = addWeeks(a, 1), before = 0;
    runs.forEach(function (r) { if (r !== rec && r.start >= a && r.start < b2 && r.start < rec.start) before += r.ms / 60000; });
    if (before < 120 && before + rec.ms / 60000 >= 120) out.push({ id: 'w120', kind: 'cool', title: '今週の', sub: '運動目安クリア' });
    // 今週はじめての1回で連続がのびた
    var st = streak(history.filter(function (r) { return r.start <= rec.start; }), rec.start, opts.restWeeks);
    var firstOfWeek = !runs.some(function (r) { return r !== rec && r.start >= a && r.start < rec.start; });
    if (firstOfWeek && st.weeks >= 3) out.push({ id: 'streak', kind: 'cool', title: st.weeks + '週', sub: 'つづけて走った' });
    return out;
  }
  // 前回の記録との比較。fade：後半が前半より何秒/km遅いか（区間タイムがあるとき）
  function compare(rec, history, splits) {
    var prev = history.filter(function (r) { return isRun(r) && r.start < rec.start; }).sort(function (x, y) { return y.start - x.start; })[0];
    var fade = null;
    if (splits && splits.length >= 4) {
      var h = Math.floor(splits.length / 2), avg = function (a) { return a.reduce(function (s, x) { return s + x; }, 0) / a.length; };
      fade = Math.round(avg(splits.slice(h)) - avg(splits.slice(0, h)));
    }
    if (!prev) return { prev: null, fade: fade };
    return {
      prev: prev,
      paceDiff: Math.round((rec.ms / rec.dist - prev.ms / prev.dist)),   // 秒/km。マイナスが速い
      distDiff: rec.dist - prev.dist,
      fade: fade
    };
  }

  /* ---------- 案C：東海道五十三次（日本橋からのおおよその距離 km） ---------- */
  var TOKAIDO = [
    ['日本橋', 0, '江戸の出発点。ここから京都までの旅が始まります'], ['品川', 7.8, '最初の宿場。海沿いの宿でした'], ['川崎', 17.6, '六郷川を渡し舟で越えました'],
    ['神奈川', 22.5, '横浜の港が見える宿場'], ['保土ケ谷', 27.4, ''], ['戸塚', 36.2, '江戸を出た旅人が最初に泊まることが多い宿'],
    ['藤沢', 44.0, '江の島への分かれ道'], ['平塚', 57.7, ''], ['大磯', 60.6, ''], ['小田原', 76.3, '箱根越えの前の大きな城下町'],
    ['箱根', 92.9, '東海道いちばんの難所。関所がありました'], ['三島', 107.6, '箱根を下りたところの宿場'], ['沼津', 113.4, ''],
    ['原', 119.3, '富士山がよく見える宿場'], ['吉原', 130.8, '道が曲がり、富士山が左に見える「左富士」の名所'], ['蒲原', 141.9, ''],
    ['由比', 145.8, '薩埵峠から海と富士山を見わたせます'], ['興津', 154.9, ''], ['江尻', 158.9, ''], ['府中', 169.4, '今の静岡市。駿府城の城下町'],
    ['丸子', 175.0, 'とろろ汁が名物'], ['岡部', 182.8, ''], ['藤枝', 189.6, ''], ['島田', 198.3, '大井川の手前。川止めで足止めされる宿場'],
    ['金谷', 202.2, '大井川を越えた先の宿場'], ['日坂', 208.6, '小夜の中山の峠道'], ['掛川', 215.5, ''], ['袋井', 225.1, '東海道のちょうど真ん中あたり'],
    ['見附', 230.9, ''], ['浜松', 247.3, ''], ['舞坂', 258.2, '浜名湖を舟で渡りました'], ['新居', 263.8, '関所のあった宿場'],
    ['白須賀', 270.3, ''], ['二川', 276.0, ''], ['吉田', 282.1, '今の豊橋'], ['御油', 292.3, '松並木が残る宿場'], ['赤坂', 294.0, ''],
    ['藤川', 302.8, ''], ['岡崎', 309.4, '徳川家康が生まれた城下町'], ['池鯉鮒', 324.4, ''], ['鳴海', 335.4, '有松しぼりの里'],
    ['宮', 341.9, '熱田神宮の門前。ここから桑名へ海路「七里の渡し」'], ['桑名', 369.4, ''], ['四日市', 382.0, ''], ['石薬師', 392.6, ''],
    ['庄野', 395.3, ''], ['亀山', 403.1, ''], ['関', 409.0, '古い町並みが残る宿場'], ['坂下', 415.5, '鈴鹿峠のふもと'],
    ['土山', 425.3, ''], ['水口', 435.8, ''], ['石部', 449.5, ''], ['草津', 461.3, '中山道と合流する宿場'], ['大津', 475.7, '琵琶湖のほとり'],
    ['京都 三条大橋', 487.8, '旅のゴール。おつかれさまでした']
  ];
  var TOKAIDO_KM = TOKAIDO[TOKAIDO.length - 1][1];
  function journey(totalKm) {
    var lap = Math.floor(totalKm / TOKAIDO_KM), km = totalKm - lap * TOKAIDO_KM, i = 0;
    while (i + 1 < TOKAIDO.length && TOKAIDO[i + 1][1] <= km) i++;
    var cur = TOKAIDO[i], nxt = TOKAIDO[Math.min(i + 1, TOKAIDO.length - 1)];
    return {
      lap: lap + 1, km: km, total: totalKm, passed: i, // 日本橋を除いて通った宿場の数（京都は含まない）
      prev: { no: i, name: cur[0], km: cur[1], note: cur[2] },
      next: { no: i + 1, name: nxt[0], km: nxt[1], note: nxt[2] },
      remain: Math.max(0, nxt[1] - km), toKyoto: TOKAIDO_KM - km,
      frac: nxt[1] > cur[1] ? (km - cur[1]) / (nxt[1] - cur[1]) : 1
    };
  }

  /* ---------- 案D：街を冒険する（100m ごとのマス） ---------- */
  var CELL = 100;
  function cellOf(p, refLat) {
    var dLat = CELL / 111320, dLng = CELL / (111320 * Math.cos(rad(refLat)));
    return Math.floor(p[0] / dLat) + ':' + Math.floor(p[1] / dLng);
  }
  function cellCenter(key, refLat) {
    var dLat = CELL / 111320, dLng = CELL / (111320 * Math.cos(rad(refLat))), k = key.split(':');
    return [(+k[0] + 0.5) * dLat, (+k[1] + 0.5) * dLng];
  }
  // いちばん多いスタート地点（250m 以内をひとまとめ）
  function home(history) {
    var st = history.filter(function (r) { return r.pts && r.pts.length > 1; }).map(function (r) { return r.pts[0]; }), best = null, bn = 0;
    st.forEach(function (p) { var n = st.filter(function (q) { return hav(p, q) < 250; }).length; if (n > bn) { bn = n; best = p; } });
    return best ? [best[0], best[1]] : null;
  }
  // 走ったマス。道筋を 25m ごとにたどって、通ったマスと最初に通った時刻を集める
  function cells(history, refLat) {
    var map = {};
    history.forEach(function (r) {
      if (!r.pts || r.pts.length < 2) return;
      for (var i = 1; i < r.pts.length; i++) {
        var a = r.pts[i - 1], b = r.pts[i];
        if (a[3]) continue; // 一時停止の区切りはつながない
        var d = hav(a, b), n = Math.max(1, Math.ceil(d / 25));
        for (var k = 0; k <= n; k++) {
          var p = [a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n], key = cellOf(p, refLat);
          if (!(key in map) || map[key] > r.start) map[key] = r.start;
        }
      }
    });
    return map;
  }
  var DIRS = ['北', '北東', '東', '南東', '南', '南西', '西', '北西'];
  // ホームの周り（0.5〜2.5km）を8方向に分け、走ったマスの割合が少ない方向をすすめる
  function explore(history, now, h) {
    h = h || home(history);
    if (!h) return null;
    var ref = h[0], map = cells(history, ref), keys = Object.keys(map);
    var d = new Date(now), m0 = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
    var near = 0, newMonth = 0, sec = DIRS.map(function () { return { n: 0, area: 0 }; });
    keys.forEach(function (k) {
      var c = cellCenter(k, ref), dist = hav(h, c);
      if (map[k] >= m0) newMonth++;
      if (dist <= 3000) near++;
      if (dist >= 500 && dist <= 2500) sec[Math.round(bearing(h, c) / 45) % 8].n++;
    });
    // 円の中のマスの数（およそ）
    var total3 = Math.PI * 3000 * 3000 / (CELL * CELL), ring = Math.PI * (2500 * 2500 - 500 * 500) / (CELL * CELL) / 8;
    var dirs = sec.map(function (s, i) { return { dir: DIRS[i], deg: i * 45, ratio: s.n / ring, cells: s.n }; });
    var least = dirs.slice().sort(function (a, b) { return a.ratio - b.ratio || a.deg - b.deg; })[0];
    return {
      home: h, cells: keys.length, near: near, nearRatio: near / total3, newMonth: newMonth, map: map, dirs: dirs,
      suggest: { dir: least.dir, deg: least.deg, via: dest(h, least.deg, 1500) }
    };
  }

  var api = {
    weekStart: weekStart, weekly: weekly, streak: streak, milestones: milestones,
    badges: badges, compare: compare, BANDS: BANDS,
    TOKAIDO: TOKAIDO, TOKAIDO_KM: TOKAIDO_KM, journey: journey,
    CELL: CELL, cellOf: cellOf, cellCenter: cellCenter, home: home, cells: cells, explore: explore, DIRS: DIRS,
    hav: hav
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.JogFun = api;
})(this);
