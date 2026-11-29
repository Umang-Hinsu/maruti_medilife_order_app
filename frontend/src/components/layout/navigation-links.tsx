import { NavLink } from 'react-router';
import type { navigation } from '@/app/router/navigation';

export function NavigationLinks({ items, onNavigate }: {
  items: readonly (typeof navigation)[number][];
  onNavigate?: () => void;
}) {
  return items.map(({ path, label, icon: Icon }) => (
    <NavLink key={path} to={path} end={path === '/'} onClick={onNavigate} className="shell-link">
      <Icon size={20} aria-hidden="true" />
      <span>{label}</span>
    </NavLink>
  ));
}
