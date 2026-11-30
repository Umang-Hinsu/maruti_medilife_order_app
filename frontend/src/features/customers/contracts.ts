import type { CustomerRevision } from '@/types/api';

export interface CustomerSummary {
  id: string;
  name: string;
  address: string | null;
  active: boolean;
  updatedAt: string;
}

export interface Customer extends CustomerSummary {
  createdAt: string;
}

export interface CustomerSnapshot {
  customerRevision: CustomerRevision;
  snapshotAt: string;
  customers: CustomerSummary[];
}
