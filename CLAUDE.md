# ジョグログ — 開発メモ（Claude 向け）

> 2026-12-13 から、ローカル生成AIの作業者は使わず、Claude が直接実装する方式に切り替えた（decisions.md 参照）。
> 以下の「体制」「使用量の方針」「確認の手順」は監督・作業者方式の記録として残す。「守ること」は引き続き有効。

## 体制
- 監督：Claude Code（仕様・テストの設計・タスク分割・差分の確認）
- 作業者：ローカル生成AI（Qwen3.6 / OpenCode＋Ollama など）。実装とテストの肉付け
- やりとりは GitHub 経由。作業者は `dev/<タスク番号>` ブランチに push、監督が確認して main にマージ（main = GitHub Pages で公開）

## 使用量の方針
- 監督が書くのは、仕様・テストの設計・差分の確認だけ。実装は書かない。
- 参照実装は原則書かない。A型は旧版との比較で、B型は例の表（docs/）とテスト（tests/）で正しさを担保する。
- 壊し試験は tools/mutate.js を使い、生き残りの一覧だけを見る。
- 差し戻し：1回目は具体的な指摘、2回目はタスク分割、3回目で初めて自分で書く。
- ファイルは全体を読まない。`git diff --stat`、`node tools/gate.js` の要約で判断する。index.html（約17万字）は特に全体を読まない。
- 待機中の確認を重ねない。
- タスクごとに型・差し戻し回数・特記事項を PROGRESS.md に書く。判断は decisions.md に理由と別案つきで残す。

## 確認の手順（作業者から「完了」の連絡を受けたら）
1. `git fetch && git checkout dev/<番号>`
2. `node tools/gate.js` の要約を見る（テスト数・lint・許可ファイル）
3. 重要タスクだけ `node tools/mutate.js` の生き残りを見る
4. `git diff --stat main` → 気になる箇所だけ差分を読む
5. 見た目・操作感は Playwright のスクリーンショットで確認し、人に確認を頼む項目は PROGRESS.md の「人の確認」に溜める
6. 合格なら main にマージし、index.html の APP_VERSION と sw.js の VERSION を同時に上げて push

## 守ること（アプリ全体）
- APP_VERSION（index.html）と VERSION（sw.js）は必ず同じ番号。新しいファイルを足したら sw.js の SHELL_FILES にも足す。
- 走行中は画面を再読み込みしない（記録が途中で消えないように）。
- 利用者の記録（localStorage）の形式は変えない。変えるときは読み込み側で旧形式も読めるようにする。
