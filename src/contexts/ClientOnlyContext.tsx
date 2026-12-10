import { useSyncExternalStore, type ReactNode } from 'react';
import { ClientOnlyContext, useClientOnly } from './useClientOnly';

function subscribe() {
  // The client-only snapshot never changes within an environment, so there
  // is nothing to subscribe to.
  return function unsubscribe() {
    // No cleanup needed.
  };
}

const CLIENT_VALUE = { isClient: true } as const;
const SERVER_VALUE = { isClient: false } as const;

export function ClientOnlyProvider({ children }: { children: ReactNode }) {
  // True in the browser, false during server rendering. Unlike setState in an
  // effect, this is tearing-safe and hydration-safe by design.
  const isClient = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );

  return (
    <ClientOnlyContext.Provider value={isClient ? CLIENT_VALUE : SERVER_VALUE}>
      {children}
    </ClientOnlyContext.Provider>
  );
}

// Wrapper component that only renders children on the client
export function ClientOnly({ children }: { children: ReactNode }) {
  const { isClient } = useClientOnly();

  if (!isClient) {
    return null;
  }

  return <>{children}</>;
}
