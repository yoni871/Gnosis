import policyRecords from '../../../legal/policy-records.json';
import activeNotices from '../../../legal/active-notices.json';

export function visibleLegalNotices(now = new Date(), notices = activeNotices.notices, records = policyRecords.records) {
    return notices.filter((notice) => {
        const record = records.find((item) => item.kind === notice.kind && item.version === notice.version);
        const start = Date.parse(notice.noticeAt);
        const end = Date.parse(notice.effectiveAt);
        return record?.status === 'effective' && record.effectiveAt === notice.effectiveAt
            && notice.ownerApprovalRef && notice.website === true && notice.email === true
            && Number.isFinite(start) && Number.isFinite(end)
            && start < end && start <= now.getTime() && now.getTime() < end;
    });
}
