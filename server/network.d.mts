export interface LanOriginResult {
  ip: string | null;
  origin: string;
  isPublic: boolean;
}

export interface BuildLanOriginOptions {
  lanIp?: string | null;
  publicUrl?: string;
}

export function isPrivateLanIpv4(address: string): boolean;
export function normalizePublicUrl(raw: string): string;
export function getLocalLanIp(): string | null;
export function buildLanOrigin(
  req: { headers?: Record<string, string | string[] | undefined>; socket?: { encrypted?: boolean } },
  fallbackPort?: number,
  options?: BuildLanOriginOptions,
): LanOriginResult;
