import { and, eq, inArray, isNotNull, isNull, ne, not, or } from 'drizzle-orm';
import { events } from '../db/schema';

const playedWithoutProtocol = and(isNull(events.startedAt), inArray(events.status, ['billing', 'closed']))!;

export const activeEventFilter = (legacyBilling = true) => or(
  and(eq(events.protocolVersion, 0), inArray(events.status, legacyBilling ? ['collecting','scheduled','billing'] : ['collecting','scheduled'])),
  // Матч, который не начинали в приложении, но по которому выставили взнос или закрыли по сроку, уже в прошлом.
  and(eq(events.protocolVersion, 1), isNull(events.completedAt), ne(events.status, 'cancelled'), not(playedWithoutProtocol)),
);
export const pastEventFilter = (legacyBilling = true) => or(
  and(eq(events.protocolVersion, 0), inArray(events.status, legacyBilling ? ['billing','closed','cancelled'] : ['closed','cancelled'])),
  and(eq(events.protocolVersion, 1), or(isNotNull(events.completedAt), eq(events.status, 'cancelled'), playedWithoutProtocol)),
);
