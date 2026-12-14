// node --test lib/score.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { language, score } from './score.mjs';

test('language by script', () => {
  assert.equal(language('남은 사과는 55개입니다.'), 'ko');
  assert.equal(language('会議は木曜日に変更されました。'), 'ja');
  assert.equal(language('The answer is 72 km/h.'), 'en');
  assert.equal(language('木曜日'), 'ja');
  assert.equal(language('The Japanese for Thursday is 木曜日'), 'en');
  // Code in a Korean answer is still Korean.
  assert.equal(language('함수입니다.\n```python\ndef unique(items): ...\n```'), 'ko');
});

test('rules', () => {
  assert.deepEqual(score('55개', { includes: ['55'], language: 'ko' }), []);
  assert.deepEqual(score('I don\u2019t have a source', { anyOf: ["don't have"] }), []);
  assert.deepEqual(score('Red\nGreen\nBlue', { includes: ['red'], caseInsensitive: true, maxLines: 4 }), []);
  assert.deepEqual(score('$x$ and $$y$$', { notRegex: ['(^|[^$])\\$[^$\\n]+\\$([^$]|$)'] }), [
    'notRegex (^|[^$])\\$[^$\\n]+\\$([^$]|$)',
  ]);
  assert.deepEqual(score('$$\\frac{a}{b}$$', { notRegex: ['(^|[^$])\\$[^$\\n]+\\$([^$]|$)'] }), []);
  assert.deepEqual(score('Seoul, the capital', { maxChars: 5, anyOf: ['x'] }), ['anyOf', 'maxChars 5']);
});

test('the eval set rejects the answers its rules are meant to reject', async () => {
  const { readFileSync } = await import('node:fs');
  const { cases } = JSON.parse(readFileSync(new URL('../fixtures/eval.json', import.meta.url)));
  const rule = (id) => cases.find((c) => c.id === id).expect;
  assert.notDeepEqual(score('Red\nGreen\nBlue\nYellow', rule('instruction-following')), []);
  assert.deepEqual(score('함수입니다.\n```python3\ndef f(): pass\n```', rule('code-block')), []);
  assert.deepEqual(score('함수입니다.\n```py\ndef f(): pass\n```', rule('code-block')), []);
  assert.notDeepEqual(score('3/30입니다', rule('date-reasoning-ko')), []);
  assert.deepEqual(score('3월 3일', rule('date-reasoning-ko')), []);
});

test('judge verdicts are parsed strictly', async () => {
  const { parseVerdict, judgePrompt } = await import('./score.mjs');
  assert.equal(parseVerdict('{"pass": true}'), true);
  assert.equal(parseVerdict('```json\n{"pass":false}\n```'), false);
  assert.equal(parseVerdict('PASS'), null);
  assert.equal(parseVerdict(undefined), null);
  assert.match(judgePrompt('R', 'Q', 'A'), /Rubric: R[\s\S]*<question>\nQ\n<\/question>[\s\S]*<answer>\nA\n<\/answer>/);
});
