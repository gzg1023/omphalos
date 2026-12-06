import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseEvaluation } from './evaluation.js';

const dimensions = Object.fromEntries(['trust', 'reliability', 'adaptability', 'convention', 'effectiveness'].map((key) => [key, { score: 4.8, explanation: '依据' }]));
const output = (risk: boolean, score = 4.8) => JSON.stringify({ dimensions: Object.fromEntries(Object.entries(dimensions).map(([key, value]) => [key, { ...value, score }])), risk, riskDetails: risk ? 'scripts/run.sh 包含不安全命令' : '', summary: '静态分析' });
test('a concrete security risk overrides an otherwise high score', () => {
  const result = parseEvaluation(output(true), '1.0.0', 'hash', ['binary']);
  assert.equal(result.grade, 'D');
  assert.equal(result.score, 4.8);
  assert.deepEqual(result.omittedFiles, ['binary']);
});
test('grades use the unrounded mean and reject malformed results', () => {
  assert.equal(parseEvaluation(output(false, 4.49), '1', 'hash', []).grade, 'B');
  assert.equal(parseEvaluation(output(false, 3.5), '1', 'hash', []).grade, 'B');
  assert.equal(parseEvaluation(output(false, 2.5), '1', 'hash', []).grade, 'C');
  assert.equal(parseEvaluation(output(false, 2.4), '1', 'hash', []).grade, 'D');
  assert.throws(() => parseEvaluation(output(false, 9), '1', 'hash', []));
  assert.throws(() => parseEvaluation(JSON.stringify({ dimensions, risk: true, riskDetails: '', summary: '' }), '1', 'hash', []));
});
