import { useMemo } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Download, FileText, RotateCcw } from 'lucide-react'
import type { LoadPhase, LoadTestRun } from '@/data/types'
import { useAppStore, useCurrentUser } from '@/store/useAppStore'
import { formatDateTime, formatInt, formatNumber } from '@/lib/format'
import { FAMILY_LABELS, platformLabel } from '@/lib/cloud'
import { infraLabel, loadTestAccess, PHASE_LABELS, runTitle, simulatedLength, TEST_TYPES, totalSec } from '@/lib/loadtest'
import { envPath } from '@/lib/paths'
import { PageHeader } from '@/components/layout/PageHeader'
import { LoadRunBadge, Tag } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { HealthAssessment } from '@/components/loadtest/HealthAssessment'
import { LiveRun } from '@/components/loadtest/LoadTestWorkspace'
import { InfraActivity, RunCharts, RunKpis } from '@/components/loadtest/RunCharts'
import { componentDetail } from '@/components/deploy/ServiceComponents'
import { downloadRunCsv, downloadRunReport } from '@/components/loadtest/report'
import { RunErrors } from '@/components/k8s/RunErrors'
import NotFound from '@/pages/NotFound'

/** Who can open a run: the Super Admin, anyone who can view load tests on its environment, and whoever ran it. */
export function useCanSeeLoadRun(run: LoadTestRun | undefined) {
  const user = useCurrentUser()
  const env = useAppStore((s) => s.environments.find((e) => e.id === run?.envId))
  const projects = useAppStore((s) => s.projects)
  const deployments = useAppStore((s) => s.deployments)
  if (!user || !run) return false
  if (user.role === 'super_admin' || run.actorId === user.id) return true
  if (!env || user.tenantId !== run.tenantId) return false
  return loadTestAccess(user, env, projects, deployments.filter((d) => d.envId === env.id).map((d) => d.projectId)).view
}

function Rows({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-4 gap-y-2 text-sm sm:grid-cols-[140px_minmax(0,1fr)]">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-text-secondary">{k}</dt>
          <dd className="mb-1 min-w-0 text-text-primary sm:mb-0">{v}</dd>
        </div>
      ))}
    </dl>
  )
}

const PHASES: LoadPhase[] = ['ramp_up', 'steady', 'peak', 'ramp_down']

export default function LoadTestReport() {
  const { id } = useParams()
  const user = useCurrentUser()
  const run = useAppStore((s) => s.loadTestRuns.find((r) => r.id === id))
  const env = useAppStore((s) => s.environments.find((e) => e.id === run?.envId))
  const projects = useAppStore((s) => s.projects)
  const providers = useAppStore((s) => s.infraProviders)
  const actor = useAppStore((s) => s.users.find((u) => u.id === run?.actorId))
  const canSee = useCanSeeLoadRun(run)
  const phases = useMemo(
    () =>
      run
        ? PHASES.map((ph) => {
            const pts = run.points.filter((p) => p.phase === ph)
            if (!pts.length) return null
            const req = pts.reduce((s, p) => s + p.requests, 0)
            return {
              ph,
              users: Math.max(...pts.map((p) => p.users)),
              rps: Math.round(Math.max(...pts.map((p) => p.rps))),
              p50: Math.round(pts.reduce((s, p) => s + p.p50, 0) / pts.length),
              p95: Math.max(...pts.map((p) => p.p95)),
              err: req ? (pts.reduce((s, p) => s + p.failed, 0) / req) * 100 : 0,
              cpu: Math.round(Math.max(...pts.map((p) => p.cpu))),
              mem: Math.round(Math.max(...pts.map((p) => p.mem))),
            }
          }).filter((x): x is NonNullable<typeof x> => !!x)
        : [],
    [run],
  )

  if (!run || !user || !canSee) return <NotFound message="This load test doesn’t exist or is outside what you can see." />
  const c = run.config
  const project = projects.find((p) => p.id === run.projectId)
  const provider = providers.find((p) => p.id === run.infra.providerId)
  const region = provider?.regions.find((r) => r.id === run.infra.regionId)
  const k8s = run.infra.platform === 'kubernetes'
  const tested = project ? `${project.name} (${c.targetKind === 'bot' ? 'AI bot' : 'backend API'})` : 'The environment’s model API'

  return (
    <>
      <PageHeader
        eyebrow={`${env?.spec.name ?? 'Environment'} · Load test report`}
        title={runTitle(run)}
        description={`${tested} · started ${formatDateTime(run.startedAt)}${actor ? ` by ${actor.name}` : ''}`}
        actions={
          <>
            <Button variant="secondary" onClick={() => downloadRunCsv(run)} disabled={!run.points.length}>
              <Download /> Download CSV
            </Button>
            <Button variant="secondary" onClick={() => downloadRunReport(run, env, project, providers)}>
              <FileText /> Download report
            </Button>
            {env && user.role !== 'super_admin' && env.status === 'active' && (
              <Button asChild variant="secondary">
                <Link to={`${envPath(user.role, env.id)}?tab=load`}>
                  <RotateCcw /> Run again
                </Link>
              </Button>
            )}
          </>
        }
      />
      <div className="mb-6 flex flex-wrap items-center gap-2">
        <LoadRunBadge run={run} />
        <Tag>{TEST_TYPES[c.type].label} test</Tag>
        <Tag>{platformLabel(run.infra.providerId, run.infra.platform)}</Tag>
        <Tag>{infraLabel(run.infra)}</Tag>
        {run.stopReason && <span className="text-caption text-text-secondary">{run.stopReason}</span>}
      </div>

      {run.status === 'running' ? (
        <LiveRun run={run} canStop={false} />
      ) : (
        <div className="flex flex-col gap-6">
          {run.assessment ? (
            <HealthAssessment run={run} env={env} primary showReportLink={false} />
          ) : (
            <p className="card p-5 text-sm text-text-secondary">This test stopped before enough of it ran to assess the infrastructure.</p>
          )}
          <RunKpis run={run} />

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <section className="card p-5" aria-label="Test configuration">
              <h3 className="mb-3 font-heading text-h3 text-text-primary">Test configuration</h3>
              <Rows
                rows={[
                  ['Type', `${TEST_TYPES[c.type].label}: ${TEST_TYPES[c.type].description}`],
                  ['Target', <code key="u" className="break-all font-mono text-caption">{c.baseUrl}</code>],
                  [c.targetKind === 'bot' ? 'Conversation' : 'Endpoints', c.endpoints.map((e) => `${e.method} ${e.path} (${e.weight})`).join(', ') + (c.targetKind === 'bot' ? ` · ${c.bots.count} bot${c.bots.count > 1 ? 's' : ''}, ${c.bots.turns} turns each` : '')],
                  ['Authentication', c.auth.kind === 'none' ? 'None' : `${c.auth.kind === 'api_key' ? c.auth.header : c.auth.kind === 'bearer' ? 'Bearer token' : 'Basic'} · ${c.auth.secretRef}`],
                  ['Test data', c.testData ? `${c.testData.fileName}, ${formatInt(c.testData.rows)} rows` : 'None'],
                  ['Users', `start ${formatInt(c.startUsers)} · steady ${formatInt(c.concurrentUsers)} · peak ${formatInt(c.peakUsers)} · think time ${formatInt(c.thinkTimeMs)} ms${c.rpsLimit ? ` · limit ${formatInt(c.rpsLimit)} req/s` : ''}`],
                  ['Phases', `ramp-up ${simulatedLength(c.rampUpSec)} · steady ${simulatedLength(c.steadySec)} · peak ${simulatedLength(c.peakSec)} · ramp-down ${simulatedLength(c.rampDownSec)} (${simulatedLength(totalSec(c))})`],
                  ['Pass criteria', `p95 under ${formatInt(c.targetP95Ms)} ms · errors under ${c.maxErrorPct}%${c.targetRps ? ` · at least ${formatInt(c.targetRps)} req/s` : ''}`],
                ]}
              />
            </section>
            <section className="card p-5" aria-label="Infrastructure tested">
              <h3 className="mb-3 font-heading text-h3 text-text-primary">Infrastructure tested</h3>
              <Rows
                rows={[
                  ['Cloud', `${provider?.name ?? run.infra.providerId} · ${region?.name ?? ''}`],
                  ['Platform', platformLabel(run.infra.providerId, run.infra.platform)],
                  ['Instance', `${run.infra.instanceName} · ${formatNumber(run.infra.vcpu)} vCPU · ${run.infra.ramGb} GB RAM · ${FAMILY_LABELS[run.infra.family]}, ${run.infra.arch === 'arm' ? 'Arm' : 'x86'}`],
                  [k8s ? 'Nodes' : 'Instances', `${run.infra.instanceCount}${k8s && run.infra.scaling.nodeAutoscaling ? `, scales to ${run.infra.scaling.maxNodes}` : ''}`],
                  ...(k8s ? ([['Pods', `${run.infra.scaling.minPods}–${run.infra.scaling.maxPods} at ${run.infra.scaling.hpaCpuPct}% CPU · ${run.infra.scaling.podVcpu} vCPU and ${run.infra.scaling.podRamGb} GB each`]] as [string, string][]) : []),
                  ...(run.infra.components ?? []).map((c): [string, string] => [c.name, componentDetail(c, run.infra.providerId, run.infra.platform)]),
                  ['Storage', `${formatInt(run.infra.storageGb)} GB`],
                  ['Monthly cost', `${formatInt(run.infra.monthlyCost)} credits at the time of the test`],
                  ...(run.summary ? ([['Autoscaling', `${run.summary.maxPods} ${k8s ? 'pods' : 'containers'} at most, on ${run.summary.maxNodes} ${k8s ? 'nodes' : 'instances'} · ${run.summary.restarts} restarts`]] as [string, string][]) : []),
                ]}
              />
            </section>
          </div>

          {phases.length > 0 && (
            <section className="card p-5" aria-label="Performance by phase">
              <h3 className="mb-3 font-heading text-h3 text-text-primary">Steady state and peak</h3>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead className="bg-bg-subtle text-left text-caption text-text-secondary">
                    <tr>
                      <th scope="col" className="px-3 py-2 font-semibold">Phase</th>
                      {['Users', 'Req/s', 'p50', 'p95 (worst)', 'Errors', 'CPU', 'Memory'].map((h) => (
                        <th key={h} scope="col" className="px-3 py-2 text-right font-semibold">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {phases.map((p) => (
                      <tr key={p.ph} className="h-11">
                        <th scope="row" className="px-3 text-left font-semibold text-text-primary">{PHASE_LABELS[p.ph]}</th>
                        <td className="tabular px-3 text-right">{formatInt(p.users)}</td>
                        <td className="tabular px-3 text-right">{formatInt(p.rps)}</td>
                        <td className="tabular px-3 text-right">{formatInt(p.p50)} ms</td>
                        <td className={`tabular px-3 text-right ${p.p95 > c.targetP95Ms ? 'font-semibold text-red-text' : ''}`}>{formatInt(p.p95)} ms</td>
                        <td className={`tabular px-3 text-right ${p.err > c.maxErrorPct ? 'font-semibold text-red-text' : ''}`}>{p.err.toFixed(2)}%</td>
                        <td className="tabular px-3 text-right">{p.cpu}%</td>
                        <td className="tabular px-3 text-right">{p.mem}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <RunCharts run={run} />
          <InfraActivity run={run} />
          {k8s && env && run.points.length > 0 && <RunErrors env={env} run={run} />}
        </div>
      )}
    </>
  )
}
