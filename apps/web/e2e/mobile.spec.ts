import { expect, test } from '@playwright/test';
import { addTask, ALL_PATHS, openApp } from './helpers';

test('menu button opens navigation on a phone', async ({ page }) => {
  await openApp(page);
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav).toBeHidden();
  const menu = page.getByRole('button', { name: 'Menu' });
  await menu.click();
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  await nav.getByRole('link', { name: 'Workspace' }).click();
  await expect(nav).toBeHidden();
  await addTask(page, 'From my phone');
});

for (const path of ALL_PATHS) {
  test(`no horizontal page scroll on ${path}`, async ({ page }) => {
    if (path === '/welcome') {
      // The landing header hides the mode badge on phones, so openApp's wait doesn't apply.
      await page.goto(path);
      await expect(page.getByRole('link', { name: /Open the dashboard/ }).first()).toBeVisible();
    } else {
      await openApp(page, path);
    }
    await page.waitForTimeout(1000);
    const overflow = await page.evaluate(() => {
      const w = document.documentElement.clientWidth;
      const offenders = [...document.querySelectorAll<HTMLElement>('body *')]
        .filter((el) => el.getBoundingClientRect().right > w + 1)
        .filter((el) => !el.parentElement?.closest('.overflow-auto, .overflow-x-auto'))
        .slice(0, 6)
        .map((el) => `${el.tagName.toLowerCase()}.${String(el.className)}`.slice(0, 100));
      return { scroll: document.documentElement.scrollWidth - w, offenders };
    });
    expect(overflow.scroll, overflow.offenders.join('\n')).toBeLessThanOrEqual(0);
  });
}
