import type { EventDetailDto, GameProtocolDto } from '@altynka/core';
import { keepReceivedAt, queryClient, resourceKey } from './queryClient';

/**
 * Puts a fresh game protocol into the cached match card: the game screen poll and the replies to game writes carry
 * only the protocol, so the rest of the card (lineups, people, bill) is not read again. A reply older than the
 * cached protocol is dropped; the same revision still brings a timer change. With `serverNow` the shared timer is
 * anchored to this reply; without it the card keeps the receipt time of the snapshot it patched.
 */
export function applyGameProtocol(eventId: number | string, protocol: GameProtocolDto, serverNow?: number): void {
  const key = resourceKey(`/api/events/${eventId}`);
  const current = queryClient.getQueryData<EventDetailDto>(key);
  if (!current || (current.gameProtocol && protocol.revision < current.gameProtocol.revision)) return;
  queryClient.setQueryData<EventDetailDto>(key, { ...current, gameProtocol: protocol, ...(serverNow === undefined ? {} : { serverNow }) });
  // The cache stores a structurally shared copy: the receipt time goes on the object it actually keeps.
  const stored = queryClient.getQueryData<EventDetailDto>(key);
  if (serverNow === undefined && stored) keepReceivedAt(current, stored);
}
