import { randomUUID } from 'node:crypto';
import { CloudToAgent, PROTOCOL_VERSION } from '@selfprint/edge-protocol';
import WebSocket from 'ws';

type CloudMessage = CloudToAgent;
type Of<T extends CloudMessage['type']> = Extract<CloudMessage, { type: T }>;

/**
 * Minimal Edge Connector for e2e tests: opens the socket, records every message the cloud sends
 * (validated against the contract) and lets the test answer by hand.
 */
export class TestAgentClient {
  readonly received: CloudMessage[] = [];
  closeCode: number | null = null;
  private readonly waiters: Array<() => void> = [];

  private constructor(readonly socket: WebSocket) {
    socket.on('message', (data) => {
      this.received.push(CloudToAgent.parse(JSON.parse(data.toString())));
      this.wake();
    });
    socket.on('close', (code) => {
      this.closeCode = code;
      this.wake();
    });
  }

  /** Resolves once connected; rejects with the HTTP status when the upgrade is refused. */
  static connect(url: string, agentKey?: string): Promise<TestAgentClient> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url, agentKey ? { headers: { authorization: `Bearer ${agentKey}` } } : {});
      socket.once('open', () => resolve(new TestAgentClient(socket)));
      socket.once('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
      socket.once('error', reject);
    });
  }

  /** Sends an agent -> cloud message. Returns its id. */
  send(type: string, payload: unknown, id: string = randomUUID()): string {
    this.socket.send(JSON.stringify({ v: PROTOCOL_VERSION, id, type, sentAt: new Date().toISOString(), payload }));
    return id;
  }

  hello(agentId: string, inFlightJobs: unknown[] = []): string {
    return this.send('hello', { agentId, agentVersion: 'test-1.0.0', inFlightJobs });
  }

  ack(messageId: string): void {
    this.send('ack', { ackOf: messageId });
  }

  /** Waits for the next message of this type not yet consumed by a previous call. */
  async next<T extends CloudMessage['type']>(type: T, timeoutMs = 5000): Promise<Of<T>> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const index = this.received.findIndex((m) => m.type === type);
      if (index >= 0) return this.received.splice(index, 1)[0] as Of<T>;
      if (Date.now() > deadline) throw new Error(`no ${type} within ${timeoutMs} ms; got ${this.received.map((m) => m.type).join(', ')}`);
      await new Promise<void>((resolve) => {
        this.waiters.push(resolve);
        setTimeout(resolve, 50);
      });
    }
  }

  /** Waits until the ack for one of our messages arrives. */
  async ackOf(messageId: string): Promise<void> {
    const deadline = Date.now() + 5000;
    for (;;) {
      const index = this.received.findIndex((m) => m.type === 'ack' && m.payload.ackOf === messageId);
      if (index >= 0) {
        this.received.splice(index, 1);
        return;
      }
      if (Date.now() > deadline) throw new Error(`no ack for ${messageId}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  async closed(timeoutMs = 5000): Promise<number> {
    const deadline = Date.now() + timeoutMs;
    while (this.closeCode === null) {
      if (Date.now() > deadline) throw new Error('socket still open');
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return this.closeCode;
  }

  close(): void {
    this.socket.close();
  }

  private wake(): void {
    for (const w of this.waiters.splice(0)) w();
  }
}
