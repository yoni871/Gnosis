import { test, expect } from '@playwright/test';
import { startFixture } from './fixture';
import { DOCTRINE_DIRECTORY } from '../src/data/doctrineSearch.js';
import { STUDY_DOCTRINE_IDS } from '../src/data/doctrines.js';

let fixture;
test.beforeAll(async () => { fixture = await startFixture(); });
test.afterAll(async () => { await fixture?.close({ endPool: false }); });
test.beforeEach(async ({ context }) => {
    await context.route('https://api.example.invalid/**', async route => {
        const { pathname } = new URL(route.request().url());
        let body = [];
        if (pathname === '/api/books') body = [{ id: 1, name: 'Genesis', chapters: 50 }];
        else if (pathname === '/api/translations') body = [{ abbreviation: 'BSB', name: 'Synthetic BSB' }];
        else if (pathname.startsWith('/api/bible/')) body = [{ verse_number: 1, text: 'Synthetic Scripture fixture' }];
        else if (pathname.endsWith('/chapters')) body = [{ chapter: 1 }];
        await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
    });
});

test('no page violates the content security policy, and public pages preload the header fonts once', async ({ page }) => {
    await page.addInitScript(() => {
        window.__violations = [];
        document.addEventListener('securitypolicyviolation', event => window.__violations.push(`${event.effectiveDirective} ${event.blockedURI}`));
    });
    const fonts = [];
    page.on('request', request => { if (request.url().includes('/fonts/hero/')) fonts.push(new URL(request.url()).pathname); });
    for (const path of ['/', '/about', '/biblical-history', '/biblical-history/creation', '/trace-the-doctrine', '/trace-the-doctrine/salvation', '/login', '/bible/Genesis/1']) {
        fonts.length = 0;
        await page.goto(fixture.origin + path);
        await expect(page.locator('#root')).not.toBeEmpty();
        await page.evaluate(() => document.fonts.ready);
        expect(await page.evaluate(() => window.__violations), path).toEqual([]);
        const isPublic = !/^\/(login|bible)/.test(path);
        await expect(page.locator('head link[rel="preload"][as="font"]'), path).toHaveCount(isPublic ? 2 : 0);
        if (isPublic) {
            for (const font of ['cormorant-garamond-latin-600', 'inter-latin-variable']) {
                expect(fonts.filter(url => url.includes(font)), `${path} ${font}`).toHaveLength(1);
            }
        }
    }
});

test('the reader header stays on one line without overlap from tablet to desktop', async ({ page }) => {
    await page.goto(`${fixture.origin}/bible/Genesis/1`);
    await expect(page.getByText('Synthetic Scripture fixture').first()).toBeVisible();
    for (const width of [768, 820, 900, 970, 1000, 1023, 1024, 1099, 1100, 1280]) {
        await page.setViewportSize({ width, height: 800 });
        const problems = await page.evaluate(() => {
            const found = [];
            const header = document.querySelector('header');
            const [logo, controls] = header.children;
            const visible = [logo, ...controls.children].filter(el => el.getBoundingClientRect().width > 0);
            visible.forEach((el, i) => {
                const next = visible[i + 1];
                if (next && el.getBoundingClientRect().right > next.getBoundingClientRect().left + 0.5) found.push(`item ${i} overlaps the next`);
            });
            if (visible.at(-1).getBoundingClientRect().right > innerWidth) found.push('runs off the screen');
            if (header.scrollWidth > header.clientWidth) found.push('header overflows');
            for (const el of header.querySelectorAll('p, a[href="/login"], a[href="/register"]')) {
                if (!el.getBoundingClientRect().width) continue;
                const range = document.createRange(); range.selectNodeContents(el);
                if (new Set([...range.getClientRects()].map(r => Math.round(r.top))).size > 1) found.push(`"${el.textContent.trim()}" wraps`);
            }
            const search = header.querySelector('input');
            if (search.getBoundingClientRect().width < 60) found.push(`search is only ${search.getBoundingClientRect().width}px`);
            return found;
        });
        expect(problems, `${width}px`).toEqual([]);
    }
});

test('every available doctrine study opens from its card', async ({ page }) => {
    await page.goto(`${fixture.origin}/trace-the-doctrine`);
    // By default only the featured studies show; the rest appear through search.
    await expect(page.locator('a.doctrine-card')).toHaveCount(2);
    const featured = await page.locator('a.doctrine-card').evaluateAll(links => links.map(link => link.getAttribute('href')));
    expect(featured).toEqual(['/trace-the-doctrine/trinity', '/trace-the-doctrine/salvation']);
    const published = new Set(STUDY_DOCTRINE_IDS);
    const cards = DOCTRINE_DIRECTORY
        .filter(doctrine => published.has(doctrine.id))
        .map(doctrine => ({ href: `/trace-the-doctrine/${doctrine.id}`, title: doctrine.title }));
    expect(cards).toHaveLength(23);
    expect(cards.at(-1)).toEqual({ href: '/trace-the-doctrine/marriage-family', title: 'Marriage and Family: One Flesh, One Household' });
    for (const { href, title } of cards) {
        await page.goto(fixture.origin + href);
        await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible();
        await expect(page.locator('.doctrine-workspace')).toBeVisible();
        // Every linked study has published content, not the empty state.
        await expect(page.getByText('No passages yet'), href).toHaveCount(0);
    }
});

test('Doctrine search filters by keyboard, and results open their study', async ({ page }) => {
    for (const width of [320, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(`${fixture.origin}/trace-the-doctrine`);
        await expect(page.locator('.doctrine-card')).toHaveCount(2);
        await expect(page.locator('a.doctrine-card')).toHaveCount(2);
        const search = page.getByRole('searchbox', { name: 'Search doctrines' });
        await search.focus();
        await page.keyboard.type('ethics');
        await expect(page.locator('.doctrine-card')).toHaveCount(1);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await page.keyboard.press('Tab');
        await expect(page.getByRole('button', { name: 'Clear search' })).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(page.locator('a.doctrine-card')).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(page).toHaveURL(/\/trace-the-doctrine\/ethics/);
        await expect(page.getByRole('heading', { level: 1, name: 'Ethics: Love God, Love Neighbour' })).toBeVisible();
    }
});

// Playwright's own visibility checks ignore opacity, so a faded-out element
// passes toBeVisible(). This multiplies opacity up the tree instead.
const opacityOf = locator => locator.evaluate(element => {
    let opacity = 1;
    for (let node = element; node; node = node.parentElement) opacity *= Number(getComputedStyle(node).opacity);
    return opacity;
});

async function expectDirectoryVisible(page, width, theme) {
    const at = `${width}px ${theme}`;
    await page.setViewportSize({ width, height: 800 });
    // A fresh load each time: the reveal happens once per visit.
    await page.goto(`${fixture.origin}/trace-the-doctrine`);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expect(page.locator('.doctrine-card')).toHaveCount(2);
    // Scroll like a reader, so the reveal has to work by itself.
    await page.evaluate(() => scrollTo(0, document.querySelector('#doctrines').offsetTop - 200));
    await expect.poll(() => opacityOf(page.getByRole('searchbox', { name: 'Search doctrines' })), { message: `search at ${at}` }).toBe(1);
    await page.locator('.doctrine-card').last().scrollIntoViewIfNeeded();
    const hiddenCards = () => page.locator('.doctrine-card').evaluateAll(cards => cards.filter(card => {
        for (let node = card; node; node = node.parentElement) if (Number(getComputedStyle(node).opacity) < 1) return true;
        return false;
    }).length);
    await expect.poll(hiddenCards, { message: `hidden cards at ${at}` }).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `overflow at ${at}`).toBe(true);
}

for (const theme of ['light', 'dark']) {
    test(`the Doctrine directory becomes visible at every width (${theme})`, async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await page.addInitScript(value => localStorage.setItem('gnosis-theme', value), theme);
        for (const width of [320, 390, 768, 1000, 1440]) await expectDirectoryVisible(page, width, theme);
    });
}

test('the Doctrine directory is visible with reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(() => localStorage.setItem('gnosis-theme', 'light'));
    await expectDirectoryVisible(page, 320, 'light');
});

test('the Doctrine directory is visible when the browser cannot observe scrolling', async ({ page }) => {
    await page.addInitScript(() => { delete window.IntersectionObserver; });
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto(`${fixture.origin}/trace-the-doctrine`);
    await expect(page.locator('.doctrine-card')).toHaveCount(2);
    expect(await opacityOf(page.getByRole('searchbox', { name: 'Search doctrines' }))).toBe(1);
    expect(await opacityOf(page.locator('.doctrine-card').last())).toBe(1);
});

test('keyboard focus never lands on invisible Doctrine content', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    for (const [width, path] of [[320, '/trace-the-doctrine'], [1440, '/trace-the-doctrine'], [320, '/trace-the-doctrine/sabbath']]) {
        for (const key of ['Tab', 'Shift+Tab']) {
            await page.setViewportSize({ width, height: 800 });
            await page.goto(fixture.origin + path);
            await expect(page.locator('main h1')).toBeVisible();
            let reached = 0;
            for (let step = 0; step < 45; step += 1) {
                await page.keyboard.press(key);
                const focus = await page.evaluate(() => {
                    const element = document.activeElement;
                    if (!element?.closest('main') || element.tagName === 'MAIN') return null;
                    let opacity = 1;
                    // Opacity may still be fading in from the hero's own entrance, so
                    // only the scroll reveal is judged here.
                    for (let node = element; node; node = node.parentElement) if (node.matches('[data-doctrine-reveal]')) opacity *= Number(getComputedStyle(node).opacity);
                    return { opacity, name: (element.getAttribute('aria-label') || element.textContent).trim().slice(0, 40) };
                });
                if (!focus) continue;
                reached += 1;
                expect(focus.opacity, `${key} to "${focus.name}" on ${path} at ${width}px`).toBe(1);
            }
            expect(reached).toBeGreaterThan(3);
        }
    }
});
