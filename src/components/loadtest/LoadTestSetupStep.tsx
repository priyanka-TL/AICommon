import { Bot, Boxes, Check, Container, Globe2, Info, Server } from 'lucide-react'
import type { EnvSpec, InfraProvider, LoadTestSetup, Project } from '@/data/types'
import { cloudNames, DEFAULT_LOAD_SETUP, DEPROVISION_HOURS, POD_SIZES } from '@/lib/cloud'
import { infraFromSpec, podsFit, usersSupported } from '@/lib/loadtest'
import { formatInt } from '@/lib/format'
import { cn } from '@/lib/utils'
import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Checkbox, RadioCardItem, RadioGroup, Switch } from '@/components/ui/controls'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

export type SetupErrors = Partial<Record<'target' | 'pods' | 'nodes' | 'cidr' | 'allowed' | 'peak', string>>

function Card({ value, icon: Icon, title, description }: { value: string; icon: typeof Server; title: string; description: string }) {
  return (
    <RadioCardItem
      value={value}
      className="card relative flex items-start gap-3 p-4 text-left transition-[box-shadow,border-color] hover:border-border-strong data-[state=checked]:border-2 data-[state=checked]:border-indigo data-[state=checked]:p-[15px] dark:data-[state=checked]:border-indigo-text [&[data-state=checked]_.check]:flex"
    >
      <span className="check absolute right-3 top-3 hidden size-5 items-center justify-center rounded-full bg-indigo text-white">
        <Check className="size-3.5" strokeWidth={3} aria-hidden />
      </span>
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-indigo-50 text-indigo-text">
        <Icon className="size-4" aria-hidden />
      </span>
      <span className="pr-6">
        <span className="block font-semibold text-text-primary">{title}</span>
        <span className="block text-caption text-text-secondary">{description}</span>
      </span>
    </RadioCardItem>
  )
}

const num = (v: string, min: number, max: number) => Math.min(max, Math.max(min, Math.round(Number(v) || 0)))

/** Wizard step for load-testing environments: what to test, the platform, scaling, network and what happens afterwards. */
export function LoadTestSetupStep({
  spec,
  set,
  projects,
  providers,
  errors,
}: {
  spec: EnvSpec
  set: (patch: Partial<EnvSpec>) => void
  projects: Project[]
  providers: InfraProvider[]
  errors: SetupErrors
}) {
  const lt = spec.loadTest ?? DEFAULT_LOAD_SETUP
  const names = cloudNames(spec.providerId)
  const update = (patch: Partial<LoadTestSetup>) => set({ loadTest: { ...lt, ...patch } })
  const scale = (patch: Partial<LoadTestSetup['scaling']>) => update({ scaling: { ...lt.scaling, ...patch } })
  const net = (patch: Partial<LoadTestSetup['network']>) => update({ network: { ...lt.network, ...patch } })
  const testable = projects.filter((p) => p.defaultRuntime !== 'static')
  const k8s = lt.platform === 'kubernetes'
  const infra = infraFromSpec({ ...spec, loadTest: lt }, providers, 0)
  const supported = usersSupported(infra, lt.targetKind)
  const fit = podsFit(infra, k8s && lt.scaling.nodeAutoscaling ? Math.max(lt.scaling.maxNodes, spec.instanceCount) : spec.instanceCount)
  const short = supported < lt.expectedPeakUsers

  const chooseProject = (pid: string) => {
    const p = projects.find((x) => x.id === pid)
    set({
      loadTest: { ...lt, targetProjectId: pid, targetKind: p?.type === 'agent' ? 'bot' : lt.targetKind },
      projectIds: spec.projectIds.includes(pid) ? spec.projectIds : [...spec.projectIds, pid],
    })
  }

  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-4">
        <h3 className="eyebrow">What are you testing</h3>
        <RadioGroup value={lt.targetKind} onValueChange={(v) => update({ targetKind: v as LoadTestSetup['targetKind'] })} className="sm:grid-cols-2" aria-label="What to test">
          <Card value="api" icon={Server} title="Backend API" description="REST endpoints: requests per second, latency and errors." />
          <Card value="bot" icon={Bot} title="AI bot" description="Many people chatting with the bot at once, turn by turn." />
        </RadioGroup>
        <Field label="Project to deploy and test" htmlFor="lt-target" required error={errors.target} helper="It is added to the environment and deployed once the environment is ready.">
          <Select value={lt.targetProjectId || undefined} onValueChange={chooseProject}>
            <SelectTrigger id="lt-target" className="sm:max-w-md" aria-invalid={!!errors.target}>
              <SelectValue placeholder="Choose a project" />
            </SelectTrigger>
            <SelectContent>
              {testable.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </section>

      <section className="flex flex-col gap-4">
        <h3 className="eyebrow">Platform</h3>
        <RadioGroup value={lt.platform} onValueChange={(v) => update({ platform: v as LoadTestSetup['platform'] })} className="sm:grid-cols-2" aria-label="Deployment platform">
          <Card value="kubernetes" icon={Boxes} title={`Kubernetes (${names.kubernetes})`} description="Pods scale out with load. Use it to test autoscaling." />
          <Card value="docker" icon={Container} title={`Docker on ${names.vm}`} description="A fixed set of instances behind the load balancer. Simple and predictable." />
        </RadioGroup>
      </section>

      {k8s && (
        <section className="flex flex-col gap-4">
          <h3 className="eyebrow">Scaling</h3>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Minimum pods" htmlFor="lt-minpods" error={errors.pods}>
              <Input id="lt-minpods" type="number" min={1} max={50} value={lt.scaling.minPods} onChange={(e) => scale({ minPods: num(e.target.value, 1, 50) })} aria-invalid={!!errors.pods} />
            </Field>
            <Field label="Maximum pods" htmlFor="lt-maxpods" helper={`Your nodes fit up to ${fit} pods of this size.`}>
              <Input id="lt-maxpods" type="number" min={1} max={100} value={lt.scaling.maxPods} onChange={(e) => scale({ maxPods: num(e.target.value, 1, 100) })} />
            </Field>
            <Field label="Add pods above this CPU" htmlFor="lt-hpa" helper="The autoscaler’s CPU target.">
              <Select value={String(lt.scaling.hpaCpuPct)} onValueChange={(v) => scale({ hpaCpuPct: Number(v) })}>
                <SelectTrigger id="lt-hpa">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[50, 55, 60, 70, 80].map((p) => (
                    <SelectItem key={p} value={String(p)}>
                      {p}%
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Pod size" htmlFor="lt-podsize">
              <Select value={`${lt.scaling.podVcpu}`} onValueChange={(v) => { const p = POD_SIZES.find((x) => String(x.vcpu) === v)!; scale({ podVcpu: p.vcpu, podRamGb: p.ramGb }) }}>
                <SelectTrigger id="lt-podsize">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {POD_SIZES.map((p) => (
                    <SelectItem key={p.vcpu} value={String(p.vcpu)}>
                      {p.vcpu} vCPU · {p.ramGb} GB RAM
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Node autoscaling" htmlFor="lt-nodes" error={errors.nodes} helper={lt.scaling.nodeAutoscaling ? 'New nodes join when pods have nowhere to run.' : `The cluster stays at ${spec.instanceCount} nodes.`}>
              <div className="flex items-center gap-3">
                <Switch id="lt-node-auto" checked={lt.scaling.nodeAutoscaling} onCheckedChange={(on) => scale({ nodeAutoscaling: on, maxNodes: Math.max(lt.scaling.maxNodes, spec.instanceCount) })} aria-label="Node autoscaling" />
                {lt.scaling.nodeAutoscaling && (
                  <>
                    <label htmlFor="lt-nodes" className="text-sm text-text-secondary">
                      up to
                    </label>
                    <Input id="lt-nodes" type="number" min={1} max={20} value={lt.scaling.maxNodes} onChange={(e) => scale({ maxNodes: num(e.target.value, 1, 20) })} className="w-20" aria-invalid={!!errors.nodes} />
                    <span className="text-sm text-text-secondary">nodes</span>
                  </>
                )}
              </div>
            </Field>
          </div>
        </section>
      )}

      <section className="flex flex-col gap-4">
        <h3 className="eyebrow">Network</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={`${names.network} range`} htmlFor="lt-cidr" required error={errors.cidr} helper="Private addresses for the environment, in CIDR form.">
            <Input id="lt-cidr" value={lt.network.vpcCidr} onChange={(e) => net({ vpcCidr: e.target.value })} className="font-mono" aria-invalid={!!errors.cidr} />
          </Field>
          <Field label="Subnets" htmlFor="lt-subnet" helper="Private keeps instances off the internet; only the load balancer is reachable.">
            <Select value={lt.network.subnet} onValueChange={(v) => net({ subnet: v as 'public' | 'private' })}>
              <SelectTrigger id="lt-subnet">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="private">Private subnets</SelectItem>
                <SelectItem value="public">Public subnets</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field label="Load balancer" htmlFor="lt-lb">
            <Select value={lt.network.loadBalancer} onValueChange={(v) => net({ loadBalancer: v as 'application' | 'network' })}>
              <SelectTrigger id="lt-lb">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="application">{names.lb.application}</SelectItem>
                <SelectItem value="network">{names.lb.network}</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field label="Who can reach it" htmlFor="lt-allowed" error={errors.allowed} helper={lt.network.publicEndpoint ? 'Address ranges allowed to call the endpoint, separated by commas.' : 'Only from inside the network.'}>
            <div className="flex items-center gap-3">
              <label className="flex shrink-0 items-center gap-2 text-sm text-text-primary">
                <Checkbox checked={lt.network.publicEndpoint} onCheckedChange={(c) => net({ publicEndpoint: c === true })} aria-label="Public endpoint" />
                Public
              </label>
              <Input id="lt-allowed" value={lt.network.allowedCidrs} onChange={(e) => net({ allowedCidrs: e.target.value })} disabled={!lt.network.publicEndpoint} className="font-mono" aria-invalid={!!errors.allowed} />
            </div>
          </Field>
        </div>
      </section>

      <section className="flex flex-col gap-4">
        <h3 className="eyebrow">Expected load</h3>
        <Field label="People at the busiest time" htmlFor="lt-peak" required error={errors.peak} helper="Used to check the size you chose. You set the exact load each time you run a test.">
          <Input id="lt-peak" type="number" min={1} max={100000} value={lt.expectedPeakUsers} onChange={(e) => update({ expectedPeakUsers: num(e.target.value, 0, 100000) })} className="sm:max-w-[200px]" aria-invalid={!!errors.peak} />
        </Field>
        <p className={cn('flex items-start gap-2 rounded-control px-3 py-2.5 text-sm', short ? 'bg-status-pending-bg text-status-pending-fg' : 'bg-indigo-50 text-indigo-text')} role="status">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            {spec.instance.name} × {spec.instanceCount}
            {k8s && lt.scaling.nodeAutoscaling ? ` (up to ${Math.max(lt.scaling.maxNodes, spec.instanceCount)} nodes)` : ''} handles about {formatInt(supported)} {lt.targetKind === 'bot' ? 'people chatting' : 'users'} at once.
            {short ? ' That is below what you expect: choose a bigger instance or more nodes on the Compute step, or run a test to find the real limit.' : ' That covers what you expect.'}
          </span>
        </p>
      </section>

      <section className="flex flex-col gap-4">
        <h3 className="eyebrow">After testing</h3>
        <RadioGroup value={lt.afterTesting} onValueChange={(v) => update({ afterTesting: v as LoadTestSetup['afterTesting'] })} className="sm:grid-cols-2" aria-label="After testing">
          <Card value="deprovision" icon={Globe2} title="Deprovision automatically" description="Stops the costs a few hours after the last test. You can keep it from the environment page." />
          <Card value="retain" icon={Server} title="Keep the environment" description="It stays until its end date, so you can test again later." />
        </RadioGroup>
        {lt.afterTesting === 'deprovision' && (
          <Field label="Deprovision this long after the last test" htmlFor="lt-hours">
            <Select value={String(lt.deprovisionAfterHours)} onValueChange={(v) => update({ deprovisionAfterHours: Number(v) })}>
              <SelectTrigger id="lt-hours" className="sm:max-w-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DEPROVISION_HOURS.map((h) => (
                  <SelectItem key={h} value={String(h)}>
                    {h} hour{h > 1 ? 's' : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}
      </section>
    </div>
  )
}
