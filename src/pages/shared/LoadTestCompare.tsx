import { useMemo } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Download, GitCompare } from 'lucide-react'
import type { LoadTestRun } from '@/data/types'
import { useAppStore, useCurrentUser } from '@/store/useAppStore'
import { axisProps, CHART_COLORS, CHART_GRID } from '@/lib/chart'
import { formatDate, formatInt, formatTime } from '@/lib/format'
import { platformShort } from '@/lib/cloud'
import { infraLabel, loadTestAccess, TEST_TYPES } from '@/lib/loadtest'
import { downloadText } from '@/lib/metrics'
import { loadTestPath } from '@/lib/paths'
import { cn } from '@/lib/utils'
import { PageHeader } from '@/components/layout/PageHeader'
import { ChartCard, ChartLegend, ChartTooltip } from '@/components/shared/ChartCard'
import { EmptyState } from '@/components/shared/EmptyState'
import { LoadRunBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'

type Row = { label: string; value: (r: LoadTestRun) => number | null; format: (n: number) => string; better?: 'higher' | 'lower' }

const ROWS: Row[] = [
  { label: 'Users reached', value: (r) => r.summary?.peakUsers ?? null, format: formatInt },
  { label: 'Most users within targets', value: (r) => r.summary?.maxUsersWithinTarget ?? null, format: formatInt, better: 'higher' },
  { label: 'Peak requests / s', value: (r) => r.summary?.peakRps ?? null, format: formatInt, better: 'higher' },
  { label: 'Steady requests / s', value: (r) => r.summary?.steadyRps ?? null, format: formatInt, better: 'higher' },
  { label: 'p95 in steady state', value: (r) => r.summary?.steadyP95 ?? null, format: (n) => `${formatInt(n)} ms`, better: 'lower' },
  { label: 'p95 at peak', value: (r) => r.summary?.peakP95 ?? null, format: (n) => `${formatInt(n)} ms`, better: 'lower' },
  { label: 'p99', value: (r) => r.summary?.p99 ?? null, format: (n) => `${formatInt(n)} ms`, better: 'lower' },
  { label: 'Average response', value: (r) => r.summary?.avgMs ?? null, format: (n) => `${formatInt(n)} ms`, better: 'lower' },
  { label: 'Error rate', value: (r) => r.summary?.errorPct ?? null, format: (n) => `${n.toFixed(2)}%`, better: 'lower' },
  { label: 'CPU at peak', value: (r) => r.summary?.maxCpu ?? null, format: (n) => `${n}%`, better: 'lower' },
  { label: 'Memory at peak', value: (r) => r.summary?.maxMem ?? null, format: (n) => `${n}%`, better: 'lower' },
  { label: 'Most pods or containers', value: (r) => r.summary?.maxPods ?? null, format: formatInt },
  { label: 'Restarts', value: (r) => r.summary?.restarts ?? null, format: formatInt, better: 'lower' },
  { label: 'Cost a month', value: (r) => r.infra.monthlyCost, format: (n) => `${formatInt(n)} credits`, better: 'lower' },
]

export default function LoadTestCompare() {
  const [params] = useSearchParams()
  const user = useCurrentUser()
  const allRuns = useAppStore((s) => s.loadTestRuns)
  const environments = useAppStore((s) => s.environments)
  const projects = useAppStore((s) => s.projects)
  const deployments = useAppStore((s) => s.deployments)
  const ids = (params.get('runs') ?? '').split(',').filter(Boolean).slice(0, 4)
  const runs = useMemo(() => {
    if (!user) return []
    return ids
      .map((id) => allRuns.find((r) => r.id === id))
      .filter((r): r is LoadTestRun => !!r && r.status !== 'running')
      .filter((r) => {
        if (user.role === 'super_admin' || r.actorId === user.id) return true
        const env = environments.find((e) => e.id === r.envId)
        return !!env && env.tenantId === user.tenantId && loadTestAccess(user, env, projects, deployments.filter((d) => d.envId === env.id).map((d) => d.projectId)).view
      })
  }, [ids.join(','), allRuns, environments, projects, deployments, user])
  const envName = (id: string) => environments.find((e) => e.id === id)?.spec.name ?? id
  const overlay = useMemo(
    () =>
      Array.from({ length: 21 }, (_, i) => {
        const row: Record<string, number> = { pct: i * 5 }
        runs.forEach((r, j) => {
          const p = r.points[Math.min(r.points.length - 1, Math.round((i / 20) * (r.points.length - 1)))]
          if (p) {
            row[`p95_${j}`] = p.p95
            row[`rps_${j}`] = Math.round(p.rps)
          }
        })
        return row
      }),
    [runs],
  )

  if (!user) return null
  const name = (r: LoadTestRun, j: number) => `Run ${j + 1}: ${TEST_TYPES[r.config.type].label}, ${formatDate(r.startedAt)}`
  const best = (row: Row) => {
    if (!row.better) return null
    const vals = runs.map(row.value).filter((v): v is number => v !== null)
    if (vals.length < 2 || new Set(vals).size === 1) return null
    return row.better === 'higher' ? Math.max(...vals) : Math.min(...vals)
  }
  const download = () => {
    const lines = [['Metric', ...runs.map((r, j) => name(r, j))].join(','), ['Infrastructure', ...runs.map((r) => `"${infraLabel(r.infra)}"`)].join(','), ...ROWS.map((row) => [row.label, ...runs.map((r) => row.value(r) ?? '')].join(','))]
    downloadText('load-test-comparison.csv', lines.join('\n'))
  }

  return (
    <>
      <PageHeader
        eyebrow="Load tests"
        title="Compare load tests"
        description="The same metrics side by side, across test runs and infrastructure setups. The best value in each row is highlighted."
        actions={
          runs.length > 1 && (
            <Button variant="secondary" onClick={download}>
              <Download /> Download CSV
            </Button>
          )
        }
      />
      {runs.length < 2 ? (
        <div className="card">
          <EmptyState icon={GitCompare} title="Pick two to four finished runs to compare" description="Tick runs in an environment’s run history, then choose Compare selected." />
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          <section className="card overflow-x-auto p-0" aria-label="Comparison">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="bg-bg-subtle text-left text-caption text-text-secondary">
                <tr>
                  <th scope="col" className="w-56 px-4 py-3 font-semibold">
                    Metric
                  </th>
                  {runs.map((r, j) => (
                    <th key={r.id} scope="col" className="px-4 py-3 align-top font-semibold">
                      <Link to={loadTestPath(user.role, r.id)} className="link">
                        Run {j + 1}
                      </Link>
                      <span className="block font-normal text-text-muted">
                        {formatDate(r.startedAt)}, {formatTime(r.startedAt)}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {(
                  [
                    ['Environment', (r: LoadTestRun) => envName(r.envId)],
                    ['Test', (r: LoadTestRun) => TEST_TYPES[r.config.type].label],
                    ['Health', (r: LoadTestRun) => <LoadRunBadge run={r} />],
                    ['Infrastructure', (r: LoadTestRun) => `${platformShort(r.infra.providerId, r.infra.platform)} · ${infraLabel(r.infra)}`],
                  ] as [string, (r: LoadTestRun) => React.ReactNode][]
                ).map(([label, cell]) => (
                  <tr key={label} className="h-11">
                    <th scope="row" className="px-4 text-left font-normal text-text-secondary">
                      {label}
                    </th>
                    {runs.map((r) => (
                      <td key={r.id} className="px-4 py-2 text-text-primary">
                        {cell(r)}
                      </td>
                    ))}
                  </tr>
                ))}
                {ROWS.map((row) => {
                  const b = best(row)
                  return (
                    <tr key={row.label} className="h-11">
                      <th scope="row" className="px-4 text-left font-normal text-text-secondary">
                        {row.label}
                      </th>
                      {runs.map((r) => {
                        const v = row.value(r)
                        return (
                          <td key={r.id} className={cn('tabular px-4 text-right', b !== null && v === b ? 'font-semibold text-indigo-text' : 'text-text-primary')}>
                            {v === null ? '—' : row.format(v)}
                          </td>
                        )
                      })}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </section>
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            {(['p95', 'rps'] as const).map((k) => (
              <ChartCard
                key={k}
                title={k === 'p95' ? 'p95 response time' : 'Requests a second'}
                description="Through each test, from start (0%) to end (100%)"
                height={240}
                actions={<ChartLegend items={runs.map((_, j) => ({ label: `Run ${j + 1}`, color: CHART_COLORS[j]! }))} />}
              >
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={overlay} margin={{ top: 8, right: 8, left: -4, bottom: 0 }}>
                    <CartesianGrid stroke={CHART_GRID} vertical={false} />
                    <XAxis dataKey="pct" {...axisProps} tickFormatter={(v) => `${v}%`} />
                    <YAxis {...axisProps} width={52} />
                    <Tooltip content={<ChartTooltip labelFormatter={(l) => `${l}% through the test`} valueFormatter={(v) => (k === 'p95' ? `${formatInt(v)} ms` : formatInt(v))} />} />
                    {runs.map((r, j) => (
                      <Line key={r.id} type="monotone" dataKey={`${k}_${j}`} name={name(r, j)} stroke={CHART_COLORS[j]} strokeWidth={2} dot={false} isAnimationActive={false} />
                    ))}
                  </LineChart>
                </ResponsiveContainer>
              </ChartCard>
            ))}
          </div>
        </div>
      )}
    </>
  )
}
