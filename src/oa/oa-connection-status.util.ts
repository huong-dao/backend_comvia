import type { OaConnectionStatus } from '@prisma/client';

/**
 * Statuses from which Comvia may bring an OA back by itself: the refresh token
 * is still held, so a send can renew the access token and carry on.
 * DISCONNECTED (user disconnected on purpose, tokens wiped), NOT_CONNECTED and
 * RECONNECT_REQUIRED (needs the user to authorize again) are deliberately out.
 */
const AUTO_RECOVERABLE_STATUSES: readonly OaConnectionStatus[] = [
  'CONNECTED',
  'TOKEN_EXPIRED',
  'CONNECTION_ERROR',
];

/** Whether a send may be attempted (it may refresh the token on the way). */
export function canAttemptOaSend(status: OaConnectionStatus): boolean {
  return AUTO_RECOVERABLE_STATUSES.includes(status);
}
