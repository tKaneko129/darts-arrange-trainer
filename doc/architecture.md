# 設計

## 構成方針

- 素の HTML / CSS / JavaScript (ES Modules)。フレームワーク・ビルド・実行時依存なし
- GitHub Pages で静的配信。サブパス配信のため、URL はすべて相対パス
- DB・サーバー・外部通信なし。外部フォントや CDN も使わない
- `js/engine/` は DOM に触れない純粋な計算。`js/ui/` だけが DOM を扱う。依存は ui → engine の一方向

```
index.html
css/style.css
js/engine/  board.js rules.js accuracy.js evaluate.js setup.js comments.js quiz.js match.js index.js
js/ui/      main.js state.js history.js attempt.js board-view.js keypad-view.js screens.js match-view.js radar-view.js
tests/      run.js  *.test.js
doc/
```

`js/ui/` の分割は目安。engine の公開 API は次のとおりで、UI は `js/engine/index.js` だけを import する。

## 型

- **セグメント**: 文字列。`S1`〜`S20`, `D1`〜`D20`, `T1`〜`T20`, `SB`, `DB`, `MISS`
- **Route**: 狙うセグメントの配列。`MISS` は含まない
- **Rules**: `{ out: 'open'|'master'|'double', bull: 'fat'|'separate' }`

## engine 公開 API

```js
// board.js
BOARD_ORDER            // 20 から時計回りの数字 20 個
DIM                    // { db, sb, tripleIn, tripleOut, doubleIn, doubleOut } mm
aimPoint(seg, rules)   // { x, y } mm。原点=中心、x 右、y 下(SVG と同じ)
segmentAt(x, y)        // 座標 → セグメント

// rules.js
scoreOf(seg, rules)                 // 点数
canFinishWith(seg, rules)           // その的で上がれるルールか
applyDart(remaining, seg, rules)    // { status:'finish'|'continue'|'bust', remaining }  bust の remaining は投げる前の値
isSetupScore(score, darts = 3)      // このラウンドでは上がれず、次に残す数字を作る点数(181〜360)か
listTargets(rules)                  // 狙える全セグメント(62 個)
validateRoute(score, route, rules, darts = 3)
  // { ok, reason: null|'bust'|'incomplete'|'too_many', remainings:number[] }
  // isSetupScore の点数では、本数を使い切っていれば上がりでなくても ok

// accuracy.js
FLIGHTS                // { C, CC, B, BB, A, AA, SA } 弱い順。各値は
                       // { label, rating:[min,max], statsFrom, bullRate(0〜1), tripleRate(0〜1),
                       //   sigma(ブル狙い), ringSigma(S・T・D 狙い) } mm
sigmaOf(flight, seg)   // その的を狙うときのばらつき mm
aimRates(flight)       // { bull, triple, double } その的を狙って入る確率。bull は SB も含む
buildHitTable(rules, { sigma, ringSigma = sigma })     // { rows: { [target]: { [seg]: probability } } }

// evaluate.js
createEvaluator(rules, hitTable)    // 内部でメモ化したオブジェクトを返す
  .canFinish(score, darts = 3)      // 理論上上がれるか
  .bestRoutes(score, { darts = 3, limit = 3 })  // [{ route, percent, finishProb, planned }] 良い順
  .evaluate(score, route, { darts = 3 })        // Evaluation
  .finishChance(score, darts = 3)   // 最善を選び続けて、そのラウンドに上がれる確率。180 超は 0
  .hitProb(aim, accept)             // 着弾が accept(seg) を満たす確率
  .choices(darts, remaining, { start, opponentChance })
    // その 1 投の的の比較。価値の高い順。start はラウンド開始時の点数
    // [{ seg, value, finishProb,
    //    finish, leave,            以後 value の最善に従うときの、このラウンドで上がる確率と、上がれなければ次に上がる確率
    //    next,                     このラウンドで上がれず、次のラウンドで上がる確率
    //    hit, hitValue, missValue  的に入る確率と、入った後・外れた後の価値 }]
    // start が 180 超のとき leave は、残る数字のその先まで見た価値(evaluation.md の 8 章)
    // leave は finish、missValue は hit がほぼ 1 のとき null
grade(percent)         // { rank:'S'|'A'|'B'|'C'|'D', label }
routeAxes(evaluation, best)  // 練習の 5 軸 [{ id, label, score }] 0〜1。best は 1 番のルートの Evaluation
leaveLabel(score)      // '良い'|'普通'|'悪い'

// comments.js
buildComments(evaluation)           // { summary: string[], hardest: number|null, throws: (string|null)[] }
                                    // 総評、一番難しい投の番号、投ごとの判断の文
buildBestReasons(best, rival, { rivalIsUser, storedPercent })
  // 1 番のルートが 100% の理由 string[](1〜4 件)。best と rival は Evaluation。rival は null 可。
  // storedPercent を渡すと、保存時の % と違うときに「今の計算では」と断る
weakThrows(evaluation)   // もっと良い的があった投 [{ index, step, loss }] 差の大きい順
pct(p) leavePoints(v)    // 確率と残り数字の表示形式。UI と解説で共通

// quiz.js
RANGES                 // [{ id, label, min, max }]
createQuiz({ evaluator, range, count, darts = 3, rng = Math.random, avoid })
  // 上がれる点数と 181 以上が混ざる範囲では、181 以上を約 2 割に抑える
  // count 省略時は範囲の点数を一巡分。avoid は 1 問目に置かない点数(前の一巡の最後)
  // [{ score, darts }]  範囲の点数が足りる限り重複なし。足りなければ一巡後に繰り返す
```

```js
// match.js 実践モード。evaluator は createEvaluator の戻り値
throwDart(hitTable, aim, rng = Math.random)   // 着弾セグメント(MISS もある)
createOpponent(evaluator, rng = Math.random)  // 相手の残り点数
describeOpponent(evaluator, score)            // { score, chance, label }
judgeTurn(evaluator, rules, { score, opponent, throws })   // MatchEvaluation。throws は [{ aim, hit }]
buildMatchComments(evaluation)                // { summary: string, throws: string[] } 総評と、投ごとの文

// MatchEvaluation
{
  ok, reason,              // ok=false(途中・終わった後の投・不明な的)のときは以下なし
  score, darts, percent, grade,
  finished, bust, remaining,        // ラウンド後の残り。バーストは開始時の点数、上がりは 0
  finishChance,                     // 1 投目の前に、最善を選び続けて上がれる確率
  leaveChance,                      // 残った点数で次に上がる確率。上がりは null
  opponent: { score, chance, label },
  axes: [{ id, label, score }],           // 5 軸 0〜1。採点しない軸は null。画面の並び順
  steps: [{ aspects,                // { situation, aim, leave } この投の 3 軸
            aim, hit, before, after, status, onTarget, hitProb, choice,
            finishProb,             // その的を狙い、以後最善で、このラウンドに上がれる確率
            nextChance,             // このラウンドで上がれず次のラウンドで上がる見込み。最後の 1 投か、もう上がれないときだけ。他は null
            bustAim,                // わざとバーストして開始時の点数に戻す狙いか
            situation,              // 求められる判断 { side:'setup'|'attack'|'leave', attack, leave }。大差ない投は null
            best: [{ seg, choice, finishProb, nextChance, bust }] }],   // 良い的の上位 3 つ。bust はわざとバーストする狙い(1 つにまとめる)
  bullAsOne
}
```

```js
// Evaluation
{
  ok, reason,              // ok=false のときは以下なし
  score, route, darts, percent, grade,
  finishProb, straightProb, followRate,
  leaveScore,              // 0〜1 残り数字の良さ
  aimScore,                // 0〜1 5 軸の「狙い」の元になる点
  steps: [{ seg, before, after, hitProb,
            choice, finish, next,   // 判断の点 0〜1、このラウンドで上がる確率、上がれずに次のラウンドで上がる確率
            better,                 // もっと良い的 { seg, choice, finish, next }。なければ null
            branches: [{ seg, prob, status, remaining, next, canFinish, leaveScore }],
              // 狙った的と、同じ数字のシングル・トリプルに入った後。next は最善の次の的(もう投げられなければ null)。
              // leaveScore はその投でラウンドが終わるときだけ数値
            misses: [{ seg, prob, status, remaining, canFinish,
                        leaveScore }] }],   // その外れでラウンドが終わるときだけ数値、他は null
    // 中心狙いの S1〜S20 は 1 件にまとめる:
    // { group:'singles', prob(1 つあたり), totalProb, minRemaining, maxRemaining, finishable(個数),
    //   leaveCounts: { good, normal, bad } | null }
  best: { route, percent, finishProb, planned },   // planned は上がれない点数のときだけ数値
  bullAsOne                // true なら SB/DB を「BULL」と表記する
}
```

上がれない点数(`isSetupScore`)の Evaluation は `setup: true` を持ち、`finishProb` `followRate` `leaveScore` `aimScore` の代わりに次を持つ。`steps` に `choice` から `branches` までの項目はない。

```js
{
  planned,                 // 狙いどおりに残る点数
  planValue, planChance,   // その点数から先の上がりやすさと、次のラウンドで上がる確率
  nextProb,                // 外れも含めて、次のラウンドで上がる確率
  averageGain,             // 外れも含めて、平均で減る点数
  missValue                // 1 投でも外れたときに残る数字の価値の平均。ほぼ必ず入るなら null
}
```

`fat` のとき SB と DB は同点。UI では `fat` かつダブルアウト以外なら「BULL」1 つにまとめて `DB` として扱う。
`bestRoutes` は `fat` なら常に SB を候補に含めず(狙いも結果も DB と重複するため)、`evaluate` は SB と DB の着弾をどちらも命中とみなす。
ダブルアウトでも、上がりではない投での SB/DB の着弾は同点なので命中とみなす。

`darts` を全 API が受け取るのは、残り本数が変わる出題([roadmap.md](roadmap.md))に備えるため。

## 失敗の分析 (`js/ui/attempt.js`)

上がりになっていないルート(残り点数の表示が OFF のときだけ評価できる)の理由と、1 投ごとの残りを作る。DOM には触れない。
engine の `evaluate` は上がりになるルートだけを受け取るので、`validateRoute` で失敗と分かったルートは渡さない。
履歴に失敗の印は持たず、開くときに `validateRoute` で判定する。

## 履歴モジュール (`js/ui/history.js`)

DOM に触れず、`storage` を引数で受け取る(省略時は `localStorage`)。そのためテストから直接使える。

```js
loadHistory(storage)             // Record[] 古い順。検証済み。失敗時は []
appendHistory(record, storage)   // 保存できたら true
clearHistory(storage)            // 消せたら true
summarize(records)               // { total, scored, average, recentAverage }  平均は対象がなければ null。モードで絞ってから渡す
replayTurn(score, throws, rules) // 実践の 1 ラウンドの結果 { status, remaining }。完結したラウンドでなければ null
reviewQueue(records)             // 復習対象の Record[] 新しい順
```

Record の形は [spec.md](spec.md) の「履歴」。形を変えるときはキーの版を上げ、移行を書く。

## テスト

`tests/run.js` は Node.js と macOS 標準の `jsc` の両方で動く ES Module。テスト用ライブラリは使わない。
CI は Node.js でテストし、成功したときだけ Pages へ公開する。
