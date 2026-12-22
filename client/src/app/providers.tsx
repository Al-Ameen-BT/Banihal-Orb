'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { AuthProvider } from '@/contexts/AuthContext';
import CommandMenu from '@/components/ui/CommandMenu';
import { ToastProvider } from '@/components/ui/Toast';
import { ConfirmProvider } from '@/components/ui/ConfirmDialog';
import SessionEndedProvider from '@/components/ui/SessionEndedDialog';
import PwaRegistrar from '@/components/PwaRegistrar';
import PushPrompt from '@/components/PushPrompt';

export default function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(() => new QueryClient({
    defaultOptions: { queries: { staleTime: 30_000, retry: 1 } },
  }));

  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <PwaRegistrar />
        <PushPrompt />
        <ToastProvider>
          <ConfirmProvider>
            <SessionEndedProvider>
              {children}
              <CommandMenu />
            </SessionEndedProvider>
          </ConfirmProvider>
        </ToastProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}
