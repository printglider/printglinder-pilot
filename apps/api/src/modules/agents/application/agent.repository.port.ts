/** An authenticated connector: who it is and which shop it belongs to. */
export interface AgentIdentity {
  readonly agentId: string;
  readonly tenantId: string;
}

export interface PrinterReport {
  readonly printerId: string;
  readonly status: 'ONLINE' | 'OFFLINE' | 'ERROR';
  readonly reasons: readonly string[];
}

export interface AgentPrinterConfig {
  readonly printerId: string;
  readonly name: string;
  readonly vendor: 'KYOCERA' | 'KONICA_MINOLTA' | 'OTHER';
  readonly ippUri: string;
  readonly enabled: boolean;
}

/**
 * Persistence of edge agents and their printers.
 * The first three methods run BEFORE the tenant is known, on the system connection (SystemDb, D-090);
 * they must filter by a unique hash and nothing else. The rest run in the tenant's RLS scope.
 */
export interface AgentRepository {
  /**
   * Redeems a pairing code: if a non-revoked agent has this code hash and it has not expired,
   * stores the new key hash, clears the code (single use) and returns the agent.
   */
  redeemPairingCode(input: { codeHash: string; keyHash: string; agentVersion: string; now: Date }): Promise<AgentIdentity | null>;

  /** The agent owning this key hash, if it exists and is not revoked. */
  findByKeyHash(keyHash: string): Promise<AgentIdentity | null>;

  /** Printers of agents last seen before `cutoff` (never-seen agents excluded) go OFFLINE. Returns how many changed. */
  markSilentAgentsOffline(cutoff: Date, now: Date): Promise<number>;

  recordHello(agent: AgentIdentity, agentVersion: string, now: Date): Promise<void>;

  /** Updates last_seen_at and the status of the reported printers that belong to this agent. */
  recordHeartbeat(agent: AgentIdentity, printers: readonly PrinterReport[], now: Date): Promise<void>;

  loadConfig(agent: AgentIdentity): Promise<{ configVersion: number; printers: AgentPrinterConfig[] }>;

  /**
   * What the gateway's tick checks for a connected agent (D-117, D-118): its current key hash (null after a new
   * pairing code), whether it was revoked, and its config_version. Null if the row is gone.
   */
  loadSessionState(agent: AgentIdentity): Promise<{ keyHash: string | null; revoked: boolean; configVersion: number } | null>;
}

export const AGENT_REPOSITORY = Symbol('AGENT_REPOSITORY');
