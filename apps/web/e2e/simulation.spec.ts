import { expect, test } from '@playwright/test';
import { modeBadge, openApp } from './helpers';

test('server-side fault injection drives the state machine and recovery', async ({ page }) => {
  await openApp(page, '/sim');
  await page.getByRole('button', { name: 'Simulate this tab' }).click();
  await expect(page.getByRole('button', { name: 'Stop simulating' })).toBeVisible();

  const disconnect = page.getByRole('button', { name: 'Disconnect', exact: true });
  await disconnect.click();
  await expect(disconnect).toHaveAttribute('aria-pressed', 'true');
  await expect(modeBadge(page, /^(Offline|Critical)$/)).toBeVisible({ timeout: 45_000 });

  await page.getByRole('button', { name: 'Reset to normal' }).click();
  await expect(modeBadge(page, /^(Stable|Healthy)$/)).toBeVisible({ timeout: 90_000 });

  await page.getByRole('button', { name: 'Stop simulating' }).click();
  await expect(page.getByRole('button', { name: 'Simulate this tab' })).toBeVisible();
});
