import { readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { afterEach, expect, test, vi } from "vitest";
const mock = vi.hoisted(() => ({ conditions: {}, timelines: [], cleanup: null, revert: vi.fn(), refresh: vi.fn(), fail: false }));
vi.mock('gsap/ScrollTrigger', () => ({ ScrollTrigger: { refresh: mock.refresh } }));
vi.mock('gsap', () => ({ gsap: {
    registerPlugin: vi.fn(), set: vi.fn(),
    matchMedia: () => ({
        add: (conditions, callback) => { mock.queries = conditions; mock.cleanup = callback({ conditions: mock.conditions }); },
        revert: () => { mock.cleanup?.(); mock.revert(); },
    }),
    timeline: options => {
        if (mock.fail) throw new Error('initialization failure');
        const timeline = { options, calls: [], scrollTrigger: { kill: vi.fn() } };
        ['fromTo','to','progress','pause'].forEach(method => { timeline[method] = (...args) => { timeline.calls.push([method,...args]); return timeline; }; });
        mock.timelines.push(timeline); return timeline;
    },
} }));
import { mountLandingMotion } from './landingMotion';
afterEach(() => { mock.conditions = {}; mock.timelines = []; mock.cleanup = null; mock.fail = false; vi.clearAllMocks(); document.body.innerHTML = ''; });
function page(desktop = true) {
    mock.conditions = { desktop, mobile: !desktop, reduce: false };
    document.body.innerHTML = `<main><div class="landing-hero-shell"><div class="landing-hero-copy"><a href="/">Explore</a></div></div><section class="landing-study-showcase"><div class="landing-study-showcase-intro"></div><div class="landing-study-showcase-column"><a href="/bible/Genesis/1">Scripture</a></div><div class="landing-study-showcase-column"><a href="/biblical-history">History</a></div><div class="landing-study-showcase-column"><a href="/trace-the-doctrine">Doctrine</a></div></section></main>`;
    return document.querySelector('main');
}
test('only the hero pins on suitable desktops; every chapter scrubs', () => {
    const stop = mountLandingMotion(page());
    expect(mock.timelines.filter(t => t.options.scrollTrigger.pin)).toHaveLength(1);
    expect(mock.timelines[0].options.scrollTrigger.pinSpacing).toBe(false);
    expect(mock.timelines[0].calls.some(call => call[1]?.classList?.contains('landing-hero-img'))).toBe(false);
    expect(mock.timelines.every(t => t.options.scrollTrigger.scrub)).toBe(true);
    expect(mock.queries.desktop).toContain('min-height: 900px');
    expect(mock.queries.desktop).toContain('pointer: fine'); stop();
});
test('mobile and reduced motion never create pins', () => {
    let stop = mountLandingMotion(page(false));
    expect(mock.timelines.some(t => t.options.scrollTrigger.pin)).toBe(false); stop();
    mock.timelines = []; mock.conditions.reduce = true;
    stop = mountLandingMotion(document.querySelector('main'));
    expect(mock.timelines).toHaveLength(0);
    expect(document.querySelector('main')).not.toHaveAttribute('data-scroll-narrative'); stop();
});
test('the unified showcase animates its three columns without a pin', () => {
    const stop = mountLandingMotion(page());
    const showcase = mock.timelines.find(t => t.options.scrollTrigger.trigger.classList.contains('landing-study-showcase'));
    expect(showcase.options.scrollTrigger.pin).toBeUndefined();
    expect(showcase.calls.filter(call => call[0] === 'fromTo' && call[1].classList?.contains('landing-study-showcase-column'))).toHaveLength(3);
    stop();
});
test('keyboard focus releases the relevant pin and makes controls readable', () => {
    const stop = mountLandingMotion(page());
    document.querySelector('.landing-hero-copy a').dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect(mock.timelines[0].scrollTrigger.kill).toHaveBeenCalledWith(true);
    expect(mock.timelines[0].calls).toContainEqual(['progress',1]); stop();
});
test('partial initialization reverts safely to the static page', () => {
    const root = page(); mock.fail = true; const stop = mountLandingMotion(root);
    expect(mock.revert).toHaveBeenCalled();
    expect(root).not.toHaveAttribute('data-scroll-narrative'); stop();
});
test('hero transition surface follows the active theme instead of flashing light', () => {
    const css = readFileSync(join(process.cwd(), 'src/hooks/landingMotion.css'), 'utf8');
    // Both the shell and its transition layer paint the theme-aware token.
    expect(css.match(/background: var\(--bg-landing\);/g)).toHaveLength(2);
    const [light, dark] = readFileSync(join(process.cwd(), 'src/styles/colors.css'), 'utf8').split('[data-theme="dark"]');
    expect(light).toMatch(/--bg-landing: var\(--bg-panel\);/);
    expect(dark).toMatch(/--bg-landing: #383431;/i);
    expect(css).not.toMatch(/landing-hero-shell::after\s*\{[^}]*background:\s*#faf7ef;/s);
});
