import './App.css'
import { lazy, Suspense } from 'react';
import { ThemeProvider } from './context/ThemeContext';
import { AuthProvider } from './context/AuthContext';
import ErrorBoundary from './components/ErrorBoundary';
import { BrowserRouter, Navigate, Routes, Route } from 'react-router-dom';
import LandingPage from './pages/LandingPage';
import StudyPage from './pages/StudyPage';
import ScrollManager from './components/Navigation/ScrollManager';
import LegalNoticeBanner from './components/LegalNoticeBanner';

// The remaining routes load on demand, so a first visit never downloads
// or parses the auth, search, and About pages. Landing and the reader
// stay eager: they are the two entry routes, and splitting them would
// add a round-trip to the first paint.
const AboutPage = lazy(() => import('./pages/AboutPage'));
const PrivacyPage = lazy(() => import('./pages/PrivacyPage'));
const TermsPage = lazy(() => import('./pages/TermsPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const SearchResultsPage = lazy(() => import('./pages/SearchResultsPage'));
const LoginPage = lazy(() => import('./pages/LoginPage'));
const RegisterPage = lazy(() => import('./pages/RegisterPage'));
const VerifyPage = lazy(() => import('./pages/VerifyPage'));
const ForgotPasswordPage = lazy(() => import('./pages/ForgotPasswordPage'));
const ResetPasswordPage = lazy(() => import('./pages/ResetPasswordPage'));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'));
// Biblical History routes, declared before the catch-all.
// The Markdown renderer travels with these routes only — a reader who
// never opens History downloads none of it.
const BiblicalHistoryIndexPage = lazy(() => import('./pages/BiblicalHistoryIndexPage'));
const BiblicalHistoryBookRedirect = lazy(() => import('./pages/BiblicalHistoryBookRedirect'));
const BiblicalHistoryEventPage = lazy(() => import('./pages/BiblicalHistoryEventPage'));
// Trace the Doctrine homepage. The Trinity study workspace exists as a preview — see the route below.
const TraceTheDoctrinePage = lazy(() => import('./pages/TraceTheDoctrinePage'));
// Trace the Doctrine study workspace: the Trinity preview study. The
// workspace page is noindex and never listed in the sitemap.
const TraceTheDoctrineTrinityPage = lazy(() => import('./pages/TraceTheDoctrineTrinityPage'));
const SessionsPage = lazy(() => import('./pages/SessionsPage'));

function RouteLoading() {
    return (
        <main
            role="status"
            aria-live="polite"
            className="flex min-h-[50vh] items-center justify-center text-[14px] text-[var(--text-muted)]"
        >
            Loading…
        </main>
    );
}

function App() {

  return (
    <ThemeProvider>
      <BrowserRouter>
        <AuthProvider>
          <ScrollManager />
          <LegalNoticeBanner />
          <ErrorBoundary>
          <Suspense fallback={<RouteLoading />}>
          <Routes>

            {/*
              The homepage is the public landing page. It sets its own
              metadata (LANDING_TITLE / LANDING_DESCRIPTION from
              src/utils/seo.js) and is listed in the sitemap. The Bible
              study reader stays at /bible/:book/:chapter.
            */}
            <Route
              path="/"
              element={<LandingPage />}
            />

            <Route path='/about' element={<AboutPage />} />

            <Route path='/privacy' element={<PrivacyPage />} />

            <Route path='/terms' element={<TermsPage />} />

            <Route path='/settings' element={<SettingsPage />} />
            <Route path='/passkeys' element={<Navigate to='/settings' replace />} />

            <Route 
              path='/bible/:book/:chapter'
              element={<StudyPage />}
            />

            <Route
              path='/search'
              element={<SearchResultsPage />} 
            />

            <Route
              path='/login' 
              element={<LoginPage />}
            />

            <Route
              path='/register' 
              element={<RegisterPage />}
            />

            <Route
              path='/verify-email'
              element={<VerifyPage />}
            />

            <Route
              path='/forgot-password'
              element={<ForgotPasswordPage />}
            />

            <Route
              path='/reset-password'
              element={<ResetPasswordPage />}
            />

            {/*
              Biblical History has an index and flat published study URLs.
              Legacy nested URLs redirect to the corresponding study.
            */}
            <Route
              path='/biblical-history'
              element={<BiblicalHistoryIndexPage />}
            />

            <Route
              path='/biblical-history/books'
              element={<Navigate to='/biblical-history#history-books' replace />}
            />

            <Route
              path='/biblical-history/:book/:event'
              element={<BiblicalHistoryBookRedirect />}
            />

            <Route
              path='/biblical-history/:slug'
              element={<BiblicalHistoryEventPage />}
            />

            {/*
              Trace the Doctrine: the homepage introduces the planned
              categories; the Trinity study workspace is its first
              preview study, directly beneath the homepage route. The
              workspace is noindex and never listed in the sitemap.
            */}
            <Route
              path='/trace-the-doctrine'
              element={<TraceTheDoctrinePage />}
            />

            <Route
              path='/trace-the-doctrine/trinity'
              element={<TraceTheDoctrineTrinityPage />}
            />

            <Route
              path='/sessions'
              element={<SessionsPage />}
            />

            {/* Catch-all: without this, an unmatched URL renders a blank
                page — React Router has nothing to show. The 404 page
                carries the site header and footer so the visitor can
                always navigate onward. */}
            <Route
              path='*'
              element={<NotFoundPage />}
            />

          </Routes>
          </Suspense>
          </ErrorBoundary>
        </AuthProvider>
      </BrowserRouter>
    </ThemeProvider>
  )
}

export default App
