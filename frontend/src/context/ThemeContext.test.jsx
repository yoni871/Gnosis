import { useContext } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import ThemeContext, { ThemeProvider } from './ThemeContext';
function Toggle() {
    const { theme, setTheme } = useContext(ThemeContext);
    return <button onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme}</button>;
}
describe('theme persistence', () => {
    it('retains both explicit choices after remounting the application', () => {
        const app = () => <ThemeProvider><Toggle /></ThemeProvider>;
        let view = render(app());
        fireEvent.click(screen.getByText('light'));
        expect(localStorage.getItem('gnosis-theme')).toBe('dark');
        view.unmount();
        view = render(app());
        expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
        fireEvent.click(screen.getByText('dark'));
        view.unmount();
        render(app());
        expect(screen.getByText('light')).toBeInTheDocument();
        expect(localStorage.getItem('gnosis-theme')).toBe('light');
    });
    it('applies dark before React loads and defaults safely with blocked storage', () => {
        const bootstrap = fs.readFileSync('public/theme-init.js', 'utf8');
        localStorage.setItem('gnosis-theme', 'dark');
        Function(bootstrap)();
        expect(document.documentElement.dataset.theme).toBe('dark');
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
        Function(bootstrap)();
        render(<ThemeProvider><Toggle /></ThemeProvider>);
        fireEvent.click(screen.getByText('light'));
        expect(document.documentElement.dataset.theme).toBe('dark');
    });
});

describe('font preload', () => {
    const FONTS = ['/fonts/hero/cormorant-garamond-latin-600.woff2', '/fonts/hero/inter-latin-variable.woff2'];
    const preloads = (path) => {
        document.head.querySelectorAll('link[rel="preload"]').forEach((link) => link.remove());
        window.history.replaceState(null, '', path);
        Function(fs.readFileSync('public/theme-init.js', 'utf8'))();
        return [...document.head.querySelectorAll('link[rel="preload"]')];
    };
    it('preloads the shared header faces on public pages, matching the stylesheet', () => {
        const css = fs.readFileSync('src/components/LandingNavbar.css', 'utf8');
        for (const path of ['/', '/about', '/biblical-history/creation', '/trace-the-doctrine/trinity']) {
            const links = preloads(path);
            expect(links.map((link) => link.getAttribute('href')), path).toEqual(FONTS);
            for (const link of links) expect({ as: link.as, type: link.type, crossOrigin: link.crossOrigin }).toEqual({ as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' });
        }
        for (const font of FONTS) expect(css).toContain(`url("${font}")`);
    });
    it('skips app routes that never render the public header', () => {
        for (const path of ['/bible/Genesis/1', '/search', '/login', '/register', '/sessions']) expect(preloads(path), path).toHaveLength(0);
    });
    it('keeps index.html free of executable inline scripts, which the security policy blocks', () => {
        const html = fs.readFileSync('index.html', 'utf8');
        const parsed = new DOMParser().parseFromString(html, 'text/html');
        const inline = [...parsed.querySelectorAll('script')]
            .filter((script) => !script.hasAttribute('src') && script.type !== 'application/ld+json');
        expect(inline).toEqual([]);
    });
});
