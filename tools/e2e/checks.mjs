// The checks. Each returns a list of failures; an empty list is a pass.
import { ulid } from 'ulid';
import { api, post, userMessage } from './lib/chat.mjs';

/**
 * Two turns with every model the app offers, through the WebSocket API: the
 * answers must be right, stored as streamed, and the follow-up must work.
 */
export const smoke = async ({ endpoints, session, models }) => {
  const call = api(endpoints.apiUrl, session.token);
  const offered = (await call('GET', '/config/global')).models.map((m) => m.modelId);
  const targets = models.length ? models.filter((m) => offered.includes(m)) : offered;
  const failures = [];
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
export const ux = async ({ endpoints, session }) => {
  const { page, consoleErrors, token } = session;
  const failures = [];
  await page.evaluate(() => localStorage.setItem('recentUseModelId', 'claude-v5.5-haiku'));
  await page.reload();
  const picker = page.getByRole('button', { name: /Claude 5\.5 \(Haiku\)/ }).first();
  await picker.waitFor({ timeout: 30_000 }).catch(() => failures.push('model picker does not show the saved model'));
  const toggle = page.getByRole('button', { name: 'Reasoning' }).first();
  await toggle.click();
  const saved = await page.evaluate(() => localStorage.getItem('reasoningEnabled'));
  await page.reload();
  await picker.waitFor({ timeout: 30_000 });
  if ((await page.evaluate(() => localStorage.getItem('reasoningEnabled'))) !== saved) {
    failures.push('reasoning toggle not kept after reload');
  }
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
  const input = page.locator('[contenteditable="true"], textarea').first();
  await input.click();
  await page.keyboard.type('Reply with the single word OK.');
  await page.keyboard.press('Enter');
  try {
    await page.waitForFunction(() => /^\/[0-9A-Z]{26}$/.test(location.pathname), null, { timeout: 120_000 });
  } catch {
    failures.push('a new chat did not get its address');
    return failures;
  }
  const path = await page.evaluate(() => location.pathname);
  await page.reload();
  await page.waitForSelector('text=OK', { timeout: 60_000 }).catch(() => failures.push('reload did not show the conversation'));
  if (consoleErrors.length) failures.push(`console errors: ${consoleErrors.slice(0, 3).join(' | ')}`);
  await api(endpoints.apiUrl, token)('DELETE', `/conversation${path}`).catch(() => {});
  return failures;
};

/** With the bot store off, no search entry points and no failing requests. */
export const searchOff = async ({ endpoints, session }) => {
  const { page, consoleErrors, failedRequests } = session;
  const failures = [];
  const config = await api(endpoints.apiUrl, session.token)('GET', '/config/global');
  if (config.searchEnabled) return ['search is on in this deployment; nothing to check'];
  await page.getByRole('button', { name: 'Reasoning' }).waitFor({ timeout: 60_000 });
  if (await page.getByRole('link', { name: 'Discover Bot' }).count()) failures.push('Discover link shown');
  await page.goto(`${endpoints.appUrl}/conversations`);
  await page.waitForTimeout(4000);
  if (await page.getByPlaceholder(/Search/i).count()) failures.push('conversation search box shown');
  await page.goto(`${endpoints.appUrl}/bot/discover`);
  await page.waitForTimeout(4000);
  if (!(await page.getByText('Bot store is turned off').count())) failures.push('no notice on the Discover page');
  if (failedRequests.length) failures.push(`failed requests: ${failedRequests.join(', ')}`);
  if (consoleErrors.length) failures.push(`console errors: ${consoleErrors.slice(0, 3).join(' | ')}`);
  return failures;
};
