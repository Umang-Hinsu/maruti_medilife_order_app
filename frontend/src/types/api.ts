export interface ApiResponse<T> { data: T }
export interface Pagination { page: number; limit: number; hasMore: boolean }
export interface Paginated<T> extends ApiResponse<T[]> { pagination: Pagination }

export interface ApiErrorResponse {
  error: { code: string; message: string; details?: unknown };
  data?: unknown;
}

export interface User { id: string; username: string }
export interface AccessSession { accessToken: string; expiresIn: number }
export interface LoginSession extends AccessSession { user: User }

export type InventoryRevision = string;
export type CustomerRevision = string;
export interface SyncVersions {
  inventoryRevision: InventoryRevision;
  customerRevision: CustomerRevision;
}
