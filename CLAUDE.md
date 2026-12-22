# AI 保守者向けガイド

## 作業前

`doc/` を読む。

- [doc/spec.md](doc/spec.md) … 機能仕様
- [doc/evaluation.md](doc/evaluation.md) … 評価の仕様
- [doc/architecture.md](doc/architecture.md) … 構成と engine の公開 API
- [doc/roadmap.md](doc/roadmap.md) … 構想(未実装。指示がなければ実装しない)

## ルール

- コードを変えたら、対応する doc を同じ変更で更新する
- `js/engine/` は DOM に触れない。依存は `js/ui/` から engine への一方向
- 依存パッケージとビルド工程を追加しない
- URL は相対パスのみ(GitHub Pages のサブパスで配信するため)
- push の前にテストを実行する。`npm test`、Node.js がない macOS では
  `/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc -m tests/run.js`
- `main` への push はそのまま公開される(`.github/workflows/deploy.yml`)
- 公開するのは `index.html` `favicon.svg` `css/` `js/` のみ。配信ファイルを増やすときは workflow も直す
- 他のダーツサイトのコード・文章・デザインをコピーしない
