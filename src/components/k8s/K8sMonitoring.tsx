import { useMemo, useState } from 'react'
import { Boxes, HeartPulse, RotateCcw, ServerCrash } from 'lucide-react'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { Environment, LoadTestRun } from '@/data/types'
import { useAppStore } from '@/store/useAppStore'
import { useEnvDeployments } from '@/store/selectors'
import { k8sTopology, podAge, podsAt, type K8sPod, type K8sTopology, type PodPhase } from '@/lib/k8s'
import { axisProps, CHART_COLORS, CHART_GRID } from '@/lib/chart'
import { formatInt } from '@/lib/format'
import { DataTable, type Column } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { KpiCard } from '@/components/shared/KpiCard'
import { StatusBadge, type BadgeStatus } from '@/components/shared/StatusBadge'
import { ChartCard, ChartLegend, ChartTooltip } from '@/components/shared/ChartCard'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/dialog'
import { K8sLogViewer } from './K8sLogViewer'

/** The environment's simulated cluster: namespaces, workloads and nodes. */
export function useK8sTopology(env: Environment): K8sTopology {
  const deployments = useEnvDeployments(env.id)
  const projects = useAppStore((s) => s.projects)
  return useMemo(() => k8sTopology(env, deployments, projects), [env, deployments, projects])
}

const POD_BADGE: Record<PodPhase, BadgeStatus> = {
  Running: 'active',
  Pending: 'suspended',
  CrashLoopBackOff: 'rejected',
  OOMKilled: 'over-quota',
  Completed: 'stopped',
}

export const PodStatusBadge = ({ status }: { status: PodPhase }) => <StatusBadge status={POD_BADGE[status]} label={status} />

const failing = (p: K8sPod) => p.status === 'CrashLoopBackOff' || p.status === 'OOMKilled'

/** Pods with status, restarts and resource use; a row opens the pod's containers and logs. */
export function PodStatusTable({ pods, onOpen, compact }: { pods: K8sPod[]; onOpen: (p: K8sPod) => void; compact?: boolean }) {
  const columns: Column<K8sPod>[] = [
    { key: 'pod', header: 'Pod', cell: (p) => <span className="font-mono text-[13px] text-text-primary">{p.name}</span> },
    { key: 'ns', header: 'Namespace', cell: (p) => p.namespace, className: compact ? 'hidden xl:table-cell' : 'hidden lg:table-cell' },
    { key: 'status', header: 'Status', cell: (p) => <PodStatusBadge status={p.status} /> },
    { key: 'ready', header: 'Ready', cell: (p) => <span className="tabular">{p.ready}</span>, align: 'right' },
    { key: 'restarts', header: 'Restarts', cell: (p) => <span className={p.restarts ? 'tabular font-semibold text-red-text' : 'tabular'}>{p.restarts}</span>, align: 'right' },
    { key: 'age', header: 'Age', cell: (p) => <span className="tabular">{podAge(p.ageSec)}</span>, align: 'right', className: 'hidden md:table-cell' },
    { key: 'node', header: 'Node', cell: (p) => <span className="font-mono text-[12px]">{p.node.split('.')[0]}</span>, className: 'hidden xl:table-cell' },
    { key: 'cpu', header: 'CPU', cell: (p) => <span className="tabular">{formatInt(p.cpuMilli)}m</span>, align: 'right', className: compact ? 'hidden' : 'hidden lg:table-cell' },
    { key: 'mem', header: 'Memory', cell: (p) => <span className="tabular">{formatInt(p.memMi)} / {formatInt(p.memLimitMi)} Mi</span>, align: 'right', className: compact ? 'hidden' : 'hidden lg:table-cell' },
  ]
  return (
    <DataTable
      rows={pods}
      columns={columns}
      rowKey={(p) => p.name}
      rowLabel={(p) => `Open pod ${p.name}`}
      onRowClick={onOpen}
      empty={<EmptyState icon={Boxes} title="No pods yet" description="Deploy a project to this environment to see its pods here." />}
      mobileCard={(p) => (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-mono text-[13px] text-text-primary">{p.name}</span>
            <PodStatusBadge status={p.status} />
          </div>
          <span className="text-caption text-text-secondary">
            {p.namespace} · {p.ready} ready · {p.restarts} restart{p.restarts === 1 ? '' : 's'} · {podAge(p.ageSec)}
          </span>
        </div>
      )}
    />
  )
}

export function PodKpis({ pods, topo, run }: { pods: K8sPod[]; topo: K8sTopology; run?: LoadTestRun | null }) {
  const point = run?.points[run.points.length - 1]
  const appPods = pods.filter((p) => topo.workloads.find((w) => w.name === p.workload)?.kind !== 'system')
  const nodes = point ? point.nodes : new Set(pods.map((p) => p.node)).size
  const healthy = point ? point.healthyNodes : nodes
  return (
    <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
      <KpiCard label="Pods running" value={`${appPods.filter((p) => p.status === 'Running').length} / ${appPods.length}`} icon={Boxes} />
      <KpiCard label="Restarts" value={formatInt(pods.reduce((n, p) => n + p.restarts, 0))} icon={RotateCcw} trend={point ? { direction: point.restarts ? 'down' : 'flat', text: 'during this load test' } : undefined} />
      <KpiCard label="Failed pods" value={formatInt(pods.filter(failing).length)} icon={ServerCrash} />
      <KpiCard label="Nodes healthy" value={`${healthy} / ${nodes}`} icon={HeartPulse} />
    </div>
  )
}

/** Pods and restarts over a load test, from the run's points. */
function PodTrend({ run }: { run: LoadTestRun }) {
  const data = run.points.map((p) => ({ t: p.t, pods: p.pods, restarts: p.restarts, nodes: p.nodes }))
  return (
    <ChartCard
      title="Pods, nodes and restarts"
      description="During this load test, in simulated seconds"
      height={200}
      actions={<ChartLegend items={[{ label: 'Pods', color: CHART_COLORS[0]! }, { label: 'Nodes', color: CHART_COLORS[1]! }, { label: 'Restarts', color: CHART_COLORS[4]! }]} />}
    >
      <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
            <CartesianGrid stroke={CHART_GRID} vertical={false} />
            <XAxis dataKey="t" {...axisProps} tickFormatter={(v: number) => `${v}s`} />
            <YAxis {...axisProps} allowDecimals={false} />
            <Tooltip content={<ChartTooltip />} />
            <Line type="stepAfter" dataKey="pods" name="Pods" stroke={CHART_COLORS[0]} strokeWidth={2} dot={false} isAnimationActive={false} />
            <Line type="stepAfter" dataKey="nodes" name="Nodes" stroke={CHART_COLORS[1]} strokeWidth={2} dot={false} isAnimationActive={false} />
            <Line type="stepAfter" dataKey="restarts" name="Restarts" stroke={CHART_COLORS[4]} strokeWidth={2} dot={false} isAnimationActive={false} />
          </LineChart>
      </ResponsiveContainer>
    </ChartCard>
  )
}

function PodSheet({ pod, topo, pods, running, run, onClose }: { pod: K8sPod | null; topo: K8sTopology; pods: K8sPod[]; running: boolean; run?: LoadTestRun | null; onClose: () => void }) {
  const w = pod && topo.workloads.find((x) => x.name === pod.workload)
  return (
    <Sheet open={!!pod} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="sm:w-[min(720px,100vw)]">
        {pod && (
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-6">
            <div>
              <p className="eyebrow">Pod · {pod.namespace}</p>
              <SheetTitle className="mt-1 break-all font-mono text-h3 text-text-primary">{pod.name}</SheetTitle>
              <SheetDescription className="sr-only">Pod status, containers and logs</SheetDescription>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <PodStatusBadge status={pod.status} />
                <span className="text-caption text-text-secondary">
                  {pod.ready} ready · {pod.restarts} restart{pod.restarts === 1 ? '' : 's'} · age {podAge(pod.ageSec)}
                </span>
              </div>
            </div>
            <dl className="grid grid-cols-[120px_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
              <dt className="text-text-secondary">Deployment</dt>
              <dd className="font-mono text-[13px]">{pod.workload}</dd>
              <dt className="text-text-secondary">Containers</dt>
              <dd>{w?.containers.join(', ')}</dd>
              <dt className="text-text-secondary">Node</dt>
              <dd className="break-all font-mono text-[13px]">{pod.node}</dd>
              <dt className="text-text-secondary">CPU</dt>
              <dd className="tabular">
                {formatInt(pod.cpuMilli)}m of {formatInt((w?.limits.vcpu ?? 0) * 1000)}m
              </dd>
              <dt className="text-text-secondary">Memory</dt>
              <dd className="tabular">
                {formatInt(pod.memMi)} Mi of {formatInt(pod.memLimitMi)} Mi
              </dd>
            </dl>
            <K8sLogViewer topo={topo} pods={pods} run={run} running={running} defaultNamespace={pod.namespace} defaultPod={pod.name} title="Pod logs" heightClass="h-80" idPrefix="pod" />
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}

/** Logs and pod health for a Kubernetes environment, following a running load test when there is one. */
export function K8sMonitoring({ env, run, compact, defaultNamespace }: { env: Environment; run?: LoadTestRun | null; compact?: boolean; defaultNamespace?: string }) {
  const topo = useK8sTopology(env)
  const live = run?.status === 'running' ? run : null
  // Without a running test, pods show the state the latest test left them in only while it is fresh: steady state otherwise.
  const pods = useMemo(() => podsAt(topo, live), [topo, live])
  const [openPod, setOpenPod] = useState<string | null>(null)
  const running = env.status === 'active'
  const pod = pods.find((p) => p.name === openPod) ?? null

  return (
    <div className="flex flex-col gap-5">
      {!compact && <PodKpis pods={pods} topo={topo} run={live} />}
      {!compact && run && run.points.length > 1 && <PodTrend run={run} />}
      <section aria-label="Pods" className="flex flex-col gap-3">
        <h3 className="font-heading text-h3 text-text-primary">Pods</h3>
        <PodStatusTable pods={compact ? pods.filter((p) => topo.workloads.find((w) => w.name === p.workload)?.kind !== 'system') : pods} onOpen={(p) => setOpenPod(p.name)} compact={compact} />
      </section>
      <K8sLogViewer topo={topo} pods={pods} run={live} running={running} lockLive={compact} defaultNamespace={defaultNamespace} title={compact ? 'Live Kubernetes logs' : 'Kubernetes logs'} idPrefix={compact ? 'lt-logs' : 'k8s'} />
      <PodSheet pod={pod} topo={topo} pods={pods} running={running} run={live} onClose={() => setOpenPod(null)} />
    </div>
  )
}
