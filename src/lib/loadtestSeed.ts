import type { SeedState } from '@/data/seed'
import type { LoadTestConfig, LoadTestRun, LoadTestType, QaRun, Role, TestRun } from '@/data/types'
import { costBreakdown } from './cost'
import { defaultRunConfig, finishRun, HEALTH_LABELS, infraFromSpec, LOAD_TICK_MS, LOAD_TICKS, runTitle, withType } from './loadtest'
import { formatInt } from './format'

interface Plan {
  id: string
  envId: string
  actorId: string
  actorRole: Role
  type: LoadTestType
  daysAgo: number
  patch?: Partial<LoadTestConfig>
}

const PLAN: Plan[] = [
  { id: 'lt-seed-sl-soak', envId: 'env-sl-loadtest', actorId: 'u-sl-dev', actorRole: 'user', type: 'soak', daysAgo: 4, patch: { concurrentUsers: 40, peakUsers: 40 } },
  { id: 'lt-seed-sl-spike', envId: 'env-sl-loadtest', actorId: 'u-sl-qa', actorRole: 'qa', type: 'spike', daysAgo: 3, patch: { peakUsers: 60 } },
  { id: 'lt-seed-sl-stress', envId: 'env-sl-loadtest', actorId: 'u-sl-dev', actorRole: 'user', type: 'stress', daysAgo: 1 },
  { id: 'lt-seed-mitra-capacity', envId: 'env-sl-mitra-lt', actorId: 'u-sl-qa', actorRole: 'qa', type: 'capacity', daysAgo: 2, patch: { peakUsers: 550 } },
  { id: 'lt-seed-mitra-stress', envId: 'env-sl-mitra-lt', actorId: 'u-sl-dev', actorRole: 'user', type: 'stress', daysAgo: 1 },
  { id: 'lt-seed-m4c-capacity', envId: 'env-m4c-loadtest', actorId: 'u-m4c-qa', actorRole: 'qa', type: 'capacity', daysAgo: 2, patch: { peakUsers: 400 } },
]

/** Completed runs so history, reports and comparisons have something to show on first sign-in. */
export function seedLoadTesting(seed: SeedState): { runs: LoadTestRun[]; testRuns: TestRun[]; qaRuns: QaRun[] } {
  const runs: LoadTestRun[] = []
  const testRuns: TestRun[] = []
  const qaRuns: QaRun[] = []
  for (const p of PLAN) {
    const env = seed.environments.find((e) => e.id === p.envId)
    if (!env) continue
    const tenant = seed.tenants.find((t) => t.id === env.tenantId)
    const ctx = { providers: seed.infraProviders, tenant, catalog: seed.catalog }
    const cost = (spec: typeof env.spec) => costBreakdown(spec, ctx).total
    const pid = env.spec.loadTest?.targetProjectId ?? ''
    const deployment = seed.deployments.find((d) => d.envId === env.id && d.projectId === pid)
    const project = seed.projects.find((x) => x.id === pid)
    const config = { ...withType(defaultRunConfig(env, { deployment, project }), p.type), ...p.patch }
    const startedAt = new Date(Date.now() - p.daysAgo * 86_400_000 - 3 * 3_600_000).toISOString()
    const base: LoadTestRun = {
      id: p.id,
      tenantId: env.tenantId,
      envId: env.id,
      projectId: pid,
      actorId: p.actorId,
      actorRole: p.actorRole,
      startedAt,
      finishedAt: new Date(new Date(startedAt).getTime() + LOAD_TICKS * LOAD_TICK_MS).toISOString(),
      status: 'completed',
      ticksDone: LOAD_TICKS,
      config,
      infra: infraFromSpec(env.spec, seed.infraProviders, cost(env.spec), deployment?.config.components),
      points: [],
      events: [],
      summary: null,
      assessment: null,
    }
    const run = { ...base, ...finishRun(base, env.spec, { providers: seed.infraProviders, cost, seedKey: p.id }) }
    runs.push(run)
    const s = run.summary!
    const health = run.assessment!.health
    testRuns.push({
      id: `tr-${p.id}`,
      envId: env.id,
      tenantId: env.tenantId,
      actorId: p.actorId,
      kind: 'load',
      at: run.finishedAt!,
      summary: `${runTitle(run)}: ${HEALTH_LABELS[health]} (p95 ${formatInt(s.peakP95)} ms)`,
      passed: health === 'healthy',
      loadTestRunId: run.id,
    })
    if (p.actorRole === 'qa')
      qaRuns.push({
        id: `qr-${p.id}`,
        tenantId: env.tenantId,
        projectId: pid,
        configId: null,
        configVersion: null,
        kind: 'load',
        envId: env.id,
        actorId: p.actorId,
        at: run.finishedAt!,
        title: `${runTitle(run)} on ${env.spec.name}`,
        passed: health === 'healthy',
        models: [],
        load: { vus: s.peakUsers, rps: s.peakRps, p95: s.peakP95, errorPct: s.errorPct },
        loadRunId: run.id,
      })
  }
  return { runs: runs.sort((a, b) => b.startedAt.localeCompare(a.startedAt)), testRuns, qaRuns }
}
