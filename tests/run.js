import { run } from './harness.js';
// timing を冷えた状態で測るため最初に読み込む
import './timing.test.js';
import './board.test.js';
import './rules.test.js';
import './setup.test.js';
import './accuracy.test.js';
import './evaluate.test.js';
import './quiz.test.js';
import './match.test.js';
import './history.test.js';
import './attempt.test.js';

run();
