import type { Environment, InfraProvider, LoadTestRun, Project } from '@/data/types'
import { formatDateTime, formatInt } from '@/lib/format'
import { HEALTH_LABELS, infraLabel, PHASE_LABELS, runTitle, simulatedLength, totalSec } from '@/lib/loadtest'
import { platformLabel } from '@/lib/cloud'
import { downloadText } from '@/lib/metrics'

/** Every point of a run, as CSV. */
export function downloadRunCsv(run: LoadTestRun) {
  const head = 'seconds,phase,users,requests_per_second,requests,failed,avg_ms,min_ms,max_ms,p50_ms,p90_ms,p95_ms,p99_ms,error_pct,cpu_pct,memory_pct,network_mbps,disk_pct,pods,nodes,restarts,healthy_nodes'
  const rows = run.points.map((p) => [p.t, p.phase, p.users, p.rps, p.requests, p.failed, p.avg, p.min, p.max, p.p50, p.p90, p.p95, p.p99, p.errorPct, p.cpu, p.mem, p.netMbps, p.disk, p.pods, p.nodes, p.restarts, p.healthyNodes].join(','))
  downloadText(`load-test-${run.id}.csv`, [head, ...rows].join('\n'))
}

/** A plain-text report a team can attach or forward. */
export function downloadRunReport(run: LoadTestRun, env: Environment | undefined, project: Project | undefined, providers: InfraProvider[]) {
  const c = run.config
  const s = run.summary
  const a = run.assessment
  const provider = providers.find((p) => p.id === run.infra.providerId)
  const lines = [
    'AI Sandbox – load test report',
    `Test: ${runTitle(run)}`,
    `Environment: ${env?.spec.name ?? run.envId}`,
    `Tested: ${project?.name ?? 'the environment’s model API'} (${c.targetKind === 'bot' ? 'AI bot' : 'backend API'}) at ${c.baseUrl}`,
    `When: ${formatDateTime(run.startedAt)}`,
    '',
    'Configuration',
    `  Users: start ${c.startUsers}, steady ${c.concurrentUsers}, peak ${c.peakUsers}; think time ${c.thinkTimeMs} ms${c.rpsLimit ? `; limit ${c.rpsLimit} requests/s` : ''}`,
    `  Phases: ramp-up ${simulatedLength(c.rampUpSec)}, steady ${simulatedLength(c.steadySec)}, peak ${simulatedLength(c.peakSec)}, ramp-down ${simulatedLength(c.rampDownSec)} (${simulatedLength(totalSec(c))} in all)`,
    `  Endpoints: ${c.endpoints.map((e) => `${e.method} ${e.path} (${e.weight})`).join(', ')}${c.targetKind === 'bot' ? `; ${c.bots.count} bot(s), ${c.bots.turns} turns` : ''}`,
    `  Pass criteria: p95 under ${c.targetP95Ms} ms, errors under ${c.maxErrorPct}%${c.targetRps ? `, at least ${c.targetRps} requests/s` : ''}`,
    '',
    'Infrastructure',
    `  ${provider?.name ?? run.infra.providerId} · ${platformLabel(run.infra.providerId, run.infra.platform)} · ${infraLabel(run.infra)}`,
    `  ${run.infra.vcpu} vCPU and ${run.infra.ramGb} GB RAM each · ${run.infra.storageGb} GB storage · about ${formatInt(run.infra.monthlyCost)} credits a month`,
  ]
  if (s) {
    lines.push(
      '',
      'Results',
      `  Requests: ${formatInt(s.totalRequests)} (${formatInt(s.successful)} succeeded, ${formatInt(s.failed)} failed), error rate ${s.errorPct}%`,
      `  Users reached: ${formatInt(s.peakUsers)}; most within targets: ${formatInt(s.maxUsersWithinTarget)}`,
      `  Requests/s: peak ${formatInt(s.peakRps)}, steady ${formatInt(s.steadyRps)}`,
      `  Response time: avg ${s.avgMs} ms, min ${s.minMs} ms, max ${s.maxMs} ms; p50 ${s.p50}, p90 ${s.p90}, p95 ${s.p95}, p99 ${s.p99} ms`,
      `  p95 in steady state ${s.steadyP95} ms, at peak ${s.peakP95} ms`,
      `  CPU: peak ${s.maxCpu}%, average ${s.avgCpu}%; memory: peak ${s.maxMem}%${s.memGrowth ? `, grew ${s.memGrowth} points` : ''}`,
      `  Scaling: up to ${s.maxPods} ${run.infra.platform === 'kubernetes' ? 'pods' : 'containers'} on ${s.maxNodes} ${run.infra.platform === 'kubernetes' ? 'nodes' : 'instances'}; ${s.restarts} restarts`,
    )
    const phases = [...new Set(run.points.map((p) => p.phase))]
    for (const ph of phases) {
      const pts = run.points.filter((p) => p.phase === ph)
      lines.push(`  ${PHASE_LABELS[ph]}: ${Math.max(...pts.map((p) => p.users))} users, p95 up to ${Math.max(...pts.map((p) => p.p95))} ms, CPU up to ${Math.round(Math.max(...pts.map((p) => p.cpu)))}%`)
    }
  }
  if (run.events.length) lines.push('', 'Autoscaling and health', ...run.events.map((e) => `  ${Math.round(e.t)} s: ${e.text}`))
  if (a) {
    lines.push('', `Health assessment: ${HEALTH_LABELS[a.health]}`, `  ${a.headline}`, ...a.bottlenecks.map((b) => `  - ${b.text}`))
    if (a.recommendations.length) lines.push('', 'Recommended upgrades', ...a.recommendations.map((r) => `  - ${r.title}: ${r.detail} Expected p95 about ${r.expectedP95Ms} ms; ${r.extraMonthlyCost >= 0 ? '+' : '−'}₹${formatInt(Math.abs(r.extraMonthlyCost))} a month.`))
  }
  lines.push('', 'Prototype — all data is simulated.')
  downloadText(`load-test-report-${run.id}.txt`, lines.join('\n'), 'text/plain')
}
