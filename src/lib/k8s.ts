import { hashString, seededRandom } from '@/data/seed'
import type { ComponentKind, Deployment, Environment, LoadPoint, LoadScalingEvent, LoadTestRun, Project } from '@/data/types'
import { regionCode } from '@/lib/cloud'
import { slugify } from '@/lib/utils'

/*
 * Simulated Kubernetes view of an environment: namespaces, workloads, pods and their logs.
 * Everything is derived (seeded) from the environment, its deployments and, during a load test,
 * the run's latest point and scaling events, so pod state matches the run's charts.
 */

export type PodPhase = 'Running' | 'Pending' | 'CrashLoopBackOff' | 'OOMKilled' | 'Completed'
export type LogSource = 'container' | 'pod' | 'deployment' | 'service'
export type LogLevel = 'INFO' | 'WARN' | 'ERROR'
type Lang = 'python' | 'node' | 'nginx' | 'system'

export interface K8sWorkload {
  namespace: string
  /** Deployment name; the Service shares it. */
  name: string
  projectId: string | null
  kind: ComponentKind | 'system'
  lang: Lang
  replicas: number
  maxReplicas: number
  containers: string[]
  /** Workload whose pod count follows the load test's `pods` series. */
  scalesWithLoad: boolean
  /** Talks to a database, so connection errors are possible. */
  usesDb: boolean
  limits: { vcpu: number; ramGb: number }
}

export interface K8sPod {
  name: string
  namespace: string
  workload: string
  containers: string[]
  status: PodPhase
  ready: string
  restarts: number
  ageSec: number
  node: string
  cpuMilli: number
  memMi: number
  memLimitMi: number
}

export interface K8sTopology {
  cluster: string
  namespaces: string[]
  workloads: K8sWorkload[]
  nodes: string[]
}

export interface K8sLogLine {
  id: string
  at: string
  level: LogLevel
  namespace: string
  pod: string
  container: string
  source: LogSource
  message: string
  /** Exception class, when the line reports one. */
  exception?: string
  stack?: string
}

export const SOURCE_LABELS: Record<LogSource, string> = {
  container: 'Container',
  pod: 'Pod events',
  deployment: 'Deployment',
  service: 'Service',
}

const SYSTEM_NAMESPACES = ['kube-system', 'ingress-nginx']

/** True when the environment runs its projects on Kubernetes. */
export function isK8sEnv(env: Environment, deployments: Deployment[]) {
  return env.spec.loadTest?.platform === 'kubernetes' || deployments.some((d) => d.envId === env.id && d.config.processManager === 'kubernetes')
}

const langOf = (runtime: string | undefined, kind: ComponentKind): Lang => (kind === 'frontend' ? 'nginx' : runtime === 'node' ? 'node' : 'python')

/** Namespaces, workloads and nodes for a Kubernetes environment. */
export function k8sTopology(env: Environment, deployments: Deployment[], projects: Project[]): K8sTopology {
  const ownDeps = deployments.filter((d) => d.envId === env.id && d.status !== 'not_deployed')
  const scaling = env.spec.loadTest?.scaling
  const workloads: K8sWorkload[] = []
  for (const d of ownDeps) {
    const project = projects.find((p) => p.id === d.projectId)
    const ns = slugify(project?.name ?? d.serviceName) || d.serviceName
    const parts = d.config.components?.filter((c) => c.hosting === 'environment') ?? []
    const hasDb = !!d.config.components?.some((c) => c.kind === 'database') || d.config.env.some((e) => /DATABASE|DB_|POSTGRES|MYSQL/.test(e.key))
    if (parts.length) {
      const main = parts.find((c) => c.kind === 'backend') ?? parts[0]!
      for (const c of parts) {
        workloads.push({
          namespace: ns,
          name: `${d.serviceName}-${c.key}`,
          projectId: d.projectId,
          kind: c.kind,
          lang: langOf(c.runtime ?? d.config.runtime, c.kind),
          replicas: c.replicas ?? 1,
          maxReplicas: Math.max(c.maxReplicas ?? c.replicas ?? 1, c.replicas ?? 1),
          containers: c.kind === 'backend' ? ['app', 'migrate (init)'] : ['app'],
          scalesWithLoad: c === main,
          usesDb: hasDb && c.kind !== 'frontend',
          limits: c.limits ?? d.config.limits,
        })
      }
    } else {
      const replicas = scaling?.minPods ?? 1
      workloads.push({
        namespace: ns,
        name: d.serviceName,
        projectId: d.projectId,
        kind: 'backend',
        lang: langOf(d.config.runtime, 'backend'),
        replicas,
        maxReplicas: Math.max(scaling?.maxPods ?? replicas, replicas),
        containers: ['app'],
        scalesWithLoad: true,
        usesDb: hasDb,
        limits: scaling ? { vcpu: scaling.podVcpu, ramGb: scaling.podRamGb } : d.config.limits,
      })
    }
  }
  const sys = (namespace: string, name: string, replicas: number): K8sWorkload => ({
    namespace,
    name,
    projectId: null,
    kind: 'system',
    lang: 'system',
    replicas,
    maxReplicas: replicas,
    containers: [name === 'coredns' ? 'coredns' : 'controller'],
    scalesWithLoad: false,
    usesDb: false,
    limits: { vcpu: 0.1, ramGb: 0.17 },
  })
  workloads.push(sys('ingress-nginx', 'ingress-nginx-controller', 1), sys('kube-system', 'coredns', 2))
  const code = regionCode(env.spec.providerId, env.spec.regionId) || 'internal'
  const nodeCount = Math.max(1, env.spec.instanceCount)
  const rand = seededRandom(hashString(`${env.id}:nodes`))
  const nodes = Array.from({ length: Math.max(nodeCount, scaling?.maxNodes ?? nodeCount) }, (_, i) => `ip-10-0-${i + 1}-${10 + Math.floor(rand() * 240)}.${code}.compute.internal`)
  const namespaces = [...new Set(workloads.filter((w) => w.kind !== 'system').map((w) => w.namespace)), ...SYSTEM_NAMESPACES]
  return { cluster: `lt-${slugify(env.spec.name)}`, namespaces, workloads, nodes }
}

const suffix = (seed: string, len: number) => {
  const r = seededRandom(hashString(seed))
  const chars = 'bcdfghjklmnpqrstvwxz2456789'
  return Array.from({ length: len }, () => chars[Math.floor(r() * chars.length)]).join('')
}

const podName = (w: K8sWorkload, i: number) => `${w.name}-${suffix(`${w.name}:rs`, 9)}-${suffix(`${w.name}:${i}`, 5)}`

/** Pods right now: steady state, or scaled and restarted as the load test's latest point says. */
export function podsAt(topo: K8sTopology, run?: Pick<LoadTestRun, 'points' | 'events' | 'status'> | null): K8sPod[] {
  const point = run?.points[run.points.length - 1]
  const prev = run?.points[run.points.length - 2]
  const live = run?.status === 'running'
  const activeNodes = topo.nodes.slice(0, Math.max(1, point?.nodes ?? Math.min(topo.nodes.length, 2)))
  const pods: K8sPod[] = []
  for (const w of topo.workloads) {
    const count = point && w.scalesWithLoad ? Math.max(1, point.pods) : w.replicas
    const before = prev && w.scalesWithLoad ? Math.max(1, prev.pods) : count
    const rand = seededRandom(hashString(`${w.name}:pods`))
    for (let i = 0; i < count; i++) {
      const memLimitMi = Math.round(w.limits.ramGb * 1024)
      const cpuPct = point && w.kind !== 'system' ? point.cpu / 100 : 0.15 + rand() * 0.25
      const memPct = point && w.kind !== 'system' ? point.mem / 100 : 0.3 + rand() * 0.25
      pods.push({
        name: podName(w, i),
        namespace: w.namespace,
        workload: w.name,
        containers: w.containers.filter((c) => !c.includes('(init)')),
        status: live && i >= before ? 'Pending' : 'Running',
        ready: live && i >= before ? `0/1` : '1/1',
        restarts: w.kind === 'worker' && rand() < 0.4 ? 1 : 0,
        ageSec: point && i >= w.replicas ? Math.max(5, Math.round((point.t - (run!.points.find((p) => p.pods > i)?.t ?? 0)) || 30)) : Math.round(3600 * (6 + rand() * 90)),
        node: activeNodes[i % activeNodes.length]!,
        cpuMilli: Math.round(w.limits.vcpu * 1000 * Math.min(1, cpuPct * (0.85 + rand() * 0.3))),
        memMi: Math.round(memLimitMi * Math.min(0.99, memPct * (0.85 + rand() * 0.3))),
        memLimitMi,
      })
    }
  }
  if (!point || !run) return pods
  // Spread the run's restarts over the load-following pods, and show the latest failure on the pod it hit.
  const hot = pods.filter((p) => topo.workloads.find((w) => w.name === p.workload)?.scalesWithLoad)
  for (let r = 0; r < point.restarts && hot.length; r++) hot[r % hot.length]!.restarts += 1
  const recent = run.events.filter((e) => e.t >= point.t - 20 && (e.kind === 'restart' || e.kind === 'unhealthy'))
  recent.forEach((e, i) => {
    const pod = hot[(i + point.restarts) % Math.max(1, hot.length)]
    if (!pod) return
    pod.status = /memory/i.test(e.text) ? 'OOMKilled' : 'CrashLoopBackOff'
    pod.ready = '0/1'
  })
  return pods
}

/* ---------- log lines ---------- */

const API_PATHS = ['/api/v1/assessments', '/api/v1/observations', '/api/v1/users/me', '/api/v1/schools', '/api/v1/reports', '/api/v1/chat', '/health']
const STATIC_PATHS = ['/', '/static/js/main.js', '/static/css/main.css', '/favicon.ico', '/assets/logo.svg']
const TASKS = ['reports.build_report', 'notifications.send_digest', 'exports.generate_csv', 'sync.pull_attendance']

interface Exc {
  name: string
  message: string
  stack: string
}

function exceptionFor(w: K8sWorkload, rand: () => number, point?: LoadPoint): Exc {
  const pressure = (point?.mem ?? 50) > 85
  if (w.kind === 'worker') {
    return rand() < 0.5
      ? { name: 'SoftTimeLimitExceeded', message: `Task ${TASKS[Math.floor(rand() * TASKS.length)]} exceeded soft time limit (300s)`, stack: 'Traceback (most recent call last):\n  File "/app/worker/tasks.py", line 112, in build_report\n    rows = fetch_rows(school_ids)\n  File "/usr/local/lib/python3.11/site-packages/billiard/pool.py", line 229, in soft_timeout_sighandler\n    raise SoftTimeLimitExceeded()\ncelery.exceptions.SoftTimeLimitExceeded: SoftTimeLimitExceeded()' }
      : { name: 'OperationalError', message: 'Task failed: could not connect to the database', stack: 'Traceback (most recent call last):\n  File "/app/worker/db.py", line 31, in session\n    conn = engine.connect()\npsycopg2.OperationalError: connection to server failed: FATAL: remaining connection slots are reserved' }
  }
  if (w.lang === 'node') {
    const opts: Exc[] = [
      { name: 'ECONNRESET', message: 'Error: read ECONNRESET', stack: 'Error: read ECONNRESET\n    at TCP.onStreamRead (node:internal/stream_base_commons:217:20)\n    at Pool.query (/app/node_modules/pg-pool/index.js:45:11)\n    at async getAssessments (/app/src/routes/assessments.js:28:17)' },
      { name: 'TimeoutError', message: 'TimeoutError: Request timed out after 30000ms', stack: 'TimeoutError: Request timed out after 30000ms\n    at Timeout._onTimeout (/app/src/lib/http.js:61:21)\n    at listOnTimeout (node:internal/timers:573:17)' },
    ]
    if (pressure) opts.push({ name: 'HeapOutOfMemory', message: 'FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory', stack: '<--- Last few GCs --->\n[1:0x5a1c2e0]  48211 ms: Mark-Compact 1987.2 (2081.4) -> 1979.8 (2083.9) MB\nFATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory' })
    return opts[Math.floor(rand() * opts.length)]!
  }
  const opts: Exc[] = [
    { name: 'TimeoutError', message: 'Unhandled exception on POST /api/v1/assessments: upstream request exceeded 30s', stack: 'Traceback (most recent call last):\n  File "/app/app/api/assessments.py", line 74, in create\n    result = await scorer.score(payload)\n  File "/usr/local/lib/python3.11/asyncio/tasks.py", line 492, in wait_for\n    raise exceptions.TimeoutError() from exc\nTimeoutError' },
  ]
  if (w.usesDb) opts.push({ name: 'OperationalError', message: 'Unhandled exception on GET /api/v1/schools: database connection failed', stack: 'Traceback (most recent call last):\n  File "/app/app/db.py", line 48, in get_session\n    conn = pool.connect()\n  File "/usr/local/lib/python3.11/site-packages/sqlalchemy/pool/base.py", line 448, in connect\n    return _ConnectionFairy._checkout(self)\npsycopg2.OperationalError: FATAL: sorry, too many clients already' })
  if (pressure) opts.push({ name: 'MemoryError', message: 'Unhandled exception on GET /api/v1/reports: out of memory while building response', stack: 'Traceback (most recent call last):\n  File "/app/app/api/reports.py", line 39, in export\n    frame = pd.DataFrame.from_records(rows)\nMemoryError: Unable to allocate 512. MiB for an array' })
  return opts[Math.floor(rand() * opts.length)]!
}

const ip = (rand: () => number) => `10.0.${1 + Math.floor(rand() * 3)}.${2 + Math.floor(rand() * 250)}`

function containerLine(w: K8sWorkload, rand: () => number, level: LogLevel, point?: LoadPoint): Pick<K8sLogLine, 'message' | 'exception' | 'stack'> {
  const ms = Math.round((point ? point.p50 : 60) * (0.6 + rand() * 0.9))
  if (level === 'ERROR' && w.kind !== 'system' && w.kind !== 'frontend') {
    const e = exceptionFor(w, rand, point)
    return { message: e.message, exception: e.name, stack: e.stack }
  }
  if (w.lang === 'nginx' || w.lang === 'system') {
    if (w.name === 'coredns') return { message: `[INFO] ${ip(rand)}:${40000 + Math.floor(rand() * 20000)} - ${Math.floor(rand() * 60000)} "A IN ${w.namespace}.svc.cluster.local. udp 64 false 512" NOERROR qr,aa,rd 106 0.000${Math.floor(100 + rand() * 800)}s` }
    const status = level === 'ERROR' ? (rand() < 0.5 ? 502 : 504) : level === 'WARN' ? 499 : 200
    const path = w.lang === 'nginx' ? STATIC_PATHS[Math.floor(rand() * STATIC_PATHS.length)]! : API_PATHS[Math.floor(rand() * API_PATHS.length)]!
    return { message: `${ip(rand)} - - "GET ${path} HTTP/1.1" ${status} ${Math.round(200 + rand() * 4000)} "-" "k6/0.52" ${(ms / 1000).toFixed(3)}` }
  }
  if (w.kind === 'worker') {
    const task = TASKS[Math.floor(rand() * TASKS.length)]!
    if (level === 'WARN') return { message: `[WARNING/MainProcess] Task ${task} retry in 10s: lock held by another worker` }
    return { message: `[INFO/ForkPoolWorker-${1 + Math.floor(rand() * 4)}] Task ${task}[${suffix(`${rand()}`, 8)}] succeeded in ${(ms / 40).toFixed(2)}s` }
  }
  const path = API_PATHS[Math.floor(rand() * API_PATHS.length)]!
  const method = path.includes('assessments') || path.includes('chat') ? 'POST' : 'GET'
  if (level === 'WARN') return { message: w.usesDb && rand() < 0.5 ? `Slow query (${Math.round(800 + rand() * 2400)}ms): SELECT * FROM observations WHERE school_id = $1` : `${method} ${path} took ${Math.round(ms * 4)}ms, above the 1000ms budget` }
  return w.lang === 'node' ? { message: `info: ${method} ${path} 200 ${ms}ms` } : { message: `INFO:     ${ip(rand)}:${40000 + Math.floor(rand() * 20000)} - "${method} ${path} HTTP/1.1" 200 OK (${ms}ms)` }
}

function eventLine(w: K8sWorkload, pod: K8sPod, rand: () => number, level: LogLevel): string {
  if (level === 'ERROR') return `Warning BackOff pod/${pod.name}: Back-off restarting failed container app`
  if (level === 'WARN') return `Warning Unhealthy pod/${pod.name}: Readiness probe failed: Get "http://${ip(rand)}:8000/health": context deadline exceeded`
  const msgs = [`Normal Pulled pod/${pod.name}: Container image "${w.name}:latest" already present on machine`, `Normal Started pod/${pod.name}: Started container app`, `Normal Scheduled pod/${pod.name}: Successfully assigned ${w.namespace}/${pod.name} to ${pod.node}`]
  return msgs[Math.floor(rand() * msgs.length)]!
}

function deploymentLine(w: K8sWorkload, pods: K8sPod[], level: LogLevel, point?: LoadPoint): string {
  const n = pods.filter((p) => p.workload === w.name).length
  if (level === 'WARN') return `Warning FailedGetResourceMetric horizontalpodautoscaler/${w.name}: failed to get cpu utilization: missing request for cpu`
  if (level === 'ERROR') return `Warning ProgressDeadlineExceeded deployment/${w.name}: ReplicaSet "${w.name}-${suffix(`${w.name}:rs`, 9)}" has timed out progressing`
  return point ? `Normal SuccessfulRescale horizontalpodautoscaler/${w.name}: New size: ${n}; reason: cpu resource utilization (percentage of request) ${Math.round(point.cpu)}%` : `Normal ScalingReplicaSet deployment/${w.name}: Scaled up replica set ${w.name}-${suffix(`${w.name}:rs`, 9)} to ${n}`
}

function serviceLine(w: K8sWorkload, pods: K8sPod[], rand: () => number, level: LogLevel): string {
  const mine = pods.filter((p) => p.workload === w.name)
  const ready = mine.filter((p) => p.ready === '1/1').length
  if (level === 'ERROR') return `upstream timed out (110: Connection timed out) while reading response header from upstream, upstream: "http://${ip(rand)}:8000${API_PATHS[0]}", service ${w.namespace}/${w.name}`
  if (level === 'WARN') return `Endpoints ${w.namespace}/${w.name}: ${ready} ready, ${mine.length - ready} not ready`
  return `Endpoints ${w.namespace}/${w.name} updated: ${ready} ready address${ready === 1 ? '' : 'es'} on port 8000`
}

/** One simulated log line; error and warning rates follow the load test's latest point when there is one. */
export function makeK8sLogLine(topo: K8sTopology, pods: K8sPod[], seq: number, at: Date, point?: LoadPoint): K8sLogLine | null {
  if (!pods.length) return null
  const rand = seededRandom(hashString(`${topo.cluster}:${seq}:${point?.t ?? 'idle'}`))
  // Mostly the project's own pods; system pods now and then.
  const appPods = pods.filter((p) => !SYSTEM_NAMESPACES.includes(p.namespace))
  const pool = appPods.length && rand() < 0.88 ? appPods : pods
  const pod = pool[Math.floor(rand() * pool.length)]!
  const w = topo.workloads.find((x) => x.name === pod.workload)!
  const errP = Math.min(0.5, Math.max(0.025, (point?.errorPct ?? 0) / 100 + (pod.status === 'Running' ? 0 : 0.3)))
  const warnP = 0.07 + (point && point.cpu > 80 ? 0.1 : 0)
  const r = rand()
  const level: LogLevel = r < errP ? 'ERROR' : r < errP + warnP ? 'WARN' : 'INFO'
  const s = rand()
  const source: LogSource = w.kind === 'system' ? 'container' : s < 0.78 ? 'container' : s < 0.88 ? 'pod' : s < 0.94 ? 'deployment' : 'service'
  const base = { id: `${topo.cluster}-${seq}`, at: at.toISOString(), level, namespace: pod.namespace, pod: pod.name, container: pod.containers[0] ?? 'app', source }
  if (source === 'container') return { ...base, ...containerLine(w, rand, level, point) }
  if (source === 'pod') return { ...base, message: eventLine(w, pod, rand, level) }
  if (source === 'deployment') return { ...base, pod: '—', container: '—', message: deploymentLine(w, pods, level, point) }
  return { ...base, pod: '—', container: '—', message: serviceLine(w, pods, rand, level) }
}

/** Log lines for a load test's scaling event: what Kubernetes and the container would have printed. */
export function eventLogLines(topo: K8sTopology, pods: K8sPod[], e: LoadScalingEvent, at: Date, idx: number): K8sLogLine[] {
  const main = topo.workloads.find((w) => w.scalesWithLoad) ?? topo.workloads[0]
  if (!main) return []
  const mine = pods.filter((p) => p.workload === main.name)
  const pod = mine[idx % Math.max(1, mine.length)] ?? pods[0]
  if (!pod) return []
  const base = { at: at.toISOString(), namespace: main.namespace, pod: pod.name, container: 'app' }
  const id = (k: string) => `ev-${e.t}-${e.kind}-${idx}-${k}`
  switch (e.kind) {
    case 'restart': {
      const oom = /memory/i.test(e.text)
      const exc: Exc = oom
        ? main.lang === 'node'
          ? { name: 'HeapOutOfMemory', message: 'FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory', stack: '<--- JS stacktrace --->\nFATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory\n 1: 0xb7a940 node::Abort() [node]' }
          : { name: 'MemoryError', message: 'Worker process killed: out of memory', stack: 'Traceback (most recent call last):\n  File "/app/app/api/reports.py", line 39, in export\n    frame = pd.DataFrame.from_records(rows)\nMemoryError' }
        : { name: 'LivenessProbeFailed', message: 'Liveness probe failed: HTTP probe failed with statuscode: 503', stack: '' }
      return [
        { ...base, id: id('c'), level: 'ERROR', source: 'container', message: exc.message, exception: exc.name, ...(exc.stack ? { stack: exc.stack } : {}) },
        { ...base, id: id('p'), level: 'ERROR', source: 'pod', message: oom ? `Warning OOMKilled pod/${pod.name}: Container app exceeded its memory limit (${pod.memLimitMi}Mi) and was killed` : `Warning Unhealthy pod/${pod.name}: Liveness probe failed: HTTP probe failed with statuscode: 503` },
        { ...base, id: id('r'), level: 'WARN', source: 'pod', message: `Warning BackOff pod/${pod.name}: Back-off restarting failed container app` },
      ]
    }
    case 'unhealthy':
      return [{ ...base, id: id('n'), level: 'ERROR', source: 'pod', message: `Warning NodeNotReady pod/${pod.name}: Node ${pod.node} is not ready. ${e.text}` }]
    case 'pods_up':
    case 'pods_down':
      return [{ ...base, id: id('d'), pod: '—', container: '—', level: 'INFO', source: 'deployment', message: `Normal SuccessfulRescale horizontalpodautoscaler/${main.name}: ${e.text}` }]
    case 'at_max':
      return [{ ...base, id: id('m'), pod: '—', container: '—', level: 'WARN', source: 'deployment', message: `Warning ScalingLimited horizontalpodautoscaler/${main.name}: ${e.text}` }]
    case 'node_added':
      return [{ ...base, id: id('a'), pod: '—', container: '—', level: 'INFO', source: 'deployment', message: `Normal TriggeredScaleUp cluster-autoscaler: ${e.text}` }]
  }
}

/** Earlier lines spread across a time range, newest last. */
export function backfillLogs(topo: K8sTopology, pods: K8sPod[], rangeSec: number, count: number, now = Date.now()): K8sLogLine[] {
  const out: K8sLogLine[] = []
  for (let i = 0; i < count; i++) {
    const at = new Date(now - rangeSec * 1000 * (1 - i / count))
    const line = makeK8sLogLine(topo, pods, -1000 - i - Math.floor(now / 3_600_000) * 10_000, at)
    if (line) out.push({ ...line, id: `bf-${rangeSec}-${i}` })
  }
  return out
}

/** Every error and exception a run would have logged, replayed from its points and scaling events. */
export function runErrorLines(topo: K8sTopology, run: LoadTestRun): K8sLogLine[] {
  const start = new Date(run.startedAt).getTime()
  const out: K8sLogLine[] = []
  const at = (t: number) => new Date(start + t * 1000)
  for (const p of run.points) {
    const pods = podsAt(topo, { points: run.points.filter((x) => x.t <= p.t), events: run.events, status: 'running' })
    // About one logged exception for every 20 failed requests in the tick, at most 8.
    const n = Math.min(8, Math.ceil(p.failed / 20))
    for (let i = 0; i < n; i++) {
      for (let tries = 0; tries < 6; tries++) {
        const line = makeK8sLogLine(topo, pods, p.t * 100 + i * 7 + tries, at(p.t), { ...p, errorPct: 100 })
        if (line && line.level === 'ERROR') {
          out.push(line)
          break
        }
      }
    }
  }
  run.events.forEach((e, i) => out.push(...eventLogLines(topo, podsAt(topo, { points: run.points.filter((x) => x.t <= e.t), events: run.events, status: 'running' }), e, at(e.t), i).filter((l) => l.level === 'ERROR')))
  return out.sort((a, b) => a.at.localeCompare(b.at))
}

export interface ErrorGroup {
  key: string
  exception: string
  workload: string
  pods: string[]
  count: number
  first: string
  last: string
  sample: K8sLogLine
}

/** Errors grouped by exception and workload, most frequent first. */
export function groupErrors(lines: K8sLogLine[], topo: K8sTopology): ErrorGroup[] {
  const groups = new Map<string, ErrorGroup>()
  for (const l of lines) {
    if (l.level !== 'ERROR') continue
    const workload = topo.workloads.find((w) => l.pod.startsWith(`${w.name}-`))?.name ?? (l.message.match(/(?:deployment|horizontalpodautoscaler|service)[/ ]([\w-]+)/)?.[1] ?? l.namespace)
    const http = l.message.match(/" (5\d\d) /)?.[1]
    const exception = l.exception ?? l.message.match(/^Warning (\w+)/)?.[1] ?? (l.message.includes('upstream timed out') ? 'UpstreamTimeout' : http ? `HTTP ${http} from upstream` : 'Error')
    const key = `${exception}:${workload}`
    const g = groups.get(key)
    if (g) {
      g.count += 1
      g.last = l.at
      if (l.pod !== '—' && !g.pods.includes(l.pod)) g.pods.push(l.pod)
      if (!g.sample.stack && l.stack) g.sample = l
    } else groups.set(key, { key, exception, workload, pods: l.pod !== '—' ? [l.pod] : [], count: 1, first: l.at, last: l.at, sample: l })
  }
  return [...groups.values()].sort((a, b) => b.count - a.count)
}

export const RANGES = { Live: 0, '15m': 900, '1h': 3600, '6h': 21_600, '24h': 86_400 } as const
export type LogRange = keyof typeof RANGES

/** Plain-text export of log lines, kubectl style. */
export const logsAsText = (lines: K8sLogLine[]) =>
  lines.map((l) => `${l.at} ${l.level.padEnd(5)} [${l.namespace}/${l.pod}/${l.container}] (${l.source}) ${l.message}${l.stack ? `\n${l.stack}` : ''}`).join('\n')

/** Pod age as kubectl shows it: 45s, 12m, 5h, 3d. */
export function podAge(sec: number) {
  if (sec < 120) return `${Math.max(1, Math.round(sec))}s`
  if (sec < 7200) return `${Math.round(sec / 60)}m`
  if (sec < 172_800) return `${Math.round(sec / 3600)}h`
  return `${Math.round(sec / 86_400)}d`
}
