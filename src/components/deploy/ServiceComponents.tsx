import { Database, Monitor, Server, Workflow, Zap, type LucideIcon } from 'lucide-react'
import type { ComponentKind, Deployment, Environment, ServiceComponent } from '@/data/types'
import { StatusBadge, type BadgeStatus } from '@/components/shared/StatusBadge'
import { platformLabel } from '@/lib/cloud'
import { COMPONENT_KIND_LABELS } from '@/lib/loadtest'
import { formatInt, formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

const ICON: Record<ComponentKind, LucideIcon> = {
  frontend: Monitor,
  backend: Server,
  worker: Workflow,
  database: Database,
  cache: Zap,
}

/** Parts on the cluster follow the deployment; managed services follow the environment. */
export function componentStatus(c: ServiceComponent, dep: Pick<Deployment, 'status'>, env: Pick<Environment, 'status'>): { status: BadgeStatus; label?: string } {
  if (c.hosting === 'managed') {
    if (env.status === 'active') return { status: 'active', label: 'Available' }
    if (env.status === 'stopped') return { status: 'stopped' }
    return { status: env.status }
  }
  return { status: dep.status === 'stopped' ? 'stopped' : dep.status }
}

const pods = (c: ServiceComponent) => {
  const min = c.replicas ?? 1
  const max = c.maxReplicas ?? min
  return max > min ? `${min}–${max} pods` : `${min} pod${min === 1 ? '' : 's'}`
}

/** One line on what a part runs on. */
export function componentDetail(c: ServiceComponent, providerId: string, platform: 'kubernetes' | 'docker' = 'kubernetes') {
  if (c.hosting === 'managed')
    return [c.service && `${c.service}${c.engineVersion ? ` ${c.engineVersion}` : ''}`, c.instanceClass, c.storageGb && `${formatInt(c.storageGb)} GB`, c.maxConnections && `${formatInt(c.maxConnections)} connections`, c.multiAz === false ? 'single-AZ' : c.multiAz ? 'Multi-AZ' : '']
      .filter(Boolean)
      .join(' · ')
  return [
    platformLabel(providerId, platform),
    pods(c) + (c.scaleOn && (c.maxReplicas ?? 0) > (c.replicas ?? 0) ? `, scales on ${c.scaleOn}` : ''),
    c.limits && `${formatNumber(c.limits.vcpu, 1)} vCPU / ${formatNumber(c.limits.ramGb, 1)} GB each`,
    c.concurrency && `${c.concurrency} processes per pod`,
    c.ingressPath && `route ${c.ingressPath}`,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** Short summary such as "5 parts: frontend, backend API, background workers, database, cache and queue". */
export const componentsSummary = (components: ServiceComponent[]) =>
  `${components.length} parts: ${components.map((c) => COMPONENT_KIND_LABELS[c.kind].toLowerCase()).join(', ')}`

/** The parts of a multi-tier service: web, API and workers on the cluster, plus managed services alongside. */
export function ServiceComponents({ dep, env, className }: { dep: Deployment; env: Environment; className?: string }) {
  const components = dep.config.components ?? []
  if (!components.length) return null
  const platform = env.spec.loadTest?.platform ?? 'kubernetes'
  return (
    <ul className={cn('flex flex-col divide-y divide-border rounded-[10px] border border-border', className)}>
      {components.map((c) => {
        const Icon = ICON[c.kind]
        const st = componentStatus(c, dep, env)
        return (
          <li key={c.key} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-start sm:gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-indigo-50 text-indigo-text" aria-hidden>
              <Icon className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-text-primary">
                {c.name} <span className="font-normal text-text-muted">· {COMPONENT_KIND_LABELS[c.kind]}</span>
              </p>
              <p className="text-caption text-text-secondary">{componentDetail(c, env.spec.providerId, platform)}</p>
              {c.hosting === 'managed' ? (
                <p className="text-caption text-text-muted">Managed by the cloud provider, in the environment’s private network</p>
              ) : (
                c.command && <p className="mt-1 break-all font-mono text-xs text-text-secondary">{c.command}</p>
              )}
            </div>
            <StatusBadge status={st.status} label={st.label} className="self-start" />
          </li>
        )
      })}
    </ul>
  )
}
