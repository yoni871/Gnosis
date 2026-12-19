import { test, expect } from '@playwright/test';
import { startFixture } from './fixture';

let fixture;
test.beforeAll(async () => { fixture = await startFixture(); });
test.afterAll(async () => { await fixture?.close({ endPool: false }); });

for (const width of [390, 1440]) {
    test(`closed registration hides the form at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        await page.route('**/api/auth/registration-status', route => route.fulfill({
            status: 200, contentType: 'application/json', body: JSON.stringify({ enabled: false }),
        }));
        await page.goto(`${fixture.origin}/register`);
        await expect(page.getByText(/Account registration is currently closed/)).toBeVisible();
        await expect(page.getByLabel('First name')).toHaveCount(0);
        await expect(page.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', '/privacy');
        await expect(page.getByRole('link', { name: 'Terms of Service' })).toHaveAttribute('href', '/terms');
    });

    test(`explicitly open registration shows required declarations at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(`${fixture.origin}/register`);
        await expect(page.getByRole('radio', { name: 'Under 13' })).not.toBeChecked();
        await expect(page.getByLabel('First name')).toHaveCount(0);
        await page.getByRole('radio', { name: 'Under 13' }).check();
        await page.getByLabel('Country of residence').selectOption('US');
        await page.getByRole('button', { name: 'Continue' }).click();
        await expect(page.getByLabel('First name')).toHaveCount(0);
        await expect(page.getByRole('link', { name: 'Continue to public reading' })).toBeVisible();
        await page.reload();
        await page.getByRole('radio', { name: '18 or older' }).check();
        await page.getByLabel('Country of residence').selectOption('US');
        await page.getByRole('button', { name: 'Continue' }).click();
        await expect(page.getByRole('checkbox', { name: 'I agree to the Terms of Service.' })).not.toBeChecked();
    });
}
