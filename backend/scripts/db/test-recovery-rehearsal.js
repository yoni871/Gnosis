'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const rehearsal = require('./recovery-rehearsal');

test('per-project verification excludes time spent restoring other projects', () => {
    const timing = rehearsal.summarizeTimings({
        start: 0, integrityDone: 10, restoreDone: 100, verifiedDone: 130,
        projectRestoreStart: { app: 10, bible: 40, commentary: 70 },
        projectRestored: { app: 30, bible: 60, commentary: 90 },
        projectVerifyStart: { app: 100, bible: 110, commentary: 120 },
        projectVerified: { app: 105, bible: 115, commentary: 125 },
    });
    assert.equal(timing.rtoMs, 130);
    assert.equal(timing.projects.app.restoreMs, 20);
    assert.equal(timing.projects.app.verifyMs, 5);
    assert.equal(timing.projects.bible.verifyMs, 5);
});

test('restore targets must be distinct local databases', () => {
    const url = name => `postgresql://u:p@127.0.0.1:5432/${name}`;
    const env = {
        GNOSIS_RESTORE_APP_URL: url('app'),
        GNOSIS_RESTORE_BIBLE_URL: url('bible'),
        GNOSIS_RESTORE_COMMENTARY_URL: url('app'),
    };
    assert.throws(() => rehearsal.resolveTargets(env), /distinct loopback/);
    env.GNOSIS_RESTORE_COMMENTARY_URL = 'postgresql://u:p@remote.example/commentary';
    assert.throws(() => rehearsal.resolveTargets(env), /loopback/);
});
