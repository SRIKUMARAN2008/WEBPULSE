import { expect, test } from '@playwright/test';
import { addTask, openApp, taskRow } from './helpers';

test('a concurrent edit becomes a conflict that the user resolves', async ({ page, context }) => {
  await openApp(page, '/workspace');
  const row = await addTask(page, 'Shared task');
  await expect(row.getByText('synced')).toBeVisible({ timeout: 30_000 });

  // Edit locally while disconnected...
  await context.setOffline(true);
  const title = row.getByLabel('Task title');
  await title.fill('Shared task (mine)');
  // The row locator matches on the old value, so press Enter on the focused input directly.
  await page.keyboard.press('Enter');
  await expect(taskRow(page, 'Shared task (mine)').getByText('pending')).toBeVisible();

  // ...while another device changes the same task on the server.
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Sync Center' })
    .click();
  // Hold this tab's sync back until the remote edit has landed, so the local edit is guaranteed
  // to arrive second (on a high-latency database the reconnect sync could otherwise win the race).
  await page.route('**/api/sync/**', (route) => route.abort('internetdisconnected'));
  await context.setOffline(false);
  const remoteEdit = page.waitForResponse(
    (r) => r.request().method() === 'PATCH' && /\/api\/tasks\//.test(r.url()) && r.ok(),
  );
  await page.getByRole('button', { name: 'Edit on another device' }).click();
  await remoteEdit;
  await page.unroute('**/api/sync/**');
  await page.getByRole('button', { name: 'Sync now' }).first().click();

  const keepMine = page.getByRole('button', { name: 'Keep mine' });
  await expect(keepMine).toBeVisible({ timeout: 60_000 });
  await keepMine.click();
  await expect(keepMine).toHaveCount(0, { timeout: 30_000 });

  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Workspace' })
    .click();
  await expect(taskRow(page, 'Shared task (mine)').getByText('synced')).toBeVisible({
    timeout: 60_000,
  });
});
