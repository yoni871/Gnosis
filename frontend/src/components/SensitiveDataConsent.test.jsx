import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import AuthContext from '../context/AuthContext';
import SensitiveDataConsent from './SensitiveDataConsent';
import * as service from '../services/sensitiveConsentService';

vi.mock('../services/sensitiveConsentService', () => ({
    getSensitiveConsent: vi.fn(),
    grantSensitiveConsent: vi.fn(),
    withdrawSensitiveConsent: vi.fn(),
}));

const auth = { token: 'token', user: { id: 1 } };
const renderConsent = (props) => render(
    <AuthContext.Provider value={auth}><SensitiveDataConsent {...props} /></AuthContext.Provider>);

describe('sensitive-data consent', () => {
    beforeEach(() => vi.clearAllMocks());

    it('requires an unticked explicit checkbox before granting', async () => {
        service.getSensitiveConsent.mockResolvedValue({
            required: true, status: 'not_granted', notesAllowed: false });
        service.grantSensitiveConsent.mockResolvedValue({
            required: true, status: 'granted', notesAllowed: true });
        renderConsent();
        const checkbox = await screen.findByRole('checkbox', { name: /explicitly consent/i });
        expect(checkbox.closest('label')).toHaveClass('sensitive-consent-checkbox-label');
        expect(checkbox).not.toBeChecked();
        expect(screen.getByRole('button', { name: 'Give consent' })).toBeDisabled();
        fireEvent.click(checkbox);
        fireEvent.click(screen.getByRole('button', { name: 'Give consent' }));
        await waitFor(() => expect(service.grantSensitiveConsent).toHaveBeenCalledWith('token'));
        expect(await screen.findByRole('status')).toHaveTextContent(/Consent recorded/);
    });

    it('withdrawal on the same surface offers retain vs delete', async () => {
        service.getSensitiveConsent.mockResolvedValue({
            required: true, status: 'granted', notesAllowed: true });
        service.withdrawSensitiveConsent.mockResolvedValue({
            required: true, status: 'withdrawn', notesAllowed: false, deletedNotes: 2 });
        renderConsent();
        fireEvent.click(await screen.findByRole('radio', { name: /Delete my existing notes/ }));
        fireEvent.click(screen.getByRole('button', { name: 'Withdraw consent' }));
        await waitFor(() =>
            expect(service.withdrawSensitiveConsent).toHaveBeenCalledWith('token', 'delete'));
        expect(await screen.findByRole('status')).toHaveTextContent(/Consent withdrawn/);
    });

    it('compact surface hides for US accounts that never consented', async () => {
        service.getSensitiveConsent.mockResolvedValue({
            required: false, status: 'not_granted', notesAllowed: true });
        renderConsent({ compact: true });
        await waitFor(() => expect(service.getSensitiveConsent).toHaveBeenCalled());
        expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    });
});
