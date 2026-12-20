import { test, expect } from '@playwright/test';
import { startFixture } from './fixture';

let fixture;
test.beforeAll(async () => { fixture = await startFixture(); });
test.afterAll(async () => { await fixture?.close({ endPool: false }); });

for (const width of [390, 1440]) {
    test(`approved launch-v1 privacy not-in-effect notice and private contact render at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(`${fixture.origin}/privacy`);
        await expect(page.getByRole('heading', { level: 1, name: 'Privacy Policy' })).toBeVisible();
        await expect(page.getByText('Approved launch-v1 text. Not yet in effect: effective date December 19, 2026. These policies become operative only upon authorized publication and any required notice/acceptance, regardless of the printed date.')).toBeVisible();
        await expect(page.getByRole('main').getByRole('link', { name: 'studygnosis.general@gmail.com' }))
            .toHaveAttribute('href', 'mailto:studygnosis.general@gmail.com');
    });

    test(`approved launch-v1 Terms render without publication at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(`${fixture.origin}/terms`);
        await expect(page.getByRole('heading', { level: 1, name: 'Terms of Service' })).toBeVisible();
        await expect(page.getByText('Approved launch-v1 text. Not yet in effect: effective date December 19, 2026. These policies become operative only upon authorized publication and any required notice/acceptance, regardless of the printed date.')).toBeVisible();
        await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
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
