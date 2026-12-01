import { expect, test } from '@playwright/test';
import { addTask, modeBadge, openApp, taskRow, waitForOfflineReady } from './helpers';

test('tasks created offline are kept and sync when the network returns', async ({
  page,
  context,
}) => {
  await openApp(page, '/workspace');

  const online = await addTask(page, 'Online task');
  await expect(online.getByText('synced')).toBeVisible({ timeout: 30_000 });
  await waitForOfflineReady(page);

  await context.setOffline(true);
  const offline = await addTask(page, 'Written offline');
  await expect(offline.getByText('pending')).toBeVisible();
  await expect(modeBadge(page, /^(Offline|Critical)$/)).toBeVisible({ timeout: 45_000 });
  await expect(page.locator('header [role="status"]')).toContainText(/offline/i);

  // The app survives a reload while offline (service worker shell + IndexedDB).
  await page.reload();
  await expect(taskRow(page, 'Written offline')).toBeVisible({ timeout: 20_000 });

  await context.setOffline(false);
  await expect(taskRow(page, 'Written offline').getByText('synced')).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.locator('header').getByText(/\d+ pending/)).toHaveCount(0);
});
