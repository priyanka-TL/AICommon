import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { AlertTriangle, ArrowUpRight, CheckCircle2, Download, FileBarChart, XCircle } from 'lucide-react'
import type { Environment, LoadTestRun } from '@/data/types'
import { useAppStore, useCurrentUser } from '@/store/useAppStore'
import { formatInt, formatNumber } from '@/lib/format'
import { improvementText, maxUnits } from '@/lib/loadtest'
import { loadTestPath, requestPath } from '@/lib/paths'
import { cn } from '@/lib/utils'
import { LoadHealthBadge, StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogClose, DialogContent, DialogFooter, DialogHeader } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { Textarea } from '@/components/ui/input'
import { RadioCardItem, RadioGroup } from '@/components/ui/controls'

const BAR = { healthy: 'border-l-teal', warning: 'border-l-tangerine', insufficient: 'border-l-red' } as const

const signed = (n: number) => (n > 0 ? `+₹${formatInt(n)}` : n < 0 ? `−₹${formatInt(-n)}` : '₹0')

/** Health, bottlenecks and recommended upgrades for a finished run. */
export function HealthAssessment({ run, env, onDownload, primary = false, showReportLink = true }: { run: LoadTestRun; env: Environment | undefined; onDownload?: () => void; primary?: boolean; showReportLink?: boolean }) {
  const user = useCurrentUser()
  const request = useAppStore((s) => (run.upgradeRequestId ? s.requests.find((r) => r.id === run.upgradeRequestId) : undefined))
  const [choice, setChoice] = useState('0')
  const [open, setOpen] = useState(false)
  const a = run.assessment
  const s = run.summary
  if (!a || !s || !user) return null
  const recs = a.recommendations
  const canAsk = user.role !== 'super_admin' && !!env && ['active', 'stopped'].includes(env.status) && !request && recs.length > 0

  return (
    <section className={cn('card border-l-4 p-6', BAR[a.health])} aria-label="Infrastructure health assessment">
      <div className="flex flex-col gap-5">
        <div>
          <p className="eyebrow">Infrastructure health</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <LoadHealthBadge health={a.health} />
            {run.status === 'stopped' && <StatusBadge status="stopped" label="Based on a partial run" />}
          </div>
          <h3 className="mt-2 font-heading text-h2 text-text-primary">{a.headline}</h3>
        </div>

        {a.bottlenecks.length > 0 ? (
          <div>
            <p className="eyebrow mb-2">{a.health === 'insufficient' ? 'Bottlenecks' : 'What to watch'}</p>
            <ul className="flex flex-col gap-2">
              {a.bottlenecks.map((b, i) => (
                <li key={i} className="flex items-start gap-2 text-sm text-text-primary">
                  {b.severity === 'critical' ? <XCircle className="mt-0.5 size-4 shrink-0 text-red-text" aria-hidden /> : <AlertTriangle className="mt-0.5 size-4 shrink-0 text-status-pending-fg" aria-hidden />}
                  <span>
                    <span className="sr-only">{b.severity === 'critical' ? 'Critical: ' : 'Warning: '}</span>
                    {b.text}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="flex items-center gap-2 text-sm text-text-primary">
            <CheckCircle2 className="size-4 text-teal" aria-hidden /> No bottlenecks. Response times, errors, CPU and memory all stayed within limits.
          </p>
        )}

        {recs.length > 0 && (
          <div>
            <p className="eyebrow mb-2">Recommendations</p>
            <RadioGroup value={choice} onValueChange={setChoice} aria-label="Recommended changes" className="gap-2">
              {recs.map((r, i) => (
                <RadioCardItem
                  key={r.title}
                  value={String(i)}
                  className="card grid grid-cols-1 gap-1 p-3 text-left transition-[border-color] hover:border-border-strong data-[state=checked]:border-2 data-[state=checked]:border-indigo data-[state=checked]:p-[11px] sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-4 dark:data-[state=checked]:border-indigo-text"
                >
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-text-primary">{r.title}</span>
                      <LoadHealthBadge health={r.expectedHealth} />
                    </span>
                    <span className="mt-0.5 block text-caption text-text-secondary">{r.detail}</span>
                    <span className="mt-0.5 block text-caption text-text-primary">Expected: {improvementText(r, s)}</span>
                  </span>
                  <span className="tabular text-sm sm:text-right">
                    <span className="block font-semibold text-text-primary">{signed(r.extraMonthlyCost)}</span>
                    <span className="text-caption text-text-muted">a month</span>
                  </span>
                </RadioCardItem>
              ))}
            </RadioGroup>
          </div>
        )}

        {request && (
          <p className="flex flex-wrap items-center gap-2 rounded-control bg-bg-subtle px-3 py-2.5 text-sm text-text-primary">
            Upgrade requested: {request.evidence?.recommendation ?? 'infrastructure change'} <StatusBadge status={request.status} />
            {user.role !== 'qa' && (
              <Link to={requestPath(user.role, request.id)} className="link">
                See the request
              </Link>
            )}
          </p>
        )}
        {run.appliedChange && <p className="rounded-control bg-status-running-bg px-3 py-2.5 text-sm text-status-running-fg">Applied “{run.appliedChange}”. Run the test again to check the difference.</p>}

        <div className="flex flex-wrap gap-2">
          {onDownload && (
            <Button variant="secondary" onClick={onDownload}>
              <Download /> Download report
            </Button>
          )}
          {showReportLink && (
            <Button asChild variant="secondary">
              <Link to={loadTestPath(user.role, run.id)}>
                <FileBarChart /> Open full report
              </Link>
            </Button>
          )}
          {canAsk && (
            <Button variant={primary ? 'primary' : 'secondary'} onClick={() => setOpen(true)}>
              <ArrowUpRight /> Request upgrade
            </Button>
          )}
        </div>
      </div>
      {open && env && <UpgradeRequestDialog run={run} env={env} index={Number(choice)} onOpenChange={setOpen} />}
    </section>
  )
}

function UpgradeRequestDialog({ run, env, index, onOpenChange }: { run: LoadTestRun; env: Environment; index: number; onOpenChange: (open: boolean) => void }) {
  const user = useCurrentUser()!
  const requestUpgrade = useAppStore((s) => s.requestLoadTestUpgrade)
  const navigate = useNavigate()
  const [why, setWhy] = useState('')
  const [error, setError] = useState<string | null>(null)
  const rec = run.assessment!.recommendations[index]!
  const s = run.summary!
  const cur = env.spec
  const next = rec.spec
  const k8s = cur.loadTest?.platform === 'kubernetes'
  const unit = k8s ? 'Nodes' : 'Instances'
  const units = (sp: typeof cur) => `${sp.instanceCount}${k8s && sp.loadTest?.scaling.nodeAutoscaling ? ` (scales to ${maxUnits({ instanceCount: sp.instanceCount, scaling: sp.loadTest.scaling, platform: 'kubernetes' })})` : ''}`
  const appliesNow = !rec.addsInfrastructure && (user.role === 'tenant_admin' || env.ownerId === user.id || !!env.accessUserIds?.includes(user.id))
  const rows: [string, string, string][] = [
    ['Instance', `${cur.instance.name} (${formatNumber(cur.instance.vcpu)} vCPU · ${cur.instance.ramGb} GB)`, `${next.instance.name} (${formatNumber(next.instance.vcpu)} vCPU · ${next.instance.ramGb} GB)`],
    [unit, units(cur), units(next)],
    ...(k8s && cur.loadTest && next.loadTest
      ? ([
          ['Pods', `${cur.loadTest.scaling.minPods}–${cur.loadTest.scaling.maxPods} at ${cur.loadTest.scaling.hpaCpuPct}% CPU`, `${next.loadTest.scaling.minPods}–${next.loadTest.scaling.maxPods} at ${next.loadTest.scaling.hpaCpuPct}% CPU`],
          ['Pod size', `${cur.loadTest.scaling.podVcpu} vCPU · ${cur.loadTest.scaling.podRamGb} GB`, `${next.loadTest.scaling.podVcpu} vCPU · ${next.loadTest.scaling.podRamGb} GB`],
        ] as [string, string, string][])
      : []),
    ['Monthly cost', `${formatInt(run.infra.monthlyCost)} credits`, `${formatInt(run.infra.monthlyCost + rec.extraMonthlyCost)} credits (${signed(rec.extraMonthlyCost)})`],
  ]

  const submit = () => {
    const res = requestUpgrade(run.id, index, why)
    if (res.mode === 'error') return setError(res.error)
    onOpenChange(false)
    if (res.mode === 'applied') {
      toast.success(`Applied “${rec.title}”.`, { description: 'No new infrastructure was needed. Run the test again to check the difference.' })
      return
    }
    toast.success('Upgrade request sent.', { description: user.role === 'tenant_admin' ? 'It went straight to the Super Admin.' : 'Your Tenant Admin reviews it, then the Super Admin approves it.' })
    if (user.role !== 'qa') navigate(requestPath(user.role, res.id))
    else navigate(loadTestPath(user.role, run.id))
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader title={appliesNow ? 'Apply recommended change' : 'Request infrastructure upgrade'} description={rec.title} />
        <DialogBody className="flex flex-col gap-5">
          <div className="overflow-x-auto rounded-control border border-border">
            <table className="w-full min-w-[480px] text-sm" aria-label="Current and recommended setup">
              <thead className="bg-bg-subtle text-left text-caption text-text-secondary">
                <tr>
                  <th className="px-3 py-2 font-semibold" />
                  <th className="px-3 py-2 font-semibold">Current</th>
                  <th className="px-3 py-2 font-semibold">Recommended</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map(([k, a, b]) => (
                  <tr key={k}>
                    <th scope="row" className="px-3 py-2 text-left font-normal text-text-secondary">
                      {k}
                    </th>
                    <td className="px-3 py-2 text-text-primary">{a}</td>
                    <td className={cn('px-3 py-2', a !== b ? 'font-semibold text-indigo-text' : 'text-text-primary')}>{b}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <dl className="grid grid-cols-1 gap-x-4 gap-y-2 text-sm sm:grid-cols-[130px_minmax(0,1fr)]">
            <dt className="text-text-secondary">Bottlenecks</dt>
            <dd className="text-text-primary">{run.assessment!.bottlenecks.map((b) => b.text).join(' ')}</dd>
            <dt className="text-text-secondary">Expected</dt>
            <dd className="text-text-primary">{improvementText(rec, s)}</dd>
            <dt className="text-text-secondary">Evidence</dt>
            <dd className="text-text-primary">This load test is linked to the request.</dd>
          </dl>
          <Field label="Why do you need this?" htmlFor="lt-why" required error={error ?? undefined} helper="Your reviewers read this. Mention the rollout or deadline it supports.">
            <Textarea id="lt-why" value={why} onChange={(e) => { setWhy(e.target.value); setError(null) }} placeholder="For example: The assistant goes to 40 districts in January; we expect 100 teachers at once in the evening." aria-invalid={!!error} />
          </Field>
          <p className="text-caption text-text-muted">
            {appliesNow
              ? 'This change needs no new infrastructure, so it applies straight away.'
              : user.role === 'tenant_admin'
                ? 'As a Tenant Admin, your request goes straight to the Super Admin.'
                : 'Your Tenant Admin reviews it, then the Super Admin approves it. The environment keeps its current setup until then.'}
          </p>
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary">Cancel</Button>
          </DialogClose>
          <Button onClick={submit}>
            <ArrowUpRight /> {appliesNow ? 'Apply change' : 'Send upgrade request'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
