import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { expect, test, vi } from 'vitest';
import { ThemeProvider } from '../context/ThemeContext';
import AuthContext from '../context/AuthContext';
import LandingFooter from './LandingFooter';

function renderFooter(auth = { user: null, isAuthLoading: false }) {
    return render(<MemoryRouter><ThemeProvider><AuthContext.Provider value={auth}>
        <LandingFooter />
    </AuthContext.Provider></ThemeProvider></MemoryRouter>);
}

test('footer links to the published study sections', () => {
    renderFooter();
    expect(screen.getByRole('link', { name: 'Biblical History' })).toHaveAttribute('href', '/biblical-history');
    expect(screen.getByRole('link', { name: 'Trace the Doctrine' })).toHaveAttribute('href', '/trace-the-doctrine');
    expect(screen.getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms');
});

test.each([false, true])('footer logo scrolls to top (reduced motion: %s)', async (reducedMotion) => {
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: reducedMotion })));
    renderFooter();
    await userEvent.setup().click(screen.getByRole('link', { name: 'Gnosis home' }));
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: reducedMotion ? 'instant' : 'smooth' }));
});

test('footer theme toggle switches between light and dark', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem('gnosis-theme', 'light');
    renderFooter();
    await user.click(screen.getByRole('button', { name: 'Switch to dark theme' }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    await user.click(screen.getByRole('button', { name: 'Switch to light theme' }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
});

test.each([
    [{ user: null, isAuthLoading: false }, true],
    [{ user: null, isAuthLoading: true }, false],
    [{ user: { id: 1 }, isAuthLoading: false }, false],
])('footer account links follow authentication state (%j)', (auth, visible) => {
    renderFooter(auth);
    for (const name of ['Sign In', 'Create Account']) {
        expect(Boolean(screen.queryByRole('link', { name }))).toBe(visible);
    }
});
