import { test, expect } from '@playwright/test';
import { startFixture } from './fixture';

let fixture;
test.beforeAll(async () => { fixture = await startFixture(); });
test.afterAll(async () => { await fixture?.close({ endPool: false }); });

for (const width of [390, 1440]) {
    test(`published launch-v1 privacy effective line and private contact render at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(`${fixture.origin}/privacy`);
        await expect(page.getByRole('heading', { level: 1, name: 'Privacy Policy' })).toBeVisible();
        await expect(page.getByText('Version launch-v1. Effective December 19, 2026.')).toBeVisible();
        await expect(page.getByText(/Not yet in effect/)).toHaveCount(0);
        await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'index, follow');
        await expect(page.getByRole('main').getByRole('link', { name: 'studygnosis.general@gmail.com' }))
            .toHaveAttribute('href', 'mailto:studygnosis.general@gmail.com');
    });

    test(`published launch-v1 Terms render at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(`${fixture.origin}/terms`);
        await expect(page.getByRole('heading', { level: 1, name: 'Terms of Service' })).toBeVisible();
        await expect(page.getByText('Version launch-v1. Effective December 19, 2026.')).toBeVisible();
        await expect(page.getByText(/Not yet in effect/)).toHaveCount(0);
        await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'index, follow');
        await expect(page.getByRole('main').getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', '/privacy');
    });

    test(`neutral age screen and Terms acceptance are accessible at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(`${fixture.origin}/register`);
        const age = page.getByRole('radio', { name: '13–15' });
        await expect(page.getByRole('group', { name: 'What is your age range?' })).toBeVisible();
        await expect(page.getByLabel('First name')).toHaveCount(0);
        await expect(age).not.toBeChecked();
        await age.focus();
        await page.keyboard.press('Space');
        await expect(age).toBeChecked();
        const country = page.getByLabel('Country of residence');
        await expect(country).toHaveAttribute('required', '');
        await expect(country).toHaveValue('');
        await country.selectOption('US');
        await page.getByRole('button', { name: 'Continue' }).click();
        await expect(page.getByLabel('First name')).toBeVisible();
        const terms = page.getByRole('checkbox', { name: 'I agree to the Terms of Service.' });
        await expect(terms).not.toBeChecked();
        await expect(terms).toHaveAttribute('required', '');
        await expect(page.getByRole('link', { name: 'Terms of Service' }).first()).toHaveAttribute('href', '/terms');
        await expect(page.getByRole('link', { name: 'Privacy Policy' }).first()).toHaveAttribute('href', '/privacy');
        await terms.focus();
        await page.keyboard.press('Space');
        await expect(terms).toBeChecked();
    });
}
