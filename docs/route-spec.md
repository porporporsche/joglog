# コース提案：仕様

## 全体の流れ
1. 利用者がスタートとゴールを地図で指定（同じ地点でもよい）
2. route-api.js が歩行者ルートの候補（最大3本）と、その周辺の地図データ（道の種類・公園・川・信号）を取得（R2）
3. route-core.js が各候補を採点し、並べる（R1）
4. 画面に候補を表示し、選んだコースを走行中の地図に重ねる（R3・R4）

座標はすべて `[緯度, 経度]` の配列。距離はメートル。

---

## R1 route-core.js（計算だけ）

### 置き方
- リポジトリ直下に `route-core.js`。ブラウザでは `<script src="route-core.js">` で読み込み、`window.JogRoute` に関数がそろう。Node では `require('../route-core.js')` で同じオブジェクトが返る。
- 書き方：`(function(root){ ... const api={...}; if(typeof module!=='undefined'&&module.exports)module.exports=api; else root.JogRoute=api; })(this);`
- 画面・通信・時刻・乱数に触れない（document, window（最後の1か所を除く）, fetch, navigator, localStorage, Date.now, Math.random は使わない）。

### 関数
| 関数 | 返すもの |
|---|---|
| `haversine(a, b)` | 2点間の距離。地球の半径は 6371000 m |
| `pathLength(coords)` | 折れ線の長さ（各区間の haversine の合計）。点が1つ以下なら 0 |
| `samplePath(coords, step=50)` | 始点から step m ごとの点の配列。0, step, 2·step … の位置で、長さを超えない。区間の中は緯度・経度を直線で補間。始点は必ず含む |
| `pointSegDist(p, a, b)` | 点 p と線分 ab の最短距離。p を中心にした平面近似（x = Δ経度·cos(p の緯度)·111194.9…、y = Δ緯度·111194.9…、係数は 6371000·π/180）でよい |
| `distToPolyline(p, coords)` | 点と折れ線の最短距離（各線分の pointSegDist の最小）。点が1つなら haversine |
| `pointInPolygon(p, ring)` | ring（閉じていなくてよい多角形の頂点列）の内側なら true（交差数の偶奇で判定） |
| `wayClass(tags)` | 道の種類。下の表 |
| `scoreRoute(route, osm)` | 採点の結果。下の説明 |
| `rankRoutes(scored, targetM)` | 並べ替えた新しい配列（元の配列は変えない） |

### wayClass(tags)
`tags.highway` で決める。

| highway | 結果 |
|---|---|
| footway, path, cycleway, pedestrian, track, living_street | `'path'` |
| motorway, motorway_link, trunk, trunk_link, primary, primary_link, secondary, secondary_link | `'bigroad'` |
| それ以外・tags が無い・highway が無い | `'street'` |

### scoreRoute(route, osm)
入力
- `route = { coords: [[lat,lng], ...] }`
- `osm = { ways: [{tags, coords}], parks: [ring, ...], waters: [coords, ...], signals: [[lat,lng], ...] }`。どの項目も省略可（無ければ空として扱う）

手順
1. `lengthM = pathLength(coords)`、`samples = samplePath(coords, 50)`
2. 各サンプル点について
   - 道の種類：ways のうち `distToPolyline(点, way.coords) <= 20` のものの中で一番近い way の `wayClass`。同じ距離なら先に出てきた way。1本も無ければ `'street'`
   - 緑：parks のどれかの内側、または waters のどれかまでの距離が 50 以下なら緑
3. 信号：signals のうち `distToPolyline(信号, coords) <= 15` の個数
4. 比率は「その種類のサンプル数 ÷ サンプル数」。`signalsPerKm = signals ÷ (lengthM/1000)`（lengthM が 0 なら 0）
5. `score = 40 + 35·greenRatio + 15·pathRatio − 30·bigRatio − 4·signalsPerKm` を四捨五入し、0〜100 に収める

返す値：`{ lengthM, samples（サンプル数）, pathRatio, bigRatio, greenRatio, signals, signalsPerKm, score }`

### rankRoutes(scored, targetM)
- scored は `{score, lengthM, ...}` の配列
- score の高い順。score が同じなら `|lengthM − targetM|` の小さい順。それも同じなら元の順

### 例の表（tests/route-core.test.js と同じ）
基準のコース：`[35.67, 139.67]` から真北に緯度 +0.009（約 1000.75 m）。サンプルは 21 点。

| 地図データ | pathRatio | bigRatio | greenRatio | signals | score |
|---|---|---|---|---|---|
| なし | 0 | 0 | 0 | 0 | 40 |
| コースと同じ線に footway | 1 | 0 | 0 | 0 | 55 |
| コースと同じ線に primary | 0 | 1 | 0 | 0 | 10 |
| 0〜約513 m を覆う公園 | 0 | 0 | 11/21 | 0 | 58 |
| 東 30 m に平行な川 | 0 | 0 | 1 | 0 | 75 |
| 東 80 m に平行な川 | 0 | 0 | 0 | 0 | 40 |
| コースから東 5 m に信号3つ・40 m に1つ | 0 | 0 | 0 | 3 | 28 |
| 東 10 m に footway・東 3 m に primary | 0 | 1 | 0 | 0 | 10 |
| 東 25 m に footway（20 m より遠い） | 0 | 0 | 0 | 0 | 40 |
