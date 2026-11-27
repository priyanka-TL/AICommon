import { Pencil } from 'lucide-react'
import type { CatalogItem, EnvSpec, Project } from '@/data/types'
import { allocationOf } from '@/lib/quota'
import { autoShutdownLabel, COMPUTE_TIERS, dataClassLabel, purposeLabel } from '@/lib/labels'
import { cn } from '@/lib/utils'
import { useAppStore } from '@/store/useAppStore'
import { cloudNames, platformLabel } from '@/lib/cloud'
import { Tag } from './StatusBadge'

/** Wizard steps a summary section links back to. */
export type SpecSection = 'purpose' | 'provider' | 'compute' | 'loadtest' | 'llms' | 'asr' | 'caps' | 'data'

interface SpecSummaryProps {
  spec: EnvSpec
  catalog: CatalogItem[]
  projects?: Project[]
  onEdit?: (step: SpecSection) => void
  className?: string
}

function Section({
  title,
  step,
  onEdit,
  children,
}: {
  title: string
  step: SpecSection
  onEdit?: (step: SpecSection) => void
  children: React.ReactNode
}) {
  return (
    <section className="border-b border-border py-4 first:pt-0 last:border-b-0 last:pb-0">
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <h3 className="eyebrow">{title}</h3>
        {onEdit && (
          <button type="button" onClick={() => onEdit(step)} className="link flex items-center gap-1 text-caption">
            <Pencil className="size-3.5" aria-hidden /> Edit
          </button>
        )}
      </div>
      {children}
    </section>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[140px_1fr] gap-3 py-1 text-sm">
      <dt className="text-text-secondary">{label}</dt>
      <dd className="min-w-0 text-text-primary">{children}</dd>
    </div>
  )
}

export function SpecSummary({ spec, catalog, projects = [], onEdit, className }: SpecSummaryProps) {
  const name = (id: string) => catalog.find((c) => c.id === id)?.name ?? id
  const tier = COMPUTE_TIERS.find((t) => t.value === spec.compute)!
  const provider = useAppStore((s) => s.infraProviders.find((p) => p.id === spec.providerId))
  const region = provider?.regions.find((r) => r.id === spec.regionId)
  const caps = spec.capabilities

  return (
    <div className={cn('flex flex-col', className)}>
      <Section title="Purpose" step="purpose" onEdit={onEdit}>
        <dl>
          <Row label={spec.projectIds.length > 1 ? 'Projects' : 'Project'}>
            {spec.projectIds.length ? spec.projectIds.map((id) => projects.find((p) => p.id === id)?.name ?? id).join(', ') : 'No projects yet (you can add them later)'}
          </Row>
          <Row label="Purpose">{purposeLabel(spec.purpose)}</Row>
          <Row label="Duration">{spec.durationWeeks} weeks</Row>
          {spec.description && <Row label="Description">{spec.description}</Row>}
        </dl>
      </Section>

      <Section title="Provider & region" step="provider" onEdit={onEdit}>
        <dl>
          <Row label="Provider">{provider?.name ?? 'Not set'}</Row>
          <Row label="Region">{region ? `${region.name} · ${region.indiaResident ? 'data stays in India' : 'outside India'}` : 'Not set'}</Row>
        </dl>
      </Section>

      <Section title="Compute" step="compute" onEdit={onEdit}>
        <dl>
          <Row label="Instance">
            {spec.instance.name || 'Not set'} <span className="text-text-muted">· {tier.label}</span>
          </Row>
          <Row label={spec.loadTest?.platform === 'kubernetes' ? 'Nodes' : 'Instances'}>
            {spec.instanceCount}
            {spec.loadTest?.platform === 'kubernetes' && spec.loadTest.scaling.nodeAutoscaling ? `, scales to ${Math.max(spec.loadTest.scaling.maxNodes, spec.instanceCount)}` : ''}
          </Row>
          <Row label="Network egress">{spec.egressGbPerMonth} GB a month</Row>
          <Row label="Allocation">
            {(() => {
              const a = allocationOf(spec)
              return `${a.vcpu} vCPU · ${a.ramGb} GB RAM${a.gpus ? ` · ${a.gpus} GPU${a.gpus > 1 ? 's' : ''}` : ''}`
            })()}
          </Row>
          <Row label="Storage">{spec.storageGb} GB</Row>
          <Row label="Auto-shutdown">{autoShutdownLabel(spec.autoShutdownHours)}</Row>
        </dl>
      </Section>

      {spec.loadTest && (
        <Section title="Load test setup" step="loadtest" onEdit={onEdit}>
          <dl>
            <Row label="Testing">
              {spec.loadTest.targetKind === 'bot' ? 'AI bot' : 'Backend API'} · {projects.find((p) => p.id === spec.loadTest!.targetProjectId)?.name ?? 'No project chosen'}
            </Row>
            <Row label="Platform">{platformLabel(spec.providerId, spec.loadTest.platform)}</Row>
            {spec.loadTest.platform === 'kubernetes' && (
              <Row label="Pods">
                {spec.loadTest.scaling.minPods}–{spec.loadTest.scaling.maxPods}, add more above {spec.loadTest.scaling.hpaCpuPct}% CPU · {spec.loadTest.scaling.podVcpu} vCPU and {spec.loadTest.scaling.podRamGb} GB each
              </Row>
            )}
            <Row label="Network">
              {cloudNames(spec.providerId).network} {spec.loadTest.network.vpcCidr} · {spec.loadTest.network.subnet} subnets · {cloudNames(spec.providerId).lb[spec.loadTest.network.loadBalancer]}
              {spec.loadTest.network.publicEndpoint ? ` · public, open to ${spec.loadTest.network.allowedCidrs}` : ' · internal only'}
            </Row>
            <Row label="Expected peak">{spec.loadTest.expectedPeakUsers} users at once</Row>
            <Row label="After testing">
              {spec.loadTest.afterTesting === 'retain' ? 'Keep the environment until its end date' : `Deprovision ${spec.loadTest.deprovisionAfterHours} h after the last test`}
            </Row>
          </dl>
        </Section>
      )}

      <Section title="Language models" step="llms" onEdit={onEdit}>
        {spec.llms.length ? (
          <ul className="flex flex-col gap-1.5">
            {spec.llms.map((l) => (
              <li key={l.id} className="flex items-center justify-between gap-3 text-sm">
                <span className="text-text-primary">{name(l.id)}</span>
                <span className="tabular text-text-secondary">{l.tokenBudget}M tokens / month</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-text-muted">No language models</p>
        )}
      </Section>

      <Section title="Speech recognition" step="asr" onEdit={onEdit}>
        {spec.asr.length ? (
          <dl>
            <Row label="Providers">{spec.asr.map(name).join(', ')}</Row>
            <Row label="Languages">{spec.languages.length ? spec.languages.join(', ') : 'Not set'}</Row>
            <Row label="Audio">{spec.asrHoursPerMonth} hours / month</Row>
          </dl>
        ) : (
          <p className="text-sm text-text-muted">No speech recognition</p>
        )}
      </Section>

      <Section title="Capabilities" step="caps" onEdit={onEdit}>
        {caps.length ? (
          <div className="flex flex-wrap gap-1.5">
            {caps.map((id) => (
              <Tag key={id}>{name(id)}</Tag>
            ))}
          </div>
        ) : (
          <p className="text-sm text-text-muted">No extra capabilities</p>
        )}
      </Section>

      <Section title="Data" step="data" onEdit={onEdit}>
        <dl>
          <Row label="Classification">
            <span
              className={cn(
                'font-semibold',
                (spec.dataClassification === 'children' || spec.dataClassification === 'personal') && 'text-purple-text',
              )}
            >
              {dataClassLabel(spec.dataClassification)}
            </span>
          </Row>
          <Row label="Personal identifiers">{spec.containsPii ? 'Yes' : 'No'}</Row>
        </dl>
      </Section>
    </div>
  )
}
