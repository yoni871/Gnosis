import { test, expect } from '@playwright/test';
import { startFixture } from './fixture';

let fixture;
test.beforeAll(async () => { fixture = await startFixture(); });
test.afterAll(async () => { await fixture?.close({ endPool: false }); });

for (const width of [390, 1440]) {
    test(`registration declarations are accessible and required at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(`${fixture.origin}/register`);
        const age = page.getByRole('checkbox', { name: 'I confirm I am at least 13 years old.' });
        const terms = page.getByRole('checkbox', { name: 'I agree to the Terms of Service.' });
        await expect(age).not.toBeChecked();
        await expect(terms).not.toBeChecked();
        await expect(age).toHaveAttribute('required', '');
        await expect(terms).toHaveAttribute('required', '');
        await expect(page.getByRole('link', { name: 'Terms of Service' })).toHaveAttribute('href', '/terms');
        await expect(page.getByRole('link', { name: 'Privacy Policy' }).first()).toHaveAttribute('href', '/privacy');
        await age.focus();
        await page.keyboard.press('Space');
        await expect(age).toBeChecked();
        await terms.focus();
        await page.keyboard.press('Space');
        await expect(terms).toBeChecked();
    });
}
