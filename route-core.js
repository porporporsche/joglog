(function (root) {
  var R = 6371000;
  var M_PER_DEG = R * Math.PI / 180;

  function toRad(d) {
    return d * Math.PI / 180;
  }

  function haversine(a, b) {
    var lat1 = toRad(a[0]);
    var lat2 = toRad(b[0]);
    var dLat = toRad(b[0] - a[0]);
    var dLng = toRad(b[1] - a[1]);
    var s = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
  }

  function pathLength(coords) {
    if (!coords || coords.length < 2) return 0;
    var total = 0;
    for (var i = 0; i < coords.length - 1; i++) {
      total += haversine(coords[i], coords[i + 1]);
    }
    return total;
  }

  function samplePath(coords, step) {
    if (step === undefined) step = 50;
    if (!coords || coords.length === 0) return [];
    if (coords.length === 1) return [[coords[0][0], coords[0][1]]];
    var total = pathLength(coords);
    var result = [];
    var d = 0;
    while (d <= total + 1e-9) {
      result.push(pointAtDistance(coords, d));
      d += step;
      if (step <= 0) break;
    }
    return result;
  }

  function pointAtDistance(coords, dist) {
    if (dist <= 0) return [coords[0][0], coords[0][1]];
    var remaining = dist;
    for (var i = 0; i < coords.length - 1; i++) {
      var a = coords[i];
      var b = coords[i + 1];
      var seg = haversine(a, b);
      if (remaining <= seg || i === coords.length - 2) {
        if (seg === 0) return [b[0], b[1]];
        var t = remaining / seg;
        if (t > 1) t = 1;
        return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      }
      remaining -= seg;
    }
    var last = coords[coords.length - 1];
    return [last[0], last[1]];
  }

  function pointSegDist(p, a, b) {
    var pLat = p[0];
    var cosLat = Math.cos(toRad(pLat));
    function toXY(pt) {
      return {
        x: (pt[1] - p[1]) * cosLat * M_PER_DEG,
        y: (pt[0] - p[0]) * M_PER_DEG
      };
    }
    var A = toXY(a);
    var B = toXY(b);
    var P = { x: 0, y: 0 };
    var ABx = B.x - A.x;
    var ABy = B.y - A.y;
    var APx = P.x - A.x;
    var APy = P.y - A.y;
    var ab2 = ABx * ABx + ABy * ABy;
    var t = 0;
    if (ab2 > 0) {
      t = (APx * ABx + APy * ABy) / ab2;
      if (t < 0) t = 0;
      if (t > 1) t = 1;
    }
    var Cx = A.x + ABx * t;
    var Cy = A.y + ABy * t;
    var dx = P.x - Cx;
    var dy = P.y - Cy;
    return Math.sqrt(dx * dx + dy * dy);
  }

  function distToPolyline(p, coords) {
    if (!coords || coords.length === 0) return Infinity;
    if (coords.length === 1) return haversine(p, coords[0]);
    var min = Infinity;
    for (var i = 0; i < coords.length - 1; i++) {
      var d = pointSegDist(p, coords[i], coords[i + 1]);
      if (d < min) min = d;
    }
    return min;
  }

  function pointInPolygon(p, ring) {
    if (!ring || ring.length < 3) return false;
    var x = p[1];
    var y = p[0];
    var inside = false;
    for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      var xi = ring[i][1], yi = ring[i][0];
      var xj = ring[j][1], yj = ring[j][0];
      var intersect = ((yi > y) !== (yj > y)) &&
        (x < (xj - xi) * (y - yi) / ((yj - yi) || 1e-30) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function wayClass(tags) {
    var h = tags && tags.highway;
    var paths = ['footway', 'path', 'cycleway', 'pedestrian', 'track', 'living_street'];
    for (var i = 0; i < paths.length; i++) {
      if (h === paths[i]) return 'path';
    }
    var bigs = ['motorway', 'motorway_link', 'trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link'];
    for (var j = 0; j < bigs.length; j++) {
      if (h === bigs[j]) return 'bigroad';
    }
    return 'street';
  }

  function scoreRoute(route, osm) {
    var coords = (route && route.coords) || [];
    osm = osm || {};
    var ways = osm.ways || [];
    var parks = osm.parks || [];
    var waters = osm.waters || [];
    var signals = osm.signals || [];

    var lengthM = pathLength(coords);
    var samples = samplePath(coords, 50);
    var n = samples.length;

    var pathCount = 0;
    var bigCount = 0;
    var greenCount = 0;

    for (var i = 0; i < n; i++) {
      var p = samples[i];

      var bestDist = Infinity;
      var bestClass = 'street';
      var foundWay = false;
      for (var w = 0; w < ways.length; w++) {
        var way = ways[w];
        var d = distToPolyline(p, way.coords || []);
        if (d <= 20) {
          if (!foundWay || d < bestDist) {
            bestDist = d;
            bestClass = wayClass(way.tags);
            foundWay = true;
          }
        }
      }
      if (bestClass === 'path') pathCount++;
      if (bestClass === 'bigroad') bigCount++;

      var isGreen = false;
      for (var pk = 0; pk < parks.length; pk++) {
        if (pointInPolygon(p, parks[pk])) {
          isGreen = true;
          break;
        }
      }
      if (!isGreen) {
        for (var wa = 0; wa < waters.length; wa++) {
          if (distToPolyline(p, waters[wa]) <= 50) {
            isGreen = true;
            break;
          }
        }
      }
      if (isGreen) greenCount++;
    }

    var signalCount = 0;
    for (var s = 0; s < signals.length; s++) {
      if (distToPolyline(signals[s], coords) <= 15) {
        signalCount++;
      }
    }

    var pathRatio = n > 0 ? pathCount / n : 0;
    var bigRatio = n > 0 ? bigCount / n : 0;
    var greenRatio = n > 0 ? greenCount / n : 0;
    var signalsPerKm = lengthM > 0 ? signalCount / (lengthM / 1000) : 0;

    var score = 40 + 35 * greenRatio + 15 * pathRatio - 30 * bigRatio - 4 * signalsPerKm;
    score = Math.round(score);
    if (score < 0) score = 0;
    if (score > 100) score = 100;

    return {
      lengthM: lengthM,
      samples: n,
      pathRatio: pathRatio,
      bigRatio: bigRatio,
      greenRatio: greenRatio,
      signals: signalCount,
      signalsPerKm: signalsPerKm,
      score: score
    };
  }

  function rankRoutes(scored, targetM) {
    var arr = scored.slice();
    arr.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      var da = Math.abs(a.lengthM - targetM);
      var db = Math.abs(b.lengthM - targetM);
      if (da !== db) return da - db;
      return 0;
    });
    return arr;
  }

  var api = {
    haversine: haversine,
    pathLength: pathLength,
    samplePath: samplePath,
    pointSegDist: pointSegDist,
    distToPolyline: distToPolyline,
    pointInPolygon: pointInPolygon,
    wayClass: wayClass,
    scoreRoute: scoreRoute,
    rankRoutes: rankRoutes
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.JogRoute = api;
})(this);
