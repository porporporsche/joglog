// route-api.js — コース候補の取得（徒歩ルート：OSRM、地図データ：Overpass）
// ブラウザでは window.JogRouteApi、Node では require で同じオブジェクト。
// 採点は route-core.js（JogRoute）を使う。
(function (root) {
  var Core = (typeof module !== 'undefined' && module.exports) ? require('./route-core.js') : root.JogRoute;

  var OSRM_BASE = 'https://routing.openstreetmap.de/routed-foot/route/v1/driving/';
  var OVERPASS = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
    'https://overpass.private.coffee/api/interpreter'
  ];
  var DETOUR = 1.25;      // 道なりの距離 ÷ 直線距離 のおおよその比
  var LOOP_M = 200;       // スタートとゴールがこれより近ければ周回コース
  var KEEP_MIN = 0.6, KEEP_MAX = 1.5; // 目標距離に対して残す長さの幅

  function rad(d) { return d * Math.PI / 180; }
  function deg(r) { return r * 180 / Math.PI; }

  // p から方位 bearing（度、北=0・東=90）へ dist m 進んだ点
  function destPoint(p, bearing, dist) {
    var R = 6371000, d = dist / R, b = rad(bearing);
    var la1 = rad(p[0]), lo1 = rad(p[1]);
    var la2 = Math.asin(Math.sin(la1) * Math.cos(d) + Math.cos(la1) * Math.sin(d) * Math.cos(b));
    var lo2 = lo1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la1), Math.cos(d) - Math.sin(la1) * Math.sin(la2));
    return [deg(la2), deg(lo2)];
  }

  function bearingOf(a, b) {
    var la1 = rad(a[0]), la2 = rad(b[0]), dl = rad(b[1] - a[1]);
    var y = Math.sin(dl) * Math.cos(la2);
    var x = Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dl);
    return (deg(Math.atan2(y, x)) + 360) % 360;
  }

  // 経由点の組み合わせを作る。返す値：[{points:[...], alt:true/false, label}]
  function planVias(start, goal, targetM, vias) {
    if (vias && vias.length) return planWithVias(start, goal, targetM, vias);
    var d = Core.haversine(start, goal);
    var out = [];
    if (d < LOOP_M) {
      var T = targetM > 0 ? targetM : 5000;
      var r = T / 3 / DETOUR; // 正三角形の一辺
      var dirs = [0, 90, 180, 270];
      var names = ['北', '東', '南', '西'];
      for (var i = 0; i < dirs.length; i++) {
        var w1 = destPoint(start, dirs[i] - 30, r);
        var w2 = destPoint(start, dirs[i] + 30, r);
        out.push({ points: [start, w1, w2, goal], alt: false, label: names[i] + 'まわり' });
      }
      return out;
    }
    out.push({ points: [start, goal], alt: true, label: '最短' });
    var L = (targetM > 0 ? targetM : d * 1.3) / DETOUR;
    if (L > d * 1.15) {
      var h = Math.sqrt(Math.max(0, (L / 2) * (L / 2) - (d / 2) * (d / 2)));
      var mid = destPoint(start, bearingOf(start, goal), d / 2);
      var b = bearingOf(start, goal);
      out.push({ points: [start, destPoint(mid, b - 90, h), goal], alt: false, label: '左まわり' });
      out.push({ points: [start, destPoint(mid, b + 90, h), goal], alt: false, label: '右まわり' });
    }
    return out;
  }

  // 中継地点あり：S → 中継地点（置いた順）→ G。目標距離より短ければ、いちばん長い区間で左右に寄り道
  function planWithVias(start, goal, targetM, vias) {
    var pts = [start].concat(vias, [goal]);
    var out = [{ points: pts, alt: false, label: '中継地点どおり' }];
    var legs = [], Ls = 0, k = 0;
    for (var i = 0; i + 1 < pts.length; i++) {
      legs.push(Core.haversine(pts[i], pts[i + 1]));
      Ls += legs[i];
      if (legs[i] > legs[k]) k = i;
    }
    var L = targetM > 0 ? targetM / DETOUR : 0;
    var d = legs[k];
    if (L > Ls * 1.15 && d > 0) {
      var want = d + (L - Ls); // この区間を回り道でこの長さにする
      var h = Math.sqrt(Math.max(0, (want / 2) * (want / 2) - (d / 2) * (d / 2)));
      var b = bearingOf(pts[k], pts[k + 1]);
      var mid = destPoint(pts[k], b, d / 2);
      [[-90, '左'], [90, '右']].forEach(function (side) {
        var p2 = pts.slice(0, k + 1).concat([destPoint(mid, b + side[0], h)], pts.slice(k + 1));
        out.push({ points: p2, alt: false, label: '中継地点＋' + side[1] + 'に寄り道' });
      });
    }
    return out;
  }

  function r6(x) { return Math.round(x * 1e6) / 1e6; }

  function osrmUrl(points, alternatives) {
    var s = points.map(function (p) { return r6(p[1]) + ',' + r6(p[0]); }).join(';');
    return OSRM_BASE + s + '?overview=full&geometries=geojson&steps=false' + (alternatives ? '&alternatives=3' : '');
  }

  // OSRM の応答 → [{coords:[[lat,lng]], distance, duration}]
  function parseOsrm(json) {
    if (!json || json.code !== 'Ok' || !json.routes) return [];
    return json.routes.map(function (r) {
      return {
        coords: r.geometry.coordinates.map(function (c) { return [c[1], c[0]]; }),
        distance: r.distance,
        duration: r.duration
      };
    });
  }

  var HW = 'footway|path|cycleway|pedestrian|track|living_street|steps|residential|unclassified|tertiary|tertiary_link|motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link';

  function lineArg(coords) {
    var pts = Core.samplePath(coords, 100);
    var last = coords[coords.length - 1];
    if (pts.length && Core.haversine(pts[pts.length - 1], last) > 1) pts.push(last);
    return pts.map(function (p) { return (Math.round(p[0] * 1e5) / 1e5) + ',' + (Math.round(p[1] * 1e5) / 1e5); }).join(',');
  }

  // 候補コースの周りだけを取る Overpass の問い合わせ文
  function overpassQuery(routes) {
    var parts = [];
    routes.forEach(function (r) {
      var a = lineArg(r.coords);
      parts.push('way["highway"~"^(' + HW + ')$"](around:25,' + a + ');');
      parts.push('way["leisure"~"^(park|garden)$"](around:60,' + a + ');');
      parts.push('relation["leisure"~"^(park|garden)$"](around:60,' + a + ');');
      parts.push('way["natural"="water"](around:60,' + a + ');');
      parts.push('way["waterway"~"^(river|stream|canal|riverbank)$"](around:60,' + a + ');');
      parts.push('node["highway"="traffic_signals"](around:20,' + a + ');');
    });
    return '[out:json][timeout:60];(' + parts.join('') + ');out geom qt;';
  }

  function geomToCoords(g) {
    return (g || []).map(function (q) { return [q.lat, q.lon]; });
  }
  function isClosed(c) {
    return c.length >= 4 && c[0][0] === c[c.length - 1][0] && c[0][1] === c[c.length - 1][1];
  }

  // Overpass の応答 → route-core の osm 形式
  function parseOverpass(json) {
    var osm = { ways: [], parks: [], waters: [], signals: [] };
    var seen = {};
    ((json && json.elements) || []).forEach(function (e) {
      var key = e.type + e.id;
      if (seen[key]) return;
      seen[key] = 1;
      var t = e.tags || {};
      if (e.type === 'node') {
        if (t.highway === 'traffic_signals') osm.signals.push([e.lat, e.lon]);
        return;
      }
      if (e.type === 'way') {
        var c = geomToCoords(e.geometry);
        if (c.length < 2) return;
        // 車道沿いの歩道・横断歩道は、その横の車道で判定させるため除く
        var sidewalk = t.footway === 'sidewalk' || t.footway === 'crossing' || t.highway === 'crossing';
        if (t.highway && !sidewalk) osm.ways.push({ tags: { highway: t.highway }, coords: c });
        if (t.leisure === 'park' || t.leisure === 'garden') { if (isClosed(c)) osm.parks.push(c); }
        if (t.natural === 'water' || t.waterway) osm.waters.push(c);
        return;
      }
      if (e.type === 'relation' && (t.leisure === 'park' || t.leisure === 'garden')) {
        (e.members || []).forEach(function (m) {
          if (m.type === 'way' && m.role === 'outer') {
            var mc = geomToCoords(m.geometry);
            if (isClosed(mc)) osm.parks.push(mc);
          }
        });
      }
    });
    return osm;
  }

  // ほぼ同じコースを1本にまとめる（長さの差 3% 以内かつ、サンプル点の 80% 以上が 30 m 以内）
  function dedupe(routes) {
    var out = [];
    routes.forEach(function (r) {
      var dup = out.some(function (o) {
        if (Math.abs(o.distance - r.distance) > 0.03 * Math.max(o.distance, r.distance)) return false;
        var s = Core.samplePath(r.coords, 100), near = 0;
        s.forEach(function (p) { if (Core.distToPolyline(p, o.coords) <= 30) near++; });
        return s.length > 0 && near / s.length >= 0.8;
      });
      if (!dup) out.push(r);
    });
    return out;
  }

  function withTimeout(fetchFn, url, init, ms) {
    var ctl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, ms) : null;
    var opt = init || {};
    if (ctl) opt.signal = ctl.signal;
    return Promise.resolve(fetchFn(url, opt)).then(function (res) {
      if (timer) clearTimeout(timer);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }, function (err) { if (timer) clearTimeout(timer); throw err; });
  }

  function sleepMs(ms) { return new Promise(function (ok) { setTimeout(ok, ms); }); }

  // サーバーを順に試す（2周まで）。失敗したら少し待ってから次へ（混雑・回数制限への配慮）
  // 中身がエラー（remark）でも失敗とみなす
  function fetchOverpass(fetchFn, query, sleep) {
    var list = OVERPASS.concat(OVERPASS), i = 0;
    sleep = sleep || sleepMs;
    function next() {
      if (i >= list.length) return Promise.reject(new Error('地図データを取得できませんでした'));
      var url = list[i++];
      return withTimeout(fetchFn, url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'data=' + encodeURIComponent(query)
      }, 65000).then(function (j) {
        if (!j || !j.elements || (j.remark && /error|timed out/i.test(j.remark))) throw new Error('overpass');
        return j;
      }).catch(function () { return sleep(i <= OVERPASS.length ? 1500 : 4000).then(next); });
    }
    return next();
  }

  // 候補を1本ずつ地図データで採点し、並べ替えて返す。取り直し（点数がつかなかったとき）にも使う
  // routes：[{coords, label, duration}]
  function scoreRoutes(routes, T, opts) {
    opts = opts || {};
    var fetchFn = opts.fetch || (typeof fetch !== 'undefined' ? fetch.bind(root) : null);
    var progress = opts.onProgress || function () {};
    var elements = [], okFlags = [];
    var chain = Promise.resolve();
    routes.forEach(function (r, idx) {
      chain = chain.then(function () {
        progress('道の様子を調べています（' + (idx + 1) + '/' + routes.length + '）');
        return fetchOverpass(fetchFn, overpassQuery([r]), opts.sleep).then(function (j) {
          elements = elements.concat(j.elements); okFlags[idx] = true;
        }, function () { okFlags[idx] = false; });
      });
    });
    return chain.then(function () {
      var osm = parseOverpass({ elements: elements });
      var scored = routes.map(function (r, idx) {
        var sc = Core.scoreRoute({ coords: r.coords }, osm);
        sc.coords = r.coords;
        sc.label = r.label;
        sc.duration = r.duration;
        sc.osmOk = !!okFlags[idx];
        return sc;
      });
      return { routes: Core.rankRoutes(scored, T), osmOk: okFlags.some(Boolean), targetM: T };
    });
  }

  // スタート・ゴール・目標距離から、採点済みの候補を並べて返す
  // 返す値：{ routes:[{coords, lengthM, score, label, pathRatio, bigRatio, greenRatio, signals, ...}], osmOk, targetM }
  function findRoutes(start, goal, targetM, opts) {
    opts = opts || {};
    var fetchFn = opts.fetch || (typeof fetch !== 'undefined' ? fetch.bind(root) : null);
    var progress = opts.onProgress || function () {};
    var vias = opts.vias || [];
    var plans = planVias(start, goal, targetM, vias);
    var loop = plans.length && !plans[0].alt && Core.haversine(start, goal) < LOOP_M;
    var T = targetM > 0 ? targetM : (loop ? 5000 : 0);
    var found = [];
    var chain = Promise.resolve();
    plans.forEach(function (pl, idx) {
      chain = chain.then(function () {
        progress('ルートを探しています（' + (idx + 1) + '/' + plans.length + '）');
        return withTimeout(fetchFn, osrmUrl(pl.points, pl.alt), {}, 20000).then(function (j) {
          parseOsrm(j).forEach(function (r, k) {
            r.label = pl.alt ? (k === 0 ? '最短' : '別ルート' + k) : pl.label;
            found.push(r);
          });
        }, function () { /* この候補は飛ばす */ });
      });
    });
    return chain.then(function () {
      if (!found.length) throw new Error('ルートが見つかりませんでした');
      var routes = dedupe(found);
      if (!T) T = routes[0].distance;
      var kept = routes.filter(function (r) { return r.distance >= T * KEEP_MIN && r.distance <= T * KEEP_MAX; });
      if (kept.length && !vias.length) routes = kept; // 中継地点があれば、指定どおりのコースは長さで外さない
      return scoreRoutes(routes, T, opts);
    });
  }

  var api = {
    destPoint: destPoint,
    bearingOf: bearingOf,
    planVias: planVias,
    osrmUrl: osrmUrl,
    parseOsrm: parseOsrm,
    overpassQuery: overpassQuery,
    parseOverpass: parseOverpass,
    dedupe: dedupe,
    findRoutes: findRoutes,
    scoreRoutes: scoreRoutes,
    OVERPASS: OVERPASS
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.JogRouteApi = api;
})(this);
