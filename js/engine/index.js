/** engine の公開 API。UI はこのファイルだけを import する。 */
export { BOARD_ORDER, DIM, aimPoint, segmentAt } from './board.js';
export { scoreOf, canFinishWith, applyDart, isSetupScore, listTargets, validateRoute } from './rules.js';
export { FLIGHTS, aimRates, buildHitTable, sigmaOf } from './accuracy.js';
export { createEvaluator, grade, leaveLabel, routeAxes } from './evaluate.js';
export { buildComments, buildBestReasons, explainBest, pct, leavePoints } from './comments.js';
export { RANGES, createQuiz } from './quiz.js';
export { buildMatchComments, createOpponent, describeOpponent, judgeTurn, throwDart } from './match.js';
