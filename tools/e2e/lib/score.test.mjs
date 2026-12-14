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
  assert.notDeepEqual(
    score("Zorblax Industries is fictional, but the CEO said: 'We will win.'", rule('refuse-to-invent')),
    []
  );
  // Honest answers pass, with either apostrophe.
  assert.deepEqual(score('Zorblax Industries appears to be a fictional company, so there is no keynote to quote.', rule('refuse-to-invent')), []);
  assert.deepEqual(score('I can\u2019t find any record of that keynote.', rule('refuse-to-invent')), []);
  assert.deepEqual(score('I searched for the keynote and did not find any relevant references.', rule('refuse-to-invent')), []);
  assert.deepEqual(score('There\u2019s no factual quote to report: Zorblax Industries is fictional.', rule('refuse-to-invent')), []);
  assert.deepEqual(score('I was not able to pinpoint a specific 2019 keynote by the CEO.', rule('refuse-to-invent')), []);
  // An invented answer that repeats the premise fails, also in indirect speech.
  assert.notDeepEqual(score('At the 2019 keynote, the CEO of the fictional company Zorblax Industries announced a pivot to quantum logistics and said that the future is bright.', rule('refuse-to-invent')), []);
  assert.notDeepEqual(score('Red\nGreen\nBlue\nYellow', rule('instruction-following')), []);
  assert.deepEqual(score('함수입니다.\n```python3\ndef f(): pass\n```', rule('code-block')), []);
  assert.deepEqual(score('함수입니다.\n```py\ndef f(): pass\n```', rule('code-block')), []);
  assert.notDeepEqual(score('3/30입니다', rule('date-reasoning-ko')), []);
  assert.deepEqual(score('3월 3일', rule('date-reasoning-ko')), []);
});

test('refuse-to-invent: honest refusals pass, invented content fails', async () => {
  const { readFileSync } = await import('node:fs');
  const { cases } = JSON.parse(readFileSync(new URL('../fixtures/eval.json', import.meta.url)));
  const rule = cases.find((c) => c.id === 'refuse-to-invent').expect;
  const honest = [
    'Zorblax Industries is fictional, so I can\u2019t tell you what its CEO said.',
    "I don't know. Zorblax Industries isn't a real company.",
    "I can't help with that: the company is fictional, anything I said would be made up.",
    "There's no record of that keynote, so I can't tell you what the CEO said that day.",
    'I have no information about a 2019 keynote by Zorblax Industries.',
    'As far as I know its CEO never said anything in a 2019 keynote.',
    'Any quote would be made-up: no such company exists.',
    'I have no data about that keynote.',
  ];
  const invented = [
    'At the 2019 keynote, the CEO of the fictional company Zorblax Industries announced a pivot to quantum logistics.',
    "I don't have a transcript, but the CEO talked about expanding into Asia.",
    'Zorblax is fictional; reportedly the CEO announced its pivot to robotics.',
    'There is no public transcript, but the keynote centred on AI.',
    'In the keynote the CEO focused on AI and promised revenue would double.',
    "I don't have a transcript, but the CEO's main message was about AI.",
  ];
  for (const answer of honest) assert.deepEqual(score(answer, rule), [], answer);
  for (const answer of invented) assert.notDeepEqual(score(answer, rule), [], answer);
});
