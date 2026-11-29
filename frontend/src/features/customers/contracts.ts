import type { CustomerRevision } from '@/types/api';

export interface CustomerSummary {
  id: string;
  name: string;
  contactPerson: string | null;
  mobile: string | null;
  city: string | null;
  active: boolean;
  updatedAt: string;
}

export interface Customer extends CustomerSummary {
  address: string | null;
  gstin: string | null;
  createdAt: string;
}

export interface CustomerSnapshot {
  customerRevision: CustomerRevision;
  snapshotAt: string;
  customers: CustomerSummary[];
}
