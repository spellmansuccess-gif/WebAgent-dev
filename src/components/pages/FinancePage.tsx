import React, { useEffect, useRef, useState } from 'react'
import { Wallet, TrendingUp, TrendingDown, DollarSign, Plus, Pencil, Trash2, X, Check, Upload } from 'lucide-react'
import { useFinanceStore } from '../../store/finance.store'
import type { FinanceAccount, FinanceTransaction } from '../../types/global'

const CATEGORIES = ['Food', 'Transport', 'Housing', 'Entertainment', 'Shopping', 'Healthcare', 'Subscriptions', 'Salary', 'Transfer', 'Other']
const CATEGORY_COLORS: Record<string, string> = {
  Food: '#F59E0B', Transport: '#3B82F6', Housing: '#8B5CF6', Entertainment: '#EC4899',
  Shopping: '#10B981', Healthcare: '#EF4444', Subscriptions: '#6366F1', Salary: '#22C55E',
  Transfer: '#64748B', Other: '#94A3B8',
}
const ACCOUNT_TYPES = ['checking', 'savings', 'credit', 'investment', 'cash'] as const
const ACCOUNT_COLORS = ['#F59E0B', '#3B82F6', '#8B5CF6', '#EC4899', '#10B981', '#EF4444', '#22C55E', '#64748B']

// ── Helpers ──────────────────────────────────────────────────────
function fmt(amount: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(amount)
}

function Badge({ label, color }: { label: string; color?: string }) {
  return (
    <span
      className="px-2 py-0.5 rounded text-xs font-medium"
      style={{ backgroundColor: (color ?? CATEGORY_COLORS[label] ?? '#64748B') + '33', color: color ?? CATEGORY_COLORS[label] ?? '#94A3B8' }}
    >
      {label}
    </span>
  )
}

// ── CSV Import ───────────────────────────────────────────────────
function parseCSV(text: string): Record<string, string>[] {
  const lines = text.trim().split(/\r?\n/)
  if (lines.length < 2) return []
  const headers = lines[0].split(',').map((h) => h.trim().toLowerCase().replace(/[^a-z_]/g, ''))
  return lines.slice(1).map((line) => {
    const vals = line.split(',')
    const obj: Record<string, string> = {}
    headers.forEach((h, i) => { obj[h] = (vals[i] ?? '').trim().replace(/^"|"$/g, '') })
    return obj
  })
}

// ── Category Bar Chart ────────────────────────────────────────────
function CategoryChart({ transactions }: { transactions: FinanceTransaction[] }) {
  const expenses = transactions.filter((t) => t.type === 'expense')
  const totals: Record<string, number> = {}
  expenses.forEach((t) => { totals[t.category] = (totals[t.category] ?? 0) + t.amount })
  const entries = Object.entries(totals).sort((a, b) => b[1] - a[1])
  if (entries.length === 0) {
    return <div className="text-text-tertiary text-sm py-8 text-center">No expense data for this month</div>
  }
  const max = entries[0][1]
  return (
    <svg width="100%" viewBox={`0 0 400 ${entries.length * 36 + 16}`} className="overflow-visible">
      {entries.map(([cat, val], i) => {
        const barWidth = (val / max) * 280
        const color = CATEGORY_COLORS[cat] ?? '#94A3B8'
        const y = i * 36 + 8
        return (
          <g key={cat}>
            <text x={0} y={y + 14} fontSize={12} fill="#94A3B8" dominantBaseline="middle">{cat}</text>
            <rect x={100} y={y} width={barWidth} height={20} rx={4} fill={color} fillOpacity={0.7} />
            <text x={106 + barWidth} y={y + 14} fontSize={11} fill={color} dominantBaseline="middle">{fmt(val)}</text>
          </g>
        )
      })}
    </svg>
  )
}

// ── Account Form ─────────────────────────────────────────────────
function AccountForm({
  initial,
  onSave,
  onCancel,
}: {
  initial?: Partial<FinanceAccount>
  onSave: (data: Omit<FinanceAccount, 'id' | 'created_at' | 'updated_at'>) => void
  onCancel: () => void
}) {
  const [name, setName] = useState(initial?.name ?? '')
  const [type, setType] = useState<FinanceAccount['type']>(initial?.type ?? 'checking')
  const [color, setColor] = useState(initial?.color ?? '#F59E0B')
  const [currency, setCurrency] = useState(initial?.currency ?? 'USD')

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim()) return
    onSave({ name: name.trim(), type, balance: initial?.balance ?? 0, currency, color })
  }

  return (
    <form onSubmit={handleSubmit} className="bg-bg-secondary border border-border-default rounded-lg p-4 space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="block text-xs text-text-tertiary mb-1">Account Name</label>
          <input
            className="w-full bg-bg-primary border border-border-default rounded px-2 py-1.5 text-sm text-text-primary outline-none focus:border-accent-cyan"
            value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Chase Checking" required
          />
        </div>
        <div>
          <label className="block text-xs text-text-tertiary mb-1">Type</label>
          <select
            className="w-full bg-bg-primary border border-border-default rounded px-2 py-1.5 text-sm text-text-primary outline-none focus:border-accent-cyan"
            value={type} onChange={(e) => setType(e.target.value as FinanceAccount['type'])}
          >
            {ACCOUNT_TYPES.map((t) => <option key={t} value={t}>{t.charAt(0).toUpperCase() + t.slice(1)}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs text-text-tertiary mb-1">Currency</label>
          <input
            className="w-full bg-bg-primary border border-border-default rounded px-2 py-1.5 text-sm text-text-primary outline-none focus:border-accent-cyan"
            value={currency} onChange={(e) => setCurrency(e.target.value)} maxLength={3}
          />
        </div>
        <div>
          <label className="block text-xs text-text-tertiary mb-1">Color</label>
          <div className="flex gap-1.5 flex-wrap">
            {ACCOUNT_COLORS.map((c) => (
              <button
                key={c} type="button"
                className="w-6 h-6 rounded-full border-2 transition-all"
                style={{ backgroundColor: c, borderColor: color === c ? '#22D3EE' : 'transparent' }}
                onClick={() => setColor(c)}
              />
            ))}
          </div>
        </div>
      </div>
      <div className="flex gap-2 justify-end">
        <button type="button" onClick={onCancel} className="px-3 py-1.5 text-sm text-text-secondary hover:text-text-primary">Cancel</button>
        <button type="submit" className="px-3 py-1.5 text-sm bg-accent-cyan text-bg-primary rounded font-medium hover:opacity-90">Save</button>
      </div>
    </form>
  )
}

// ── Transaction Form ──────────────────────────────────────────────
function TransactionForm({
  accounts,
  initial,
  onSave,
  onCancel,
}: {
  accounts: FinanceAccount[]
  initial?: Partial<FinanceTransaction>
  onSave: (data: Omit<FinanceTransaction, 'id' | 'created_at' | 'updated_at'>) => void
  onCancel: () => void
}) {
  const [accountId, setAccountId] = useState(initial?.account_id ?? accounts[0]?.id ?? '')
  const [type, setType] = useState<FinanceTransaction['type']>(initial?.type ?? 'expense')
  const [category, setCategory] = useState(initial?.category ?? 'Other')
  const [description, setDescription] = useState(initial?.description ?? '')
  const [amount, setAmount] = useState(initial?.amount?.toString() ?? '')
  const [date, setDate] = useState(initial?.date ?? new Date().toLocaleDateString('en-CA'))
  const [notes, setNotes] = useState(initial?.notes ?? '')

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!description.trim() || !amount || !accountId) return
    onSave({ account_id: accountId, type, category, description: description.trim(), amount: parseFloat(amount), date, notes })
  }

  return (
    <form onSubmit={handleSubmit} className="bg-bg-secondary border border-border-default rounded-lg p-4 space-y-3">
      <div className="grid grid-cols-3 gap-3">
        <div>
          <label className="block text-xs text-text-tertiary mb-1">Type</label>
          <select
            className="w-full bg-bg-primary border border-border-default rounded px-2 py-1.5 text-sm text-text-primary outline-none focus:border-accent-cyan"
            value={type} onChange={(e) => setType(e.target.value as FinanceTransaction['type'])}
          >
            <option value="income">Income</option>
            <option value="expense">Expense</option>
            <option value="transfer">Transfer</option>
          </select>
        </div>
        <div>
          <label className="block text-xs text-text-tertiary mb-1">Account</label>
          <select
            className="w-full bg-bg-primary border border-border-default rounded px-2 py-1.5 text-sm text-text-primary outline-none focus:border-accent-cyan"
            value={accountId} onChange={(e) => setAccountId(e.target.value)} required
          >
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs text-text-tertiary mb-1">Category</label>
          <select
            className="w-full bg-bg-primary border border-border-default rounded px-2 py-1.5 text-sm text-text-primary outline-none focus:border-accent-cyan"
            value={category} onChange={(e) => setCategory(e.target.value)}
          >
            {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div className="col-span-2">
          <label className="block text-xs text-text-tertiary mb-1">Description</label>
          <input
            className="w-full bg-bg-primary border border-border-default rounded px-2 py-1.5 text-sm text-text-primary outline-none focus:border-accent-cyan"
            value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Grocery run" required
          />
        </div>
        <div>
          <label className="block text-xs text-text-tertiary mb-1">Amount ($)</label>
          <input
            type="number" min="0" step="0.01"
            className="w-full bg-bg-primary border border-border-default rounded px-2 py-1.5 text-sm text-text-primary outline-none focus:border-accent-cyan"
            value={amount} onChange={(e) => setAmount(e.target.value)} required
          />
        </div>
        <div>
          <label className="block text-xs text-text-tertiary mb-1">Date</label>
          <input
            type="date"
            className="w-full bg-bg-primary border border-border-default rounded px-2 py-1.5 text-sm text-text-primary outline-none focus:border-accent-cyan"
            value={date} onChange={(e) => setDate(e.target.value)} required
          />
        </div>
        <div className="col-span-2">
          <label className="block text-xs text-text-tertiary mb-1">Notes (optional)</label>
          <input
            className="w-full bg-bg-primary border border-border-default rounded px-2 py-1.5 text-sm text-text-primary outline-none focus:border-accent-cyan"
            value={notes} onChange={(e) => setNotes(e.target.value)}
          />
        </div>
      </div>
      <div className="flex gap-2 justify-end">
        <button type="button" onClick={onCancel} className="px-3 py-1.5 text-sm text-text-secondary hover:text-text-primary">Cancel</button>
        <button type="submit" className="px-3 py-1.5 text-sm bg-accent-cyan text-bg-primary rounded font-medium hover:opacity-90">Save</button>
      </div>
    </form>
  )
}

// ── CSV Import Modal ──────────────────────────────────────────────
function CSVImportModal({
  accounts,
  onClose,
  onImport,
}: {
  accounts: FinanceAccount[]
  onClose: () => void
  onImport: (rows: Omit<FinanceTransaction, 'id' | 'created_at' | 'updated_at'>[]) => void
}) {
  const [rows, setRows] = useState<Omit<FinanceTransaction, 'id' | 'created_at' | 'updated_at'>[]>([])
  const [error, setError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = (ev) => {
      const text = ev.target?.result as string
      const parsed = parseCSV(text)
      const defaultAccountId = accounts[0]?.id ?? ''
      const mapped: Omit<FinanceTransaction, 'id' | 'created_at' | 'updated_at'>[] = []
      for (const row of parsed) {
        const amount = parseFloat(row.amount ?? '0')
        if (isNaN(amount)) continue
        const accountName = row.account ?? ''
        const account = accounts.find((a) => a.name.toLowerCase() === accountName.toLowerCase())
        mapped.push({
          account_id: account?.id ?? defaultAccountId,
          type: (row.type ?? 'expense') as FinanceTransaction['type'],
          category: row.category ?? 'Other',
          description: row.description ?? row.memo ?? 'Imported',
          amount: Math.abs(amount),
          date: row.date ?? new Date().toLocaleDateString('en-CA'),
          notes: '',
        })
      }
      if (mapped.length === 0) {
        setError('No valid rows found. Make sure the CSV has date, description, amount columns.')
      } else {
        setError('')
        setRows(mapped)
      }
    }
    reader.readAsText(file)
  }

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50">
      <div className="bg-bg-secondary border border-border-default rounded-xl p-6 w-[560px] max-h-[80vh] flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-text-primary">Import CSV</h2>
          <button onClick={onClose} className="text-text-tertiary hover:text-text-primary"><X size={16} /></button>
        </div>
        <p className="text-xs text-text-tertiary">Expected columns (case-insensitive): <code className="text-accent-cyan">date, description, amount, type, category, account</code></p>
        <input ref={fileRef} type="file" accept=".csv" className="hidden" onChange={handleFile} />
        <button
          onClick={() => fileRef.current?.click()}
          className="flex items-center gap-2 px-4 py-2 border border-dashed border-border-default rounded-lg text-sm text-text-secondary hover:border-accent-cyan hover:text-accent-cyan transition-colors"
        >
          <Upload size={16} /> Choose CSV file
        </button>
        {error && <p className="text-red-400 text-sm">{error}</p>}
        {rows.length > 0 && (
          <>
            <p className="text-sm text-text-secondary">{rows.length} transaction{rows.length !== 1 ? 's' : ''} found</p>
            <div className="overflow-y-auto flex-1 border border-border-default rounded-lg">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-bg-secondary">
                  <tr className="text-text-tertiary border-b border-border-default">
                    <th className="text-left px-3 py-2">Date</th>
                    <th className="text-left px-3 py-2">Description</th>
                    <th className="text-left px-3 py-2">Category</th>
                    <th className="text-right px-3 py-2">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, 20).map((r, i) => (
                    <tr key={i} className="border-b border-border-default/50">
                      <td className="px-3 py-1.5 text-text-tertiary">{r.date}</td>
                      <td className="px-3 py-1.5 text-text-primary">{r.description}</td>
                      <td className="px-3 py-1.5"><Badge label={r.category} /></td>
                      <td className={`px-3 py-1.5 text-right ${r.type === 'income' ? 'text-green-400' : 'text-red-400'}`}>{fmt(r.amount)}</td>
                    </tr>
                  ))}
                  {rows.length > 20 && <tr><td colSpan={4} className="px-3 py-2 text-text-tertiary text-center">… and {rows.length - 20} more</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="flex gap-2 justify-end">
              <button onClick={onClose} className="px-3 py-1.5 text-sm text-text-secondary hover:text-text-primary">Cancel</button>
              <button
                onClick={() => onImport(rows)}
                className="flex items-center gap-1.5 px-4 py-1.5 text-sm bg-accent-cyan text-bg-primary rounded font-medium hover:opacity-90"
              >
                <Check size={14} /> Import {rows.length} rows
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

// ── Dashboard Tab ─────────────────────────────────────────────────
function DashboardTab({ transactions, accounts }: { transactions: FinanceTransaction[]; accounts: FinanceAccount[] }) {
  const month = new Date().toISOString().slice(0, 7)
  const monthTxs = transactions.filter((t) => t.date.startsWith(month))
  const income = monthTxs.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount, 0)
  const expenses = monthTxs.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0)
  const net = income - expenses

  const recent = transactions.slice(0, 5)
  const accountMap = Object.fromEntries(accounts.map((a) => [a.id, a]))

  return (
    <div className="space-y-6">
      {/* Summary cards */}
      <div className="grid grid-cols-3 gap-4">
        <div className="bg-bg-secondary border border-border-default rounded-xl p-4">
          <div className="flex items-center gap-2 text-text-tertiary text-xs mb-2"><TrendingUp size={14} className="text-green-400" /> Monthly Income</div>
          <div className="text-2xl font-bold text-green-400">{fmt(income)}</div>
        </div>
        <div className="bg-bg-secondary border border-border-default rounded-xl p-4">
          <div className="flex items-center gap-2 text-text-tertiary text-xs mb-2"><TrendingDown size={14} className="text-red-400" /> Monthly Expenses</div>
          <div className="text-2xl font-bold text-red-400">{fmt(expenses)}</div>
        </div>
        <div className="bg-bg-secondary border border-border-default rounded-xl p-4">
          <div className="flex items-center gap-2 text-text-tertiary text-xs mb-2"><DollarSign size={14} className="text-accent-cyan" /> Net Balance</div>
          <div className={`text-2xl font-bold ${net >= 0 ? 'text-accent-cyan' : 'text-red-400'}`}>{fmt(net)}</div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-6">
        {/* Category chart */}
        <div className="bg-bg-secondary border border-border-default rounded-xl p-4">
          <h3 className="text-sm font-medium text-text-primary mb-4">Spending by Category</h3>
          <CategoryChart transactions={monthTxs} />
        </div>

        {/* Recent transactions */}
        <div className="bg-bg-secondary border border-border-default rounded-xl p-4">
          <h3 className="text-sm font-medium text-text-primary mb-4">Recent Transactions</h3>
          {recent.length === 0 ? (
            <div className="text-text-tertiary text-sm text-center py-6">No transactions yet</div>
          ) : (
            <div className="space-y-2">
              {recent.map((tx) => (
                <div key={tx.id} className="flex items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="text-sm text-text-primary truncate">{tx.description}</div>
                    <div className="text-xs text-text-tertiary">{tx.date} · {accountMap[tx.account_id]?.name ?? 'Unknown'}</div>
                  </div>
                  <Badge label={tx.category} />
                  <span className={`text-sm font-medium tabular-nums ${tx.type === 'income' ? 'text-green-400' : 'text-red-400'}`}>
                    {tx.type === 'income' ? '+' : '-'}{fmt(tx.amount)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

// ── Transactions Tab ──────────────────────────────────────────────
function TransactionsTab({
  transactions,
  accounts,
  typeFilter,
  accountFilter,
  monthFilter,
  onTypeFilter,
  onAccountFilter,
  onMonthFilter,
}: {
  transactions: FinanceTransaction[]
  accounts: FinanceAccount[]
  typeFilter: string
  accountFilter: string
  monthFilter: string
  onTypeFilter: (v: string) => void
  onAccountFilter: (v: string) => void
  onMonthFilter: (v: string) => void
}) {
  const [showForm, setShowForm] = useState(false)
  const [editId, setEditId] = useState<string | null>(null)
  const [showCSV, setShowCSV] = useState(false)
  const { addTransaction, updateTransaction, removeTransaction, setAccounts } = useFinanceStore()

  const filtered = transactions.filter((t) => {
    if (typeFilter !== 'all' && t.type !== typeFilter) return false
    if (accountFilter !== 'all' && t.account_id !== accountFilter) return false
    if (monthFilter && !t.date.startsWith(monthFilter)) return false
    return true
  })

  const accountMap = Object.fromEntries(accounts.map((a) => [a.id, a]))

  async function handleCreate(data: Omit<FinanceTransaction, 'id' | 'created_at' | 'updated_at'>) {
    try {
      const id = await window.api.createFinanceTransaction(data)
      const ts = new Date().toISOString()
      addTransaction({ ...data, id, created_at: ts, updated_at: ts })
      const accs = await window.api.getFinanceAccounts()
      setAccounts(accs as FinanceAccount[])
      setShowForm(false)
    } catch (err) { console.error('[FinancePage] createTransaction failed:', err) }
  }

  async function handleUpdate(id: string, data: Omit<FinanceTransaction, 'id' | 'created_at' | 'updated_at'>) {
    try {
      await window.api.updateFinanceTransaction(id, data)
      updateTransaction(id, data)
      const accs = await window.api.getFinanceAccounts()
      setAccounts(accs as FinanceAccount[])
      setEditId(null)
    } catch (err) { console.error('[FinancePage] updateTransaction failed:', err) }
  }

  async function handleDelete(id: string) {
    try {
      await window.api.deleteFinanceTransaction(id)
      removeTransaction(id)
      const accs = await window.api.getFinanceAccounts()
      setAccounts(accs as FinanceAccount[])
    } catch (err) { console.error('[FinancePage] deleteTransaction failed:', err) }
  }

  async function handleCSVImport(rows: Omit<FinanceTransaction, 'id' | 'created_at' | 'updated_at'>[]) {
    try {
      for (const row of rows) {
        const id = await window.api.createFinanceTransaction(row)
        const ts = new Date().toISOString()
        addTransaction({ ...row, id, created_at: ts, updated_at: ts })
      }
      const accs = await window.api.getFinanceAccounts()
      setAccounts(accs as FinanceAccount[])
      setShowCSV(false)
    } catch (err) { console.error('[FinancePage] csvImport failed:', err) }
  }

  return (
    <div className="space-y-4">
      {showCSV && (
        <CSVImportModal accounts={accounts} onClose={() => setShowCSV(false)} onImport={handleCSVImport} />
      )}

      {/* Filter bar */}
      <div className="flex items-center gap-3 flex-wrap">
        <select
          className="bg-bg-secondary border border-border-default rounded px-2 py-1.5 text-sm text-text-primary outline-none focus:border-accent-cyan"
          value={typeFilter} onChange={(e) => onTypeFilter(e.target.value)}
        >
          <option value="all">All types</option>
          <option value="income">Income</option>
          <option value="expense">Expense</option>
          <option value="transfer">Transfer</option>
        </select>
        <select
          className="bg-bg-secondary border border-border-default rounded px-2 py-1.5 text-sm text-text-primary outline-none focus:border-accent-cyan"
          value={accountFilter} onChange={(e) => onAccountFilter(e.target.value)}
        >
          <option value="all">All accounts</option>
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <input
          type="month"
          className="bg-bg-secondary border border-border-default rounded px-2 py-1.5 text-sm text-text-primary outline-none focus:border-accent-cyan"
          value={monthFilter} onChange={(e) => onMonthFilter(e.target.value)}
        />
        <div className="flex-1" />
        <button
          onClick={() => setShowCSV(true)}
          className="flex items-center gap-1.5 px-3 py-1.5 text-sm border border-border-default rounded text-text-secondary hover:text-text-primary hover:border-accent-cyan transition-colors"
        >
          <Upload size={14} /> Import CSV
        </button>
        <button
          onClick={() => { setShowForm(true); setEditId(null) }}
          className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-accent-cyan text-bg-primary rounded font-medium hover:opacity-90"
        >
          <Plus size={14} /> Add Transaction
        </button>
      </div>

      {/* Add form */}
      {showForm && (
        <TransactionForm accounts={accounts} onSave={handleCreate} onCancel={() => setShowForm(false)} />
      )}

      {/* Transaction list */}
      <div className="bg-bg-secondary border border-border-default rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="py-12 text-center text-text-tertiary text-sm">No transactions found</div>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="border-b border-border-default text-text-tertiary text-xs">
                <th className="text-left px-4 py-3">Date</th>
                <th className="text-left px-4 py-3">Description</th>
                <th className="text-left px-4 py-3">Category</th>
                <th className="text-left px-4 py-3">Account</th>
                <th className="text-right px-4 py-3">Amount</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {filtered.map((tx) => (
                <React.Fragment key={tx.id}>
                  <tr className="border-b border-border-default/50 hover:bg-bg-primary/50 transition-colors">
                    <td className="px-4 py-3 text-sm text-text-tertiary whitespace-nowrap">{tx.date}</td>
                    <td className="px-4 py-3 text-sm text-text-primary">{tx.description}</td>
                    <td className="px-4 py-3"><Badge label={tx.category} /></td>
                    <td className="px-4 py-3 text-sm text-text-secondary">
                      {accountMap[tx.account_id] && (
                        <span className="flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full inline-block" style={{ backgroundColor: accountMap[tx.account_id].color }} />
                          {accountMap[tx.account_id].name}
                        </span>
                      )}
                    </td>
                    <td className={`px-4 py-3 text-sm font-medium tabular-nums text-right ${tx.type === 'income' ? 'text-green-400' : tx.type === 'transfer' ? 'text-blue-400' : 'text-red-400'}`}>
                      {tx.type === 'income' ? '+' : tx.type === 'transfer' ? '↔' : '-'}{fmt(tx.amount)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2 justify-end">
                        <button onClick={() => setEditId(tx.id)} className="text-text-tertiary hover:text-accent-cyan transition-colors"><Pencil size={14} /></button>
                        <button onClick={() => handleDelete(tx.id)} className="text-text-tertiary hover:text-red-400 transition-colors"><Trash2 size={14} /></button>
                      </div>
                    </td>
                  </tr>
                  {editId === tx.id && (
                    <tr>
                      <td colSpan={6} className="px-4 py-3">
                        <TransactionForm
                          accounts={accounts}
                          initial={tx}
                          onSave={(data) => handleUpdate(tx.id, data)}
                          onCancel={() => setEditId(null)}
                        />
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}

// ── Accounts Tab ──────────────────────────────────────────────────
function AccountsTab({ accounts }: { accounts: FinanceAccount[] }) {
  const [showForm, setShowForm] = useState(false)
  const [editId, setEditId] = useState<string | null>(null)
  const { addAccount, updateAccount, removeAccount } = useFinanceStore()

  async function handleCreate(data: Omit<FinanceAccount, 'id' | 'created_at' | 'updated_at'>) {
    try {
      const id = await window.api.createFinanceAccount(data)
      const ts = new Date().toISOString()
      addAccount({ ...data, id, created_at: ts, updated_at: ts })
      setShowForm(false)
    } catch (err) { console.error('[FinancePage] createAccount failed:', err) }
  }

  async function handleUpdate(id: string, data: Omit<FinanceAccount, 'id' | 'created_at' | 'updated_at'>) {
    try {
      await window.api.updateFinanceAccount(id, data)
      updateAccount(id, data)
      setEditId(null)
    } catch (err) { console.error('[FinancePage] updateAccount failed:', err) }
  }

  async function handleDelete(id: string) {
    try {
      await window.api.deleteFinanceAccount(id)
      removeAccount(id)
    } catch (err) { console.error('[FinancePage] deleteAccount failed:', err) }
  }

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <button
          onClick={() => { setShowForm(true); setEditId(null) }}
          className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-accent-cyan text-bg-primary rounded font-medium hover:opacity-90"
        >
          <Plus size={14} /> Add Account
        </button>
      </div>

      {showForm && (
        <AccountForm onSave={handleCreate} onCancel={() => setShowForm(false)} />
      )}

      <div className="grid grid-cols-2 gap-4">
        {accounts.map((account) => (
          <React.Fragment key={account.id}>
            <div className="bg-bg-secondary border border-border-default rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-3 h-3 rounded-full" style={{ backgroundColor: account.color }} />
                  <div>
                    <div className="text-sm font-medium text-text-primary">{account.name}</div>
                    <Badge label={account.type} color={account.color} />
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button onClick={() => setEditId(account.id)} className="text-text-tertiary hover:text-accent-cyan transition-colors"><Pencil size={14} /></button>
                  <button onClick={() => handleDelete(account.id)} className="text-text-tertiary hover:text-red-400 transition-colors"><Trash2 size={14} /></button>
                </div>
              </div>
              <div className={`text-2xl font-bold ${account.balance >= 0 ? 'text-text-primary' : 'text-red-400'}`}>
                {fmt(account.balance)}
              </div>
              <div className="text-xs text-text-tertiary">{account.currency}</div>
            </div>
            {editId === account.id && (
              <div className="col-span-2">
                <AccountForm
                  initial={account}
                  onSave={(data) => handleUpdate(account.id, data)}
                  onCancel={() => setEditId(null)}
                />
              </div>
            )}
          </React.Fragment>
        ))}
        {accounts.length === 0 && !showForm && (
          <div className="col-span-2 py-12 text-center text-text-tertiary text-sm">No accounts yet — add one to get started</div>
        )}
      </div>
    </div>
  )
}

// ── Main Page ─────────────────────────────────────────────────────
export function FinancePage(): React.JSX.Element {
  const {
    accounts, transactions, activeTab, typeFilter, accountFilter, monthFilter, loading,
    setAccounts, setTransactions, setActiveTab, setTypeFilter, setAccountFilter, setMonthFilter, setLoading,
  } = useFinanceStore()

  useEffect(() => {
    async function load() {
      setLoading(true)
      try {
        const [accs, txs] = await Promise.all([
          window.api.getFinanceAccounts(),
          window.api.getFinanceTransactions(),
        ])
        setAccounts(accs as FinanceAccount[])
        setTransactions(txs as FinanceTransaction[])
      } catch (err) {
        console.error('[FinancePage] load error:', err)
      } finally {
        setLoading(false)
      }
    }
    load()
  }, [])

  const tabs: Array<{ id: typeof activeTab; label: string }> = [
    { id: 'dashboard', label: 'Dashboard' },
    { id: 'transactions', label: 'Transactions' },
    { id: 'accounts', label: 'Accounts' },
  ]

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* Header */}
      <div className="px-6 py-4 border-b border-border-default flex items-center gap-3">
        <Wallet size={20} className="text-accent-cyan" />
        <h1 className="text-lg font-semibold text-text-primary">Finance</h1>
      </div>

      {/* Tabs */}
      <div className="px-6 border-b border-border-default">
        <div className="flex gap-1">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
                activeTab === tab.id
                  ? 'border-accent-cyan text-accent-cyan'
                  : 'border-transparent text-text-secondary hover:text-text-primary'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-6">
        {loading ? (
          <div className="flex items-center justify-center h-full text-text-tertiary text-sm">Loading…</div>
        ) : activeTab === 'dashboard' ? (
          <DashboardTab transactions={transactions} accounts={accounts} />
        ) : activeTab === 'transactions' ? (
          <TransactionsTab
            transactions={transactions}
            accounts={accounts}
            typeFilter={typeFilter}
            accountFilter={accountFilter}
            monthFilter={monthFilter}
            onTypeFilter={setTypeFilter}
            onAccountFilter={setAccountFilter}
            onMonthFilter={setMonthFilter}
          />
        ) : (
          <AccountsTab accounts={accounts} />
        )}
      </div>
    </div>
  )
}
