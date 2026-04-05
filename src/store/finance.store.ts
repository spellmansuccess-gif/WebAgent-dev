import { create } from 'zustand'
import type { FinanceAccount, FinanceTransaction } from '../types/global'

interface FinanceState {
  accounts: FinanceAccount[]
  transactions: FinanceTransaction[]
  activeTab: 'dashboard' | 'transactions' | 'accounts'
  typeFilter: 'all' | 'income' | 'expense' | 'transfer'
  accountFilter: string
  monthFilter: string
  loading: boolean
  setAccounts: (accounts: FinanceAccount[]) => void
  setTransactions: (transactions: FinanceTransaction[]) => void
  setActiveTab: (tab: FinanceState['activeTab']) => void
  setTypeFilter: (filter: FinanceState['typeFilter']) => void
  setAccountFilter: (id: string) => void
  setMonthFilter: (month: string) => void
  setLoading: (loading: boolean) => void
  addAccount: (account: FinanceAccount) => void
  updateAccount: (id: string, updates: Partial<FinanceAccount>) => void
  removeAccount: (id: string) => void
  addTransaction: (tx: FinanceTransaction) => void
  updateTransaction: (id: string, updates: Partial<FinanceTransaction>) => void
  removeTransaction: (id: string) => void
}

export const useFinanceStore = create<FinanceState>((set) => ({
  accounts: [],
  transactions: [],
  activeTab: 'dashboard',
  typeFilter: 'all',
  accountFilter: 'all',
  monthFilter: new Date().toISOString().slice(0, 7),
  loading: false,
  setAccounts: (accounts) => set({ accounts }),
  setTransactions: (transactions) => set({ transactions }),
  setActiveTab: (activeTab) => set({ activeTab }),
  setTypeFilter: (typeFilter) => set({ typeFilter }),
  setAccountFilter: (accountFilter) => set({ accountFilter }),
  setMonthFilter: (monthFilter) => set({ monthFilter }),
  setLoading: (loading) => set({ loading }),
  addAccount: (account) => set((s) => ({ accounts: [...s.accounts, account] })),
  updateAccount: (id, updates) =>
    set((s) => ({ accounts: s.accounts.map((a) => (a.id === id ? { ...a, ...updates } : a)) })),
  removeAccount: (id) =>
    set((s) => ({
      accounts: s.accounts.filter((a) => a.id !== id),
      transactions: s.transactions.filter((t) => t.account_id !== id),
    })),
  addTransaction: (tx) => set((s) => ({ transactions: [tx, ...s.transactions] })),
  updateTransaction: (id, updates) =>
    set((s) => ({ transactions: s.transactions.map((t) => (t.id === id ? { ...t, ...updates } : t)) })),
  removeTransaction: (id) =>
    set((s) => ({ transactions: s.transactions.filter((t) => t.id !== id) })),
}))
