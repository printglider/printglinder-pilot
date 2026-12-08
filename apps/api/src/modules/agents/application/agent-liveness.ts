/** Heartbeats missed in a row before an agent counts as gone (PROTOCOL.md §3, D-092). */
export const MISSED_HEARTBEATS = 3;

/** An agent last seen before this moment is gone: its printers go OFFLINE (D-092) and it cannot search (D-132). */
export function onlineSince(now: Date, heartbeatSeconds: number): Date {
  return new Date(now.getTime() - MISSED_HEARTBEATS * heartbeatSeconds * 1000);
}

/**
 * Whether the agent is connected, as far as the database knows: not revoked, and seen within MISSED_HEARTBEATS
 * heartbeat intervals. The same rule as the OFFLINE sweep, so the admin and the printers' status never disagree.
 * It does not need the socket to be on this API instance.
 */
export function agentIsOnline(agent: { readonly lastSeenAt: Date | null; readonly revokedAt: Date | null }, now: Date, heartbeatSeconds: number): boolean {
  return agent.revokedAt === null && agent.lastSeenAt !== null && agent.lastSeenAt >= onlineSince(now, heartbeatSeconds);
}
