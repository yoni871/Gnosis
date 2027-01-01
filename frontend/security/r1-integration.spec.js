import { test, expect } from '@playwright/test';
import { startFixture } from './fixture';

let fixture;
test.beforeAll(async () => { fixture = await startFixture(); });
test.afterAll(async () => { await fixture?.close({ endPool: false }); });

test('category footnote scrolls to its lazy source before and after loading', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.addInitScript(() => {
        window.__historySourceScrolls = [];
        const original = Element.prototype.scrollIntoView;
        Element.prototype.scrollIntoView = function (options) {
            if (this.id?.startsWith('source-')) window.__historySourceScrolls.push({ id: this.id, options });
            return original?.call(this, options);
        };
    });
    let releaseSources;
    const pendingSources = new Promise((resolve) => { releaseSources = resolve; });
    let sourceChunkRequested = false;
    await page.route('**/assets/sources-*.js', async (route) => {
        sourceChunkRequested = true;
        await pendingSources;
        await route.continue();
    });
    await page.goto(`${fixture.origin}/biblical-history/nations-and-babel`);
    const reference = page.locator('.history-footnote-link').first();
    await expect(reference).toBeVisible();
    await expect(reference).toHaveAttribute('href', '#source-source-bible-gateway-kjv');
    await reference.click();
    await expect(page.getByRole('tab', { name: 'Sources' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByText('Loading sources…')).toBeVisible();
    expect(sourceChunkRequested).toBe(true);
    await expect(page.locator('#source-source-bible-gateway-kjv')).toHaveCount(0);
    expect(await page.evaluate(() => window.__historySourceScrolls)).toEqual([]);

    releaseSources();
    const source = page.locator('#source-source-bible-gateway-kjv');
    await expect(source).toContainText('King James Version');
    await expect.poll(() => page.evaluate(() => window.__historySourceScrolls.filter((entry) => entry.id === 'source-source-bible-gateway-kjv').length)).toBe(1);

    await page.getByRole('tab', { name: 'Story' }).click();
    await page.locator('.history-footnote-link').first().click();
    await expect(source).toContainText('King James Version');
    await expect.poll(() => page.evaluate(() => window.__historySourceScrolls.filter((entry) => entry.id === 'source-source-bible-gateway-kjv').length)).toBe(2);
    expect(pageErrors).toEqual([]);
});

test('newly published studies remain reachable by deep link', async ({ page }) => {
    for (const [slug, title] of [
        ['romans-abraham-believed-god', 'Abraham Believed God'],
        ['1-corinthians-your-body-is-the-temple', 'Your Body Is the Temple'],
    ]) {
        await page.goto(`${fixture.origin}/biblical-history/${slug}`);
        await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
        await expect(page.getByRole('tab', { name: 'Sources' })).toBeVisible();
    }
});

test('Romans timeline retains published category order and navigation', async ({ page }) => {
    await page.goto(`${fixture.origin}/biblical-history/romans-abraham-believed-god`);
    await expect(page.locator('.history-timeline-node-title').first()).toHaveText('Not Ashamed of the Gospel');
    await expect(page.locator('.history-timeline-node-title').nth(1)).toHaveText('What Advantage Then Hath the Jew');
    await expect(page.locator('.history-timeline-node-title').nth(2)).toHaveText('Abraham Believed God');
    await page.locator('.history-timeline-node').nth(1).click();
    await expect(page).toHaveURL(/\/biblical-history\/romans-what-advantage-then-hath-the-jew$/);
    await expect(page.getByRole('heading', { level: 1, name: 'What Advantage Then Hath the Jew' })).toBeVisible();
});
