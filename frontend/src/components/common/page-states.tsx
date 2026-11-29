import type { ReactNode } from 'react';

export function LoadingState({ children }: { children: ReactNode }) {
  return <p role="status">{children}</p>;
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <p>{children}</p>;
}

export function ErrorState({ children }: { children: ReactNode }) {
  return <p role="alert">{children}</p>;
}
