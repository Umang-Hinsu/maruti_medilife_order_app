import { ClipboardList, FileSpreadsheet, House, Package, Receipt, RefreshCw, Users } from 'lucide-react';
import { matchPath } from 'react-router';

export const navigation = [
  { path: '/', label: 'Dashboard', icon: House, mobile: 'primary' },
  { path: '/products', label: 'Products', icon: Package, mobile: 'primary' },
  { path: '/customers', label: 'Customers', icon: Users, mobile: 'primary' },
  { path: '/orders', label: 'Orders', icon: ClipboardList, mobile: 'primary' },
  { path: '/billing', label: 'Billing', icon: Receipt, mobile: 'more' },
  { path: '/stock-import', label: 'Stock import', icon: FileSpreadsheet, mobile: 'more' },
  { path: '/sync', label: 'Data synchronization', icon: RefreshCw, mobile: 'more' },
] as const;

export const protectedPages = [
  ...navigation.map(({ path, label }) => ({ path, title: label })),
  { path: '/products/:id', title: 'Product details' },
  { path: '/orders/new', title: 'New order' },
  { path: '/orders/:id', title: 'Order details' },
  { path: '/orders/:id/edit', title: 'Edit order' },
  { path: '/orders/:id/invoice', title: 'Order document' },
];

export function protectedDestination(value: unknown) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/';
  const destination = new URL(value, window.location.origin);
  if (destination.origin !== window.location.origin || destination.pathname.startsWith('//')) return '/';
  return protectedPages.some(({ path }) => matchPath(path, destination.pathname))
    ? destination.pathname + destination.search
    : '/';
}
