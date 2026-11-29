import { BriefcaseMedical, ClipboardList, Clock, Package, ShoppingCart, SquareCheck, Users } from 'lucide-react';
import { Link } from 'react-router';
import { ErrorState, LoadingState } from '@/components/common/page-states';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { useConnectivity } from '@/hooks/use-connectivity';
import { useAuth } from '@/stores/auth';
import { useDashboardSummary } from './queries';
import { StatisticCard } from './statistic-card';
import './dashboard.css';

const actions = [
  { label: 'Customers', path: '/customers', icon: Users, tone: 'blue' },
  { label: 'Orders', path: '/orders/new', icon: ShoppingCart, tone: 'green' },
  { label: 'Stock', path: '/products', icon: Package, tone: 'amber' },
  { label: 'Order History', path: '/orders', icon: Clock, tone: 'purple' },
] as const;

export function DashboardPage() {
  const username = useAuth((state) => state.user?.username);
  const { browserOnline, apiReachable } = useConnectivity();
  const { data, isFetching, isError, refetch } = useDashboardSummary();
  const loading = !data && isFetching;
  const stale = Boolean(data) && (!browserOnline || isError || apiReachable === false);

  return (
    <PageContainer>
      <div className="dashboard-page">
        <PageHeader title="Dashboard" />
        {username && <p className="dashboard-greeting">Welcome, {username}</p>}
        <div className="dashboard-status">
          {loading && <LoadingState>Loading billing totals…</LoadingState>}
          {data && isFetching && <LoadingState>Refreshing billing totals…</LoadingState>}
          {!browserOnline && <p role="status">{stale ? 'Offline. Showing the last available totals.' : 'Connect to view billing totals.'}</p>}
          {browserOnline && stale && <p role="status">Showing the last available totals. They may be out of date.</p>}
          {browserOnline && isError && !isFetching && (
            <>
              <ErrorState>Could not load current billing totals.</ErrorState>
              <Button onClick={() => void refetch()}>Retry totals</Button>
            </>
          )}
          {data?.totalBills === 0 && !stale && <p role="status">No pending or billed orders yet.</p>}
        </div>
        <ul className="dashboard-statistics" aria-label="Billing statistics" aria-busy={isFetching}>
          <StatisticCard label="Total Bills" tone="blue" icon={BriefcaseMedical} value={data?.totalBills} loading={loading} />
          <StatisticCard label="Pending Billing" tone="amber" icon={ClipboardList} value={data?.pendingBilling}
            loading={loading} to="/orders?status=PENDING_BILLING" />
          <StatisticCard label="Billed" tone="green" icon={SquareCheck} value={data?.billed}
            loading={loading} to="/orders?status=BILLED" />
        </ul>
        <section className="dashboard-actions" aria-labelledby="quick-actions">
          <h2 id="quick-actions">Quick Actions</h2>
          <div className="dashboard-action-grid">
            {actions.map(({ label, path, icon: Icon, tone }) => (
              <Link to={path} data-tone={tone} key={path}>
                <span className="statistic-icon"><Icon size={22} aria-hidden="true" /></span>
                <span>{label}</span>
              </Link>
            ))}
          </div>
        </section>
      </div>
    </PageContainer>
  );
}
