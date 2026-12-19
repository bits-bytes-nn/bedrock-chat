// The checks. Each returns a list of failures; an empty list is a pass.
import { ulid } from 'ulid';
import { readFileSync, writeFileSync } from 'node:fs';
import { api, checkModel, post, userMessage } from './lib/chat.mjs';
import { judgePrompt, parseVerdict, score } from './lib/score.mjs';

/**
 * Two turns with every model the app offers, through the WebSocket API: the
 * answers must be right, stored as streamed, and the follow-up must work.
 */
export const smoke = async ({ endpoints, session, models }) => {
  const call = api(endpoints.apiUrl, session.token);
  const offered = (await call('GET', '/config/global')).models.map((m) => m.modelId);
  const targets = models.length ? models.filter((m) => offered.includes(m)) : offered;
  const failures = models
    .filter((m) => !offered.includes(m))
    .map((m) => `${m}: not offered by this deployment`);
  await Promise.all(
    targets.map(async (model, i) => {
      await new Promise((r) => setTimeout(r, i * 400));
      const id = ulid();
      try {
        const first = await post(endpoints.wsUrl, session.token, {
          conversationId: id,
          message: userMessage(model, 'What is 17 times 3? Answer with the number only.', null),
          enableReasoning: true,
        });
        if (first.error || !first.text.includes('51')) {
          failures.push(`${model}: first turn ${first.error ?? JSON.stringify(first.text.slice(0, 60))}`);
          return;
        }
        const stored = await call('GET', `/conversation/${id}`);
        const last = stored.messageMap[stored.lastMessageId];
        const storedText = last.content.filter((c) => c.contentType === 'text').map((c) => c.body).join('');
        if (storedText.trim() !== first.text.trim()) failures.push(`${model}: stored answer differs from the streamed one`);
        const second = await post(endpoints.wsUrl, session.token, {
          conversationId: id,
          message: userMessage(model, 'Now add 10 to it. Number only.', stored.lastMessageId),
          enableReasoning: true,
        });
        if (second.error || !second.text.includes('61')) {
          failures.push(`${model}: follow-up ${second.error ?? JSON.stringify(second.text.slice(0, 60))}`);
        }
        console.log(`${model.padEnd(20)} ok  ttft ${first.ttftMs} ms, follow-up ${second.ttftMs} ms`);
      } finally {
        await call('DELETE', `/conversation/${id}`).catch(() => {});
      }
    })
  );
  return failures;
};

/** The chat page: model picker, reasoning toggle, a new chat's address and reload. */
export const ux = async ({ endpoints, session, model }) => {
  const { page, consoleErrors, token } = session;
  const failures = [];
  // A saved model other than the default one, so that the picker shows the
  // choice; one with the reasoning toggle and documents, when there is one.
  const { modelId, models } = await checkModel(endpoints.apiUrl, token, model);
  const others = models.filter((m) => m.modelId !== modelId);
  const saved =
    models.find((m) => m.modelId === model) ??
    others.find((m) => m.reasoning === 'toggle' && m.supportsDocuments) ??
    // The upload checks the deployment (presigned URL, CSP), so documents first.
    others.find((m) => m.supportsDocuments) ??
    others.find((m) => m.reasoning === 'toggle') ??
    others[0] ??
    models.find((m) => m.modelId === modelId);
  await page.evaluate((m) => localStorage.setItem('recentUseModelId', m), saved.modelId);
  await page.reload();
  const picker = page.getByRole('button', { name: saved.label, exact: true }).first();
  await picker.waitFor({ timeout: 30_000 }).catch(() => failures.push('model picker does not show the saved model'));
  if (saved.reasoning === 'toggle') {
    const toggle = page.getByRole('button', { name: 'Reasoning' }).first();
    const before = await page.evaluate(() => localStorage.getItem('reasoningEnabled'));
    await toggle.click();
    const reasoning = await page.evaluate(() => localStorage.getItem('reasoningEnabled'));
    if (reasoning === before) failures.push('the reasoning toggle did not change the setting');
    await page.reload();
    await picker.waitFor({ timeout: 30_000 });
    if ((await page.evaluate(() => localStorage.getItem('reasoningEnabled'))) !== reasoning) {
      failures.push('reasoning toggle not kept after reload');
    }
  } else {
    console.log(`ux: ${saved.modelId} has no reasoning toggle; the toggle is not checked`);
  }
  // The page takes Office files only for models that read documents.
  if (saved.supportsDocuments) {
    // An attachment goes to S3 with a presigned URL, which the content security
    // policy must allow.
    const upload = page.waitForResponse((r) => r.request().method() === 'PUT', { timeout: 30_000 });
    // Presentations go to S3 for conversion; other files are read in the browser.
    await page
      .locator('input[type="file"]')
      .first()
      .setInputFiles(new URL('./fixtures/slide.pptx', import.meta.url).pathname);
    const converted = page.waitForResponse((r) => /\/attachments\/.+\/conversion/.test(r.url()), {
      timeout: 120_000,
    });
    const uploaded = await upload.catch(() => undefined);
    if (!uploaded?.ok()) failures.push(`attachment upload failed: ${uploaded?.status() ?? 'no request'}`);
    // Sending waits for the conversion to text.
    const conversion = await converted.catch(() => undefined);
    if (!conversion?.ok()) failures.push(`attachment conversion failed: ${conversion?.status() ?? 'no response'}`);
  } else {
    console.log(`ux: ${saved.modelId} reads no documents; the upload is not checked`);
  }
  const input = page.locator('[contenteditable="true"], textarea').first();
  await input.click();
  // The answer (42) is not in the question, so finding it shows the answer.
  await page.keyboard.type('What is 6 times 7? Reply with the number only.');
  await page.keyboard.press('Enter');
  try {
    await page.waitForFunction(() => /^\/[0-9A-Z]{26}$/.test(location.pathname), null, { timeout: 120_000 });
  } catch {
    failures.push('a new chat did not get its address');
    return failures;
  }
  const path = await page.evaluate(() => location.pathname);
  await page.reload();
  await page
    .getByText(/^\s*\**42\**\.?\s*$/)
    .first()
    .waitFor({ timeout: 60_000 })
    .catch(() => failures.push('reload did not show the answer'));
  if (consoleErrors.length) failures.push(`console errors: ${consoleErrors.slice(0, 3).join(' | ')}`);
  await api(endpoints.apiUrl, token)('DELETE', `/conversation${path}`).catch(() => {});
  return failures;
};

/**
 * Custom instructions: saved from the menu dialog, used by a new chat, kept by
 * that chat after they change, and the new ones used by a chat started later.
 */
export const instructions = async ({ endpoints, session, model: requested }) => {
  const { page, consoleErrors, token } = session;
  const call = api(endpoints.apiUrl, token);
  const failures = [];
  const { modelId: model } = await checkModel(endpoints.apiUrl, token, requested);
  const first = 'My codeword is HEDGEHOG-42. When I ask for my codeword, reply with it only.';
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: 'Custom instructions' }).click();
  await page.getByRole('textbox', { name: 'Instructions', exact: true }).fill(first);
  await page.getByRole('button', { name: 'Save' }).click();
  await page
    .getByText('Saved. New chats use these instructions.')
    .waitFor({ timeout: 15_000 })
    .catch(() => failures.push('no confirmation after saving'));
  const saved = await call('GET', '/user/settings');
  if (saved.customInstructions !== first) failures.push('the saved instructions differ from the typed ones');
  const id = ulid();
  const laterId = ulid();
  try {
    const answer = await post(endpoints.wsUrl, token, {
      conversationId: id,
      message: userMessage(model, 'What is my codeword?', null),
      enableReasoning: false,
    });
    if (answer.error || !answer.text.includes('HEDGEHOG-42')) {
      failures.push(`new chat: ${answer.error ?? JSON.stringify(answer.text.slice(0, 80))}`);
    }
    await call('PUT', '/user/settings', {
      customInstructions: 'My codeword is OTTER-7. When I ask for my codeword, reply with it only.',
    });
    const stored = await call('GET', `/conversation/${id}`);
    const again = await post(endpoints.wsUrl, token, {
      conversationId: id,
      message: userMessage(model, 'Tell me my codeword again.', stored.lastMessageId),
      enableReasoning: false,
    });
    if (again.error || !again.text.includes('HEDGEHOG-42') || again.text.includes('OTTER-7')) {
      failures.push(`same chat after a change: ${again.error ?? JSON.stringify(again.text.slice(0, 80))}`);
    }
    // A chat that starts after the change uses the new instructions.
    const later = await post(endpoints.wsUrl, token, {
      conversationId: laterId,
      message: userMessage(model, 'What is my codeword?', null),
      enableReasoning: false,
    });
    if (later.error || !later.text.includes('OTTER-7')) {
      failures.push(`later chat: ${later.error ?? JSON.stringify(later.text.slice(0, 80))}`);
    }
  } finally {
    await call('DELETE', `/conversation/${id}`).catch(() => {});
    await call('DELETE', `/conversation/${laterId}`).catch(() => {});
  }
  if (consoleErrors.length) failures.push(`console errors: ${consoleErrors.slice(0, 3).join(' | ')}`);
  return failures;
};

/**
 * The eval set (fixtures/eval.json) as first turns of new chats, for the
 * listed models (default: the deployment's default model): the cases each model passes, with
 * the time to first text. EVAL_OUT names a JSON file for the full results.
 * A failed request is a failure; a low score is a result, not a failure.
 */
export const evaluate = async ({ endpoints, session, models, model, judgeModel }) => {
  const { cases } = JSON.parse(readFileSync(new URL('./fixtures/eval.json', import.meta.url)));
  const call = api(endpoints.apiUrl, session.token);
  const offered = (await call('GET', '/config/global')).models.map((m) => m.modelId);
  const requested = models.length
    ? models
    : [(await checkModel(endpoints.apiUrl, session.token, model)).modelId];
  const targets = requested.filter((m) => offered.includes(m));
  const failures = requested
    .filter((m) => !offered.includes(m))
    .map((m) => `${m}: not offered by this deployment`);
  const results = [];
  // The judge of the cases about meaning: --judge-model, else the default model.
  const judge = cases.some((c) => c.expect.judge)
    ? (await checkModel(endpoints.apiUrl, session.token, judgeModel)).modelId
    : null;
  if (judge && targets.includes(judge)) {
    console.log(`eval: ${judge} judges its own answers; pass --judge-model for another judge`);
  }
  const judged = async (item, text) => {
    const id = ulid();
    try {
      const reply = await post(endpoints.wsUrl, session.token, {
        conversationId: id,
        message: userMessage(judge, judgePrompt(item.expect.judge, item.prompt, text), null),
        enableReasoning: false,
      });
      if (reply.error) {
        // The judge failing is not the graded model's fault.
        failures.push(`judge ${judge} on ${item.id}: ${reply.error}`);
        return [`judge ${judge}: no verdict`];
      }
      const verdict = parseVerdict(reply.text);
      if (verdict === null) {
        failures.push(`judge ${judge} on ${item.id}: no verdict`);
        return [`judge ${judge}: no verdict`];
      }
      return verdict ? [] : [`judge ${judge}: fails the rubric`];
    } finally {
      await call('DELETE', `/conversation/${id}`).catch(() => {});
    }
  };
  for (const model of targets) {
    let passed = 0;
    const ttfts = [];
    for (const item of cases) {
      const id = ulid();
      try {
        const answer = await post(endpoints.wsUrl, session.token, {
          conversationId: id,
          message: userMessage(model, item.prompt, null),
          enableReasoning: false,
        });
        if (answer.error) {
          failures.push(`${model} ${item.id}: ${answer.error}`);
          continue;
        }
        const broken = item.expect.judge
          ? await judged(item, answer.text)
          : score(answer.text, item.expect);
        if (broken.length === 0) passed += 1;
        if (answer.ttftMs !== null) ttfts.push(answer.ttftMs);
        results.push({ model, case: item.id, broken, answer: answer.text, ttftMs: answer.ttftMs, totalMs: answer.totalMs });
      } finally {
        await call('DELETE', `/conversation/${id}`).catch(() => {});
      }
    }
    ttfts.sort((a, b) => a - b);
    const median = ttfts.length ? ttfts[Math.floor(ttfts.length / 2)] : null;
    console.log(`${model.padEnd(20)} ${passed}/${cases.length}  ttft p50 ${median} ms`);
    for (const r of results.filter((r) => r.model === model && r.broken.length)) {
      console.log(`  ${r.case}: ${r.broken.join('; ')}`);
    }
  }
  if (process.env.EVAL_OUT) writeFileSync(process.env.EVAL_OUT, JSON.stringify(results, null, 2));
  return failures;
};

/**
 * The history page: the title filter finds a chat, and its Markdown export
 * holds the question and the answer.
 */
export const history = async ({ endpoints, session, model }) => {
  const { page, token, consoleErrors } = session;
  const { modelId } = await checkModel(endpoints.apiUrl, token, model);
  const call = api(endpoints.apiUrl, token);
  const failures = [];
  const id = ulid();
  const title = `e2e export ${id.slice(-6)}`;
  try {
    const answer = await post(endpoints.wsUrl, token, {
      conversationId: id,
      message: userMessage(modelId, 'What is 6 times 7? Answer with the number only.', null),
      enableReasoning: false,
    });
    if (answer.error) return [`answer: ${answer.error}`];
    await call('PATCH', `/conversation/${id}/title`, { newTitle: title });
    // The save dialog cannot be driven headless; the page falls back to a download.
    await page.addInitScript(() => {
      delete window.showSaveFilePicker;
    });
    await page.goto(`${endpoints.appUrl}/conversations`);
    const filter = page.getByPlaceholder('Filter by title...');
    const { searchEnabled } = await call('GET', '/config/global');
    if (searchEnabled) {
      console.log('history: the bot store search is on, so the title filter is not checked');
    } else if (!(await filter.waitFor({ timeout: 30_000 }).then(() => true, () => false))) {
      // It appears once the list has loaded a chat.
      failures.push('no title filter');
    } else {
      await filter.fill(title.toUpperCase());
      await page.getByRole('button', { name: title, exact: true }).waitFor({ timeout: 30_000 }).catch(() => failures.push('the filter does not find the chat'));
      await filter.fill('no chat has this title');
      if (await page.getByRole('button', { name: title, exact: true }).count()) failures.push('the filter shows a chat that does not match');
      await filter.fill(title);
    }
    const download = page.waitForEvent('download', { timeout: 30_000 }).catch(() => undefined);
    try {
      // The history row (the drawer lists the chat too).
      const row = page.locator('.group', { has: page.getByRole('button', { name: title, exact: true }) });
      await row.hover({ timeout: 30_000 });
      await row.getByRole('button', { name: 'Export as Markdown' }).click({ timeout: 10_000 });
    } catch (error) {
      failures.push(`export button: ${error.message.split('\n')[0]}`);
    }
    const file = await download;
    if (!file) {
      failures.push('no Markdown download');
    } else {
      const text = readFileSync(await file.path(), 'utf8');
      if (!text.startsWith(`# ${title}`) || !text.includes('6 times 7') || !text.includes('42')) {
        failures.push(`unexpected export: ${JSON.stringify(text.slice(0, 120))}`);
      }
      if (file.suggestedFilename() !== `${title}.md`) failures.push(`file name ${file.suggestedFilename()}`);
    }
  } finally {
    await call('DELETE', `/conversation/${id}`).catch(() => {});
  }
  if (consoleErrors.length) failures.push(`console errors: ${consoleErrors.slice(0, 3).join(' | ')}`);
  return failures;
};

/**
 * A connection lost while an answer streams: the page waits for the saved
 * answer, shows it, and the next message continues the conversation.
 */
export const recovery = async ({ endpoints, session, model }) => {
  const { page, token } = session;
  const failures = [];
  const { modelId } = await checkModel(endpoints.apiUrl, token, model);
  let drop = false;
  let ended = 0;
  // Between the page and the WebSocket API: when `drop` is set, close the
  // page's side after the first streamed text, as a lost network would.
  await page.routeWebSocket(/execute-api/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((message) => server.send(message));
    server.onMessage((message) => {
      if (typeof message === 'string' && message.includes('"STREAMING_END"')) ended += 1;
      ws.send(message);
      if (drop && typeof message === 'string' && message.includes('"STREAMING"')) {
        drop = false;
        ws.close({ code: 4000, reason: 'dropped by the e2e check' });
      }
    });
  });
  const { labels } = await checkModel(endpoints.apiUrl, token, modelId);
  await page.evaluate((m) => localStorage.setItem('recentUseModelId', m), modelId);
  await page.reload();
  await page.getByRole('button', { name: labels[modelId], exact: true }).first().waitFor({ timeout: 60_000 });
  const ask = async (text) => {
    const input = page.locator('[contenteditable="true"], textarea').first();
    await input.click();
    await page.keyboard.type(text);
    await page.keyboard.press('Enter');
  };
  // The number alone, also as "**52**" or "52.".
  const shows = (text) =>
    page
      .getByText(new RegExp(`^\\s*\\**${text}\\**\\.?\\s*$`))
      .first()
      .waitFor({ timeout: 180_000 })
      .then(() => true, () => false);
  // The page takes the next message only after it has finished the current
  // one: `answers` streamed answers have ended (a dropped one never ends on the
  // page, so the caller waits for its saved text first), and no wait for a
  // saved answer is shown.
  const settled = async (answers) => {
    const until = Date.now() + 180_000;
    while (ended < answers && Date.now() < until) await page.waitForTimeout(500);
    const idle = await page
      .waitForFunction(() => ![...document.querySelectorAll('[role="status"]')].some((e) => e.textContent?.trim()), null, { timeout: 180_000 })
      .then(() => true, () => false);
    if (ended < answers || !idle) failures.push('the page did not settle after an answer');
    await page.waitForTimeout(1000);
  };
  await ask('What is 6 times 7? Reply with the number only.');
  if (!(await shows('42'))) {
    const text = await page.evaluate(() => document.body.innerText.slice(-400));
    return [`the first answer did not appear: ${JSON.stringify(text)}`];
  }
  await page.waitForFunction(() => /^\/[0-9A-Z]{26}$/.test(location.pathname), null, { timeout: 60_000 });
  const path = await page.evaluate(() => location.pathname);
  try {
    await settled(1);
    drop = true;
    // A longer answer, so that the drop comes before its end: the shown text is
    // then the saved answer, not the streamed part.
    await ask('Now add 10 to it. First count from 1 to 30 in words on one line; then, after an empty line, give the number alone.');
    if (!(await shows('52'))) failures.push('the recovered answer did not appear');
    if (drop) failures.push('the connection was not dropped, so recovery was not tested');
    // The page knows the saved messages: the next message is accepted.
    await settled(1);
    await ask('Now add 1 to it. Reply with the number only.');
    if (!(await shows('53'))) failures.push('the message after the recovered answer failed');
  } finally {
    await api(endpoints.apiUrl, token)('DELETE', `/conversation${path}`).catch(() => {});
  }
  return failures;
};

/** With the bot store off, no search entry points and no failing requests. */
export const searchOff = async ({ endpoints, session }) => {
  const { page, consoleErrors, failedRequests } = session;
  const failures = [];
  const config = await api(endpoints.apiUrl, session.token)('GET', '/config/global');
  if (config.searchEnabled) return ['search is on in this deployment; nothing to check'];
  // Each absence is checked once the page has the configuration that decides it
  // and shows what it always has.
  const shown = (locator) =>
    locator
      .first()
      .waitFor({ timeout: 60_000 })
      .then(() => true, () => false);
  const open = async (path, always) => {
    const configured = page
      .waitForResponse((r) => r.url().endsWith('/config/global') && r.ok(), { timeout: 60_000 })
      .then(() => true, () => false);
    await page.goto(`${endpoints.appUrl}${path}`);
    return (await configured) && (await shown(always));
  };
  if (!(await open('/', page.locator('textarea')))) return ['the chat page did not load'];
  if (await page.getByRole('link', { name: 'Discover Bot' }).count()) failures.push('Discover link shown');
  if (!(await open('/conversations', page.getByText('Chat History', { exact: true })))) {
    failures.push('the history page did not load');
  } else if (await page.getByPlaceholder(/Search/i).count()) failures.push('conversation search box shown');
  if (!(await open('/bot/discover', page.getByText('Bot store is turned off')))) {
    failures.push('no notice on the Discover page');
  }
  if (failedRequests.length) failures.push(`failed requests: ${failedRequests.join(', ')}`);
  if (consoleErrors.length) failures.push(`console errors: ${consoleErrors.slice(0, 3).join(' | ')}`);
  return failures;
};

/**
 * Screenshots of the main screens for a design review: a conversation with a
 * table, code, math and a list, the empty chat, the history page and the
 * model picker, on desktop and phone, light and dark. Saved to SCREENS_DIR.
 */
export const screens = async ({ endpoints, session, model }) => {
  const dir = process.env.SCREENS_DIR;
  if (!dir) return ['set SCREENS_DIR to the folder for the screenshots'];
  const { page, token } = session;
  const { modelId } = await checkModel(endpoints.apiUrl, token, model);
  const id = ulid();
  const answer = await post(endpoints.wsUrl, token, {
    conversationId: id,
    message: userMessage(
      modelId,
      'Compare three sorting algorithms in a short answer: a Markdown table of time and space complexity, ' +
        'a Python quicksort in a code block, the average comparisons of quicksort as display math, and a short bulleted summary.',
      null
    ),
    enableReasoning: false,
  });
  if (answer.error || !answer.text) {
    await api(endpoints.apiUrl, token)('DELETE', `/conversation/${id}`).catch(() => {});
    return [`the answer to screenshot failed: ${answer.error ?? 'empty'}`];
  }
  const shots = [];
  const capture = async (name, width, height, theme, path) => {
    await page.setViewportSize({ width, height });
    await page.evaluate((t) => localStorage.setItem('theme', t), theme);
    await page.goto(`${endpoints.appUrl}${path}`);
    await page.waitForTimeout(5000);
    // The conversation scrolls inside its container: one shot per screenful.
    const pages =
      name === 'conversation'
        ? await page.evaluate(() => {
            const list = document.getElementById('messages');
            return list ? Math.min(4, Math.ceil(list.scrollHeight / list.clientHeight)) : 1;
          })
        : 1;
    for (let i = 0; i < pages; i++) {
      await page.evaluate((n) => {
        const list = document.getElementById('messages');
        if (list) list.scrollTop = n * list.clientHeight;
      }, i);
      await page.waitForTimeout(300);
      const file = `${dir}/${name}-${width}-${theme}${pages > 1 ? `-${i + 1}` : ''}.png`;
      await page.screenshot({ path: file });
      shots.push(file);
    }
  };
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    for (const theme of ['light', 'dark']) {
      await capture('conversation', width, height, theme, `/${id}`);
      await capture('new-chat', width, height, theme, '/');
      await capture('history', width, height, theme, '/conversations');
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${endpoints.appUrl}/`);
  await page.waitForTimeout(4000);
  await page.locator('button[aria-haspopup="listbox"]').first().click().catch(() => {});
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${dir}/model-picker-1440-light.png` });
  console.log(shots.length + 1, 'screenshots in', dir);
  await api(endpoints.apiUrl, token)('DELETE', `/conversation/${id}`).catch(() => {});
  return [];
};
