const test = require("node:test");
const assert = require("node:assert/strict");
const { validateNoticePlan } = require("./notice-plan");

const record = { kind: "privacy", version: "approved-v2", status: "effective", effectiveAt: "2027-03-01T00:00:00Z" };
const plan = { kind: "privacy", version: "approved-v2", effectiveAt: record.effectiveAt,
    noticeAt: "2027-01-30T00:00:00Z", channels: ["website", "email"], ownerApprovalRef: "private-review-1" };

test("approved policy plan accepts website plus email with at least 30 days", () => {
    assert.equal(validateNoticePlan(plan, [record]), true);
});

test("ordinary short notice, missing channel or approval, and draft versions fail", () => {
    assert.throws(() => validateNoticePlan({ ...plan, noticeAt: "2027-02-01T00:00:00Z" }, [record]), /30 days/);
    assert.throws(() => validateNoticePlan({ ...plan, channels: ["email"] }, [record]), /both required/);
    assert.throws(() => validateNoticePlan({ ...plan, ownerApprovalRef: "" }, [record]), /Owner approval/);
    assert.throws(() => validateNoticePlan(plan, [{ ...record, status: "draft" }]), /effective policy/);
});

test("only documented urgent security or legal plans may use shorter notice", () => {
    assert.equal(validateNoticePlan({ ...plan, noticeAt: "2027-02-28T00:00:00Z", urgentReason: "security" }, [record]), true);
    assert.throws(() => validateNoticePlan({ ...plan, urgentReason: "convenience" }, [record]), /Unknown urgent/);
});
