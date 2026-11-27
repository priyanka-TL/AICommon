import { Area, AreaChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Activity, ArrowDownCircle, ArrowUpCircle, RotateCcw, ServerCrash, ShieldAlert } from 'lucide-react'
import type { LoadPhase, LoadPoint, LoadScalingEvent, LoadTestRun } from '@/data/types'
import { axisProps, CHART_COLORS, CHART_GRID } from '@/lib/chart'
import { formatCompact, formatInt } from '@/lib/format'
import { LOAD_TICKS, PHASE_LABELS, totalSec } from '@/lib/loadtest'
import { cn } from '@/lib/utils'
import { ChartCard, ChartLegend, ChartTooltip } from '@/components/shared/ChartCard'
import { StatusBadge } from '@/components/shared/StatusBadge'

/** Simulated time: 4:30, 2 h 15 min, 1.5 d */
export function clockLabel(sec: number, total: number) {
  const s = Math.max(0, Math.round(sec))
  if (total >= 2 * 86_400) return `${(s / 86_400).toFixed(1)} d`
  if (total >= 3 * 3600) return `${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')} min`
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

const RED = 'rgb(var(--red))'
const MUTED = 'rgb(var(--border-strong))'

/** Totals and the latest values, for the live tiles. */
export function liveStats(run: Pick<LoadTestRun, 'points'>) {
  const pts = run.points
  const last = pts[pts.length - 1]
  const total = pts.reduce((s, p) => s + p.requests, 0)
  const failed = pts.reduce((s, p) => s + p.failed, 0)
  const avg = total ? Math.round(pts.reduce((s, p) => s + p.avg * p.requests, 0) / total) : 0
  return {
    last,
    total,
    failed,
    successful: total - failed,
    avg,
    min: pts.length ? Math.min(...pts.map((p) => p.min)) : 0,
    max: pts.length ? Math.max(...pts.map((p) => p.max)) : 0,
    errorPct: total ? (failed / total) * 100 : 0,
  }
}

function Stat({ label, value, sub, bad }: { label: string; value: string; sub?: string; bad?: boolean }) {
  return (
    <div className={cn('card min-w-0 p-4', bad && 'border-vermilion')}>
      <p className="eyebrow truncate">{label}</p>
      <p className={cn('tabular mt-1.5 font-heading text-h2', bad ? 'text-status-over-fg' : 'text-text-primary')}>{value}</p>
      {sub && <p className="tabular mt-0.5 truncate text-caption text-text-secondary">{sub}</p>}
    </div>
  )
}

/** Application metrics as tiles: totals for the run so far, latest latency percentiles. */
export function RunKpis({ run }: { run: Pick<LoadTestRun, 'points' | 'config' | 'status' | 'summary'> }) {
  const st = liveStats(run)
  const l = st.last
  const final = run.status !== 'running' && run.summary
  const p = final ? run.summary! : l ? { p50: l.p50, p90: l.p90, p95: l.p95, p99: l.p99 } : null
  const t = run.config.targetP95Ms
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-7">
      <Stat label="Total requests" value={formatInt(st.total)} sub={`${formatInt(st.successful)} succeeded · ${formatInt(st.failed)} failed`} />
      <Stat label={final ? 'Peak requests / s' : 'Requests / s'} value={formatInt(final ? run.summary!.peakRps : (l?.rps ?? 0))} sub={final ? `${formatInt(run.summary!.steadyRps)} in steady state` : undefined} />
      <Stat label="Concurrent users" value={formatInt(final ? run.summary!.peakUsers : (l?.users ?? 0))} sub={final ? 'at the highest point' : `of ${formatInt(run.config.peakUsers)} at peak`} />
      <Stat label="Response time" value={`${formatInt(final ? run.summary!.avgMs : st.avg)} ms`} sub={`average · min ${formatInt(st.min)} · max ${formatCompact(st.max)}`} />
      <Stat label="p50 · p90" value={p ? `${formatInt(p.p50)} · ${formatInt(p.p90)}` : '—'} sub="milliseconds" />
      <Stat label="p95 · p99" value={p ? `${formatInt(p.p95)} · ${formatInt(p.p99)}` : '—'} sub={`target p95 under ${formatInt(t)} ms`} bad={!!p && p.p95 > t} />
      <Stat label="Error rate" value={`${(final ? run.summary!.errorPct : st.errorPct).toFixed(2)}%`} sub={`limit ${run.config.maxErrorPct}%`} bad={(final ? run.summary!.errorPct : st.errorPct) > run.config.maxErrorPct} />
    </div>
  )
}

const PHASES: LoadPhase[] = ['ramp_up', 'steady', 'peak', 'ramp_down']

/** Ramp-up → Steady → Peak → Ramp-down with how far the run has got. */
export function PhaseStrip({ run }: { run: Pick<LoadTestRun, 'config' | 'points' | 'status'> }) {
  const c = run.config
  const total = totalSec(c)
  const lens: Record<LoadPhase, number> = { ramp_up: c.rampUpSec, steady: c.steadySec, peak: c.peakSec, ramp_down: c.rampDownSec }
  const now = run.points[run.points.length - 1]?.t ?? 0
  let start = 0
  return (
    <ol className="flex w-full gap-1" aria-label="Test phases">
      {PHASES.filter((ph) => lens[ph] > 0).map((ph) => {
        const from = start
        start += lens[ph]
        const fill = Math.min(1, Math.max(0, (now - from) / lens[ph]))
        const current = run.status === 'running' && now >= from && now < start
        return (
          <li key={ph} className="flex min-w-0 flex-col gap-1" style={{ flex: `${Math.max(lens[ph] / total, 0.12)} 1 0%` }}>
            <span className={cn('truncate text-caption', current ? 'font-semibold text-indigo-text' : 'text-text-secondary')}>
              {PHASE_LABELS[ph]}
              {current && ' · now'}
            </span>
            <span className="h-1.5 overflow-hidden rounded-full bg-bg-subtle">
              <span className="block h-full rounded-full bg-indigo transition-[width] duration-500 dark:bg-indigo-text" style={{ width: `${fill * 100}%` }} />
            </span>
          </li>
        )
      })}
    </ol>
  )
}

/** All the application and infrastructure charts for a run. */
export function RunCharts({ run }: { run: Pick<LoadTestRun, 'points' | 'config' | 'infra'> }) {
  const total = totalSec(run.config)
  const data = run.points
  const label = (v: string) => clockLabel(Number(v), total)
  const x = <XAxis dataKey="t" type="number" domain={[0, total]} {...axisProps} tickFormatter={(v: number) => clockLabel(v, total)} minTickGap={36} />
  const k8s = run.infra.platform === 'kubernetes'
  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-4" aria-label="Application metrics">
        <h3 className="eyebrow">Application</h3>
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <ChartCard
            title="Response time"
            description="p50, p90, p95 and p99, in milliseconds"
            height={230}
            className="xl:col-span-2"
            actions={
              <ChartLegend
                items={[
                  { label: 'p50', color: CHART_COLORS[0]! },
                  { label: 'p90', color: CHART_COLORS[1]! },
                  { label: 'p95', color: CHART_COLORS[2]! },
                  { label: 'p99', color: CHART_COLORS[3]! },
                  { label: 'Target', color: RED },
                ]}
              />
            }
          >
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data} margin={{ top: 8, right: 8, left: -4, bottom: 0 }}>
                <CartesianGrid stroke={CHART_GRID} vertical={false} />
                {x}
                <YAxis {...axisProps} width={56} tickFormatter={(v: number) => formatCompact(v)} />
                <Tooltip content={<ChartTooltip labelFormatter={label} valueFormatter={(v) => `${formatInt(v)} ms`} />} />
                <ReferenceLine y={run.config.targetP95Ms} stroke={RED} strokeDasharray="6 4" />
                {(['p50', 'p90', 'p95', 'p99'] as const).map((k, i) => (
                  <Line key={k} type="monotone" dataKey={k} name={k} stroke={CHART_COLORS[i]} strokeWidth={2} dot={false} isAnimationActive={false} />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </ChartCard>
          <ChartCard title="Throughput and users" description="Requests a second, and concurrent users" height={210} actions={<ChartLegend items={[{ label: 'Requests / s', color: CHART_COLORS[1]! }, { label: 'Users', color: CHART_COLORS[3]! }]} />}>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data} margin={{ top: 8, right: 8, left: -4, bottom: 0 }}>
                <CartesianGrid stroke={CHART_GRID} vertical={false} />
                {x}
                <YAxis yAxisId="l" {...axisProps} width={48} />
                <YAxis yAxisId="r" orientation="right" {...axisProps} width={40} />
                <Tooltip content={<ChartTooltip labelFormatter={label} />} />
                <Area yAxisId="l" type="monotone" dataKey="rps" name="Requests / s" stroke={CHART_COLORS[1]} fill={CHART_COLORS[1]} fillOpacity={0.15} strokeWidth={2} isAnimationActive={false} />
                <Line yAxisId="r" type="stepAfter" dataKey="users" name="Users" stroke={CHART_COLORS[3]} strokeWidth={2} dot={false} isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          </ChartCard>
          <ChartCard title="Error rate" description="Share of requests that failed" height={210}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data} margin={{ top: 8, right: 8, left: -4, bottom: 0 }}>
                <CartesianGrid stroke={CHART_GRID} vertical={false} />
                {x}
                <YAxis {...axisProps} width={48} tickFormatter={(v) => `${v}%`} domain={[0, (max: number) => Math.max(2, Math.ceil(max))]} />
                <Tooltip content={<ChartTooltip labelFormatter={label} valueFormatter={(v) => `${v.toFixed(2)}%`} />} />
                <ReferenceLine y={run.config.maxErrorPct} stroke={RED} strokeDasharray="6 4" />
                <Line type="monotone" dataKey="errorPct" name="Errors" stroke={CHART_COLORS[4]} strokeWidth={2} dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </ChartCard>
        </div>
      </section>

      <section className="flex flex-col gap-4" aria-label="Infrastructure metrics">
        <h3 className="eyebrow">Infrastructure</h3>
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          <ChartCard title="CPU and memory" description="Average utilisation, %" height={200} actions={<ChartLegend items={[{ label: 'CPU', color: CHART_COLORS[0]! }, { label: 'Memory', color: CHART_COLORS[5]! }]} />}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data} margin={{ top: 8, right: 8, left: -4, bottom: 0 }}>
                <CartesianGrid stroke={CHART_GRID} vertical={false} />
                {x}
                <YAxis {...axisProps} width={40} domain={[0, 100]} tickFormatter={(v) => `${v}%`} />
                <Tooltip content={<ChartTooltip labelFormatter={label} valueFormatter={(v) => `${formatInt(v)}%`} />} />
                <ReferenceLine y={80} stroke={MUTED} strokeDasharray="4 4" />
                <Line type="monotone" dataKey="cpu" name="CPU" stroke={CHART_COLORS[0]} strokeWidth={2} dot={false} isAnimationActive={false} />
                <Line type="monotone" dataKey="mem" name="Memory" stroke={CHART_COLORS[5]} strokeWidth={2} dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </ChartCard>
          <ChartCard title={k8s ? 'Pods and nodes' : 'Containers and instances'} description="Running at each point" height={200} actions={<ChartLegend items={[{ label: k8s ? 'Pods' : 'Containers', color: CHART_COLORS[1]! }, { label: k8s ? 'Nodes' : 'Instances', color: CHART_COLORS[7]! }]} />}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data} margin={{ top: 8, right: 8, left: -4, bottom: 0 }}>
                <CartesianGrid stroke={CHART_GRID} vertical={false} />
                {x}
                <YAxis {...axisProps} width={32} allowDecimals={false} domain={[0, (max: number) => max + 1]} />
                <Tooltip content={<ChartTooltip labelFormatter={label} />} />
                {k8s && <ReferenceLine y={run.infra.scaling.maxPods} stroke={MUTED} strokeDasharray="4 4" />}
                <Line type="stepAfter" dataKey="pods" name={k8s ? 'Pods' : 'Containers'} stroke={CHART_COLORS[1]} strokeWidth={2} dot={false} isAnimationActive={false} />
                <Line type="stepAfter" dataKey="nodes" name={k8s ? 'Nodes' : 'Instances'} stroke={CHART_COLORS[7]} strokeWidth={2} dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </ChartCard>
          <ChartCard title="Network and disk" description="Throughput in Mbps, disk used %" height={200} actions={<ChartLegend items={[{ label: 'Network', color: CHART_COLORS[6]! }, { label: 'Disk', color: CHART_COLORS[2]! }]} />}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data} margin={{ top: 8, right: 8, left: -4, bottom: 0 }}>
                <CartesianGrid stroke={CHART_GRID} vertical={false} />
                {x}
                <YAxis yAxisId="l" {...axisProps} width={40} />
                <YAxis yAxisId="r" orientation="right" {...axisProps} width={36} domain={[0, 100]} tickFormatter={(v) => `${v}%`} />
                <Tooltip content={<ChartTooltip labelFormatter={label} valueFormatter={(v) => formatInt(v)} />} />
                <Line yAxisId="l" type="monotone" dataKey="netMbps" name="Network, Mbps" stroke={CHART_COLORS[6]} strokeWidth={2} dot={false} isAnimationActive={false} />
                <Line yAxisId="r" type="monotone" dataKey="disk" name="Disk, %" stroke={CHART_COLORS[2]} strokeWidth={2} dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </ChartCard>
        </div>
      </section>
    </div>
  )
}

const nodeName = (providerId: string, k8s: boolean, i: number) =>
  !k8s ? `vm-${i + 1}` : providerId === 'ip-aws' ? `ip-10-20-${i + 1}-${17 + i * 9}` : providerId === 'ip-azure' ? `aks-pool1-vmss00000${i}` : `gke-pool-1-${['a3f2', 'c91d', 'e07b', 'f4a8', 'b2c6', 'd8e1'][i % 6]}`

/** Instance health, pod restarts and autoscaling activity. */
export function InfraActivity({ run }: { run: Pick<LoadTestRun, 'points' | 'events' | 'infra' | 'config'> }) {
  const last: LoadPoint | undefined = run.points[run.points.length - 1]
  const k8s = run.infra.platform === 'kubernetes'
  const total = totalSec(run.config)
  const nodes = last?.nodes ?? run.infra.instanceCount
  const healthy = last?.healthyNodes ?? nodes
  const icon = (e: LoadScalingEvent) => (e.kind === 'pods_up' || e.kind === 'node_added' ? ArrowUpCircle : e.kind === 'pods_down' ? ArrowDownCircle : e.kind === 'restart' ? RotateCcw : e.kind === 'at_max' ? ShieldAlert : ServerCrash)
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
      <section className="card p-5" aria-label="Instance health">
        <h3 className="mb-3 font-heading text-h3 text-text-primary">{k8s ? 'Node health' : 'Instance health'}</h3>
        <ul className="flex flex-col divide-y divide-border">
          {Array.from({ length: nodes }, (_, i) => (
            <li key={i} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span className="truncate font-mono text-caption text-text-primary">{nodeName(run.infra.providerId, k8s, i)}</span>
              {i < healthy ? <StatusBadge status="active" label="Healthy" /> : <StatusBadge status="rejected" label="Not responding" />}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-caption text-text-secondary">
          {k8s ? 'Pod' : 'Container'} restarts: <span className="tabular font-semibold text-text-primary">{last?.restarts ?? 0}</span>
          {k8s && (
            <>
              {' '}
              · pods running: <span className="tabular font-semibold text-text-primary">{last?.pods ?? run.infra.scaling.minPods}</span> of up to {run.infra.scaling.maxPods}
            </>
          )}
        </p>
      </section>
      <section className="card p-5" aria-label="Autoscaling activity">
        <h3 className="mb-3 font-heading text-h3 text-text-primary">{k8s ? 'Autoscaling activity' : 'Activity'}</h3>
        {run.events.length ? (
          <ol className="flex max-h-64 flex-col gap-2 overflow-y-auto pr-1">
            {run.events.map((e, i) => {
              const Icon = icon(e)
              return (
                <li key={i} className="flex items-start gap-2.5 text-sm">
                  <Icon className={cn('mt-0.5 size-4 shrink-0', e.kind === 'restart' || e.kind === 'unhealthy' || e.kind === 'at_max' ? 'text-red-text' : 'text-indigo-text')} aria-hidden />
                  <span className="tabular w-16 shrink-0 text-caption text-text-muted">{clockLabel(e.t, total)}</span>
                  <span className="text-text-primary">{e.text}</span>
                </li>
              )
            })}
          </ol>
        ) : (
          <p className="flex items-center gap-2 text-sm text-text-secondary">
            <Activity className="size-4 text-text-muted" aria-hidden />
            {k8s ? 'No scaling yet. Pods are added when CPU passes the target.' : 'Docker instances don’t scale on their own; their size stays fixed.'}
          </p>
        )}
      </section>
    </div>
  )
}

export const progressOf = (run: Pick<LoadTestRun, 'ticksDone'>) => Math.min(1, run.ticksDone / LOAD_TICKS)
