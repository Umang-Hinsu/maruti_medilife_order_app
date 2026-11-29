import { create } from 'zustand';
import type { User } from '@/types/api';

type AuthState = (
  | { status: 'loading' | 'anonymous' | 'unavailable'; user: null }
  | { status: 'authenticated'; user: User }
) & { notice?: string };

export const useAuth = create<AuthState>(() => ({ status: 'loading', user: null }));
