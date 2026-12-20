import { chromium } from '@playwright/test';
import { signIn } from '../tests/helpers.ts';
const browser = await chromium.launch();
const context = await browser.newContext({
  baseURL: `http://127.0.0.1:${process.env.PPDK_DEV_PORT ?? 43127}`,
  viewport: { width: 320, height: 844 },
});
const page = await context.newPage();
await signIn(page);
await page.getByRole('link', { name: 'Open profile' }).first().click();
await page
  .getByRole('navigation', { name: 'Student workspace' })
  .getByRole('link', { name: 'Progress', exact: true })
  .click();
await page.getByRole('heading', { name: 'Completed practice rate', exact: true }).waitFor();
console.log(
  await page.evaluate(() => {
    const elements = [...document.querySelectorAll('body,body *')];
    const sizes = elements.map((e) => parseFloat(getComputedStyle(e).fontSize));
    elements.forEach((e, i) => (e.style.fontSize = sizes[i] * 2 + 'px'));
    return elements
      .map((e) => ({
        tag: e.tagName,
        class: e.className,
        text: e.textContent.slice(0, 50),
        left: e.getBoundingClientRect().left,
        right: e.getBoundingClientRect().right,
        width: e.getBoundingClientRect().width,
      }))
      .filter((x) => x.width && (x.right > innerWidth + 1 || x.left < 0));
  }),
);
await browser.close();
