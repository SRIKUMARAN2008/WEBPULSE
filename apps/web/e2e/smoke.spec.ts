import { expect, test } from '@playwright/test';
import { ALL_PATHS, modeBadge, openApp } from './helpers';

test('every page renders without console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await openApp(page);
  for (const path of ALL_PATHS) {
    await page.goto(path);
    await expect(page.locator('main h2').first()).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test('reaches a healthy state on a normal network', async ({ page }) => {
  await openApp(page);
  await expect(modeBadge(page, /^(Healthy|Stable)$/)).toBeVisible({ timeout: 30_000 });
});

test('unknown routes show a not-found message', async ({ page }) => {
  await page.goto('/does-not-exist');
  await expect(page.getByText('Page not found.')).toBeVisible();
});
