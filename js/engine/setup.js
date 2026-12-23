/** このラウンドでは上がれない点数で、次に残す数字を作る 3 投の評価。式は doc/evaluation.md の 8 章。 */

// J = 残る数字の価値の平均 * 狙いどおりに残る数字の価値 ^ PLAN_WEIGHT
const PLAN_WEIGHT = 0.25;

/**
 * 3 投の的を固定し、外れても狙いを変えないと仮定して比べる。上がりもバーストも途中では起きないので、投げる順は結果に影響しない。
 * @param {string[]} options.targets 候補の的
 * @param {(seg:string) => Map<number, number>} options.spread 的を狙ったときの、減る点数ごとの確率
 * @param {(remaining:number) => number} options.future その残りから先の上がりやすさ
 * @param {(remaining:number) => number} options.nextFinish その残りから次のラウンドで上がれる確率
 * @param {(total:number) => number} options.after 合計 total 点を取った後の残り(バーストは開始時の点数)
 */
export function createSetupModel({ targets, spread, future, nextFinish, after }) {
  const spreads = new Map(targets.map((seg) => [seg, [...spread(seg)]]));
  const gain = (seg) => spreads.get(seg).reduce((sum, [points, p]) => sum + points * p, 0);

  // 3 投の合計ごとの確率で list を平均する
  function average(route, valueOf) {
    let totals = new Map([[0, 1]]);
    for (const seg of route) {
      const next = new Map();
      for (const [total, p] of totals) {
        for (const [points, q] of spreads.get(seg)) next.set(total + points, (next.get(total + points) ?? 0) + p * q);
      }
      totals = next;
    }
    let sum = 0;
    for (const [total, p] of totals) sum += p * valueOf(after(total));
    return sum;
  }

  const planValue = (planned) => future(planned) ** PLAN_WEIGHT;

  /** 良い順。order は同値のときの並び(取る点数の大きい的を先にする) */
  function rank(limit, pointsOf) {
    const order = targets.slice().sort((a, b) => pointsOf(b) - pointsOf(a));
    const lists = order.map((seg) => spreads.get(seg));
    const points = order.map(pointsOf);
    const values = Float64Array.from({ length: 181 }, (_, total) => future(after(total)));
    // 残り 1 投、残り 2 投の期待値を、それまでに取った点数ごとに持つ
    const one = lists.map((list) => Float64Array.from({ length: 121 }, (_, total) => (
      list.reduce((sum, [gained, p]) => sum + p * values[total + gained], 0))));
    const found = [];
    for (let j = 0; j < order.length; j++) {
      for (let k = j; k < order.length; k++) {
        const two = Float64Array.from({ length: 61 }, (_, total) => (
          lists[j].reduce((sum, [gained, p]) => sum + p * one[k][total + gained], 0)));
        for (let i = 0; i <= j; i++) {
          const total = points[i] + points[j] + points[k];
          const planned = after(total);
          if (planned > after(0) - total) continue; // 狙いどおりでバーストする
          let value = 0;
          for (const [gained, p] of lists[i]) value += p * two[gained];
          const score = value * planValue(planned);
          if (found.length === limit && score <= found[limit - 1].j) continue;
          let at = found.length;
          while (at > 0 && score > found[at - 1].j + 1e-15) at--;
          found.splice(at, 0, { j: score, route: [order[i], order[j], order[k]] });
          if (found.length > limit) found.pop();
        }
      }
    }
    return found;
  }

  /** ルート 1 つの内訳。planned は狙いどおりに残る点数、straight は全部入る確率 */
  function measure(route, planned, straight) {
    const value = average(route, future);
    return {
      j: value * planValue(planned),
      planValue: future(planned),
      planChance: nextFinish(planned),
      nextProb: average(route, nextFinish),
      averageGain: route.reduce((sum, seg) => sum + gain(seg), 0),
      // 1 投でも外れたときの、残る数字の価値の平均
      missValue: straight < 0.98 ? Math.max(0, value - straight * future(planned)) / (1 - straight) : null,
    };
  }

  return { rank, measure };
}
