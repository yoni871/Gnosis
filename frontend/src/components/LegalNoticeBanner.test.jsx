import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import LegalNoticeBanner from './LegalNoticeBanner';

const notice = { kind: 'privacy', version: 'approved-v2', effectiveAt: '2027-03-01T00:00:00Z',
    noticeAt: '2027-01-01T00:00:00Z', ownerApprovalRef: 'review-1', website: true, email: true };
const record = { kind: 'privacy', version: notice.version, status: 'effective', effectiveAt: notice.effectiveAt };

describe('legal notice banner', () => {
    it('shows an accessible link during the approved notice window', () => {
        render(<MemoryRouter><LegalNoticeBanner now={new Date('2027-02-01T00:00:00Z')}
            notices={[notice]} records={[record]} /></MemoryRouter>);
        expect(screen.getByRole('complementary', { name: 'Policy change notices' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Read the policy' })).toHaveAttribute('href', '/privacy');
    });
    it('does not show draft, mismatched, early, or expired notices', () => {
        const { rerender } = render(<MemoryRouter><LegalNoticeBanner now={new Date('2027-02-01T00:00:00Z')}
            notices={[notice]} records={[{ ...record, status: 'draft' }]} /></MemoryRouter>);
        expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
        rerender(<MemoryRouter><LegalNoticeBanner now={new Date('2027-02-01T00:00:00Z')}
            notices={[{ ...notice, version: 'other' }]} records={[record]} /></MemoryRouter>);
        expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
        rerender(<MemoryRouter><LegalNoticeBanner now={new Date('2026-12-01T00:00:00Z')}
            notices={[notice]} records={[record]} /></MemoryRouter>);
        expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
        rerender(<MemoryRouter><LegalNoticeBanner now={new Date('2027-03-01T00:00:00Z')}
            notices={[notice]} records={[record]} /></MemoryRouter>);
        expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    });
});
