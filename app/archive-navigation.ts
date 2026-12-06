import type { Discovery } from './demo-notes';

const discoveryIdentifiers = {
  change: 'ai-perspective',
  interest: 'focus-environment',
} satisfies Record<Discovery, string>;

export type QuestionMode = 'free' | Discovery;
type BackTarget = 'home' | 'compare';
type ArchiveAddress = '/' | '/ask' | `/ask?discovery=${string}` | `/compare/${string}`;

export type NavigationEntry = { backTarget?: BackTarget; panelKey?: string };

export function questionAddress(mode: QuestionMode): ArchiveAddress {
  return mode === 'free' ? '/ask' : `/ask?discovery=${discoveryIdentifiers[mode]}`;
}

export const comparisonAddress = `/compare/${discoveryIdentifiers.change}` as const;

function findDiscovery(identifier: string | null, availableDiscoveries: readonly Discovery[]) {
  return availableDiscoveries.find((key) => discoveryIdentifiers[key] === identifier);
}

// Canonical addresses contain only a screen and a discovery from the current result.
export function resolveArchiveRoute({ pathname, searchParams, availableDiscoveries }: {
  pathname: string;
  searchParams: Pick<URLSearchParams, 'getAll'>;
  availableDiscoveries: readonly Discovery[];
}) {
  if (pathname === '/ask') {
    const discoveryParameters = searchParams.getAll('discovery');
    const discovery = discoveryParameters.length === 1 ? findDiscovery(discoveryParameters[0], availableDiscoveries) : undefined;
    return {
      screen: 'ask' as const,
      mode: discovery ?? 'free' as const,
      address: questionAddress(discovery ?? 'free'),
      unavailable: discoveryParameters.length > 0 && !discovery,
    };
  }
  if (pathname.startsWith('/compare/')) {
    const discovery = findDiscovery(pathname.slice('/compare/'.length), availableDiscoveries);
    if (discovery === 'change') return { screen: 'compare' as const, address: comparisonAddress, unavailable: false };
    return { screen: 'home' as const, address: '/' as const, unavailable: true };
  }
  return { screen: 'home' as const, address: '/' as const, unavailable: false };
}

export function currentAddress() {
  return window.location.pathname + window.location.search;
}

export function currentNavigationEntry(): NavigationEntry {
  return window.history.state?.aboutMeNavigation ?? {};
}

// Next.js synchronizes native history changes with its routing hooks.
export function writeNavigation({ address, entry, replace }: {
  address: string; entry: NavigationEntry; replace: boolean;
}) {
  const state = { aboutMeNavigation: entry };
  if (replace) window.history.replaceState(state, '', address);
  else window.history.pushState(state, '', address);
}
