import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { Boxes, ChevronDown, ChevronRight, Clock, Gauge, Play, Rocket, Square } from 'lucide-react'
import type { Environment, LoadTestConfig, LoadTestRun } from '@/data/types'
import { useAppStore, useCurrentUser } from '@/store/useAppStore'
import { formatDateTime, relativeTime } from '@/lib/format'
import { deploymentUrl } from '@/lib/deploy'
import { defaultRunConfig, loadTestAccess, LOAD_TICK_MS, LOAD_TICKS, runTitle, simulatedLength, totalSec } from '@/lib/loadtest'
import { envPath } from '@/lib/paths'
import { isK8sEnv } from '@/lib/k8s'
import { slugify } from '@/lib/utils'
import { EmptyState } from '@/components/shared/EmptyState'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { LoadRunBadge, StatusBadge, Tag } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Tooltip } from '@/components/ui/tooltip'
import { K8sMonitoring, useK8sTopology } from '@/components/k8s/K8sMonitoring'
import { HealthAssessment } from './HealthAssessment'
import { InfraDetailsCard } from './InfraDetailsCard'
import { downloadRunReport } from './report'
import { InfraActivity, PhaseStrip, progressOf, RunCharts, RunKpis, clockLabel } from './RunCharts'
import { RunConfigDialog } from './RunConfigDialog'
import { RunHistoryTable } from './RunHistoryTable'

/** A running test: phase, progress, live application and infrastructure metrics. */
export function LiveRun({ run, canStop }: { run: LoadTestRun; canStop: boolean }) {
  const stop = useAppStore((s) => s.stopLoadTest)
  const [confirm, setConfirm] = useState(false)
  const total = totalSec(run.config)
  const now = run.points[run.points.length - 1]?.t ?? 0
  return (
    <section className="flex flex-col gap-5" aria-label="Live load test" aria-live="polite" aria-busy="true">
      <div className="card flex flex-col gap-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <LoadRunBadge run={run} />
            <span className="font-semibold text-text-primary">{runTitle(run)}</span>
          </div>
          <div className="flex items-center gap-3">
            <span className="tabular text-caption text-text-secondary">
              Simulated {clockLabel(now, total)} of {simulatedLength(total)} · sped up
            </span>
            {canStop && (
              <Button variant="secondary" size="compact" onClick={() => setConfirm(true)}>
                <Square /> Stop test
              </Button>
            )}
          </div>
        </div>
        <PhaseStrip run={run} />
        <div className="h-1.5 overflow-hidden rounded-full bg-bg-subtle" role="progressbar" aria-valuenow={Math.round(progressOf(run) * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Test progress">
          <div className="h-full rounded-full bg-indigo transition-[width] duration-500 dark:bg-indigo-text" style={{ width: `${progressOf(run) * 100}%` }} />
        </div>
        <p className="text-caption text-text-muted">The test runs on the environment, so you can leave this page and come back.</p>
      </div>
      <RunKpis run={run} />
      <RunCharts run={run} />
      <InfraActivity run={run} />
      {run.infra.platform === 'kubernetes' && <LiveK8sLogs run={run} />}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Stop this load test?"
        description="It stops where it is. You keep the metrics so far, with an assessment if enough of the test ran."
        confirmLabel="Stop test"
        onConfirm={() => {
          const res = stop(run.id)
          if (!res.ok) toast.error(res.error)
          setConfirm(false)
        }}
      />
    </section>
  )
}

/** Pod status and streaming Kubernetes logs while a test runs, scoped to the project under test. */
function LiveK8sLogs({ run }: { run: LoadTestRun }) {
  const env = useAppStore((s) => s.environments.find((e) => e.id === run.envId))
  const [open, setOpen] = useState(true)
  if (!env) return null
  return (
    <section className="flex flex-col gap-4" aria-label="Live Kubernetes logs and pods">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-fit items-center gap-2 rounded-control text-left">
        {open ? <ChevronDown className="size-4 text-text-secondary" aria-hidden /> : <ChevronRight className="size-4 text-text-secondary" aria-hidden />}
        <span className="font-heading text-h3 text-text-primary">Kubernetes pods and logs</span>
      </button>
      {open && <LiveK8sBody env={env} run={run} />}
    </section>
  )
}

function LiveK8sBody({ env, run }: { env: Environment; run: LoadTestRun }) {
  const topo = useK8sTopology(env)
  const ns = topo.workloads.find((w) => w.projectId === run.projectId)?.namespace
  return <K8sMonitoring env={env} run={run} compact defaultNamespace={ns} />
}

/** Load testing on one environment: what it runs on, the app or bot under test, the run button, live results and history. */
export function LoadTestWorkspace({ env, initialConfig }: { env: Environment; initialConfig?: Partial<LoadTestConfig> }) {
  const user = useCurrentUser()
  const projects = useAppStore((s) => s.projects)
  const providers = useAppStore((s) => s.infraProviders)
  const allDeps = useAppStore((s) => s.deployments)
  const allRuns = useAppStore((s) => s.loadTestRuns)
  const startLoadTest = useAppStore((s) => s.startLoadTest)
  const keepEnvironment = useAppStore((s) => s.keepEnvironment)
  const deployments = useMemo(() => allDeps.filter((d) => d.envId === env.id), [allDeps, env.id])
  const runs = useMemo(() => allRuns.filter((r) => r.envId === env.id).sort((a, b) => b.startedAt.localeCompare(a.startedAt)), [allRuns, env.id])
  const [configOpen, setConfigOpen] = useState(false)
  if (!user) return null

  const access = loadTestAccess(user, env, projects, deployments.map((d) => d.projectId))
  const lt = env.spec.loadTest
  const target = deployments.find((d) => d.projectId === lt?.targetProjectId) ?? deployments.find((d) => d.status === 'running' && d.config.runtime !== 'static') ?? deployments.find((d) => d.config.runtime !== 'static')
  const project = projects.find((p) => p.id === target?.projectId)
  const running = runs.find((r) => r.status === 'running')
  const latest = runs.find((r) => r.status !== 'running')
  const ready = target?.status === 'running' || (!target && env.spec.llms.length > 0)
  const lastConfig = runs.find((r) => r.status === 'completed' && r.projectId === (target?.projectId ?? ''))?.config
  const initial: LoadTestConfig = { ...(lastConfig ?? defaultRunConfig(env, { deployment: target, project })), ...initialConfig }
  const blocked = !access.run ? access.reason : running ? 'A test is already running. Wait for it, or stop it first.' : !ready ? 'Deploy the app or bot before testing it.' : undefined
  const deployLink = target ? `${envPath(user.role, env.id)}?tab=projects&deployment=${target.id}` : `${envPath(user.role, env.id)}?tab=projects`

  const onStart = (cfg: LoadTestConfig) => {
    const res = startLoadTest(env.id, cfg)
    if (!res.ok) return res.error
    setConfigOpen(false)
    toast.success('Load test started.', { description: `Replayed in about ${Math.round((LOAD_TICKS * LOAD_TICK_MS) / 1000)} seconds. You can leave this page.` })
    return null
  }

  const runButton = (
    <Button onClick={() => setConfigOpen(true)} disabled={!!blocked}>
      <Play /> Configure and run test
    </Button>
  )

  return (
    <div className="flex flex-col gap-6">
      {env.deprovisionAt && (
        <div className="flex flex-col gap-3 rounded-card bg-status-pending-bg p-4 text-sm text-status-pending-fg sm:flex-row sm:items-center sm:justify-between" role="status">
          <p className="flex items-start gap-2">
            <Clock className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              This environment is deprovisioned at {formatDateTime(env.deprovisionAt)}, {lt?.deprovisionAfterHours ?? ''} hours after the last test, so it stops costing anything. Starting another test resets the clock.
            </span>
          </p>
          {access.manageRetention && (
            <Button
              variant="secondary"
              size="compact"
              className="shrink-0"
              onClick={() => {
                const res = keepEnvironment(env.id)
                if (res.ok) toast.success('The environment stays until its end date.')
                else toast.error(res.error)
              }}
            >
              Keep environment
            </Button>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <InfraDetailsCard spec={env.spec} tenantId={env.tenantId} title="Provisioned infrastructure" clusterName={`lt-${slugify(env.spec.name).slice(0, 18)}`} components={target?.config.components} />
        <section className="card flex flex-col gap-4 p-5" aria-label="Under test">
          <h3 className="flex items-center gap-2 font-heading text-h3 text-text-primary">
            <Rocket className="size-4 text-indigo-text" aria-hidden /> Under test
          </h3>
          {target ? (
            <div className="flex flex-col gap-2 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-text-primary">{project?.name ?? target.serviceName}</span>
                <Tag>{(lt ? lt.targetKind === 'bot' : project?.type === 'agent') ? 'AI bot' : 'Backend API'}</Tag>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={target.status === 'stopped' ? 'stopped' : target.status} />
                <span className="text-caption text-text-secondary">
                  {target.history.length ? `v${target.history[target.history.length - 1]!.version}` : 'Not deployed yet'}
                  {target.config.processManager === 'kubernetes' && lt ? ` · ${lt.scaling.minPods}–${lt.scaling.maxPods} pods` : ''}
                </span>
              </div>
              <code className="truncate font-mono text-caption text-text-primary">{deploymentUrl(target.config, env)}</code>
              {target.status !== 'running' && (
                <div className="mt-1 flex flex-col gap-2 rounded-control bg-bg-subtle p-3">
                  <p className="text-caption text-text-secondary">Deploy your app or bot first. Load tests send traffic to the running service.</p>
                  <Button asChild variant="secondary" size="compact" className="self-start">
                    <Link to={deployLink}>Go to Projects</Link>
                  </Button>
                </div>
              )}
            </div>
          ) : env.spec.llms.length ? (
            <p className="text-sm text-text-secondary">No project is deployed here yet, so tests call the environment’s model API.</p>
          ) : (
            <div className="flex flex-col gap-2">
              <p className="text-sm text-text-secondary">No app or bot on this environment yet. Add the project to test, then deploy it.</p>
              <Button asChild variant="secondary" size="compact" className="self-start">
                <Link to={deployLink}>Go to Projects</Link>
              </Button>
            </div>
          )}
          <div className="mt-auto flex flex-col gap-2 border-t border-border pt-4">
            <div className="flex flex-wrap items-center gap-2">
              {blocked ? (
                <Tooltip content={blocked}>
                  <span>{runButton}</span>
                </Tooltip>
              ) : (
                runButton
              )}
              {isK8sEnv(env, deployments) && !running && (
                <Button asChild variant="ghost">
                  <Link to={`${envPath(user.role, env.id)}?tab=logs`}>
                    <Boxes /> View pods and logs
                  </Link>
                </Button>
              )}
            </div>
            {blocked && <p className="text-caption text-text-muted">{blocked}</p>}
          </div>
        </section>
      </div>

      {running ? (
        <LiveRun run={running} canStop={access.run || user.role === 'super_admin'} />
      ) : latest?.assessment ? (
        <section className="flex flex-col gap-4" aria-label="Latest result">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="font-heading text-h3 text-text-primary">Latest result · {runTitle(latest)}</h3>
            <span className="text-caption text-text-secondary">{relativeTime(latest.finishedAt ?? latest.startedAt)}</span>
          </div>
          <HealthAssessment run={latest} env={env} onDownload={() => downloadRunReport(latest, env, projects.find((p) => p.id === latest.projectId), providers)} />
          <RunKpis run={latest} />
        </section>
      ) : (
        <div className="card">
          <EmptyState
            icon={Gauge}
            title="Find your limits before the field does"
            description="Pick a test type, set the load and run it. You’ll see response times, errors and how the infrastructure copes, then a health assessment."
          />
        </div>
      )}

      <RunHistoryTable runs={runs} />

      {configOpen && <RunConfigDialog open onOpenChange={setConfigOpen} env={env} deployments={deployments} projects={projects} initial={initial} onStart={onStart} />}
    </div>
  )
}
