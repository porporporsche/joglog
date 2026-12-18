// elev.js — 走った道筋の標高（国土地理院の標高タイル）と、消費カロリー・運動量の目安
// ブラウザでは window.JogElev、Node では require で同じオブジェクト。
(function (root) {
  var R = 6371000;
  var STEP = 50; // 標高を調べる間隔（m）
  // 5m メッシュ（航空レーザ、主に都市部）→ 10m メッシュ（全国）の順に試す
  var SOURCES = [
    { url: 'https://cyberjapandata.gsi.go.jp/xyz/dem5a_png/{z}/{x}/{y}.png', z: 15 },
    { url: 'https://cyberjapandata.gsi.go.jp/xyz/dem_png/{z}/{x}/{y}.png', z: 14 }
  ];

  function rad(d) { return d * Math.PI / 180; }
  function hav(a, b) {
    var dLat = rad(b[0] - a[0]), dLng = rad(b[1] - a[1]);
    var s = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
  }

  // 緯度経度 → タイル番号とタイル内の画素（256×256）
  function tilePixel(lat, lng, z) {
    var n = Math.pow(2, z);
    var fx = (lng + 180) / 360 * n;
    var s = Math.sin(rad(lat));
    var fy = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
    var x = Math.floor(fx), y = Math.floor(fy);
    return { x: x, y: y, px: Math.min(255, Math.floor((fx - x) * 256)), py: Math.min(255, Math.floor((fy - y) * 256)) };
  }

  // 画素の色 → 標高（m）。無効（海・データなし）は null
  function decode(r, g, b) {
    var x = r * 65536 + g * 256 + b;
    if (x === 8388608) return null; // (128,0,0)
    return (x < 8388608 ? x : x - 16777216) * 0.01;
  }

  // 道筋に沿って STEP m ごとの地点を取る（一時停止の区切りもそのままつなぐ）
  function samplePoints(pts, step) {
    step = step || STEP;
    var out = [], acc = 0, next = 0;
    if (!pts || !pts.length) return out;
    for (var i = 1; i < pts.length; i++) {
      var a = pts[i - 1], b = pts[i], d = hav(a, b);
      while (d > 0 && acc + d >= next) {
        var f = (next - acc) / d;
        out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
        next += step;
      }
      acc += d;
    }
    if (!out.length) out.push([pts[0][0], pts[0][1]]);
    else if (acc - (next - step) >= step / 2) {
      var e = pts[pts.length - 1]; out.push([e[0], e[1]]); // 最後に半分以上残っていれば終点も入れる
    }
    return out;
  }

  // 前後をならす（地形データの細かな段差をならす）
  function smooth(v, w) {
    w = w || 1;
    return v.map(function (_, i) {
      var s = 0, n = 0;
      for (var k = Math.max(0, i - w); k <= Math.min(v.length - 1, i + w); k++) { s += v[k]; n++; }
      return s / n;
    });
  }

  // 上り・下りの合計。1m 未満の上下は数えない（行きつ戻りつの細かな揺れを除く）
  function climb(v, th) {
    th = th == null ? 1 : th;
    var up = 0, down = 0, ref = v[0];
    for (var i = 1; i < v.length; i++) {
      var d = v[i] - ref;
      if (d >= th) { up += d; ref = v[i]; }
      else if (d <= -th) { down -= d; ref = v[i]; }
    }
    return { up: up, down: down };
  }

  // 無効な点（null）を前後の値で埋める。すべて無効なら null
  function fillGaps(v) {
    var idx = [];
    v.forEach(function (x, i) { if (x != null) idx.push(i); });
    if (!idx.length) return null;
    return v.map(function (x, i) {
      if (x != null) return x;
      var lo = null, hi = null;
      for (var k = 0; k < idx.length; k++) { if (idx[k] < i) lo = idx[k]; else { hi = idx[k]; break; } }
      if (lo == null) return v[hi];
      if (hi == null) return v[lo];
      return v[lo] + (v[hi] - v[lo]) * (i - lo) / (hi - lo);
    });
  }

  // 標高の道筋グラフ用データ。loadTile(url) は 256×256 の RGBA 配列（Uint8ClampedArray など）を返す Promise
  // 返す値：{ step, v:[m...], up, down, max, min, src } / 標高が1点も取れなければ null
  function profile(pts, loadTile, step) {
    step = step || STEP;
    var sp = samplePoints(pts, step);
    var cache = {};
    function pixelAt(src, p) {
      var t = tilePixel(p[0], p[1], src.z);
      var url = src.url.replace('{z}', src.z).replace('{x}', t.x).replace('{y}', t.y);
      if (!cache[url]) cache[url] = Promise.resolve().then(function () { return loadTile(url); }).catch(function () { return null; });
      return cache[url].then(function (data) {
        if (!data) return null;
        var o = (t.py * 256 + t.px) * 4;
        return decode(data[o], data[o + 1], data[o + 2]);
      });
    }
    var used = {};
    return Promise.all(sp.map(function (p) {
      return pixelAt(SOURCES[0], p).then(function (h) {
        if (h != null) { used.a = 1; return h; }
        return pixelAt(SOURCES[1], p).then(function (h2) { if (h2 != null) used.b = 1; return h2; });
      });
    })).then(function (raw) {
      var v = fillGaps(raw);
      if (!v) return null;
      var sm = smooth(v, 1).map(function (x) { return Math.round(x * 10) / 10; });
      var c = climb(sm, 1);
      return {
        step: step, v: sm,
        up: Math.round(c.up), down: Math.round(c.down),
        max: Math.max.apply(null, sm), min: Math.min.apply(null, sm),
        src: used.a && used.b ? 'dem5a+dem10b' : used.a ? 'dem5a' : 'dem10b'
      };
    });
  }

  /* ---------- 消費カロリーと運動量の目安 ---------- */
  // ランニングの消費カロリー ≒ 体重(kg) × 距離(km)。ペースによる差は小さい
  function kcal(weightKg, distM) {
    if (!(weightKg > 0) || !(distM > 0)) return null;
    return Math.round(weightKg * distM / 1000);
  }
  // 善玉（HDL）コレステロールを増やすのに必要な最小の運動量（Kodama ら 2007、25の試験のまとめ）
  var HDL_MIN = 120, HDL_KCAL = 900;
  // 1週間の運動量の目安。runs：[{ms, dist}]
  function weekGoal(runs, weightKg) {
    var min = 0, dist = 0, longest = 0;
    runs.forEach(function (r) { var m = r.ms / 60000; min += m; dist += r.dist; if (m > longest) longest = m; });
    var k = kcal(weightKg, dist);
    return {
      minutes: Math.round(min), kcal: k, longest: Math.round(longest), runs: runs.length,
      minOk: min >= HDL_MIN, kcalOk: k != null && k >= HDL_KCAL,
      minLeft: Math.max(0, Math.ceil(HDL_MIN - min)),
      kcalLeft: k == null ? null : Math.max(0, HDL_KCAL - k)
    };
  }

  var api = {
    STEP: STEP, SOURCES: SOURCES, HDL_MIN: HDL_MIN, HDL_KCAL: HDL_KCAL,
    tilePixel: tilePixel, decode: decode, samplePoints: samplePoints, smooth: smooth,
    climb: climb, fillGaps: fillGaps, profile: profile, kcal: kcal, weekGoal: weekGoal
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.JogElev = api;
})(this);
