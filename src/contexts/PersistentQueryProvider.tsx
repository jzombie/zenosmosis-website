import type { ReactNode } from 'react'
import { useMemo, useState } from 'react'
import {
  QueryClient,
  QueryClientProvider,
  type DefaultOptions,
} from '@tanstack/react-query'
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client'
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister'
import { appConfig } from '../config/appConfig'

const queryCacheConfig = appConfig.queryCache

const DEFAULT_OPTIONS: DefaultOptions = {
  queries: {
    staleTime: queryCacheConfig.staleTimeMs,
    gcTime: queryCacheConfig.gcTimeMs,
    retry: (failureCount, error: unknown) => {
      const err =
        error !== null && typeof error === 'object'
          ? (error as { status?: unknown; response?: { status?: unknown } })
          : undefined;
      const rawStatus = typeof err?.status === 'number' ? err.status : err?.response?.status;
      const status = typeof rawStatus === 'number' ? rawStatus : undefined;
      if (status === 403 || status === 429) {
        return false;
      }
      return failureCount < queryCacheConfig.maxRetryAttempts;
    },
    refetchOnWindowFocus: false,
  },
}

function createClient() {
  return new QueryClient({ defaultOptions: DEFAULT_OPTIONS })
}

export function PersistentQueryProvider({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => createClient())
  const [isRestoring, setIsRestoring] = useState(true)

  const persister = useMemo(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }
    const storage = {
      getItem: async (key: string) => window.localStorage.getItem(key),
      setItem: async (key: string, value: string) => {
        window.localStorage.setItem(key, value);
      },
      removeItem: async (key: string) => {
        window.localStorage.removeItem(key);
      },
    };

    return createAsyncStoragePersister({
      storage,
      key: queryCacheConfig.storageKey,
    });
  }, []);

  const maxAge = useMemo(() => queryCacheConfig.persistedMaxAgeMs, []);

  if (typeof window === 'undefined' || !persister) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  }

  return (
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={{ persister, maxAge }}
      onSuccess={() => setIsRestoring(false)}
    >
      {isRestoring ? null : children}
    </PersistQueryClientProvider>
  )
}
