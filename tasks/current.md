# 今回のタスク：T0 → R1（順番に）

## 【差し戻し1回目】T0（これを最優先。R1 には進まない）

dev/T0 の 96f6843 を確認した。lint と変更ファイルは問題なし。ただし `tools/gate.js` が壊れていて合格にできない。

### 問題
`node tools/gate.js` が次のように出る。テストが失敗しているのに最後は「合格」になる。

    gate: テスト 通過 NaN / 失敗 NaN（基準 0） … NG
    ...
    gate: 合格

### 原因
tools/gate.js の35〜38行目。`match(/.../gm)` は「# pass 0」のような文字列の配列を返す。その `m[1]` は数字ではなく文字列の1文字目で、`parseInt` が NaN になる。NaN は `> 0` も `<= 0` も偽なので、失敗の判定をすべて素通りする。

### 直すこと
1. 集計を直す：`# pass (\d+)` と `# fail (\d+)` の数字を `matchAll` か `exec` で取り出して足す。`m[1]` で文字列の1文字目を読まない。
2. 数字が取れない／NaN になったときは、進まずに gate を不合格（終了コード 1）にする。
3. 失敗のあるテストで gate が止まることを確認する。今の `tests/` は route-core.js が未作成で1件失敗する。この状態で `node tools/gate.js` を実行し、「失敗 1」と表示されて終了コードが 1 になることを確かめる。
4. tasks/report.md に、手順3で実行した出力と終了コード（`echo $?`）をそのまま貼る。「確認済み」とだけ書かない。

変更してよいファイルは T0 と同じ。直したら dev/T0 に commit・push して終了する。

---

T0 を終えて `dev/T0` を push したら、続けて `dev/T0` から `dev/R1` を作って R1 に進んでよい。
それぞれ終わったら tasks/report.md を書いてコミットに含める（AGENTS.md の書き方）。

---

## T0 検査の道具（型 B）

### 変更してよいファイル
- tools/gate.js
- tools/lint.js
- tools/lint-rules.json
- tools/mutate.js
- tools/baseline.json
- tasks/report.md

### 作るもの（どれも Node.js 20 の標準機能だけ。npm パッケージは使わない）

**tools/lint.js**
- tools/lint-rules.json を読み、`{ "ファイル名": ["正規表現の文字列", ...] }` の各ファイルに禁止パターンが無いか調べる。存在しないファイルは飛ばす。
- 見つかったら `ファイル:行: パターン` を1行ずつ出し、終了コード 1。無ければ `lint: OK` で終了コード 0。
- lint-rules.json の初期内容：route-core.js に対して
  `\bdocument\b`, `\bwindow\b`, `\bfetch\s*\(`, `\bnavigator\b`, `\blocalStorage\b`, `Date\.now`, `Math\.random`, `^\s*(import|export)\b`, `console\.log`

**tools/gate.js**
- 次の3つを順に実行し、最後に要約を出す。1つでも失敗なら終了コード 1。
  1. テスト：`node --test tests/` を実行し、通過数・失敗数を数える。tools/baseline.json の `{"pass": N}` より通過数が少なければ失敗。
  2. lint：tools/lint.js を実行。
  3. 変更ファイル：`git diff --name-only origin/main...HEAD` と、まだコミットしていない変更（`git status --porcelain`）を合わせた一覧が、tasks/current.md の「変更してよいファイル」（今やっているタスクの節。`--task T0` のように指定。省略時は全節の和）に入っているか。外れたファイルを表示。
- 要約の形（この形を守る）：
  ```
  gate: テスト 通過 12 / 失敗 0（基準 0） … OK
  gate: lint … OK
  gate: 変更ファイル 5件 … OK
  gate: 合格
  ```
- `--update-baseline` を付けると、全テストが通ったときだけ baseline.json を今の通過数に更新する。
- tools/baseline.json の初期値は `{"pass": 0}`。

**tools/mutate.js**
- `node tools/mutate.js route-core.js tests/route-core.test.js` のように、対象ファイルとテストを指定。
- 対象ファイルのコメントと文字列リテラルを除いた部分で、次を1か所ずつ書き換えた版を作り、テストを実行する：
  `+`↔`-`、`*`↔`/`、`<`↔`<=`、`>`↔`>=`、`===`↔`!==`、`&&`↔`||`、数値リテラル n→n+1、`true`↔`false`
- テストが失敗すれば「倒した」、通れば「生き残り」。最後に `mutate: 倒した 40 / 生き残り 3` と、生き残りを `行: 元 → 書き換え後` で一覧表示。
- 途中で止まっても対象ファイルが必ず元に戻ること（try/finally。開始時に元の内容を保存）。
- 1つのテスト実行に10秒以上かかったら「時間切れ」として倒した扱い。

---

## R1 コースの採点 route-core.js（型 B）

### 変更してよいファイル
- route-core.js（新規）
- tests/route-core.test.js（**既存の期待値は変えない**。足すのはよい）
- tasks/report.md

### 仕様
docs/route-spec.md の「R1 route-core.js」節。テストは tests/route-core.test.js（監督が作成済み。今は route-core.js が無いので全部失敗する）。

### 完了条件
- `node tools/gate.js --task R1` が合格
- `node tools/mutate.js route-core.js tests/route-core.test.js` の生き残りを報告に貼る。生き残りが仕様の穴ならテストを足して倒す。等価な書き換え（結果が変わらないもの）は「等価」と書いて残してよい。
