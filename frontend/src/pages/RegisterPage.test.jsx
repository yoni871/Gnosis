import { useContext } from 'react';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { expect, test, vi } from 'vitest';
import AuthContext, { AuthProvider } from '../context/AuthContext';
import RegisterPage from './RegisterPage';

const profile = { id: 8, first_name: 'Synthetic', last_name: 'Reader', email: 'reader@example.invalid' };
function deferred() {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
}
function response(body, status = 200) {
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
async function settle(request, value, fail = false) {
    await act(async () => {
        if (fail) request.reject(value); else request.resolve(value);
        await request.promise.catch(() => {});
    });
}
function State() {
    const { user, token, isAuthLoading, logout } = useContext(AuthContext);
    const location = useLocation();
    return <>
        <output data-testid="location">{location.pathname}</output>
        <output data-testid="state">{JSON.stringify({ user, token, isAuthLoading })}</output>
        <button onClick={logout}>Log out test session</button>
    </>;
}
function mount({ registrationEnabled = true, inviteOnly = false } = {}) {
    const requests = fetch;
    vi.stubGlobal('fetch', (url, options) => {
        if (String(url).endsWith('/auth/refresh')) return Promise.resolve(response({ error: 'No session', code: 'SESSION_INVALID' }, 401));
        if (String(url).endsWith('/auth/registration-status')) return registrationEnabled === null
            ? Promise.reject(new Error('Synthetic status failure'))
            : Promise.resolve(response(inviteOnly ? { enabled: false, inviteOnly: true } : { enabled: registrationEnabled }));
        return requests(url, options);
    });
    render(<MemoryRouter initialEntries={['/register']}><AuthProvider><State /><Routes>
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/bible/Genesis/1" element={<h1>Study destination</h1>} />
    </Routes></AuthProvider></MemoryRouter>);
}
async function submit({ age = '13–15', country = 'United States' } = {}) {
    const user = userEvent.setup();
    await screen.findByRole('group', { name: 'What is your age range?' });
    await user.click(screen.getByRole('radio', { name: age }));
    await user.selectOptions(screen.getByLabelText('Country of residence'), screen.getByRole('option', { name: country }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByLabelText('First name');
    await user.type(screen.getByLabelText('First name'), 'Synthetic');
    await user.type(screen.getByLabelText('Last name'), 'Reader');
    await user.type(screen.getByLabelText('Email address'), profile.email);
    await user.type(screen.getByLabelText('Password'), 'synthetic-password');
    await user.click(screen.getByRole('checkbox', { name: /agree to the Terms of Service/i }));
    await user.click(screen.getByRole('button', { name: /create account/i }));
    return user;
}
function state(user, token, isAuthLoading) {
    expect(JSON.parse(screen.getByTestId('state').textContent)).toEqual({ user, token, isAuthLoading });
    expect(localStorage.getItem('gnosisToken')).toBe(token);
}

test('registration shows the check-email state without logging in or navigating', async () => {
    const registration = deferred();
    const fetchMock = vi.fn().mockReturnValue(registration.promise);
    vi.stubGlobal('fetch', fetchMock);
    mount();
    expect(screen.getAllByRole('link', { name: 'Privacy Policy' }).every((link) => link.getAttribute('href') === '/privacy')).toBe(true);
    expect(screen.getAllByRole('link', { name: 'Terms of Service' }).every((link) => link.getAttribute('href') === '/terms')).toBe(true);
    await submit();
    expect(screen.getByRole('button', { name: /creating account/i })).toBeDisabled();
    await settle(registration, response(profile));
    expect(screen.getByText(/check your email to finish creating your account/i)).toBeInTheDocument();
    expect(screen.getByText(profile.email)).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/register');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
        firstName: 'Synthetic', lastName: 'Reader', email: profile.email, password: 'synthetic-password',
        ageRange: '13to15', declaredCountry: 'US', acceptTerms: true, termsVersion: 'launch-v1',
    });
    state(null, null, false);
});

test.each([false, null])('closed or unavailable registration status hides the form (enabled=%s)', async registrationEnabled => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    mount({ registrationEnabled });
    expect(await screen.findByText(/Account registration is currently closed/)).toBeInTheDocument();
    expect(screen.queryByLabelText('First name')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', '/privacy');
    expect(screen.getByRole('link', { name: 'Terms of Service' })).toHaveAttribute('href', '/terms');
    expect(fetchMock).not.toHaveBeenCalled();
});

test('invite-only status shows the form with neutral invite copy', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    mount({ inviteOnly: true });
    expect(await screen.findByText(/Registration is currently invite-only/)).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'What is your age range?' })).toBeInTheDocument();
    expect(screen.queryByText(/Account registration is currently closed/)).not.toBeInTheDocument();
});

test('a 403 from a gate closed after page load removes the registration form', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response({
        error: 'Account registration is currently closed.', code: 'REGISTRATION_CLOSED',
    }, 403));
    vi.stubGlobal('fetch', fetchMock);
    mount();
    await submit();
    expect(await screen.findByText(/Account registration is currently closed/)).toBeInTheDocument();
    expect(screen.queryByLabelText('First name')).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
});

test('neutral age screen precedes personal fields and Terms acceptance remains required', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    mount();
    await screen.findByRole('group', { name: 'What is your age range?' });
    expect(screen.queryByLabelText('First name')).not.toBeInTheDocument();
    const age = screen.getByRole('radio', { name: '18 or older' });
    expect(screen.getAllByRole('radio')).toHaveLength(4);
    expect(screen.queryByRole('radio', { name: '13–17' })).not.toBeInTheDocument();
    const country = screen.getByLabelText('Country of residence');
    expect(country).toBeRequired();
    expect(country).toHaveValue('');
    expect(screen.getAllByRole('radio').every((radio) => !radio.checked)).toBe(true);
    const user = userEvent.setup();
    await user.click(age);
    await user.selectOptions(country, screen.getByRole('option', { name: 'United States' }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByLabelText('First name');
    const terms = screen.getByRole('checkbox', { name: /agree to the Terms of Service/i });
    expect(terms).not.toBeChecked();
    expect(terms).toBeRequired();
    expect(screen.getAllByRole('link', { name: 'Terms of Service' }).every((link) => link.getAttribute('href') === '/terms')).toBe(true);
    expect(screen.getAllByRole('link', { name: 'Privacy Policy' }).every((link) => link.getAttribute('href') === '/privacy')).toBe(true);
    await user.type(screen.getByLabelText('First name'), 'Synthetic');
    await user.type(screen.getByLabelText('Last name'), 'Reader');
    await user.type(screen.getByLabelText('Email address'), profile.email);
    await user.type(screen.getByLabelText('Password'), 'synthetic-password');
    await user.click(screen.getByRole('button', { name: /create account/i }));
    expect(fetchMock).not.toHaveBeenCalled();
    await user.keyboard('{Tab}');
    await user.click(terms);
    expect(terms).toBeChecked();
});

test('under-13 selection keeps personal fields hidden and offers public reading', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('radio', { name: 'Under 13' }));
    await user.selectOptions(screen.getByLabelText('Country of residence'), screen.getByRole('option', { name: 'United States' }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.queryByLabelText('First name')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Continue to public reading' })).toHaveAttribute('href', '/');
    expect(fetchMock).not.toHaveBeenCalled();
});

test('VALIDATION_FAILED feedback stops registration without automatic login or navigation', async () => {
    const registration = deferred();
    const fetchMock = vi.fn().mockReturnValue(registration.promise);
    vi.stubGlobal('fetch', fetchMock);
    mount();
    await submit();
    await settle(registration, response({
        code: 'VALIDATION_FAILED', error: 'Password must be at least 8 characters.',
    }, 400));
    expect(screen.getByRole('alert')).toHaveTextContent('Password must be at least 8 characters.');
    expect(screen.getByRole('button', { name: /create account/i })).toBeEnabled();
    expect(screen.getByTestId('location')).toHaveTextContent('/register');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    state(null, null, false);
});

test.each([false, true])('logout during registration neither logs in nor suppresses the result (failure=%s)', async fail => {
    const registration = deferred();
    const fetchMock = vi.fn().mockReturnValue(registration.promise);
    vi.stubGlobal('fetch', fetchMock);
    mount();
    const user = await submit();
    await user.click(screen.getByRole('button', { name: 'Log out test session' }));
    await settle(registration, fail ? new Error('stale registration error') : response(profile), fail);
    state(null, null, false);
    if (fail) {
        expect(screen.getByRole('alert')).toHaveTextContent('stale registration error');
    } else {
        expect(screen.getByText(/check your email to finish creating your account/i)).toBeInTheDocument();
    }
    expect(screen.getByTestId('location')).toHaveTextContent('/register');
    expect(fetchMock.mock.calls.filter(([url]) => !url.endsWith("/logout"))).toHaveLength(1);
});

test('check-email resend requests a fresh link for the registered address', async () => {
    const registration = deferred(), resend = deferred();
    const fetchMock = vi.fn().mockReturnValueOnce(registration.promise).mockReturnValueOnce(resend.promise);
    vi.stubGlobal('fetch', fetchMock);
    mount();
    const user = await submit();
    await settle(registration, response(profile));
    expect(screen.getByText(/check your email to finish creating your account/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /resend verification email/i }));
    await settle(resend, response({ message: 'If there is an unverified account for this email, a new verification link has been sent.' }));
    expect(screen.getByText(/a new verification link has been sent/i)).toBeInTheDocument();
    expect(fetchMock.mock.calls.map(([url]) => url.split('/').pop())).toEqual(['register', 'resend-verification']);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ email: profile.email });
});

test('eligibility screen offers finer bands and Phase 1 residence choices before personal fields', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    mount();
    await screen.findByRole('group', { name: 'What is your age range?' });
    for (const label of ['Under 13', '13–15', '16–17', '18 or older']) {
        expect(screen.getByRole('radio', { name: label })).not.toBeChecked();
    }
    const country = screen.getByLabelText('Country of residence');
    expect(country).toHaveValue('');
    // Phase 1 is US-only: no other named country is offered.
    for (const label of ['United States', 'Another country']) {
        expect(screen.getByRole('option', { name: label })).toBeInTheDocument();
    }
    for (const label of ['Germany', 'Iceland', 'United Kingdom', 'Brazil', 'India']) {
        expect(screen.queryByRole('option', { name: label })).not.toBeInTheDocument();
    }
    expect(screen.queryByLabelText('First name')).not.toBeInTheDocument();
    // Continue without a country selection keeps personal fields hidden.
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: '18 or older' }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.queryByLabelText('First name')).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
});

test('another-country residence shows the neutral blocked state without collecting personal fields', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('radio', { name: '18 or older' }));
    await user.selectOptions(screen.getByLabelText('Country of residence'), screen.getByRole('option', { name: 'Another country' }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText(/Account registration is not available/)).toBeInTheDocument();
    expect(screen.queryByLabelText('First name')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Continue to public reading' })).toHaveAttribute('href', '/');
    expect(fetchMock).not.toHaveBeenCalled();
});

test('declared country and finer band are sent with registration', async () => {
    const registration = deferred();
    const fetchMock = vi.fn().mockReturnValue(registration.promise);
    vi.stubGlobal('fetch', fetchMock);
    mount();
    await submit({ age: '16–17', country: 'United States' });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
        ageRange: '16to17', declaredCountry: 'US',
    });
    await settle(registration, response(profile));
    expect(screen.getByText(/check your email to finish creating your account/i)).toBeInTheDocument();
});

test('REGISTRATION_NOT_AVAILABLE shows only the neutral blocked state', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response({
        error: 'Account registration is not available.', code: 'REGISTRATION_NOT_AVAILABLE',
    }, 403));
    vi.stubGlobal('fetch', fetchMock);
    mount();
    await submit({ age: '13–15', country: 'United States' });
    const status = await screen.findByText(/Account registration is not available/);
    expect(status).toBeInTheDocument();
    expect(screen.queryByLabelText('First name')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/detected|16 or older|minimum age|United States/i);
    expect(screen.getByRole('link', { name: 'Continue to public reading' })).toHaveAttribute('href', '/');
    expect(fetchMock).toHaveBeenCalledTimes(1);
});
