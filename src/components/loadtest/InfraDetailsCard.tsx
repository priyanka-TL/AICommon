import { Server } from 'lucide-react'
import type { EnvSpec, ServiceComponent } from '@/data/types'
import { useCostContext } from '@/store/selectors'
import { costBreakdown } from '@/lib/cost'
import { archOf, cloudNames, FAMILY_LABELS, familyOf, platformLabel, regionCode } from '@/lib/cloud'
import { effectiveSetup, infraFromSpec, usersSupported } from '@/lib/loadtest'
import { formatInt, formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

/** What a load-testing environment runs on: instance, platform, scaling, storage, network and cost. */
export function InfraDetailsCard({
  spec,
  tenantId,
  title = 'Infrastructure',
  clusterName,
  className,
  bare,
  components,
}: {
  spec: EnvSpec
  tenantId: string | undefined
  title?: string
  clusterName?: string
  className?: string
  /** Without the card frame, to sit inside another card. */
  bare?: boolean
  /** Parts of the service under test, when it has several. */
  components?: ServiceComponent[]
}) {
  const ctx = useCostContext(tenantId)
  const est = costBreakdown(spec, ctx)
  const setup = effectiveSetup(spec)
  const names = cloudNames(spec.providerId)
  const it = est.instance
  const k8s = setup.platform === 'kubernetes'
  const s = setup.scaling
  const region = est.region
  const code = regionCode(spec.providerId, spec.regionId)
  const hourly = (it?.hourlyRate ?? 0) * Math.max(1, spec.instanceCount)
  const infra = infraFromSpec(spec, ctx.providers, est.total, components)
  const onCluster = components?.filter((c) => c.hosting === 'environment') ?? []
  const managed = components?.filter((c) => c.hosting === 'managed') ?? []
  const allowed = setup.network.allowedCidrs.split(',').map((x) => x.trim()).filter(Boolean)

  const rows: [string, React.ReactNode][] = [
    ['Cloud', `${est.provider?.name ?? '—'} · ${region?.name ?? '—'}${code ? ` (${code})` : ''}`],
    ['Platform', `${platformLabel(spec.providerId, setup.platform)}${k8s && clusterName ? ` · cluster ${clusterName}` : ''}`],
    [
      'Instance',
      it ? (
        <>
          {it.name} · {formatNumber(it.vcpu)} vCPU · {formatInt(it.ramGb)} GB RAM
          <span className="block text-caption text-text-muted">
            {FAMILY_LABELS[familyOf(it)]} · {archOf(it) === 'arm' ? 'Arm' : 'x86'}
            {it.networkGbps ? ` · up to ${formatNumber(it.networkGbps, 1)} Gbps` : ''}
          </span>
        </>
      ) : (
        spec.instance.name || '—'
      ),
    ],
    [k8s ? 'Nodes' : 'Instances', `${spec.instanceCount}${k8s && s.nodeAutoscaling ? `, scales to ${Math.max(s.maxNodes, spec.instanceCount)}` : k8s ? ', fixed' : ' behind the load balancer'}`],
    ...(k8s ? ([['Pods', `${s.minPods}–${s.maxPods}, add more above ${s.hpaCpuPct}% CPU · ${formatNumber(s.podVcpu, 1)} vCPU and ${formatNumber(s.podRamGb, 1)} GB each`]] as [string, string][]) : []),
    ...(onCluster.length
      ? ([
          [
            'On the cluster',
            <ul key="on" className="flex flex-col gap-0.5">
              {onCluster.map((c) => (
                <li key={c.key}>
                  {c.name}: {c.replicas ?? 1}
                  {(c.maxReplicas ?? 0) > (c.replicas ?? 0) ? `–${c.maxReplicas}` : ''} pods{c.scaleOn && (c.maxReplicas ?? 0) > (c.replicas ?? 0) ? `, scales on ${c.scaleOn}` : ''}
                </li>
              ))}
            </ul>,
          ],
        ] as [string, React.ReactNode][])
      : []),
    ...(managed.length
      ? ([
          [
            'Managed services',
            <ul key="managed" className="flex flex-col gap-0.5">
              {managed.map((c) => (
                <li key={c.key}>
                  {c.service ?? c.name}
                  {c.instanceClass ? ` · ${c.instanceClass}` : ''}
                  {c.maxConnections ? ` · ${formatInt(c.maxConnections)} connections` : ''}
                </li>
              ))}
            </ul>,
          ],
        ] as [string, React.ReactNode][])
      : []),
    [
      'Storage',
      <>
        {formatInt(spec.storageGb)} GB {names.disk}
        {it?.storage && <span className="block text-caption text-text-muted">Instance storage: {it.storage}{it.ebsGbps ? ` · up to ${formatNumber(it.ebsGbps, 2)} Gbps to disks` : ''}</span>}
      </>,
    ],
    [
      'Network',
      <>
        {names.network} {setup.network.vpcCidr} · {setup.network.subnet} subnets
        <span className="block text-caption text-text-muted">
          {names.lb[setup.network.loadBalancer]} · {setup.network.publicEndpoint ? `public, open to ${allowed.join(', ') || 'nobody'}` : 'internal only'} · {formatInt(spec.egressGbPerMonth)} GB out a month
        </span>
      </>,
    ],
    ['Estimated cost', `₹${formatNumber(hourly, 1)} an hour running (₹${formatNumber(it?.hourlyRate ?? 0, 1)} per ${k8s ? 'node' : 'instance'}${region?.priceFactor && region.priceFactor !== 1 ? `, ${region.name} rate` : ''}) · ${formatInt(est.total)} credits a month`],
    ['Sized for', `about ${formatInt(usersSupported(infra, setup.targetKind))} users at once (${setup.targetKind === 'bot' ? 'bot conversations' : 'API requests'})`],
  ]

  return (
    <section className={cn(!bare && 'card p-5', className)} aria-label={title}>
      <h3 className="mb-3 flex items-center gap-2 font-heading text-h3 text-text-primary">
        <Server className="size-4 text-indigo-text" aria-hidden /> {title}
      </h3>
      <dl className="grid grid-cols-1 gap-x-4 gap-y-2.5 text-sm sm:grid-cols-[120px_minmax(0,1fr)]">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-text-secondary">{k}</dt>
            <dd className="mb-1 min-w-0 text-text-primary sm:mb-0">{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
