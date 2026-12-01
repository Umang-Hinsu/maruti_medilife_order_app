import type { InventoryRevision } from '@/types/api';

export interface CompanySnapshotRow { id: string; name: string }
export interface Company extends CompanySnapshotRow { active: boolean; activeProductCount: number }

export interface ProductSnapshotRow {
  id: string;
  companyId: string;
  name: string;
  packing: string;
  stockQuantity: number;
  mrp: string;
  imagePath: string | null;
  imageUrl?: string | null;
  imageVersion?: string;
  imageUpdatedAt?: string | null;
}

export interface Product extends ProductSnapshotRow {
  companyName: string;
  companyActive: boolean;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface InventorySnapshot {
  inventoryRevision: InventoryRevision;
  snapshotAt: string;
  companies: CompanySnapshotRow[];
  products: ProductSnapshotRow[];
}
