import type { ReactNode } from 'react';

export function RouteMessage({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <main className="route-message">
      <h1>{title}</h1>
      {children}
    </main>
  );
}
