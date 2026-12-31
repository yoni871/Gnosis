import { test, expect } from '@playwright/test';
import { startFixture } from './fixture';

let fixture;
test.beforeAll(async () => { fixture = await startFixture(); });
test.afterAll(async () => { await fixture?.close({ endPool: false }); });

// The shared header uses one gutter on every public route, so navigation never
// shifts between pages. On phones the History home content shares that gutter.
test('Public navigation keeps one gutter on every route at desktop and mobile widths', async ({ page }) => {
    for (const width of [320, 390, 1440]) {
        await page.setViewportSize({ width, height: 800 });
        const gutter = Math.min(56, Math.max(24, width * 0.032));
        for (const route of ['/biblical-history', '/biblical-history/creation', '/', '/about', '/trace-the-doctrine', '/trace-the-doctrine/salvation']) {
            await page.goto(fixture.origin + route);
            await expect(page.locator('.landing-header').getByRole('link', { name: 'Gnosis home' })).toBeVisible();
            const layout = await page.evaluate(() => {
                const edge = selector => document.querySelector(selector).getBoundingClientRect();
                const hero = document.querySelector('.history-hero-inner');
                return {
                    logoLeft: edge('.landing-logo').left,
                    actionRight: edge(window.innerWidth >= 1100 ? '.landing-nav-actions' : '.landing-menu-button').right,
                    contentLeft: hero && hero.getBoundingClientRect().left + parseFloat(getComputedStyle(hero).paddingLeft),
                };
            });
            const at = `${route} at ${width}px`;
            expect(Math.abs(layout.logoLeft - gutter), at).toBeLessThanOrEqual(1);
            expect(Math.abs(layout.actionRight - (width - gutter)), at).toBeLessThanOrEqual(1);
            if (route === '/biblical-history' && width < 768) expect(Math.abs(layout.logoLeft - layout.contentLeft), at).toBeLessThanOrEqual(1);
        }
    }
});

test('History timeline replaces its route and keeps direct-link parameters', async ({ page }) => {
    for (const width of [320, 390, 1440]) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(`${fixture.origin}/about`);
        await page.goto(`${fixture.origin}/biblical-history/creation?source=qa#context`);
        await page.locator('.history-timeline-node').nth(1).click();
        await expect(page).toHaveURL(/\/biblical-history\/adam-and-eve\?source=qa#context$/);
        await page.reload();
        await expect(page.getByRole('heading', { level: 1, name: 'Adam and Eve' })).toBeVisible();
        await page.goBack();
        await expect(page).toHaveURL(/\/about$/);
        await page.goForward();
        await expect(page).toHaveURL(/\/biblical-history\/adam-and-eve\?source=qa#context$/);
    }
});

test('published Context accordions are present and initially collapsed at desktop and mobile widths', async ({ page }) => {
    const slugs = [
        'psalms-moses-yahweh-reigns-and-the-history-psalms',
        'psalms-penitence-and-trust',
        'psalms-the-return-and-the-egyptian-hallel',
        'psalms-worship-judgment-and-repentance',
    ];
    for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 800 });
        for (const slug of slugs) {
            await page.goto(`${fixture.origin}/biblical-history/${slug}`);
            await page.getByRole('tab', { name: 'Context' }).click();
            const buttons = page.locator('.history-ancient-subsection button');
            await expect(buttons.first()).toBeVisible();
            expect(await buttons.count()).toBeGreaterThan(0);
            for (const button of await buttons.all()) await expect(button).toHaveAttribute('aria-expanded', 'false');
            await buttons.first().click();
            await expect(buttons.first()).toHaveAttribute('aria-expanded', 'true');
        }
    }
});

test('Trace the Doctrine timeline replaces its URL and restores selection on refresh', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto(`${fixture.origin}/trace-the-doctrine`);
    await page.goto(`${fixture.origin}/trace-the-doctrine/trinity?source=qa`);
    await page.locator('.doctrine-timeline-node').nth(1).click();
    await expect(page).toHaveURL(/\/trace-the-doctrine\/trinity\?source=qa&passage=gen-1-26&interpretation=/);
    await expect(page.locator('.doctrine-timeline-node').nth(1)).toHaveAttribute('aria-current', 'true');
    await page.reload();
    await expect(page.locator('.doctrine-timeline-node').nth(1)).toHaveAttribute('aria-current', 'true');
    await page.goBack();
    await expect(page).toHaveURL(/\/trace-the-doctrine$/);
    await page.goForward();
    await expect(page.locator('.doctrine-timeline-node').nth(1)).toHaveAttribute('aria-current', 'true');
});

test('Trinity title aligns with Scripture and bottom timeline leaves both desktop panels independently scrollable', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 360 });
    await page.goto(`${fixture.origin}/trace-the-doctrine/trinity`);
    await expect(page.getByRole('heading', { level: 1, name: 'The Trinity' })).toBeVisible();
    await expect(page.locator('.doctrine-scripture-panel')).toBeVisible();
    await expect(page.locator('.doctrine-interpretation-panel')).toBeVisible();
    await expect(page.locator('.doctrine-timeline')).toBeVisible();
    const layout = await page.evaluate(() => {
        const title = document.querySelector('.doctrine-study-head');
        const scripture = document.querySelector('.doctrine-scripture-panel');
        const interpretation = document.querySelector('.doctrine-interpretation-panel');
        const timeline = document.querySelector('.doctrine-timeline');
        scripture.scrollTop = 50;
        const scripturePosition = scripture.scrollTop;
        interpretation.scrollTop = 50;
        return {
            titleLeft: title.getBoundingClientRect().left + parseFloat(getComputedStyle(title).paddingLeft),
            titleHeight: title.getBoundingClientRect().height,
            titleSurface: getComputedStyle(title).backgroundColor,
            readingSurface: getComputedStyle(document.querySelector('.doctrine-study-workspace-wrap')).backgroundColor,
            dockSurface: getComputedStyle(timeline).backgroundColor,
            scriptureLeft: scripture.getBoundingClientRect().left + parseFloat(getComputedStyle(scripture).paddingLeft),
            scriptureWidth: scripture.getBoundingClientRect().width,
            workspaceWidth: document.querySelector('.doctrine-workspace').getBoundingClientRect().width,
            scriptureRight: scripture.getBoundingClientRect().right,
            interpretationRight: interpretation.getBoundingClientRect().right,
            timelineTop: timeline.getBoundingClientRect().top,
            timelineHeight: timeline.getBoundingClientRect().height,
            panelBottom: Math.max(scripture.getBoundingClientRect().bottom, interpretation.getBoundingClientRect().bottom),
            timelineWidth: timeline.getBoundingClientRect().width,
            scriptureOverflow: getComputedStyle(scripture).overflowY,
            interpretationOverflow: getComputedStyle(interpretation).overflowY,
            scripturePosition,
            scriptureAfterInterpretationScroll: scripture.scrollTop,
            interpretationPosition: interpretation.scrollTop,
        };
    });
    expect(Math.abs(layout.titleLeft - layout.scriptureLeft)).toBeLessThanOrEqual(1);
    expect(layout.titleHeight).toBeGreaterThanOrEqual(60);
    expect(layout.titleHeight).toBeLessThanOrEqual(70);
    expect(layout.timelineHeight).toBeGreaterThanOrEqual(75);
    // 13-entry fathers set wraps some node names to two lines.
    expect(layout.timelineHeight).toBeLessThanOrEqual(105);
    expect(new Set([layout.titleSurface, layout.readingSurface, layout.dockSurface]).size).toBe(3);
    expect(layout.scriptureWidth / layout.workspaceWidth).toBeCloseTo(0.45, 2);
    expect(layout.timelineTop).toBeGreaterThanOrEqual(layout.panelBottom - 1);
    expect(layout.timelineWidth).toBeGreaterThan(layout.scriptureRight - layout.scriptureLeft);
    expect(layout.timelineWidth).toBeGreaterThanOrEqual(layout.interpretationRight - 1);
    expect(layout.scriptureOverflow).toBe('auto');
    expect(layout.interpretationOverflow).toBe('auto');
    expect(layout.scripturePosition).toBeGreaterThan(0);
    expect(layout.interpretationPosition).toBeGreaterThan(0);
    expect(layout.scriptureAfterInterpretationScroll).toBe(layout.scripturePosition);
    const lightBackground = await page.locator('.doctrine-study').evaluate((element) => getComputedStyle(element).backgroundColor);
    await page.evaluate(() => localStorage.setItem('gnosis-theme', 'dark'));
    await page.reload();
    await expect(page.locator('.doctrine-timeline')).toBeVisible();
    const darkLayout = await page.evaluate(() => ({
        background: getComputedStyle(document.querySelector('.doctrine-study')).backgroundColor,
        timelineTop: document.querySelector('.doctrine-timeline').getBoundingClientRect().top,
        panelBottom: document.querySelector('.doctrine-scripture-panel').getBoundingClientRect().bottom,
    }));
    expect(darkLayout.background).not.toBe(lightBackground);
    expect(darkLayout.timelineTop).toBeGreaterThanOrEqual(darkLayout.panelBottom - 1);
    await page.getByRole('link', { name: 'All Doctrines' }).click();
    await expect(page).toHaveURL(/\/trace-the-doctrine$/);
});

test('Trinity mobile header and timeline stay docked without hiding reading controls', async ({ page }) => {
    for (const width of [390, 768]) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(`${fixture.origin}/trace-the-doctrine/trinity`);
        await expect(page.locator('.doctrine-scripture-panel')).toBeVisible();
        await expect(page.locator('.doctrine-interpretation-panel')).toBeVisible();
        await expect(page.locator('.doctrine-timeline')).toBeVisible();
        await expect(page.getByRole('link', { name: 'All Doctrines' })).toBeVisible();
        await page.getByRole('button', { name: 'Show verse' }).click();
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await page.waitForTimeout(350);
        const layout = await page.evaluate(() => {
            const site = document.querySelector('.landing-header').getBoundingClientRect();
            const title = document.querySelector('.doctrine-study-head').getBoundingClientRect();
            const dock = document.querySelector('.doctrine-timeline').getBoundingClientRect();
            const nav = document.querySelector('.doctrine-scripture-nav').getBoundingClientRect();
            return {
                siteTop: site.top, titleTop: title.top, siteBottom: site.bottom,
                dockBottom: dock.bottom, dockWidth: dock.width, navBottom: nav.bottom,
                dockTop: dock.top, viewportHeight: innerHeight,
                dockPosition: getComputedStyle(document.querySelector('.doctrine-timeline')).position,
            };
        });
        expect(layout.siteTop).toBeGreaterThanOrEqual(-1);
        expect(Math.abs(layout.titleTop - layout.siteBottom)).toBeLessThanOrEqual(1);
        expect(layout.dockPosition).toBe('fixed');
        expect(Math.abs(layout.dockBottom - layout.viewportHeight)).toBeLessThanOrEqual(1);
        expect(layout.dockWidth).toBeGreaterThanOrEqual(width - 1);
        expect(layout.navBottom).toBeLessThanOrEqual(layout.dockTop - 1);
        const lightDock = await page.locator('.doctrine-timeline').evaluate((element) => getComputedStyle(element).backgroundColor);
        await page.evaluate(() => localStorage.setItem('gnosis-theme', 'dark'));
        await page.reload();
        const darkDock = await page.locator('.doctrine-timeline').evaluate((element) => getComputedStyle(element).backgroundColor);
        expect(darkDock).not.toBe(lightDock);
        await page.evaluate(() => localStorage.setItem('gnosis-theme', 'light'));
    }
});

test('Trinity passage picker supports keyboard selection and preserves URL parameters', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 800 });
    await page.goto(`${fixture.origin}/trace-the-doctrine/trinity?source=qa`);
    const trigger = page.getByRole('button', { name: /^Passage:/ });
    await trigger.focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('listbox', { name: 'Passage' })).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('option', { name: /Genesis 18:1/ })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/source=qa&passage=gen-18-1/);
    await expect(page.getByRole('heading', { name: 'Genesis 18:1–15' })).toBeFocused();
    await expect(page.getByRole('listbox', { name: 'Passage' })).toHaveCount(0);
    const version = page.getByRole('button', { name: 'Translation: KJV' });
    await expect(version).toBeVisible();
    expect(await version.evaluate((element) => getComputedStyle(element).borderRadius)).toBe('9px');
    const lightBorder = await version.evaluate((element) => getComputedStyle(element).borderColor);
    await page.evaluate(() => localStorage.setItem('gnosis-theme', 'dark'));
    await page.reload();
    await expect(page.getByRole('button', { name: /^Passage: Genesis 18/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Translation: KJV' })).toBeVisible();
    const darkBorder = await page.getByRole('button', { name: 'Translation: KJV' }).evaluate((element) => getComputedStyle(element).borderColor);
    expect(darkBorder).not.toBe(lightBorder);
});

test('Trinity opened translation menu is anchored and styled in both themes and layouts', async ({ page }, testInfo) => {
    await page.route('**/api/translations', (route) => route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify([
            { abbreviation: 'KJV', name: 'King James Version' },
            { abbreviation: 'ESV', name: 'English Standard Version' },
        ]),
    }));
    for (const [width, theme] of [[1440, 'light'], [390, 'dark']]) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(`${fixture.origin}/trace-the-doctrine/trinity`);
        await page.evaluate((value) => localStorage.setItem('gnosis-theme', value), theme);
        await page.reload();
        if (width < 1024) await page.getByRole('button', { name: 'Show verse' }).click();
        const trigger = page.getByRole('button', { name: 'Translation: KJV' });
        await expect(trigger).toBeVisible();
        await trigger.click();
        const menu = page.getByRole('listbox', { name: 'Translation' });
        await expect(menu).toBeVisible();
        const kjv = menu.getByRole('option', { name: /KJV/ });
        const esv = menu.getByRole('option', { name: /ESV/ });
        await expect(kjv).toHaveAttribute('aria-selected', 'true');
        const beforeHover = await esv.evaluate((element) => getComputedStyle(element).backgroundColor);
        await esv.hover();
        const afterHover = await esv.evaluate((element) => getComputedStyle(element).backgroundColor);
        expect(afterHover).not.toBe(beforeHover);
        const layout = await page.evaluate(() => {
            const trigger = document.querySelector('.doctrine-translation-trigger').getBoundingClientRect();
            const menu = document.querySelector('.doctrine-translation-listbox').getBoundingClientRect();
            const menuStyle = getComputedStyle(document.querySelector('.doctrine-translation-listbox'));
            const selectedStyle = getComputedStyle(document.querySelector('.doctrine-translation-option[aria-selected="true"]'));
            return { gap: menu.top - trigger.bottom, leftDelta: menu.left - trigger.left,
                rightDelta: menu.right - trigger.right,
                menuBackground: menuStyle.backgroundColor, selectedBackground: selectedStyle.backgroundColor,
                menuBorder: menuStyle.borderTopWidth, menuWidth: menu.width };
        });
        expect(layout.gap).toBeGreaterThanOrEqual(0);
        expect(layout.gap).toBeLessThanOrEqual(5);
        expect(Math.abs(width < 1024 ? layout.rightDelta : layout.leftDelta)).toBeLessThanOrEqual(1);
        expect(layout.menuBackground).not.toBe('rgb(255, 255, 255)');
        expect(layout.selectedBackground).not.toBe(layout.menuBackground);
        expect(layout.menuBorder).toBe('1px');
        expect(layout.menuWidth).toBeGreaterThanOrEqual(220);
        await page.screenshot({ path: testInfo.outputPath(`translation-menu-${width}-${theme}.png`) });
    }
    await page.setViewportSize({ width: 1440, height: 360 });
    await page.goto(`${fixture.origin}/trace-the-doctrine/trinity`);
    await page.getByRole('button', { name: 'Translation: KJV' }).click();
    await page.getByRole('option', { name: /ESV/ }).click();
    await expect(page.getByRole('button', { name: 'Translation: ESV' })).toBeVisible();
});

test('History pages omit the header action across books, layouts, and themes', async ({ page }) => {
    for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 800 });
        for (const theme of ['light', 'dark']) {
            await page.goto(`${fixture.origin}/biblical-history`);
            await page.evaluate((value) => localStorage.setItem('gnosis-theme', value), theme);
            for (const [slug, title] of [
                ['', 'Discover the History'],
                ['/creation', 'Creation'],
                ['/oppression-and-moses-early-life', "Israel's Oppression and Moses' Early Life"],
                ['/leviticus-sacrificial-system', 'The Sacrificial System'],
            ]) {
                await page.goto(`${fixture.origin}/biblical-history${slug}`);
                await expect(page.getByRole('heading', { level: 1, name: new RegExp(title) })).toBeVisible();
                await expect(page.locator('.landing-header').getByRole('link', { name: /Start Exploring/ })).toHaveCount(0);
                await expect(page.locator('.landing-header').getByRole('link', { name: 'Gnosis home' })).toBeVisible();
            }
        }
    }
});

for (const width of [320, 390]) {
    test(`History reader stays anchored with sticky headers at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.goto(`${fixture.origin}/biblical-history/creation`);
        const dock = page.locator('.history-timeline-dock');
        await expect(dock).toBeVisible();
        await page.evaluate(() => window.scrollTo(0, 350));
        const layout = await page.evaluate(() => {
            const main = document.querySelector('.history-event-root > .public-page');
            const sub = document.querySelector('.history-study-header');
            const timeline = document.querySelector('.history-timeline-dock');
            return {
                mainPosition: getComputedStyle(main).position,
                subPosition: getComputedStyle(sub).position,
                mainTop: main.getBoundingClientRect().top,
                subTop: sub.getBoundingClientRect().top,
                dockBottom: timeline.getBoundingClientRect().bottom,
                viewport: innerHeight,
            };
        });
        expect(layout.mainPosition).toBe('sticky');
        expect(layout.subPosition).toBe('sticky');
        expect(layout.mainTop).toBeGreaterThanOrEqual(-1);
        expect(layout.subTop).toBeGreaterThanOrEqual(62);
        expect(Math.abs(layout.dockBottom - layout.viewport)).toBeLessThanOrEqual(1);
        expect(await page.locator('.history-timeline-node').first().evaluate(node => getComputedStyle(node).transitionDuration)).toBe('0s');

        await page.evaluate(() => window.scrollTo(0, 900));
        const tabPosition = await page.evaluate(() => {
            const tabs = document.querySelector('.history-event-nav--mobile');
            const header = document.querySelector('.history-study-header');
            return { tabs: tabs.getBoundingClientRect().top, header: header.getBoundingClientRect().bottom, position: getComputedStyle(tabs).position };
        });
        expect(tabPosition.position).toBe('sticky');
        expect(Math.abs(tabPosition.tabs - tabPosition.header)).toBeLessThanOrEqual(2);
        await page.getByRole('tab', { name: 'Context' }).click();
        await expect(page.getByRole('tab', { name: 'Context' })).toHaveAttribute('aria-selected', 'true');
        expect(Math.abs((await page.locator('.history-event-nav--mobile').boundingBox()).y - tabPosition.tabs)).toBeLessThanOrEqual(2);

        await page.locator('.history-timeline-node').nth(1).click();
        await expect(page).toHaveURL(/\/biblical-history\/adam-and-eve$/);
        // The URL changes before the keyed study finishes remounting. Wait
        // for the destination's dock, not a detached outgoing DOM node.
        await expect(page.getByRole('heading', { level: 1, name: 'Adam and Eve' })).toBeVisible();
        await expect(dock.locator('.history-timeline-node--current')).toContainText('Adam and Eve');
        await expect(dock).toBeVisible();
        const bottomAfterNavigation = await dock.evaluate(node => node.getBoundingClientRect().bottom);
        expect(Math.abs(bottomAfterNavigation - 800)).toBeLessThanOrEqual(1);
        const headerTops = await page.evaluate(() => ({
            main: document.querySelector('.history-event-root > .public-page').getBoundingClientRect().top,
            sub: document.querySelector('.history-study-header').getBoundingClientRect().top,
        }));
        expect(headerTops.main).toBeGreaterThanOrEqual(-1);
        expect(headerTops.sub).toBeGreaterThanOrEqual(62);

        await page.locator('.history-scripture-button').click();
        const sheet = page.locator('.history-study-body > .history-scripture-companion');
        await expect(sheet).toBeVisible();
        expect(Math.abs((await page.locator('.history-event-nav--mobile').boundingBox()).y - tabPosition.tabs)).toBeLessThanOrEqual(2);
        expect(Math.abs((await sheet.boundingBox()).height - 400)).toBeLessThanOrEqual(1);
        await expect(dock).toBeHidden();
        expect(await sheet.locator('.history-scripture-companion-body').evaluate(node => getComputedStyle(node).overflowY)).toBe('auto');
        await sheet.getByRole('button', { name: 'Close Scripture companion' }).click();
        await expect(sheet).toBeHidden();
        await expect(dock).toBeVisible();
        expect(Math.abs((await dock.evaluate(node => node.getBoundingClientRect().bottom)) - 800)).toBeLessThanOrEqual(1);
    });
}

test('desktop History keeps article and Scripture in independent reading columns', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 800 });
    await page.goto(`${fixture.origin}/biblical-history/creation`);
    const article = page.locator('.history-study-content');
    const scripture = page.locator('.history-study-body > .history-scripture-companion');
    await expect(scripture).toBeVisible();
    const articleWidth = (await article.boundingBox()).width;
    const scriptureWidth = (await scripture.boundingBox()).width;
    expect(articleWidth / (articleWidth + scriptureWidth)).toBeGreaterThan(0.55);
    expect(articleWidth / (articleWidth + scriptureWidth)).toBeLessThan(0.60);
    const workspace = await page.locator('.history-event-page').boundingBox();
    expect(workspace.width).toBeGreaterThan(1380);
    expect((await page.locator('.history-study-content [role="tabpanel"]').boundingBox()).width).toBeLessThan(750);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await article.evaluate(node => getComputedStyle(node).overflowY)).toBe('auto');
    expect(await scripture.locator('.history-scripture-companion-body').evaluate(node => getComputedStyle(node).overflowY)).toBe('auto');
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toHaveCount(0);
    const timeline = page.locator('.history-timeline-node');
    await expect(timeline).toHaveCount(14);
    await expect(page.getByText('Upcoming', { exact: true })).toHaveCount(0);
    expect(await timeline.first().evaluate(node => getComputedStyle(node).transitionDuration)).not.toBe('0s');
    await page.evaluate(() => localStorage.setItem('gnosis-theme', 'dark'));
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(scripture).toBeVisible();
});

test('timeline uses direct repositioning for distant and rapid selections', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`${fixture.origin}/biblical-history/creation`);
    await page.evaluate(() => {
        window.__historyTimelineScrolls = [];
        const original = HTMLElement.prototype.scrollTo;
        HTMLElement.prototype.scrollTo = function(options) {
            if (this.classList.contains('history-timeline-strip')) window.__historyTimelineScrolls.push(options);
            return original.call(this, options);
        };
    });
    const pageY = await page.evaluate(() => scrollY);
    for (const [key, slug, title] of [
        ['End', 'joseph-and-israel-in-egypt', 'Joseph and Israel in Egypt'],
        ['Home', 'creation', 'Creation'],
        ['End', 'joseph-and-israel-in-egypt', 'Joseph and Israel in Egypt'],
    ]) {
        await page.locator('.history-timeline-node--current').press(key);
        await expect(page).toHaveURL(new RegExp(`/biblical-history/${slug}$`));
        // The URL updates before the keyed study remount commits, so the
        // --current node can still be the previous entry's (soon detached)
        // DOM node. Wait for the committed current entry before the next
        // key press, or the press can land on the detached node and be lost.
        await expect(page.locator('.history-timeline-node--current')).toContainText(title);
        await expect(page.locator('.history-timeline-node--current')).toBeVisible();
        expect(Math.abs((await page.evaluate(() => scrollY)) - pageY)).toBeLessThanOrEqual(1);
    }
    const scrolls = await page.evaluate(() => window.__historyTimelineScrolls);
    expect(scrolls.length).toBeGreaterThan(0);
    expect(scrolls.every((options) => options.behavior === 'auto')).toBe(true);
    await page.goto(`${fixture.origin}/biblical-history/oppression-and-moses-early-life`);
    await expect(page.locator('.history-timeline').getByText('Category', { exact: true })).toHaveCount(0);
    await expect(page.locator('.history-timeline-node').first()).toHaveAttribute('aria-label', /Category/);
});

test('timeline moves a nearby offscreen item smoothly with ordinary motion', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(`${fixture.origin}/biblical-history/creation`);
    await page.evaluate(() => {
        window.__historyTimelineScrolls = [];
        const original = HTMLElement.prototype.scrollTo;
        HTMLElement.prototype.scrollTo = function(options) {
            if (this.classList.contains('history-timeline-strip')) window.__historyTimelineScrolls.push(options);
            return original.call(this, options);
        };
    });
    for (const [slug, title] of [
        ['adam-and-eve', 'Adam and Eve'],
        ['cain-and-abel', 'Cain and Abel'],
        ['cains-descendants', "Cain's Descendants"],
    ]) {
        await page.locator('.history-timeline-node--current').focus();
        await page.keyboard.press('ArrowRight');
        await expect(page).toHaveURL(new RegExp(`/biblical-history/${slug}$`));
        await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
    }
    expect((await page.evaluate(() => window.__historyTimelineScrolls)).some((options) => options.behavior === 'smooth')).toBe(true);
});

test('book buttons open first published studies and old links keep their destination', async ({ page }) => {
    for (const [book, slug, title] of [
        ['genesis', 'creation', 'Creation'],
        ['exodus', 'oppression-and-moses-early-life', "Israel's Oppression and Moses' Early Life"],
        ['leviticus', 'leviticus-sacrificial-system', 'The Sacrificial System'],
    ]) {
        await page.goto(`${fixture.origin}/biblical-history#history-books`);
        await expect(page.locator('.landing-header').getByRole('link', { name: /Start Exploring/ })).toHaveCount(0);
        const browse = page.locator('.history-browse-books');
        // A click can be lost while the page is still settling under load
        // (reveal motion moving the button); retry until expanded, checking
        // state first so a landed click is never toggled back closed.
        await expect(async () => {
            if (await browse.getAttribute('aria-expanded') !== 'true') await browse.click();
            await expect(browse).toHaveAttribute('aria-expanded', 'true', { timeout: 1000 });
        }).toPass({ timeout: 10000 });
        const link = page.locator(`[data-history-book="${book}"]`);
        await expect(link).toHaveText(book[0].toUpperCase() + book.slice(1));
        await link.click();
        await expect(page).toHaveURL(new RegExp(`/biblical-history/${slug}$`));
        await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
        await page.goBack();
        await expect(page).toHaveURL(/\/biblical-history#history-books$/);
        await page.goForward();
        await expect(page).toHaveURL(new RegExp(`/biblical-history/${slug}$`));
        await page.goto(`${fixture.origin}/biblical-history/${book}/${slug}?from=old#context`);
        await expect(page).toHaveURL(new RegExp(`/biblical-history/${slug}\\?from=old#context$`));
    }
});
