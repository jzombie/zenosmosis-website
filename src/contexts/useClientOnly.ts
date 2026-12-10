import { createContext, useContext } from 'react';

interface ClientOnlyContextValue {
  isClient: boolean;
}

export const ClientOnlyContext = createContext<ClientOnlyContextValue>({ isClient: false });

export function useClientOnly() {
  return useContext(ClientOnlyContext);
}
