import { Link } from 'react-router-dom';
import { visibleLegalNotices } from './legalNoticeVisibility';

export default function LegalNoticeBanner({ now = new Date(), notices, records }) {
    const visible = visibleLegalNotices(now, notices, records);
    if (!visible.length) return null;
    return (
        <aside aria-label="Policy change notices" className="border-b border-[var(--border-control)] bg-[var(--bg-surface)] px-4 py-2 text-center text-sm text-[var(--text-primary)]">
            {visible.map((notice) => (
                <p key={`${notice.kind}:${notice.version}`}>
                    Gnosis {notice.kind === 'terms' ? 'Terms of Service' : 'Privacy Policy'} will change on{' '}
                    <time dateTime={notice.effectiveAt}>{new Date(notice.effectiveAt).toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric' })}</time>.{' '}
                    <Link className="underline" to={notice.kind === 'terms' ? '/terms' : '/privacy'}>Read the policy</Link>.
                </p>
            ))}
        </aside>
    );
}
