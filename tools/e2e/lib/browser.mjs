// Sign-in through the app's page, as a user would.
import { chromium } from 'playwright';

export const signIn = async (appUrl, { email, password }) => {
  // PLAYWRIGHT_CHROMIUM points at a local Chromium; otherwise run
  // `npx playwright install chromium` once.
  const browser = await chromium.launch(
    process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {}
  );
  const page = await browser.newPage();
  const consoleErrors = [];
  const failedRequests = [];
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text().slice(0, 200)));
  page.on('response', (r) => r.status() >= 400 && failedRequests.push(`${r.status()} ${new URL(r.url()).pathname}`));
  await page.goto(appUrl);
  await page.fill('input[name="username"]', email);
  await page.fill('input[name="password"]', password);
  await page.click('button[type="submit"]');
  await page.waitForFunction(() => Object.keys(localStorage).some((k) => k.endsWith('.idToken')), null, {
    timeout: 60_000,
  });
  const token = await page.evaluate(
    () => localStorage[Object.keys(localStorage).find((k) => k.endsWith('.idToken'))]
  );
  return { browser, page, token, consoleErrors, failedRequests };
};
