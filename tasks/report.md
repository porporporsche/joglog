# 報告：T0（差し戻し1回目）

- gate の結果：
```
$ node tools/gate.js 2>&1; echo "EXIT:$?"
gate: テスト 通過 0 / 失敗 1（基準 0） … NG
EXIT:1
```

- 変更したファイル：
  - tools/gate.js
  - tasks/report.md

- 自分で足したテスト：
  - なし

- 質問：
  - なし（原因どおり `match()` の戻り値を `parseInt(m[1])` していたため NaN になっていた。`matchAll` で `(\d+)` を取り出して加算し、数字が取れない/NaN の場合は「テスト結果を集計できない」として終了コード1にするよう修正した）
