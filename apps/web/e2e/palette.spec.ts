import { expect, test } from '@playwright/test';
import { openApp, taskRow } from './helpers';

test('command menu navigates and adds a task from anywhere', async ({ page }) => {
  await openApp(page, '/');

  await page.keyboard.press('Control+K');
  const menu = page.getByRole('dialog', { name: 'Command menu' });
  await expect(menu).toBeVisible();
  await page.keyboard.type('sync center');
  await page.keyboard.press('Enter');
  await expect(menu).toBeHidden();
  await expect(page).toHaveURL(/\/sync$/);

  // Text that matches no command becomes a new task (the fallback, never ahead of a command).
  await page.getByRole('button', { name: 'Search or run a command' }).click();
  await page.keyboard.type('Buy batteries for the router');
  await expect(page.getByRole('option', { selected: true })).toContainText(
    'Add task “Buy batteries for the router”',
  );
  await page.keyboard.press('Enter');
  await expect(page.getByText('Task added')).toBeVisible();

  await page.goto('/workspace');
  await expect(taskRow(page, 'Buy batteries for the router')).toBeVisible();
});

test('demo guide ticks the first step when a task is added', async ({ page }) => {
  await openApp(page, '/workspace');
  const input = page.getByLabel('New task title');
  await input.fill('Guide step one');
  await input.press('Enter');
  await page.goto('/');
  const guide = page.getByRole('region', { name: 'Guided demo' });
  await expect(guide).toContainText('1 of 5 done');
  await expect(guide.getByRole('listitem').first()).toContainText('(done)');
});
