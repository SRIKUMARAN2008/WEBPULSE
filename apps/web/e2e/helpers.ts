import { expect, type Page } from '@playwright/test';

const MODES = /^(Healthy|Stable|Degraded|Critical|Offline|Recovering)$/;

/** Mode label shown in the header status pill. */
export function modeBadge(page: Page, modes: RegExp = MODES) {
  return page.locator('header').getByText(modes);
}

/** Opens the app and waits until the runtime has produced its first evaluation. */
export async function openApp(page: Page, path = '/') {
  await page.goto(path);
  await expect(modeBadge(page)).toBeVisible({ timeout: 20_000 });
}

export function taskRow(page: Page, title: string) {
  return page.locator('li').filter({ has: page.locator(`input[value="${title}"]`) });
}

export async function addTask(page: Page, title: string) {
  const input = page.getByLabel('New task title');
  await input.fill(title);
  await input.press('Enter');
  const row = taskRow(page, title);
  await expect(row).toBeVisible();
  return row;
}

export const ALL_PATHS = [
  '/',
  '/analytics',
  '/workspace',
  '/sim',
  '/sync',
  '/benchmark',
  '/settings',
];
