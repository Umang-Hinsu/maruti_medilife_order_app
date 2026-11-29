import { create } from 'zustand';

export const useConnectivityStore = create(() => ({
  browserOnline: navigator.onLine,
  apiReachable: null as boolean | null,
}));
