import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { GitCompare, History } from 'lucide-react'
import type { LoadTestRun } from '@/data/types'
import { useCurrentUser } from '@/store/useAppStore'
import { formatDate, formatInt, formatTime } from '@/lib/format'
import { infraLabel, TEST_TYPES } from '@/lib/loadtest'
import { platformShort } from '@/lib/cloud'
import { loadComparePath, loadTestPath } from '@/lib/paths'
import { DataTable, StopRowClick, type Column } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { LoadRunBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/controls'

/** Past runs with checkboxes to compare two to four of them. */
export function RunHistoryTable({ runs, envName }: { runs: LoadTestRun[]; envName?: (envId: string) => string }) {
  const user = useCurrentUser()
  const navigate = useNavigate()
  const [picked, setPicked] = useState<string[]>([])
  if (!user) return null
  const toggle = (id: string, on: boolean) => setPicked((p) => (on ? [...p, id].slice(-4) : p.filter((x) => x !== id)))
  const users = (r: LoadTestRun) => (r.config.type === 'spike' ? `${r.config.startUsers}→${r.config.peakUsers}` : formatInt(r.summary?.peakUsers ?? r.config.peakUsers))
  const columns: Column<LoadTestRun>[] = [
    {
      key: 'pick',
      header: '',
      className: 'w-10',
      cell: (r) => (
        <StopRowClick>
          <Checkbox checked={picked.includes(r.id)} onCheckedChange={(c) => toggle(r.id, c === true)} disabled={r.status === 'running'} aria-label={`Compare ${TEST_TYPES[r.config.type].label} test from ${formatDate(r.startedAt)}`} />
        </StopRowClick>
      ),
    },
    {
      key: 'type',
      header: 'Test',
      cell: (r) => (
        <span>
          <span className="block font-semibold text-text-primary">{TEST_TYPES[r.config.type].label}</span>
          {envName && <span className="text-caption text-text-muted">{envName(r.envId)}</span>}
        </span>
      ),
    },
    { key: 'users', header: 'Users', align: 'right', cell: (r) => <span className="tabular">{users(r)}</span> },
    { key: 'rps', header: 'Peak req/s', align: 'right', cell: (r) => <span className="tabular">{r.summary ? formatInt(r.summary.peakRps) : '—'}</span> },
    { key: 'p95', header: 'p95', align: 'right', cell: (r) => <span className="tabular">{r.summary ? `${formatInt(r.summary.peakP95)} ms` : '—'}</span> },
    { key: 'err', header: 'Errors', align: 'right', className: 'hidden lg:table-cell', cell: (r) => <span className="tabular">{r.summary ? `${r.summary.errorPct.toFixed(1)}%` : '—'}</span> },
    { key: 'health', header: 'Health', cell: (r) => <LoadRunBadge run={r} /> },
    { key: 'infra', header: 'Infrastructure', className: 'hidden xl:table-cell', cell: (r) => <span className="text-text-secondary">{platformShort(r.infra.providerId, r.infra.platform)} · {infraLabel(r.infra)}</span> },
    { key: 'when', header: 'When', cell: (r) => <span className="text-text-secondary">{formatDate(r.startedAt)}, {formatTime(r.startedAt)}</span> },
  ]
  return (
    <section className="flex flex-col gap-3" aria-label="Run history">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-heading text-h3 text-text-primary">Run history</h3>
        <Button variant="secondary" size="compact" disabled={picked.length < 2} onClick={() => navigate(loadComparePath(user.role, picked))}>
          <GitCompare /> Compare selected ({picked.length})
        </Button>
      </div>
      <DataTable
        rows={runs}
        columns={columns}
        rowKey={(r) => r.id}
        rowLabel={(r) => `Open ${TEST_TYPES[r.config.type].label} test from ${formatDate(r.startedAt)}`}
        onRowClick={(r) => navigate(loadTestPath(user.role, r.id))}
        mobileCard={(r) => (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-text-primary">{TEST_TYPES[r.config.type].label} · {users(r)} users</span>
              <LoadRunBadge run={r} />
            </div>
            <span className="tabular text-caption text-text-secondary">
              {r.summary ? `p95 ${formatInt(r.summary.peakP95)} ms · ${formatInt(r.summary.peakRps)} req/s · ${r.summary.errorPct.toFixed(1)}% errors` : 'No result'} · {formatDate(r.startedAt)}
            </span>
            <StopRowClick>
              <label className="flex items-center gap-2 text-caption text-text-secondary">
                <Checkbox checked={picked.includes(r.id)} onCheckedChange={(c) => toggle(r.id, c === true)} disabled={r.status === 'running'} /> Compare
              </label>
            </StopRowClick>
          </div>
        )}
        empty={<EmptyState icon={History} title="No load tests yet" description="Runs you start appear here, with their results and health." />}
      />
    </section>
  )
}
