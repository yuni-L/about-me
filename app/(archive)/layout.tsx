import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { Archive } from '../archive';
import { connectionStatus, demoSessionCookie, parseDemoSession } from '../demo-session';

// The shared layout keeps one archive shell across history entries and restores only the saved demo snapshot.
export default async function ArchiveLayout({ children }: { children: ReactNode }) {
  const cookieStore = await cookies();
  const initialSession = parseDemoSession(cookieStore.get(demoSessionCookie)?.value);
  return <>
    <Archive initialSession={initialSession} initialConnectionStatus={connectionStatus(initialSession, Date.now())} />
    {children}
  </>;
}
