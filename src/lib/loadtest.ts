import { hashString, seededRandom } from '@/data/seed'
import type {
  Deployment,
  EnvSpec,
  Environment,
  InfraProvider,
  InstanceType,
  LoadAssessment,
  LoadHealth,
  LoadInfraSnapshot,
  LoadPhase,
  LoadPoint,
  LoadRecommendation,
  LoadScalingEvent,
  LoadSummary,
  LoadTestConfig,
  LoadTestRun,
  LoadTestSetup,
  LoadTestType,
  Project,
  ServiceComponent,
  User,
} from '@/data/types'
import { archOf, DEFAULT_LOAD_SETUP, familyOf, isLoadTestProvider } from './cloud'
import { formatDuration, formatInt } from './format'
import { addsInfrastructure } from './spec'

/* ---------- timing ---------- */

/** Every run is replayed in 40 steps, half a second apart (about 20 seconds), whatever its simulated length. */
export const LOAD_TICKS = 40
export const LOAD_TICK_MS = 500

/* ---------- test types ---------- */

export const TEST_TYPES: Record<LoadTestType, { label: string; description: string; example: string; preset: Partial<LoadTestConfig> }> = {
  soak: {
    label: 'Soak',
    description: 'Sustained load for a long time, to find memory leaks, resource exhaustion and slow degradation.',
    example: 'Run for 24 h, 48 h or 30 days',
    preset: { startUsers: 5, concurrentUsers: 60, peakUsers: 60, rampUpSec: 600, steadySec: 86_400, peakSec: 0, rampDownSec: 300 },
  },
  stress: {
    label: 'Stress',
    description: 'Raise load past normal levels, step by step, to find the limit and how the service fails.',
    example: 'Increase from 10 to 100 users',
    preset: { startUsers: 10, concurrentUsers: 20, peakUsers: 100, rampUpSec: 120, steadySec: 300, peakSec: 600, rampDownSec: 60 },
  },
  capacity: {
    label: 'Capacity',
    description: 'Find the most users the service can serve while staying within your response time and error targets.',
    example: 'Test 2 bots with up to 400 users',
    preset: { startUsers: 10, concurrentUsers: 50, peakUsers: 400, rampUpSec: 120, steadySec: 180, peakSec: 900, rampDownSec: 60 },
  },
  spike: {
    label: 'Spike',
    description: 'A sudden, large jump in traffic, to see whether the service and its scaling recover.',
    example: 'Jump from 1 to 100 users at once',
    preset: { startUsers: 1, concurrentUsers: 1, peakUsers: 100, rampUpSec: 30, steadySec: 180, peakSec: 240, rampDownSec: 120 },
  },
  scalability: {
    label: 'Scalability',
    description: 'Check that pods, nodes and instances scale out as load grows, and that performance keeps up.',
    example: 'Watch Kubernetes autoscaling from 10 to 300 users',
    preset: { startUsers: 10, concurrentUsers: 40, peakUsers: 300, rampUpSec: 180, steadySec: 300, peakSec: 900, rampDownSec: 180 },
  },
}

export const TEST_TYPE_ORDER: LoadTestType[] = ['soak', 'stress', 'capacity', 'spike', 'scalability']

export const PHASE_LABELS: Record<LoadPhase, string> = { ramp_up: 'Ramp-up', steady: 'Steady state', peak: 'Peak', ramp_down: 'Ramp-down' }

export const HEALTH_LABELS: Record<LoadHealth, string> = { healthy: 'Healthy', warning: 'Warning', insufficient: 'Insufficient' }

export const totalSec = (c: Pick<LoadTestConfig, 'rampUpSec' | 'steadySec' | 'peakSec' | 'rampDownSec'>) => c.rampUpSec + c.steadySec + c.peakSec + c.rampDownSec

/** "18 min", "24 h 10 min", "30 days" */
export function simulatedLength(sec: number) {
  if (sec >= 2 * 86_400 && sec % 86_400 < 3600) return `${Math.round(sec / 86_400)} days`
  return formatDuration(sec * 1000)
}

/** Default configuration for a run against a deployment (or the environment's model API when there is none). */
export function defaultRunConfig(env: Environment, target: { deployment?: Deployment; project?: Project }, type: LoadTestType = 'stress'): LoadTestConfig {
  const setup = env.spec.loadTest
  const kind = setup?.targetKind ?? (target.project?.type === 'agent' || !target.deployment ? 'bot' : 'api')
  const base = target.deployment ? `https://${env.id.replace(/^env-/, '')}.lt.${hostOf(env)}${target.deployment.config.basePath === '/' ? '' : target.deployment.config.basePath}` : env.endpoint
  return {
    type,
    targetKind: kind,
    targetProjectId: target.project?.id ?? '',
    baseUrl: base,
    endpoints:
      kind === 'api' && target.deployment?.config.components?.length
        ? [
            { method: 'GET', path: '/api/v1/projects', weight: 55 },
            { method: 'POST', path: '/api/v1/projects/{{project_id}}/tasks', weight: 35 },
            { method: 'POST', path: '/api/v1/reports', weight: 10 },
          ]
        : kind === 'api'
        ? [
            { method: 'POST', path: '/v1/answer', weight: 70 },
            { method: 'GET', path: '/v1/topics', weight: 30 },
          ]
        : [{ method: 'POST', path: target.deployment ? '/v1/chat' : '/chat/completions', weight: 100 }],
    bots: { count: type === 'capacity' ? 2 : 1, turns: 6, prompts: 'How do I plan a lesson on fractions?\nSuggest a reading activity for Class 3.\nWhat is a good warm-up for a Hindi lesson?' },
    auth: { kind: 'bearer', header: 'Authorization', secretRef: '${AIC_API_KEY}' },
    headers: 'Content-Type: application/json',
    body: kind === 'api' ? '{ "question": "{{question}}", "lang": "{{lang}}" }' : '{ "message": "{{prompt}}", "session": "{{user_id}}" }',
    testData: { fileName: 'sample_questions.csv', rows: 1200 },
    rpsLimit: 0,
    // People using a web app pause between clicks; a bare API client doesn't.
    thinkTimeMs: kind === 'bot' ? 4000 : target.deployment?.config.components?.length ? 5000 : 1000,
    targetP95Ms: kind === 'bot' ? 3000 : 800,
    maxErrorPct: 1,
    targetRps: 0,
    ...(TEST_TYPES[type].preset as Pick<LoadTestConfig, 'startUsers' | 'concurrentUsers' | 'peakUsers' | 'rampUpSec' | 'steadySec' | 'peakSec' | 'rampDownSec'>),
    ...(setup && type !== 'soak' ? { peakUsers: Math.max(TEST_TYPES[type].preset.peakUsers!, 0) } : {}),
  }
}

function hostOf(env: Environment) {
  try {
    return new URL(env.endpoint).hostname
  } catch {
    return 'aicommons.example'
  }
}

/** Switches the test type, keeping the target and pass criteria. */
export const withType = (c: LoadTestConfig, type: LoadTestType): LoadTestConfig => ({ ...c, type, ...TEST_TYPES[type].preset, bots: { ...c.bots, count: type === 'capacity' ? Math.max(2, c.bots.count) : c.bots.count } })

/** Problems that stop a run, or null. */
export function runConfigProblem(c: LoadTestConfig, env: Pick<Environment, 'expiresAt'>): string | null {
  if (c.targetKind === 'api' && !c.endpoints.length) return 'Add at least one endpoint to test.'
  if (c.endpoints.some((e) => !e.path.startsWith('/'))) return 'Start each endpoint path with “/”, for example /v1/answer.'
  if (c.endpoints.some((e) => !(e.weight > 0))) return 'Give each endpoint a share of traffic above zero.'
  if (c.targetKind === 'bot' && !(c.bots.count >= 1 && c.bots.turns >= 1)) return 'Test at least one bot with at least one turn per conversation.'
  if (!(c.peakUsers >= 1) || !(c.concurrentUsers >= 1) || c.startUsers < 0) return 'Set how many users to simulate.'
  if (c.concurrentUsers > c.peakUsers && c.type !== 'soak') return 'Peak users must be at least the steady-state users.'
  if (c.peakUsers > 5000) return 'Simulate at most 5,000 users in one test. Split larger tests across bots or endpoints.'
  if (!(totalSec(c) >= 60)) return 'Run the test for at least a minute.'
  if (!(c.targetP95Ms > 0)) return 'Set a target p95 response time.'
  if (!(c.maxErrorPct >= 0 && c.maxErrorPct <= 50)) return 'Set an acceptable error rate between 0% and 50%.'
  if (c.auth.kind !== 'none' && !c.auth.secretRef.trim()) return 'Enter the key to send, as a reference such as ${AIC_API_KEY}.'
  if (env.expiresAt && Date.now() + totalSec(c) * 1000 > new Date(env.expiresAt).getTime())
    return `This ${simulatedLength(totalSec(c))} test runs past the environment’s end date. Extend the environment first, or shorten the test.`
  return null
}

/** Rough load-generator cost of a run, in credits. */
export const testCost = (c: LoadTestConfig) => Math.max(1, Math.round((totalSec(c) / 3600) * (6 + c.peakUsers / 50)))

/* ---------- infrastructure ---------- */

const instanceOf = (providers: InfraProvider[], spec: Pick<EnvSpec, 'providerId' | 'instanceTypeId'>): InstanceType | undefined => {
  const p = providers.find((x) => x.id === spec.providerId)
  for (let i = (p?.rateCards.length ?? 0) - 1; i >= 0; i--) {
    const it = p!.rateCards[i]!.instanceTypes.find((t) => t.id === spec.instanceTypeId)
    if (it) return it
  }
  return undefined
}

/** The setup to use for an environment: its own, or Docker without autoscaling for environments made for other purposes. */
export function effectiveSetup(spec: EnvSpec): LoadTestSetup {
  return spec.loadTest ?? { ...DEFAULT_LOAD_SETUP, platform: 'docker', scaling: { ...DEFAULT_LOAD_SETUP.scaling, nodeAutoscaling: false, maxNodes: spec.instanceCount }, afterTesting: 'retain' }
}

export function infraFromSpec(spec: EnvSpec, providers: InfraProvider[], monthlyCost: number, components?: ServiceComponent[]): LoadInfraSnapshot {
  const it = instanceOf(providers, spec)
  const setup = effectiveSetup(spec)
  return {
    providerId: spec.providerId,
    regionId: spec.regionId,
    instanceTypeId: spec.instanceTypeId,
    instanceName: spec.instance.name,
    family: it ? familyOf(it) : spec.instance.gpuType !== 'none' ? 'gpu' : 'general',
    arch: it ? archOf(it) : 'x86',
    vcpu: spec.instance.vcpu,
    ramGb: spec.instance.ramGb,
    gpuType: spec.instance.gpuType,
    instanceCount: Math.max(1, spec.instanceCount),
    platform: setup.platform,
    scaling: { ...setup.scaling },
    storageGb: spec.storageGb,
    monthlyCost,
    ...(components?.length ? { components: components.map((x) => ({ ...x })) } : {}),
  }
}

/* ---------- multi-tier services ---------- */

/** Database connections held per active user (API pods pool them, but each request still needs one). */
const DB_CONN_PER_USER = 0.6
/** Background jobs (report builds) one Celery worker process finishes a second. */
const JOBS_PER_PROCESS = 0.5
const JOB_PATH = /report|export|notif|job/i

export const workerOf = (infra: Pick<LoadInfraSnapshot, 'components'>) => infra.components?.find((x) => x.kind === 'worker' && x.hosting === 'environment')
export const databaseOf = (infra: Pick<LoadInfraSnapshot, 'components'>) => infra.components?.find((x) => x.kind === 'database' && x.maxConnections)

/** Share of requests that queue a background job: endpoints for reports, exports and notifications. */
export function jobShare(c: Pick<LoadTestConfig, 'endpoints'>) {
  const total = c.endpoints.reduce((a, e) => a + e.weight, 0)
  const jobs = c.endpoints.filter((e) => JOB_PATH.test(e.path)).reduce((a, e) => a + e.weight, 0)
  return total > 0 ? jobs / total : 0
}

/** Worker pods needed for a job rate. */
export const workerPodsFor = (w: ServiceComponent, jobsPerSec: number) => Math.max(w.replicas ?? 1, Math.ceil(jobsPerSec / (Math.max(1, w.concurrency ?? 1) * JOBS_PER_PROCESS)))

/** Database connections in use at a number of users, and the share of the limit. */
export function dbConnections(db: ServiceComponent, users: number) {
  const used = Math.round(users * DB_CONN_PER_USER)
  return { used, pct: Math.round((used / Math.max(1, db.maxConnections ?? 1)) * 100) }
}

/** Short labels for a multi-tier service's parts. */
export const COMPONENT_KIND_LABELS: Record<ServiceComponent['kind'], string> = {
  frontend: 'Frontend',
  backend: 'Backend API',
  worker: 'Background workers',
  database: 'Database',
  cache: 'Cache and queue',
}

const FAMILY_FACTOR = { burstable: 0.75, general: 1, compute: 1.2, memory: 0.95, gpu: 1 } as const
const GPU_RPS = { T4: 14, L4: 22, A10: 30, A100: 75 } as const

const perVcpu = (kind: LoadTestConfig['targetKind']) => (kind === 'api' ? 11 : 6)
const unitFactor = (infra: LoadInfraSnapshot) => FAMILY_FACTOR[infra.family] * (infra.arch === 'arm' ? 0.92 : 1)

/** Pods that fit on `nodes` nodes, keeping half a vCPU and a GB per node for the system. */
export const podsFit = (infra: Pick<LoadInfraSnapshot, 'vcpu' | 'ramGb' | 'scaling'>, nodes: number) =>
  Math.max(1, Math.min(Math.floor((nodes * Math.max(0.5, infra.vcpu - 0.5)) / infra.scaling.podVcpu), Math.floor((nodes * Math.max(0.5, infra.ramGb - 1)) / infra.scaling.podRamGb)))

/** Most nodes or instances the setup can grow to. */
export const maxUnits = (infra: Pick<LoadInfraSnapshot, 'instanceCount' | 'scaling' | 'platform'>) =>
  infra.platform === 'kubernetes' && infra.scaling.nodeAutoscaling ? Math.max(infra.instanceCount, infra.scaling.maxNodes) : infra.instanceCount

/** Requests a second the setup serves at its largest. */
export function peakCapacity(infra: LoadInfraSnapshot, kind: LoadTestConfig['targetKind']) {
  const nodes = maxUnits(infra)
  if (kind === 'bot' && infra.gpuType !== 'none') return GPU_RPS[infra.gpuType] * nodes
  if (infra.platform === 'kubernetes') return Math.min(infra.scaling.maxPods, podsFit(infra, nodes)) * infra.scaling.podVcpu * perVcpu(kind) * unitFactor(infra)
  return infra.vcpu * nodes * perVcpu(kind) * unitFactor(infra) * 0.9
}

const baseLatency = (kind: LoadTestConfig['targetKind'], infra: LoadInfraSnapshot) => (kind === 'api' ? 95 : infra.gpuType !== 'none' ? 650 : 1100)

/** Requests each user sends a second: one request, then think time. */
export const reqPerUser = (c: LoadTestConfig, infra: LoadInfraSnapshot) => 1000 / (c.thinkTimeMs + baseLatency(c.targetKind, infra))

/** About how many users a setup holds near 75% utilisation, for sizing hints. */
export function usersSupported(infra: LoadInfraSnapshot, kind: LoadTestConfig['targetKind']) {
  const think = kind === 'bot' ? 4000 : 1000
  return Math.max(1, Math.round((peakCapacity(infra, kind) * 0.75 * (think + baseLatency(kind, infra))) / 1000))
}

/* ---------- schedule ---------- */

interface Tick {
  t: number
  dt: number
  phase: LoadPhase
}

/** 40 ticks spread over the phases, each phase getting at least two, in proportion to its length. */
export function schedule(c: LoadTestConfig): Tick[] {
  const phases = ([
    ['ramp_up', c.rampUpSec],
    ['steady', c.steadySec],
    ['peak', c.peakSec],
    ['ramp_down', c.rampDownSec],
  ] as [LoadPhase, number][]).filter(([, d]) => d > 0)
  const total = phases.reduce((s, [, d]) => s + d, 0)
  const counts = phases.map(([, d]) => 2 + Math.floor(((LOAD_TICKS - phases.length * 2) * d) / total))
  let left = LOAD_TICKS - counts.reduce((a, b) => a + b, 0)
  while (left > 0) {
    const i = phases.reduce((best, [, d], j) => (d / counts[j]! > phases[best]![1] / counts[best]! ? j : best), 0)
    counts[i]! += 1
    left -= 1
  }
  const out: Tick[] = []
  let start = 0
  phases.forEach(([phase, d], j) => {
    const k = counts[j]!
    for (let i = 0; i < k; i++) out.push({ t: Math.round(start + (d * (i + 1)) / k), dt: d / k, phase })
    start += d
  })
  return out
}

/** Users wanted at simulated time t. */
export function usersAt(c: LoadTestConfig, t: number) {
  const r = c.rampUpSec
  const s = r + c.steadySec
  const p = s + c.peakSec
  const end = p + c.rampDownSec
  const steps = c.type === 'capacity' ? 8 : 5
  const stair = (f: number) => c.concurrentUsers + ((c.peakUsers - c.concurrentUsers) * Math.min(steps, Math.floor(f * steps) + 1)) / steps
  let users: number
  if (t <= r) users = r ? c.startUsers + ((c.concurrentUsers - c.startUsers) * t) / r : c.concurrentUsers
  else if (t <= s) users = c.concurrentUsers
  else if (t <= p) {
    const f = c.peakSec ? (t - s) / c.peakSec : 1
    users = c.type === 'soak' ? c.concurrentUsers : c.type === 'spike' ? c.peakUsers : stair(Math.min(0.999, f))
  } else {
    const from = c.peakSec ? (c.type === 'soak' ? c.concurrentUsers : c.peakUsers) : c.concurrentUsers
    users = from * Math.max(0, 1 - (t - p) / Math.max(1, end - p))
  }
  return Math.max(0, Math.round(users))
}

/** Users over time for the phase preview chart. */
export function profilePreview(c: LoadTestConfig) {
  const total = totalSec(c)
  return Array.from({ length: 61 }, (_, i) => {
    const t = (total * i) / 60
    return { t, users: usersAt(c, t) }
  })
}

/* ---------- simulation ---------- */

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))
const r1 = (n: number) => Math.round(n * 10) / 10

/** Deterministic: the same run id, config and infrastructure always give the same points. */
export function simulate(c: LoadTestConfig, infra: LoadInfraSnapshot, seedKey: string): { points: LoadPoint[]; events: LoadScalingEvent[] } {
  const rand = seededRandom(hashString(`${seedKey}:${c.type}:${c.peakUsers}:${infra.instanceTypeId}:${infra.instanceCount}:${infra.scaling.maxPods}`))
  const ticks = schedule(c)
  const k8s = infra.platform === 'kubernetes'
  const kind = c.targetKind
  const base = baseLatency(kind, infra)
  const perUser = reqPerUser(c, infra)
  const factor = unitFactor(infra)
  const leakPerTick = c.type === 'soak' ? (0.25 + rand() * 0.15) / LOAD_TICKS : 0
  const sustained = totalSec(c) >= 4 * 3600
  const creditDrain = infra.family === 'burstable' && sustained
  const s = infra.scaling

  let pods = k8s ? s.minPods : 0
  let nodes = infra.instanceCount
  let nodeReadyAt = -1
  let restarts = 0
  let leak = 0
  let hot = 0
  let credits = 1
  let atMaxSaid = false
  const points: LoadPoint[] = []
  const events: LoadScalingEvent[] = []
  const worker = workerOf(infra)
  const share = jobShare(c)
  let workerPods = worker?.replicas ?? 0

  ticks.forEach((tk, i) => {
    if (nodeReadyAt === i) {
      nodes += 1
      events.push({ t: tk.t, kind: 'node_added', text: `Node ${nodes} joined the cluster (${nodes} of ${s.maxNodes}).` })
    }
    const users = usersAt(c, tk.t)
    let demand = users * perUser
    if (c.rpsLimit > 0) demand = Math.min(demand, c.rpsLimit)

    // Pods the autoscaler starts within this interval: about half of what the load calls for.
    if (k8s && users > 0) {
      const perPod = s.podVcpu * perVcpu(kind) * factor * (creditDrain ? 0.7 + 0.3 * credits : 1)
      const fitNow = podsFit(infra, nodes)
      const wantedNow = clamp(Math.ceil((demand / perPod) * (100 / s.hpaCpuPct)), s.minPods, Math.min(s.maxPods, fitNow))
      if (wantedNow > pods) {
        const next = pods + Math.ceil((wantedNow - pods) / 2)
        events.push({ t: tk.t, kind: 'pods_up', text: `Autoscaler added ${next - pods} pod${next - pods === 1 ? '' : 's'} (${pods} → ${next}) as load rose.` })
        pods = next
      }
    }

    let capacity: number
    if (kind === 'bot' && infra.gpuType !== 'none') capacity = GPU_RPS[infra.gpuType] * nodes
    else if (k8s) capacity = Math.min(pods, podsFit(infra, nodes)) * s.podVcpu * perVcpu(kind) * factor
    else capacity = infra.vcpu * nodes * perVcpu(kind) * factor * 0.9
    if (creditDrain) capacity *= 0.7 + 0.3 * credits
    capacity = Math.max(0.5, capacity)

    const u = demand / capacity
    const jitter = 0.94 + rand() * 0.12
    const f = u < 0.7 ? 1 + 0.25 * u : u < 1 ? 1.175 + (u - 0.7) * 2.2 : 1.835 + (u - 1) * 9
    const p50 = Math.round(base * f * jitter)
    const over = Math.max(0, u - 0.75)
    const p90 = Math.min(30_000, Math.round(p50 * (1.55 + over * 1.6)))
    const p95 = Math.min(30_000, Math.round(p50 * (1.85 + over * 2.4)))
    const p99 = Math.min(30_000, Math.round(p50 * (2.7 + over * 4)))
    let errorPct = u <= 0.9 ? 0.02 + rand() * 0.12 : u <= 1 ? 0.2 + (u - 0.9) * 8 : 1 + (u - 1) * 22 + rand()
    const rps = users === 0 ? 0 : Math.min(demand, capacity * 1.05)

    const cpu = users === 0 ? 3 + rand() * 3 : clamp(u * 100 * (0.95 + rand() * 0.08), 4, 100)
    if (cpu >= 98) hot += 1
    else hot = 0

    // Memory: working set grows with load; soak tests can leak.
    leak += leakPerTick
    const ws = (kind === 'api' ? 0.55 : 0.9) * (1 + 0.6 * Math.min(u, 1.3))
    let mem = k8s ? ((ws * s.podVcpu + leak * s.podRamGb) / s.podRamGb) * 100 : ((1 + infra.vcpu * ws + leak * infra.ramGb * 0.5) / infra.ramGb) * 100
    if (mem >= 96) {
      restarts += 1
      leak = 0
      mem = 58
      errorPct += 1.5
      events.push({ t: tk.t, kind: 'restart', text: `${k8s ? 'A pod' : 'The container'} ran out of memory and was restarted.` })
    } else if (u > 1.3 && rand() < 0.45) {
      restarts += 1
      errorPct += 0.8
      events.push({ t: tk.t, kind: 'restart', text: `${k8s ? 'A pod' : 'The container'} failed its liveness check under load and was restarted.` })
    }
    if (hot === 2) events.push({ t: tk.t, kind: 'unhealthy', text: `${k8s ? 'A node' : 'An instance'} stopped responding to health checks while CPU was full.` })
    errorPct = clamp(errorPct, 0, 60)

    const requests = Math.round(rps * tk.dt)
    const failed = Math.round((requests * errorPct) / 100)
    points.push({
      t: tk.t,
      phase: tk.phase,
      users,
      rps: Math.round(rps * 10) / 10,
      requests,
      failed,
      avg: Math.round(p50 * 1.12),
      min: Math.round(base * 0.42),
      max: Math.min(30_000, Math.round(p99 * (1.6 + rand() * 0.6))),
      p50,
      p90,
      p95,
      p99,
      errorPct: Math.round(errorPct * 100) / 100,
      cpu: r1(cpu),
      mem: r1(clamp(mem, 5, 100)),
      netMbps: r1((rps * (kind === 'api' ? 6 : 14) * 8) / 1000),
      disk: r1(clamp(18 + 6 * Math.min(u, 1.5) + i * (sustained ? 0.45 : 0.05), 0, 100)),
      pods: k8s ? pods : nodes,
      nodes,
      restarts,
      healthyNodes: hot >= 2 ? Math.max(0, nodes - 1) : nodes,
    })

    // Celery workers scale on queue length, separately from the API pods.
    if (worker && share > 0) {
      const max = worker.maxReplicas ?? worker.replicas ?? 1
      const next = Math.min(max, workerPodsFor(worker, rps * share))
      if (next > workerPods) {
        events.push({ t: tk.t, kind: 'pods_up', text: `${worker.name} scaled from ${workerPods} to ${next} pods as the job queue grew.` })
        workerPods = next
      }
    }

    if (creditDrain) {
      credits = clamp(credits - (cpu > 40 ? 0.08 : -0.03), 0, 1)
      if (credits === 0 && !events.some((e) => e.kind === 'unhealthy' && e.text.includes('credits')))
        events.push({ t: tk.t, kind: 'unhealthy', text: `${infra.instanceName} ran out of CPU credits and was throttled to its baseline.` })
    }

    // Autoscaling reacts at the end of each step, so it lags the load by one step.
    if (k8s) {
      const fit = podsFit(infra, nodes)
      const wanted = clamp(Math.ceil((pods * cpu) / s.hpaCpuPct), s.minPods, s.maxPods)
      if (wanted > pods) {
        const next = Math.min(wanted, fit)
        if (next > pods) {
          events.push({ t: tk.t, kind: 'pods_up', text: `Autoscaler added ${next - pods} pod${next - pods === 1 ? '' : 's'} (${pods} → ${next}) at ${Math.round(cpu)}% CPU.` })
          pods = next
        }
        if (wanted > fit && s.nodeAutoscaling && nodes < s.maxNodes && nodeReadyAt <= i) nodeReadyAt = i + 2
      } else if (cpu < s.hpaCpuPct * 0.5 && pods > s.minPods && tk.phase === 'ramp_down') {
        const next = Math.max(s.minPods, wanted)
        events.push({ t: tk.t, kind: 'pods_down', text: `Autoscaler removed ${pods - next} pod${pods - next === 1 ? '' : 's'} (${pods} → ${next}) as load fell.` })
        pods = next
      }
      if (pods >= s.maxPods && cpu > 85 && !atMaxSaid) {
        atMaxSaid = true
        events.push({ t: tk.t, kind: 'at_max', text: `Pods reached the maximum of ${s.maxPods} with CPU at ${Math.round(cpu)}%.` })
      } else if (wanted > fit && (!s.nodeAutoscaling || nodes >= s.maxNodes) && !atMaxSaid && cpu > 85) {
        atMaxSaid = true
        events.push({ t: tk.t, kind: 'at_max', text: `No room for more pods: ${nodes} node${nodes === 1 ? '' : 's'} are full.` })
      }
    }
  })
  return { points, events }
}

/* ---------- summary and assessment ---------- */

const median = (xs: number[]) => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]!
}
const weightedQuantile = (pairs: [number, number][], q: number) => {
  const s = pairs.filter(([, w]) => w > 0).sort((a, b) => a[0] - b[0])
  const total = s.reduce((a, [, w]) => a + w, 0)
  let acc = 0
  for (const [v, w] of s) {
    acc += w
    if (acc >= total * q) return v
  }
  return s[s.length - 1]?.[0] ?? 0
}

const loadPoints = (points: LoadPoint[]) => {
  const xs = points.filter((p) => p.phase !== 'ramp_down' && p.users > 0)
  return xs.length ? xs : points
}

/** Points at the highest load: users at or above 90% of the most reached. */
const topPoints = (points: LoadPoint[]) => {
  const lp = loadPoints(points)
  const most = Math.max(0, ...lp.map((p) => p.users))
  return lp.filter((p) => p.users >= most * 0.9)
}

export function summarise(points: LoadPoint[], c: LoadTestConfig): LoadSummary {
  const lp = loadPoints(points)
  const total = points.reduce((s, p) => s + p.requests, 0)
  const failed = points.reduce((s, p) => s + p.failed, 0)
  const loadReq = lp.reduce((s, p) => s + p.requests, 0)
  const loadFailed = lp.reduce((s, p) => s + p.failed, 0)
  const steady = points.filter((p) => p.phase === 'steady')
  const peak = topPoints(points)
  const within = lp.filter((p) => p.p95 <= c.targetP95Ms && p.errorPct <= c.maxErrorPct)
  const w = (k: keyof LoadPoint) => lp.map((p) => [p[k] as number, p.requests] as [number, number])
  return {
    totalRequests: total,
    successful: total - failed,
    failed,
    peakRps: Math.round(Math.max(0, ...points.map((p) => p.rps))),
    steadyRps: Math.round((steady.length ? steady : lp).reduce((s, p) => s + p.rps, 0) / Math.max(1, (steady.length ? steady : lp).length)),
    avgMs: Math.round(lp.reduce((s, p) => s + p.avg * p.requests, 0) / Math.max(1, loadReq)),
    minMs: Math.min(...points.map((p) => p.min)),
    maxMs: Math.max(...points.map((p) => p.max)),
    p50: Math.round(weightedQuantile(w('p50'), 0.5)),
    p90: Math.round(weightedQuantile(w('p90'), 0.75)),
    p95: Math.round(weightedQuantile(w('p95'), 0.8)),
    p99: Math.round(weightedQuantile(w('p99'), 0.9)),
    steadyP95: median((steady.length ? steady : lp).map((p) => p.p95)),
    peakP95: median(peak.map((p) => p.p95)),
    errorPct: Math.round((loadFailed / Math.max(1, loadReq)) * 10000) / 100,
    peakUsers: Math.max(0, ...points.map((p) => p.users)),
    maxUsersWithinTarget: Math.max(0, ...within.map((p) => p.users)),
    maxCpu: Math.round(Math.max(0, ...lp.map((p) => p.cpu))),
    avgCpu: Math.round(lp.reduce((s, p) => s + p.cpu, 0) / Math.max(1, lp.length)),
    maxMem: Math.round(Math.max(0, ...lp.map((p) => p.mem))),
    memGrowth: c.type === 'soak' && steady.length > 2 ? Math.round(Math.max(...steady.map((p) => p.mem)) - steady[0]!.mem) : 0,
    maxPods: Math.max(0, ...points.map((p) => p.pods)),
    maxNodes: Math.max(0, ...points.map((p) => p.nodes)),
    restarts: points[points.length - 1]?.restarts ?? 0,
  }
}

const usersAtFirst = (points: LoadPoint[], test: (p: LoadPoint) => boolean) => loadPoints(points).find(test)?.users

/** Healthy, Warning or Insufficient, with the bottlenecks behind it. Recommendations are added separately. */
export function assess(c: LoadTestConfig, infra: LoadInfraSnapshot, s: LoadSummary, points: LoadPoint[], events: LoadScalingEvent[]): Omit<LoadAssessment, 'recommendations'> {
  const b: LoadAssessment['bottlenecks'] = []
  const top = topPoints(points)
  const k8s = infra.platform === 'kubernetes'
  const topErr = (top.reduce((a, p) => a + p.failed, 0) / Math.max(1, top.reduce((a, p) => a + p.requests, 0))) * 100
  const worstP95 = Math.max(0, ...loadPoints(points).map((p) => p.p95))
  const hotTicks = top.filter((p) => p.cpu >= 95).length

  if (s.peakP95 > c.targetP95Ms) b.push({ severity: 'critical', text: `p95 response time reached ${formatInt(s.peakP95)} ms at ${formatInt(s.peakUsers)} users, above the ${formatInt(c.targetP95Ms)} ms target.` })
  if (topErr > c.maxErrorPct) b.push({ severity: 'critical', text: `${topErr.toFixed(1)}% of requests failed at peak, above the ${c.maxErrorPct}% limit.` })
  if (hotTicks >= 2) {
    const from = usersAtFirst(points, (p) => p.cpu >= 95)
    b.push({ severity: 'critical', text: `CPU stayed above 95%${from ? ` from ${formatInt(from)} users onwards` : ''}.${k8s ? '' : ` Docker on ${infra.instanceCount} instance${infra.instanceCount === 1 ? '' : 's'} can’t add capacity on its own.`}` })
  }
  const atMax = events.find((e) => e.kind === 'at_max')
  if (atMax && hotTicks >= 1) b.push({ severity: 'critical', text: atMax.text.replace(/\.$/, '') + ', so the cluster could not scale further.' })
  if (s.maxMem >= 95) b.push({ severity: 'critical', text: `Memory reached ${s.maxMem}%.` })
  if (c.targetRps > 0 && s.peakRps < c.targetRps * 0.9) b.push({ severity: 'critical', text: `Throughput peaked at ${formatInt(s.peakRps)} requests a second, short of the ${formatInt(c.targetRps)} target.` })

  if (s.peakP95 <= c.targetP95Ms && s.peakP95 > c.targetP95Ms * 0.8) b.push({ severity: 'warning', text: `p95 response time came within 20% of the target (${formatInt(s.peakP95)} of ${formatInt(c.targetP95Ms)} ms).` })
  if (s.peakP95 <= c.targetP95Ms && worstP95 > c.targetP95Ms) b.push({ severity: 'warning', text: `Response times spiked to ${formatInt(worstP95)} ms when load jumped, then recovered as capacity caught up.` })
  if (hotTicks < 2 && s.maxCpu >= 80) b.push({ severity: 'warning', text: `CPU reached ${s.maxCpu}% at peak, leaving little headroom.` })
  if (s.memGrowth >= 12) b.push({ severity: 'warning', text: `Memory grew by ${s.memGrowth} points over the steady phase while load stayed flat, which suggests a leak.` })
  if (s.restarts > 0 && s.maxMem < 95) b.push({ severity: 'warning', text: `${s.restarts} ${k8s ? 'pod' : 'container'} restart${s.restarts === 1 ? '' : 's'} during the test.` })
  if (topErr <= c.maxErrorPct && topErr > c.maxErrorPct * 0.5) b.push({ severity: 'warning', text: `Errors reached ${topErr.toFixed(2)}% at peak, half way to the ${c.maxErrorPct}% limit.` })
  const db = databaseOf(infra)
  if (db) {
    const conn = dbConnections(db, s.peakUsers)
    const what = `${db.service ?? db.name}${db.instanceClass ? ` (${db.instanceClass})` : ''} used ${conn.pct}% of its ${formatInt(db.maxConnections ?? 0)} connections at ${formatInt(s.peakUsers)} users.`
    if (conn.pct >= 90) b.push({ severity: 'critical', text: `${what} New requests waited for a free connection. Add a connection pooler such as PgBouncer or move to a larger database class.` })
    else if (conn.pct >= 70) b.push({ severity: 'warning', text: `${what} Add a connection pooler such as PgBouncer before more people join.` })
  }
  const worker = workerOf(infra)
  const share = jobShare(c)
  if (worker && share > 0) {
    const max = worker.maxReplicas ?? worker.replicas ?? 1
    const jobs = s.peakRps * share
    const needed = workerPodsFor(worker, jobs)
    if (needed > max) {
      const handled = max * Math.max(1, worker.concurrency ?? 1) * JOBS_PER_PROCESS
      b.push({ severity: 'warning', text: `${worker.name} reached their limit of ${max} pods${k8s ? ' on the cluster' : ''} and handled about ${formatInt(handled)} jobs a second; the test queued about ${formatInt(jobs)} at peak, so reports were delayed. Raise the worker pod limit or add nodes.` })
    }
  }
  const credit = events.find((e) => e.text.includes('CPU credits'))
  if (credit) b.push({ severity: 'warning', text: `${infra.instanceName} is a burstable type. It ran out of CPU credits under sustained load and slowed down.` })

  const health: LoadHealth = b.some((x) => x.severity === 'critical') ? 'insufficient' : b.length ? 'warning' : 'healthy'
  const headline =
    health === 'healthy'
      ? `This setup handles ${formatInt(s.peakUsers)} users within your targets, with ${Math.max(0, 100 - s.maxCpu)}% CPU to spare.`
      : health === 'warning'
        ? `This setup holds ${formatInt(s.peakUsers)} users within your targets, but it is close to its limits.`
        : s.maxUsersWithinTarget >= s.peakUsers
          ? `This setup served ${formatInt(s.peakUsers)} users, but it ran out of headroom. See the bottlenecks below.`
          : s.maxUsersWithinTarget > 0
          ? `This setup can’t hold ${formatInt(s.peakUsers)} users within ${formatInt(c.targetP95Ms)} ms. It tops out near ${formatInt(s.maxUsersWithinTarget)} users.`
          : 'This setup didn’t meet your targets at any load level tested.'
  return { health, headline, bottlenecks: b }
}

/* ---------- recommendations ---------- */

const RANK: Record<LoadHealth, number> = { healthy: 0, warning: 1, insufficient: 2 }

export interface RecommendContext {
  providers: InfraProvider[]
  /** Monthly cost of a spec, in credits. */
  cost: (spec: EnvSpec) => number
  seedKey: string
}

const withInstance = (spec: EnvSpec, it: InstanceType, count: number): EnvSpec => ({
  ...spec,
  instanceTypeId: it.id,
  instanceCount: count,
  instance: { name: it.name, vcpu: it.vcpu, ramGb: it.ramGb, gpuType: it.gpuType, gpuCount: it.gpuCount },
  compute: it.gpuType === 'none' ? 'cpu' : (({ T4: 't4', L4: 'l4', A10: 'a10', A100: 'a100' }) as const)[it.gpuType],
  gpuCount: it.gpuCount * count,
})

/** Recalculates the pod and node limits so a bigger or smaller cluster can use what it has. */
function fitScaling(spec: EnvSpec): EnvSpec {
  const lt = spec.loadTest
  if (!lt || lt.platform !== 'kubernetes') return spec
  const maxNodes = lt.scaling.nodeAutoscaling ? Math.max(spec.instanceCount, lt.scaling.maxNodes) : spec.instanceCount
  const fit = podsFit({ vcpu: spec.instance.vcpu, ramGb: spec.instance.ramGb, scaling: lt.scaling }, maxNodes)
  return { ...spec, loadTest: { ...lt, scaling: { ...lt.scaling, maxNodes, maxPods: Math.max(lt.scaling.minPods, fit) } } }
}

/** Ranked options to fix what the run found, each checked by simulating the same test on the new setup. */
export function recommend(run: Pick<LoadTestRun, 'config' | 'infra'>, spec: EnvSpec, health: LoadHealth, ctx: RecommendContext): LoadRecommendation[] {
  if (health === 'healthy') return []
  const c = run.config
  const infra = run.infra
  const provider = ctx.providers.find((p) => p.id === spec.providerId)
  const card = provider?.rateCards[provider.rateCards.length - 1]
  if (!card) return []
  const k8s = infra.platform === 'kubernetes'
  const peakDemand = c.peakUsers * reqPerUser(c, infra) * (c.rpsLimit > 0 ? Math.min(1, c.rpsLimit / (c.peakUsers * reqPerUser(c, infra))) : 1)
  const need = Math.max(1.2, (peakDemand * 1.5) / Math.max(1, peakCapacity(infra, c.targetKind)))
  const sustained = totalSec(c) >= 4 * 3600
  const unit = k8s ? 'node' : 'instance'
  const nowCost = ctx.cost(spec)

  const candidates: { title: string; detail: string; spec: EnvSpec }[] = []
  const current = card.instanceTypes.find((t) => t.id === spec.instanceTypeId)
  const cpuTypes = card.instanceTypes.filter((t) => (infra.gpuType === 'none' ? t.gpuType === 'none' : t.gpuType === infra.gpuType))

  // 1. A different instance type (bigger, or out of the burstable family for long tests), with enough units.
  const target = peakCapacity(infra, c.targetKind) * need
  const options = cpuTypes
    .filter((t) => t.id !== spec.instanceTypeId && !(sustained && familyOf(t) === 'burstable'))
    .flatMap((t) =>
      [1, 2, 3, 4, 5, 6, 8].map((n) => {
        const next = fitScaling(withInstance(spec, t, n))
        return { t, n, next, cap: peakCapacity(infraFromSpec(next, ctx.providers, 0), c.targetKind) }
      }),
    )
    .filter((o) => o.cap >= target && o.n >= Math.min(2, infra.instanceCount))
    .sort((a, b) => ctx.cost(a.next) - ctx.cost(b.next))
  const bestType = options[0]
  if (bestType) {
    const fam = familyOf(bestType.t)
    candidates.push({
      title: `Move to ${bestType.t.name} × ${bestType.n}`,
      detail: `${bestType.t.vcpu} vCPU and ${bestType.t.ramGb} GB RAM per ${unit}${fam !== familyOf(current ?? bestType.t) ? `, ${fam === 'compute' ? 'compute optimised for CPU-bound work' : fam === 'general' ? 'general purpose, with no CPU credits to run out' : fam}` : ''}.${k8s ? ` Up to ${bestType.next.loadTest!.scaling.maxPods} pods.` : ''}`,
      spec: bestType.next,
    })
  }

  // 2. More of the same.
  if (current) {
    const units = Math.min(10, Math.max(infra.instanceCount + 1, Math.ceil(maxUnits(infra) * need)))
    const grown = k8s && spec.loadTest?.scaling.nodeAutoscaling
      ? fitScaling({ ...spec, loadTest: { ...spec.loadTest!, scaling: { ...spec.loadTest!.scaling, maxNodes: units } }, instanceCount: Math.max(spec.instanceCount, Math.ceil(units / 2)), gpuCount: spec.instance.gpuCount * Math.max(spec.instanceCount, Math.ceil(units / 2)) })
      : fitScaling(withInstance(spec, current, units))
    candidates.push({
      title: k8s && spec.loadTest?.scaling.nodeAutoscaling ? `Let the cluster grow to ${units} nodes` : `Add ${unit}s: ${infra.instanceCount} → ${units}`,
      detail: `Keep ${current.name}${k8s ? ` and allow up to ${grown.loadTest!.scaling.maxPods} pods` : ', behind the load balancer'}.`,
      spec: grown,
    })
  }

  // 3. Kubernetes: room on the nodes the pod limit isn't using, or scale earlier.
  if (k8s && spec.loadTest) {
    const s = spec.loadTest.scaling
    const fit = podsFit(infra, maxUnits(infra))
    if (fit > s.maxPods) {
      candidates.push({
        title: `Raise the pod limit: ${s.maxPods} → ${fit}`,
        detail: `The nodes have room for ${fit} pods, but the autoscaler stopped at ${s.maxPods}. No new infrastructure.`,
        spec: { ...spec, loadTest: { ...spec.loadTest, scaling: { ...s, maxPods: fit } } },
      })
    }
    if (s.hpaCpuPct > 55) {
      candidates.push({
        title: `Scale earlier: CPU target ${s.hpaCpuPct}% → 55%`,
        detail: `Pods are added sooner, so sudden jumps hurt less. ${s.minPods < 3 ? `Keep at least 3 pods warm. ` : ''}No new infrastructure.`,
        spec: { ...spec, loadTest: { ...spec.loadTest, scaling: { ...s, hpaCpuPct: 55, minPods: Math.max(s.minPods, Math.min(3, s.maxPods)) } } },
      })
    }
    if (run.infra.scaling.podRamGb < 4) {
      candidates.push({
        title: `Give each pod more memory: ${s.podRamGb} → ${s.podRamGb * 2} GB`,
        detail: 'Fewer out-of-memory restarts during long runs.',
        spec: fitScaling({ ...spec, loadTest: { ...spec.loadTest, scaling: { ...s, podRamGb: s.podRamGb * 2 } } }),
      })
    }
  }

  const before = simulate(c, infra, ctx.seedKey)
  const beforeSum = summarise(before.points, c)
  const scored = candidates.map((cand): LoadRecommendation => {
    const nextInfra = infraFromSpec(cand.spec, ctx.providers, ctx.cost(cand.spec), infra.components)
    const sim = simulate(c, nextInfra, ctx.seedKey)
    const sum = summarise(sim.points, c)
    const a = assess(c, nextInfra, sum, sim.points, sim.events)
    return {
      title: cand.title,
      detail: cand.detail,
      spec: cand.spec,
      expectedP95Ms: sum.peakP95,
      expectedErrorPct: sum.errorPct,
      expectedHealth: a.health,
      extraMonthlyCost: Math.round(ctx.cost(cand.spec) - nowCost),
      addsInfrastructure: addsInfrastructure(spec, cand.spec),
    }
  })
  return scored
    .filter((r) => RANK[r.expectedHealth] < RANK[health] || r.expectedP95Ms < beforeSum.peakP95 * 0.8)
    .sort((a, b) => RANK[a.expectedHealth] - RANK[b.expectedHealth] || a.extraMonthlyCost - b.extraMonthlyCost)
    .filter((r, i, all) => all.findIndex((x) => x.title === r.title) === i)
    .slice(0, 3)
}

export const improvementText = (r: Pick<LoadRecommendation, 'expectedP95Ms' | 'expectedErrorPct'>, s: Pick<LoadSummary, 'peakP95' | 'errorPct' | 'peakUsers'>) =>
  `p95 about ${formatInt(r.expectedP95Ms)} ms (now ${formatInt(s.peakP95)} ms) at ${formatInt(s.peakUsers)} users, errors about ${r.expectedErrorPct.toFixed(1)}% (now ${s.errorPct.toFixed(1)}%)`

/** Runs the whole test at once: used for seeded history and when a run completes. */
export function finishRun(run: LoadTestRun, spec: EnvSpec, ctx: RecommendContext): Pick<LoadTestRun, 'points' | 'events' | 'summary' | 'assessment'> {
  const sim = simulate(run.config, run.infra, ctx.seedKey)
  const points = sim.points.slice(0, run.ticksDone)
  const events = sim.events.filter((e) => e.t <= (points[points.length - 1]?.t ?? 0))
  const summary = summarise(points, run.config)
  const a = assess(run.config, run.infra, summary, points, events)
  return { points, events, summary, assessment: { ...a, recommendations: recommend(run, spec, a.health, ctx) } }
}

/* ---------- labels ---------- */

export const runTitle = (r: Pick<LoadTestRun, 'config'>) =>
  `${TEST_TYPES[r.config.type].label} test · ${r.config.type === 'soak' ? `${formatInt(r.config.concurrentUsers)} users for ${simulatedLength(r.config.steadySec)}` : r.config.type === 'spike' ? `${formatInt(r.config.startUsers)} → ${formatInt(r.config.peakUsers)} users` : `up to ${formatInt(r.config.peakUsers)} users`}`

export const infraLabel = (i: Pick<LoadInfraSnapshot, 'instanceName' | 'instanceCount' | 'platform' | 'scaling'>) =>
  `${i.instanceName} × ${i.instanceCount}${i.platform === 'kubernetes' ? ` · pods ${i.scaling.minPods}–${i.scaling.maxPods}` : ''}`

/* ---------- access ---------- */

export interface LoadAccess {
  view: boolean
  run: boolean
  manageRetention: boolean
  reason?: string
}

/** Super Admin views; Tenant Admins, owners, people with access, project members and assigned QA Engineers run tests. */
export function loadTestAccess(user: User, env: Environment, projects: Project[], hostedProjectIds: string[]): LoadAccess {
  if (user.role === 'super_admin') return { view: true, run: false, manageRetention: true, reason: 'The Super Admin can view load tests but not run them.' }
  if (user.tenantId !== env.tenantId) return { view: false, run: false, manageRetention: false }
  const live = env.status === 'active'
  const reason = live ? undefined : 'Start the environment to run load tests.'
  if (user.role === 'tenant_admin') return { view: true, run: live, manageRetention: true, reason }
  const target = env.spec.loadTest?.targetProjectId
  const inProject = (pid: string) => {
    const p = projects.find((x) => x.id === pid)
    return !!p && (p.ownerId === user.id || p.memberIds.includes(user.id))
  }
  if (user.role === 'qa') {
    const assigned = (pid: string) => !!user.qa?.tenantWideAllowed || !!user.qa?.projectIds.includes(pid)
    const ok = !!env.accessUserIds?.includes(user.id) || (target ? assigned(target) : hostedProjectIds.some(assigned))
    return { view: ok, run: ok && live, manageRetention: false, reason: ok ? reason : 'You aren’t assigned to the project on this environment.' }
  }
  const ok = env.ownerId === user.id || !!env.accessUserIds?.includes(user.id) || (target ? inProject(target) : hostedProjectIds.some(inProject))
  return { view: ok, run: ok && live, manageRetention: env.ownerId === user.id, reason: ok ? reason : 'Ask the environment owner for access.' }
}

export const isLoadTestEnv = (env: Pick<Environment, 'spec'>) => env.spec.purpose === 'load-testing'

export const loadTestable = (env: Pick<Environment, 'spec'>) => isLoadTestEnv(env) && isLoadTestProvider(env.spec.providerId)
