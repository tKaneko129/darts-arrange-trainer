// 残り点数を隠して入力したルートの失敗理由と 1 投ごとの結果。DOM には触れない。
import { applyDart, scoreOf, validateRoute } from '../engine/index.js';

/** 残り before で seg がバーストになる理由 */
export function bustText(before, seg, rules, { segName, outName }) {
  const rest = before - scoreOf(seg, rules);
  const name = segName(seg);
  if (rest < 0) return `${name}はバースト: 残り${before}を超えます。`;
  if (rest === 0) return `${name}はバースト: ${outName}ではこの的で上がれません。`;
  return `${name}はバースト: 残り${rest}になり上がれません。`;
}

/**
 * @param {{segName:(seg:string)=>string, outName:string}} labels 理由の文に使う表記
 * @returns {{ok:boolean, reason:string|null, rows:object[]}} rows の status は
 *   continue / finish / bust / extra (上がった後の投) / unthrown (バースト後で投げていない)。
 *   before と after は投げた投にだけ持つ
 */
export function analyzeAttempt(score, route, rules, darts, labels) {
  let remaining = score;
  let end = null; // 上がりかバーストでラウンドが終わった投
  const rows = route.map((seg, index) => {
    if (end) return { seg, status: end.status === 'bust' ? 'unthrown' : 'extra' };
    const before = remaining;
    const result = applyDart(before, seg, rules);
    remaining = result.remaining;
    if (result.status !== 'continue') end = { status: result.status, index, seg, before };
    return { seg, status: result.status, before, after: result.remaining };
  });

  const { ok } = validateRoute(score, route, rules, darts);
  let reason = null;
  if (!ok) {
    if (end?.status === 'bust') reason = `${end.index + 1}投目の${bustText(end.before, end.seg, rules, labels)}`;
    else if (end) reason = `${end.index + 1}投目で上がった後に、余分な投があります。`;
    else reason = `${route.length}投で残り${remaining}点。上がれていません。`;
  }
  return { ok, reason, rows };
}
