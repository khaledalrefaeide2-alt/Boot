import assert from 'node:assert/strict';
import type { NotificationSeverity, NotificationType, Prisma, Role } from '../src/generated/prisma';
import { essentialNotificationWhere, PASSWORD_RESET_REQUEST_ENTITY } from '../src/lib/notification-policy';

interface Row {
  type: NotificationType;
  severity: NotificationSeverity;
  entityType: string | null;
  userId: string | null;
  role: Role | null;
  isRead: boolean;
}

/** Restrict the test interpreter to the Prisma operators used here; fail on unknown ones. */
function matches(row: Row, where: Prisma.NotificationWhereInput): boolean {
  return Object.entries(where).every(([key, value]) => {
    if (key === 'AND' || key === 'OR') {
      assert(Array.isArray(value));
      return key === 'AND'
        ? value.every((part) => matches(row, part))
        : value.some((part) => matches(row, part));
    }
    assert(Object.hasOwn(row, key), `Unexpected field: ${key}`);
    const actual = row[key as keyof Row];
    if (value !== null && typeof value === 'object') {
      assert.deepEqual(Object.keys(value), ['in']);
      assert('in' in value, 'Expected an in filter');
      const allowed: unknown = value.in;
      assert(Array.isArray(allowed), 'Expected an array of allowed values');
      return allowed.includes(actual);
    }
    return actual === value;
  });
}

const audience = { OR: [{ userId: 'a' }, { role: 'ADMIN' as const }] };
const urgent = essentialNotificationWhere(audience);
const cases: Array<[NotificationType, NotificationSeverity, string | null, boolean]> = [
  ['EXTRACTION_FAILED', 'ERROR', 'backfill', true],
  ['EXTRACTION_NO_RESULTS', 'ERROR', 'extraction_run', true],
  ['EXTRACTION_NO_RESULTS', 'WARNING', 'extraction_run', false],
  ['EXTRACTION_SUCCEEDED', 'SUCCESS', 'extraction_run', false],
  ['HIGH_ENGAGEMENT_POST', 'INFO', 'post', false],
  ['NEGATIVE_SENTIMENT_SPIKE', 'WARNING', 'analysis_run', false],
  ['KEYWORD_HIT', 'WARNING', 'extraction_run', true],
  ['USER_PENDING_APPROVAL', 'INFO', 'user', true],
  ['SYSTEM', 'WARNING', PASSWORD_RESET_REQUEST_ENTITY, true],
  ['SYSTEM', 'ERROR', null, true],
  ['SYSTEM', 'WARNING', null, false],
  ['SYSTEM', 'INFO', 'routine', false],
];

for (const [type, severity, entityType, expected] of cases) {
  const row: Row = { type, severity, entityType, userId: null, role: 'ADMIN', isRead: false };
  assert.equal(matches(row, urgent), expected, `${type}/${severity}`);
  assert.equal(matches(row, audience), true, 'authorized event remains in history');
  assert.equal(matches({ ...row, role: 'OWNER' }, urgent), false, 'urgency must not widen access');
  assert.equal(matches(row, essentialNotificationWhere({ userId: 'a' })), false, 'scoped operator does not receive role broadcasts');
  assert.equal(matches({ ...row, userId: 'a', role: null }, essentialNotificationWhere({ userId: 'a' })), expected);
  assert.equal(matches({ ...row, isRead: true }, { ...urgent, isRead: false }), false);
}
console.log('Notification policy verified: essentials, history, authorization, and unread count.');
