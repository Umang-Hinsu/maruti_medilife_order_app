import { HeartPulse } from 'lucide-react';
import { Outlet, useMatch } from 'react-router';
import { navigation } from '@/app/router/navigation';
import { OfflineNotice } from '@/components/common/offline-notice';
import { MobileBottomNav } from './mobile-bottom-nav';
import { NavigationLinks } from './navigation-links';
import { UserMenu } from './user-menu';
import './app-layout.css';

export function AppLayout() {
  const syncPage = useMatch('/sync');
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">Skip to content</a>
      <aside className="desktop-sidebar">
        <nav aria-label="Desktop navigation"><NavigationLinks items={navigation} /></nav>
      </aside>
      <header className="shell-header">
        <span className="shell-brand"><HeartPulse size={23} aria-hidden="true" />Maruti Medilife</span>
        <UserMenu />
      </header>
      <main id="main-content" className="shell-content" tabIndex={-1}>
        {!syncPage && <OfflineNotice />}
        <Outlet />
      </main>
      <MobileBottomNav />
    </div>
  );
}
