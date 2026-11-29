import { useRef } from 'react';
import { Ellipsis } from 'lucide-react';
import { matchPath, useLocation } from 'react-router';
import { navigation } from '@/app/router/navigation';
import { NavigationLinks } from './navigation-links';

const primary = navigation.filter((item) => item.mobile === 'primary');
const more = navigation.filter((item) => item.mobile === 'more');

export function MobileBottomNav() {
  const panel = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();
  const active = more.some(({ path }) => matchPath({ path, end: false }, pathname));

  return (
    <nav className="mobile-nav" aria-label="Mobile navigation">
      <NavigationLinks items={primary} />
      <button type="button" className="shell-link" popoverTarget="more-navigation"
        data-active={active || undefined} aria-label={active ? 'More, current section' : undefined}>
        <Ellipsis size={20} aria-hidden="true" />
        <span>More</span>
      </button>
      <div id="more-navigation" popover="auto" ref={panel} className="shell-popover more-navigation">
        <nav aria-label="More features">
          <NavigationLinks items={more} onNavigate={() => panel.current?.hidePopover()} />
        </nav>
      </div>
    </nav>
  );
}
