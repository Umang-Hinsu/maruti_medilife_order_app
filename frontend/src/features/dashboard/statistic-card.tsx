import { ChevronRight, type LucideIcon } from 'lucide-react';
import { Link } from 'react-router';

export function StatisticCard({ label, value, icon: Icon, tone, loading, to }: {
  label: string;
  value?: number;
  icon: LucideIcon;
  tone: 'blue' | 'amber' | 'green';
  loading: boolean;
  to?: string;
}) {
  const content = (
    <>
      <span className="statistic-icon"><Icon size={23} aria-hidden="true" /></span>
      <span className="statistic-text">
        <span className="statistic-label">{label}</span>
        {loading
          ? <span className="statistic-skeleton" aria-hidden="true" />
          : <span className="statistic-value" aria-label={value === undefined ? 'Unavailable' : undefined}>
              {value === undefined ? '—' : new Intl.NumberFormat('en-IN').format(value)}
            </span>}
      </span>
      {to && <ChevronRight aria-hidden="true" className="statistic-chevron" size={15} />}
    </>
  );
  return (
    <li className="statistic" data-tone={tone}>
      {to ? <Link to={to} className="statistic-card">{content}</Link> : <div className="statistic-card">{content}</div>}
    </li>
  );
}
