// Apply the saved theme before styles or application content can paint.
try {
    document.documentElement.dataset.theme =
        localStorage.getItem('gnosis-theme') === 'dark' ? 'dark' : 'light';
} catch {
    document.documentElement.dataset.theme = 'light';
}

// Preload the shared header/display faces (Gnosis Hero Cormorant and Inter,
// declared in src/components/LandingNavbar.css) while the shell is still
// parsing. Rendering these links from React was too late: the CSS @font-face
// request was already in flight, so each file downloaded twice. The hrefs and
// crossorigin must match the @font-face src exactly so the CSS reuses the
// preloaded response. The shell is served for every route, so the preload is
// skipped on the app routes that never render the public header.
// This lives here, not inline in index.html: the Content-Security-Policy
// allows same-origin scripts and blocks inline ones.
if (!/^\/(bible|search|login|register|verify-email|forgot-password|reset-password|sessions)(\/|$)/.test(window.location.pathname)) {
    ['/fonts/hero/cormorant-garamond-latin-600.woff2', '/fonts/hero/inter-latin-variable.woff2'].forEach((href) => {
        const link = document.createElement('link');
        link.rel = 'preload';
        link.as = 'font';
        link.type = 'font/woff2';
        link.crossOrigin = 'anonymous';
        link.href = href;
        document.head.appendChild(link);
    });
}
