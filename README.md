# アレンジラボ

ダーツの 01 ゲームで、残り点数から上がりまでのルート(アレンジ)を練習する、スマホ向けの Web アプリ。
入力したルートを正解・不正解ではなく、盤の並びと狙いやすさを加味した 0〜100% で評価する。

URL: https://tkaneko129.github.io/darts-arrange-trainer/

## 主な機能

- オープンアウト / マスターアウト / ダブルアウト、ブル 50/50 ・ 25/50 の切り替え
- 出題範囲(上がれない 181〜360 から、次に残す数字を考える問題も選べる)、あなたのフライト(C / CC / B / BB / A / AA / SA)の設定
- 盤面タップまたはキーパッドでのルート入力
- 実践モード: 相手の残り点数を見ながら 1 投ずつ投げ(着弾はフライトに応じた抽選)、戦況分析・計画・狙い・着弾後の判断・残し方の 5 軸で評価
- ルートの評価 %、内訳、1 投ごとの解説、おすすめルートの表示
- 1 問ごとに続けるか戻るかを選べる出題
- 回答履歴と評価の保存(そのブラウザ内のみ)、低評価問題の復習

## 評価の % について

% は、着弾のばらつきを仮定した確率モデルによる推定値であり、実測データではない。
個人の癖や得意ナンバーは反映しない。仕組みと限界は [doc/evaluation.md](doc/evaluation.md) を参照。

## ローカルで動かす

リポジトリのルートで実行する。

```sh
python3 -m http.server 8765 --bind 127.0.0.1
```

ブラウザで http://127.0.0.1:8765/ を開く。
ES Modules を使っているため、`index.html` を直接開く(`file://`)と動かない。

## テスト

Node.js がある場合:

```sh
npm test
```

macOS で Node.js がない場合:

```sh
/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc -m tests/run.js
```

## 公開

`main` への push で GitHub Actions がテストを実行し、成功した場合に GitHub Pages へ公開する。

## ドキュメント

- [doc/spec.md](doc/spec.md) … 機能仕様
- [doc/evaluation.md](doc/evaluation.md) … ルート評価の仕様
- [doc/architecture.md](doc/architecture.md) … 設計
- [doc/roadmap.md](doc/roadmap.md) … 今後の構想(未実装)
