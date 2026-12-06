import type { Coverage, Discovery } from './demo-notes';

export const demoSessionCookie = 'about-me-demo-session';
export const demoDiscoveries = ['change', 'interest'] as const satisfies readonly Discovery[];

export type DemoResult = {
  coverage: Coverage;
  analyzedAt: number;
  discoveryKeys: Discovery[];
};

export type DemoSession = {
  connectionExpiresAt: number;
  result?: DemoResult;
};

export type ConnectionStatus = 'disconnected' | 'connected' | 'expired';

export function connectionStatus(session: DemoSession | undefined, now: number): ConnectionStatus {
  if (!session) return 'disconnected';
  return session.connectionExpiresAt > now ? 'connected' : 'expired';
}

// The cookie describes public demo fixtures. Only validated fixture references enter the UI.
export function parseDemoSession(value?: string): DemoSession | undefined {
  if (!value) return;
  try {
    const parsed = JSON.parse(decodeURIComponent(value)) as Partial<DemoSession> | null;
    if (!parsed || typeof parsed.connectionExpiresAt !== 'number' || !Number.isFinite(parsed.connectionExpiresAt)) return;
    const result = parsed.result;
    if (
      !result ||
      (result.coverage !== 'normal' && result.coverage !== 'partial') ||
      !Number.isFinite(result.analyzedAt) || result.analyzedAt < 0 || result.analyzedAt > 8.64e15 ||
      !Array.isArray(result.discoveryKeys)
    ) return { connectionExpiresAt: parsed.connectionExpiresAt };

    return {
      connectionExpiresAt: parsed.connectionExpiresAt,
      result: {
        coverage: result.coverage,
        analyzedAt: result.analyzedAt,
        discoveryKeys: demoDiscoveries.filter((key) => result.discoveryKeys.includes(key)),
      },
    };
  } catch {
    return undefined;
  }
}

// Keep the latest successful demo result available on a reload or direct link in this browser.
export function writeDemoSession(session?: DemoSession) {
  const attributes = '; Path=/; SameSite=Lax' + (window.location.protocol === 'https:' ? '; Secure' : '');
  document.cookie = session
    ? demoSessionCookie + '=' + encodeURIComponent(JSON.stringify(session)) + attributes
    : demoSessionCookie + '=; Max-Age=0' + attributes;
}

export function readDemoSession() {
  const prefix = demoSessionCookie + '=';
  const cookie = document.cookie.split('; ').find((entry) => entry.startsWith(prefix));
  return parseDemoSession(cookie?.slice(prefix.length));
}

export function createDemoSession(now: number): DemoSession {
  return { connectionExpiresAt: now + 8 * 60 * 60 * 1000 };
}
