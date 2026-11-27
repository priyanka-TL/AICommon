import type { EnvSpec, InfraProvider, InstanceType, Region } from '@/data/types'
import { archOf, cloudNames, FAMILY_LABELS, FAMILY_ORDER, familyOf, regionCode } from '@/lib/cloud'
import { costBreakdown } from '@/lib/cost'
import { formatInt, formatNumber } from '@/lib/format'
import { useCostContext } from '@/store/selectors'
import { Field } from '@/components/ui/field'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select'

const rupees = (n: number) => `₹${formatNumber(n, n % 1 ? 1 : 0)}`

/** One line of specs for an instance type: vCPU, RAM, storage, network and hourly price. */
export function instanceSpecLine(i: InstanceType) {
  return [
    `${formatNumber(i.vcpu)} vCPU`,
    `${formatInt(i.ramGb)} GB RAM`,
    i.gpuType !== 'none' ? `${i.gpuCount}× NVIDIA ${i.gpuType}` : null,
    i.storage ?? 'Network storage',
    i.networkGbps ? `up to ${formatNumber(i.networkGbps, 1)} Gbps` : null,
    `${rupees(i.hourlyRate)}/hr`,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** Instance types as a dropdown grouped by family, with specs and the regional hourly price on each option. */
export function InstanceTypeSelect({
  id = 'instance-type',
  value,
  instances,
  onChange,
  helper,
}: {
  id?: string
  value: string
  instances: InstanceType[]
  onChange: (instanceId: string) => void
  helper?: string
}) {
  const groups = FAMILY_ORDER.map((f) => ({ family: f, items: instances.filter((i) => familyOf(i) === f).sort((a, b) => a.hourlyRate - b.hourlyRate) })).filter((g) => g.items.length)
  return (
    <Field label="Instance type" htmlFor={id} helper={helper}>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} aria-label="Instance type">
          <SelectValue placeholder="Choose an instance type" />
        </SelectTrigger>
        <SelectContent className="max-h-[420px] overflow-y-auto">
          {groups.map((g) => (
            <SelectGroup key={g.family}>
              <SelectLabel>{FAMILY_LABELS[g.family]}</SelectLabel>
              {g.items.map((i) => (
                <SelectItem key={i.id} value={i.id} detail={instanceSpecLine(i)}>
                  {i.name}
                  {archOf(i) === 'arm' ? ' (Arm)' : ''}
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
    </Field>
  )
}

/** What the chosen instance type and count add up to, updated as the choice changes. */
export function SelectedConfiguration({
  spec,
  tenantId,
  provider,
  region,
  instance,
  unit,
}: {
  spec: EnvSpec
  tenantId: string | undefined
  provider: InfraProvider | undefined
  region: Region | undefined
  instance: InstanceType | undefined
  unit: 'node' | 'instance'
}) {
  const ctx = useCostContext(tenantId)
  if (!instance) return null
  const est = costBreakdown(spec, ctx)
  const n = Math.max(1, spec.instanceCount)
  const code = provider && region ? regionCode(provider.id, region.id) : ''
  const disk = provider ? cloudNames(provider.id).disk : 'disk'
  const rows: [string, string][] = [
    ['Region', `${provider?.name ?? '—'} · ${region?.name ?? '—'}${code ? ` (${code})` : ''}`],
    ['Instance', `${instance.name} · ${FAMILY_LABELS[familyOf(instance)]} · ${archOf(instance) === 'arm' ? 'Arm' : 'x86'}`],
    [unit === 'node' ? 'Nodes' : 'Instances', `${n} × ${instance.name}`],
    ['vCPU', `${formatNumber(instance.vcpu)} each · ${formatNumber(instance.vcpu * n)} in total`],
    ['Memory', `${formatInt(instance.ramGb)} GB each · ${formatInt(instance.ramGb * n)} GB in total`],
    ['Storage', `${instance.storage ?? 'Network storage'}${instance.ebsGbps ? ` (up to ${formatNumber(instance.ebsGbps, 2)} Gbps to storage)` : ''} · ${formatInt(spec.storageGb)} GB ${disk}`],
    ['Network', instance.networkGbps ? `Up to ${formatNumber(instance.networkGbps, 1)} Gbps per ${unit}` : 'Not published'],
    ['Hourly cost', `${rupees(instance.hourlyRate)} per ${unit} · ${rupees(instance.hourlyRate * n)} an hour for ${n} ${unit}${n > 1 ? 's' : ''}`],
    ['Monthly estimate', `${formatInt(est.total)} credits (about ${formatInt(est.hours)} active hours, with storage, network, fees and GST)`],
  ]
  return (
    <section className="rounded-card border border-border bg-bg-subtle p-4" aria-label="Selected configuration">
      <p className="mb-3 text-eyebrow uppercase text-text-secondary">Selected configuration</p>
      <dl className="grid grid-cols-1 gap-x-4 gap-y-2 text-sm sm:grid-cols-[140px_minmax(0,1fr)]">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-text-secondary">{k}</dt>
            <dd className="tabular mb-1 min-w-0 text-text-primary sm:mb-0">{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
