// node --test lib/score.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { language, score } from './score.mjs';

test('language by script', () => {
  assert.equal(language('남은 사과는 55개입니다.'), 'ko');
  assert.equal(language('会議は木曜日に変更されました。'), 'ja');
  assert.equal(language('The answer is 72 km/h.'), 'en');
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
