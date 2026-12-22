/** engine の公開 API。UI はこのファイルだけを import する。 */
export { BOARD_ORDER, DIM, aimPoint, segmentAt } from './board.js';
export { scoreOf, canFinishWith, applyDart, listTargets, validateRoute } from './rules.js';
export { FLIGHTS, buildHitTable } from './accuracy.js';
export { createEvaluator, grade, leaveLabel } from './evaluate.js';
export { buildComments } from './comments.js';
export { RANGES, createQuiz } from './quiz.js';
