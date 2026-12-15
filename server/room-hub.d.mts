import type http from 'node:http';
import type net from 'node:net';

export interface LanHubOptions {
  heartbeatMs?: number;
  reconnectGraceMs?: number;
  turnTimeMs?: number;
  emoteCooldownMs?: number;
  getPublicUrl?: () => string;
}

export interface LanHub {
  attach: (httpServer: http.Server | { on: http.Server['on'] }) => void;
  handleUpgrade: (req: http.IncomingMessage, socket: net.Socket, head: Buffer) => boolean;
  handleApiRequest: (req: http.IncomingMessage, res: http.ServerResponse, fallbackPort: number) => Promise<boolean>;
  close: () => Promise<void>;
}

export function createLanHub(options?: LanHubOptions): LanHub;
