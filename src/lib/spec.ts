import type { CatalogItem, EnvSpec, InfraProvider, Project, SpecChange } from '@/data/types'
import { autoShutdownLabel, computeLabel, dataClassLabel, purposeLabel } from './labels'
import { allocationOf, RESOURCES } from './quota'

export function diffSpecs(from: EnvSpec, to: EnvSpec, catalog: CatalogItem[], projects: Project[] = [], providers: InfraProvider[] = []): SpecChange[] {
  const providerName = (id: string) => providers.find((p) => p.id === id)?.name ?? id
  const regionName = (pid: string, rid: string) => providers.find((p) => p.id === pid)?.regions.find((r) => r.id === rid)?.name ?? rid
  const name = (id: string) => catalog.find((c) => c.id === id)?.name ?? id
  const projectName = (id: string) => projects.find((p) => p.id === id)?.name ?? id
  const changes: SpecChange[] = []
  const push = (field: string, a: string, b: string) => {
    if (a !== b) changes.push({ field, from: a, to: b })
  }

  push('Name', from.name, to.name)
  push('Projects', from.projectIds.map(projectName).join(', ') || 'None', to.projectIds.map(projectName).join(', ') || 'None')
  push('Purpose', purposeLabel(from.purpose), purposeLabel(to.purpose))
  push('Duration', `${from.durationWeeks} weeks`, `${to.durationWeeks} weeks`)
  push('Provider', providerName(from.providerId), providerName(to.providerId))
  push('Region', regionName(from.providerId, from.regionId), regionName(to.providerId, to.regionId))
  push('Instance type', `${from.instance.name} (${computeLabel(from.compute)})`, `${to.instance.name} (${computeLabel(to.compute)})`)
  push('Instances', String(from.instanceCount), String(to.instanceCount))
  push('Network egress', `${from.egressGbPerMonth} GB a month`, `${to.egressGbPerMonth} GB a month`)
  push('Storage', `${from.storageGb} GB`, `${to.storageGb} GB`)
  push('Auto-shutdown', autoShutdownLabel(from.autoShutdownHours), autoShutdownLabel(to.autoShutdownHours))

  const llmIds = new Set([...from.llms.map((l) => l.id), ...to.llms.map((l) => l.id)])
  for (const id of llmIds) {
    const a = from.llms.find((l) => l.id === id)
    const b = to.llms.find((l) => l.id === id)
    push(`${name(id)} budget`, a ? `${a.tokenBudget}M tokens` : 'Not included', b ? `${b.tokenBudget}M tokens` : 'Removed')
  }

  const list = (ids: string[]) => (ids.length ? ids.map(name).join(', ') : 'None')
  push('Speech recognition', list(from.asr), list(to.asr))
  push('Audio hours / month', `${from.asrHoursPerMonth} h`, `${to.asrHoursPerMonth} h`)
  push('Languages', from.languages.join(', ') || 'None', to.languages.join(', ') || 'None')
  push('Capabilities', list(from.capabilities), list(to.capabilities))
  push('Data classification', dataClassLabel(from.dataClassification), dataClassLabel(to.dataClassification))
  push('Personal identifiers', from.containsPii ? 'Yes' : 'No', to.containsPii ? 'Yes' : 'No')

  const a = from.loadTest
  const b = to.loadTest
  if (a || b) {
    const pods = (l = a) => (l ? `${l.scaling.minPods}–${l.scaling.maxPods}` : 'None')
    push('Platform', a?.platform === 'kubernetes' ? 'Kubernetes' : a ? 'Docker' : 'None', b?.platform === 'kubernetes' ? 'Kubernetes' : b ? 'Docker' : 'None')
    push('Project under test', a ? projectName(a.targetProjectId) : 'None', b ? projectName(b.targetProjectId) : 'None')
    push('Pods', pods(a), pods(b))
    push('Autoscaling CPU target', a ? `${a.scaling.hpaCpuPct}%` : 'None', b ? `${b.scaling.hpaCpuPct}%` : 'None')
    push('Pod size', a ? `${a.scaling.podVcpu} vCPU · ${a.scaling.podRamGb} GB` : 'None', b ? `${b.scaling.podVcpu} vCPU · ${b.scaling.podRamGb} GB` : 'None')
    push('Node autoscaling', a?.scaling.nodeAutoscaling ? `Up to ${a.scaling.maxNodes} nodes` : 'Off', b?.scaling.nodeAutoscaling ? `Up to ${b.scaling.maxNodes} nodes` : 'Off')
    push('Network', a ? `${a.network.vpcCidr} · ${a.network.subnet} · ${a.network.loadBalancer} load balancer` : 'None', b ? `${b.network.vpcCidr} · ${b.network.subnet} · ${b.network.loadBalancer} load balancer` : 'None')
    push('After testing', a ? (a.afterTesting === 'retain' ? 'Keep' : `Deprovision after ${a.deprovisionAfterHours} h`) : 'None', b ? (b.afterTesting === 'retain' ? 'Keep' : `Deprovision after ${b.deprovisionAfterHours} h`) : 'None')
  }
  return changes
}

const TIER_RANK = { cpu: 0, t4: 1, l4: 2, a10: 3, a100: 4 } as const

/** True when an edit needs more infrastructure than the environment already has. */
export function addsInfrastructure(from: EnvSpec, to: EnvSpec) {
  if (TIER_RANK[to.compute] > TIER_RANK[from.compute]) return true
  const a = allocationOf(from)
  const b = allocationOf(to)
  if (RESOURCES.some((r) => b[r.key] > a[r.key])) return true
  // Load-testing clusters: a higher node ceiling can add machines later.
  const ceiling = (s: EnvSpec) => (s.loadTest?.platform === 'kubernetes' && s.loadTest.scaling.nodeAutoscaling ? Math.max(s.loadTest.scaling.maxNodes, s.instanceCount) : s.instanceCount)
  return ceiling(to) > ceiling(from)
}
