import { useRef, useState } from 'react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Check, FileUp, Play, Plus, Trash2 } from 'lucide-react'
import type { Deployment, Environment, HttpMethod, LoadTestConfig, LoadTestType, Project } from '@/data/types'
import { axisProps, CHART_COLORS, CHART_GRID } from '@/lib/chart'
import { formatInt } from '@/lib/format'
import { defaultRunConfig, LOAD_TICK_MS, LOAD_TICKS, profilePreview, runConfigProblem, simulatedLength, TEST_TYPE_ORDER, TEST_TYPES, testCost, totalSec, withType } from '@/lib/loadtest'
import { cn } from '@/lib/utils'
import { ChartTooltip } from '@/components/shared/ChartCard'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogClose, DialogContent, DialogFooter, DialogHeader } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { Input, Textarea } from '@/components/ui/input'
import { RadioCardItem, RadioGroup } from '@/components/ui/controls'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { clockLabel } from './RunCharts'

const UNITS = [
  { value: 1, label: 'seconds' },
  { value: 60, label: 'minutes' },
  { value: 3600, label: 'hours' },
  { value: 86_400, label: 'days' },
]
const unitFor = (sec: number) => (sec && sec % 86_400 === 0 ? 86_400 : sec && sec % 3600 === 0 ? 3600 : sec % 60 === 0 ? 60 : 1)

function DurationField({ id, label, value, onChange, helper }: { id: string; label: string; value: number; onChange: (sec: number) => void; helper?: string }) {
  const [unit, setUnit] = useState(() => unitFor(value))
  return (
    <Field label={label} htmlFor={id} helper={helper}>
      <div className="flex gap-2">
        <Input id={id} type="number" min={0} value={Math.round((value / unit) * 100) / 100} onChange={(e) => onChange(Math.max(0, Math.round(Number(e.target.value || 0) * unit)))} className="w-24" />
        <Select value={String(unit)} onValueChange={(v) => setUnit(Number(v))}>
          <SelectTrigger aria-label={`${label} unit`} className="flex-1">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {UNITS.map((u) => (
              <SelectItem key={u.value} value={String(u.value)}>
                {u.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </Field>
  )
}

function NumberField({ id, label, value, onChange, helper, min = 0, max = 100_000, suffix }: { id: string; label: string; value: number; onChange: (n: number) => void; helper?: string; min?: number; max?: number; suffix?: string }) {
  return (
    <Field label={label} htmlFor={id} helper={helper}>
      <div className="flex items-center gap-2">
        <Input id={id} type="number" min={min} max={max} value={value} onChange={(e) => onChange(Math.min(max, Math.max(min, Number(e.target.value || 0))))} />
        {suffix && <span className="shrink-0 text-sm text-text-secondary">{suffix}</span>}
      </div>
    </Field>
  )
}

function Section({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-4 border-b border-border pb-6 last:border-b-0 last:pb-0">
      <h3 className="flex items-center gap-2 font-heading text-h3 text-text-primary">
        <span className="flex size-6 items-center justify-center rounded-full bg-indigo-50 text-caption font-semibold text-indigo-text">{n}</span>
        {title}
      </h3>
      {children}
    </section>
  )
}

const MODEL_API = '__model_api__'

/** Asked every time a load test runs: type, target, load profile and pass criteria. */
export function RunConfigDialog({
  open,
  onOpenChange,
  env,
  deployments,
  projects,
  initial,
  onStart,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  env: Environment
  deployments: Deployment[]
  projects: Project[]
  initial: LoadTestConfig
  onStart: (config: LoadTestConfig) => string | null
}) {
  const [cfg, setCfg] = useState<LoadTestConfig>(initial)
  const [error, setError] = useState<string | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const set = (patch: Partial<LoadTestConfig>) => {
    setCfg((c) => ({ ...c, ...patch }))
    setError(null)
  }
  const targets = deployments.filter((d) => d.config.runtime !== 'static')
  const projectName = (pid: string) => projects.find((p) => p.id === pid)?.name ?? pid
  const total = totalSec(cfg)
  const preview = profilePreview(cfg)

  const chooseTarget = (v: string) => {
    if (v === MODEL_API) return setCfg((c) => ({ ...defaultRunConfig(env, {}, c.type), ...pick(c), targetProjectId: '', targetKind: 'bot', baseUrl: env.endpoint, endpoints: [{ method: 'POST', path: '/chat/completions', weight: 100 }] }))
    const dep = targets.find((d) => d.projectId === v)
    const project = projects.find((p) => p.id === v)
    setCfg((c) => ({ ...defaultRunConfig(env, { deployment: dep, project }, c.type), ...pick(c) }))
  }
  /** Load profile and pass criteria carry over when the target changes. */
  const pick = (c: LoadTestConfig) => ({ startUsers: c.startUsers, concurrentUsers: c.concurrentUsers, peakUsers: c.peakUsers, rampUpSec: c.rampUpSec, steadySec: c.steadySec, peakSec: c.peakSec, rampDownSec: c.rampDownSec, rpsLimit: c.rpsLimit })

  const start = () => {
    const problem = runConfigProblem(cfg, env)
    if (problem) return setError(problem)
    const res = onStart(cfg)
    if (res) setError(res)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg" className="sm:max-w-4xl">
        <DialogHeader title="Configure load test" description={`Runs against ${env.spec.name}. The test is simulated and replayed in about ${Math.round((LOAD_TICKS * LOAD_TICK_MS) / 1000)} seconds, whatever its length.`} />
        <DialogBody className="flex flex-col gap-6">
          <Section n={1} title="Test type">
            <RadioGroup value={cfg.type} onValueChange={(v) => setCfg((c) => withType(c, v as LoadTestType))} className="grid-cols-1 sm:grid-cols-2 lg:grid-cols-5" aria-label="Test type">
              {TEST_TYPE_ORDER.map((t) => (
                <RadioCardItem
                  key={t}
                  value={t}
                  className="card relative flex flex-col gap-1 p-3 text-left transition-[border-color] hover:border-border-strong data-[state=checked]:border-2 data-[state=checked]:border-indigo data-[state=checked]:p-[11px] dark:data-[state=checked]:border-indigo-text [&[data-state=checked]_.check]:flex"
                >
                  <span className="check absolute right-2 top-2 hidden size-4 items-center justify-center rounded-full bg-indigo text-white">
                    <Check className="size-3" strokeWidth={3} aria-hidden />
                  </span>
                  <span className="text-sm font-semibold text-text-primary">{TEST_TYPES[t].label}</span>
                  <span className="text-caption text-text-secondary">{TEST_TYPES[t].example}</span>
                </RadioCardItem>
              ))}
            </RadioGroup>
            <p className="text-caption text-text-secondary">{TEST_TYPES[cfg.type].description} Picking a type fills in a typical load profile you can change below.</p>
          </Section>

          <Section n={2} title="Target">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="What to test" htmlFor="lt-run-target">
                <Select value={cfg.targetProjectId || MODEL_API} onValueChange={chooseTarget}>
                  <SelectTrigger id="lt-run-target">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {targets.map((d) => (
                      <SelectItem key={d.id} value={d.projectId}>
                        {projectName(d.projectId)}
                        {d.status !== 'running' ? ' (not running)' : ''}
                      </SelectItem>
                    ))}
                    {env.spec.llms.length > 0 && <SelectItem value={MODEL_API}>The environment’s model API</SelectItem>}
                  </SelectContent>
                </Select>
              </Field>
              <Field label="Kind" htmlFor="lt-run-kind">
                <Select value={cfg.targetKind} onValueChange={(v) => set({ targetKind: v as LoadTestConfig['targetKind'], targetP95Ms: v === 'bot' ? 3000 : 800, thinkTimeMs: v === 'bot' ? 4000 : 1000 })}>
                  <SelectTrigger id="lt-run-kind">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="api">Backend API</SelectItem>
                    <SelectItem value="bot">AI bot conversations</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <Field label="Base URL" htmlFor="lt-run-url">
              <Input id="lt-run-url" value={cfg.baseUrl} onChange={(e) => set({ baseUrl: e.target.value })} className="font-mono" />
            </Field>

            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 text-sm font-semibold text-text-primary">{cfg.targetKind === 'bot' ? 'Conversation endpoint' : 'Endpoints'}</legend>
              {cfg.endpoints.map((e, i) => (
                <div key={i} className="grid grid-cols-[96px_minmax(0,1fr)_88px_auto] items-center gap-2">
                  <Select value={e.method} onValueChange={(v) => set({ endpoints: cfg.endpoints.map((x, j) => (j === i ? { ...x, method: v as HttpMethod } : x)) })}>
                    <SelectTrigger aria-label={`Endpoint ${i + 1} method`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(['GET', 'POST', 'PUT', 'DELETE'] as const).map((m) => (
                        <SelectItem key={m} value={m}>
                          {m}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Input aria-label={`Endpoint ${i + 1} path`} value={e.path} onChange={(ev) => set({ endpoints: cfg.endpoints.map((x, j) => (j === i ? { ...x, path: ev.target.value } : x)) })} className="font-mono" />
                  <Input aria-label={`Endpoint ${i + 1} share of traffic`} type="number" min={1} max={100} value={e.weight} onChange={(ev) => set({ endpoints: cfg.endpoints.map((x, j) => (j === i ? { ...x, weight: Number(ev.target.value || 0) } : x)) })} />
                  <Button variant="ghost" size="icon-sm" onClick={() => set({ endpoints: cfg.endpoints.filter((_, j) => j !== i) })} aria-label={`Remove endpoint ${i + 1}`} disabled={cfg.endpoints.length === 1}>
                    <Trash2 />
                  </Button>
                </div>
              ))}
              {cfg.targetKind === 'api' && (
                <Button variant="ghost" size="sm" className="self-start" onClick={() => set({ endpoints: [...cfg.endpoints, { method: 'GET', path: '/v1/', weight: 10 }] })}>
                  <Plus /> Add endpoint
                </Button>
              )}
              <p className="text-caption text-text-muted">The last column is each endpoint’s share of traffic.</p>
            </fieldset>

            {cfg.targetKind === 'bot' && (
              <div className="grid gap-4 sm:grid-cols-[repeat(2,minmax(0,160px))_minmax(0,1fr)]">
                <NumberField id="lt-bots" label="Bots" value={cfg.bots.count} onChange={(n) => set({ bots: { ...cfg.bots, count: n } })} min={1} max={10} helper="Tested side by side." />
                <NumberField id="lt-turns" label="Turns" value={cfg.bots.turns} onChange={(n) => set({ bots: { ...cfg.bots, turns: n } })} min={1} max={30} helper="Per conversation." />
                <Field label="Opening prompts" htmlFor="lt-prompts" helper="One per line; each simulated person picks one.">
                  <Textarea id="lt-prompts" value={cfg.bots.prompts} onChange={(e) => set({ bots: { ...cfg.bots, prompts: e.target.value } })} className="min-h-[84px]" />
                </Field>
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-[200px_minmax(0,1fr)]">
              <Field label="Authentication" htmlFor="lt-auth">
                <Select value={cfg.auth.kind} onValueChange={(v) => set({ auth: { ...cfg.auth, kind: v as LoadTestConfig['auth']['kind'], header: v === 'api_key' ? 'X-API-Key' : 'Authorization' } })}>
                  <SelectTrigger id="lt-auth">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">None</SelectItem>
                    <SelectItem value="api_key">API key header</SelectItem>
                    <SelectItem value="bearer">Bearer token</SelectItem>
                    <SelectItem value="basic">Basic auth</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              {cfg.auth.kind !== 'none' && (
                <Field label={cfg.auth.kind === 'basic' ? 'Credentials' : 'Key'} htmlFor="lt-secret" helper="Use a reference to a connected key, such as ${AIC_API_KEY}. Values are never stored with the test.">
                  <div className="flex gap-2">
                    {cfg.auth.kind === 'api_key' && <Input aria-label="Header name" value={cfg.auth.header} onChange={(e) => set({ auth: { ...cfg.auth, header: e.target.value } })} className="w-36 font-mono" />}
                    <Input id="lt-secret" value={cfg.auth.secretRef} onChange={(e) => set({ auth: { ...cfg.auth, secretRef: e.target.value } })} className="font-mono" />
                  </div>
                </Field>
              )}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Headers" htmlFor="lt-headers" helper="One “Name: value” per line.">
                <Textarea id="lt-headers" value={cfg.headers} onChange={(e) => set({ headers: e.target.value })} className="min-h-[84px] font-mono text-caption" />
              </Field>
              <Field label="Request body" htmlFor="lt-body" helper="{{column}} is filled in from the test data.">
                <Textarea id="lt-body" value={cfg.body} onChange={(e) => set({ body: e.target.value })} className="min-h-[84px] font-mono text-caption" />
              </Field>
            </div>
            <Field label="Test data" htmlFor="lt-data" helper="A CSV file; each row feeds one request or conversation.">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={file}
                  id="lt-data"
                  type="file"
                  accept=".csv,text/csv"
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (!f) return
                    void f.text().then((t) => set({ testData: { fileName: f.name, rows: Math.max(0, t.split(/\r?\n/).filter((l) => l.trim()).length - 1) } }))
                  }}
                />
                {cfg.testData ? (
                  <span className="text-sm text-text-primary">
                    {cfg.testData.fileName} · {formatInt(cfg.testData.rows)} rows
                  </span>
                ) : (
                  <span className="text-sm text-text-muted">No file. Requests reuse the body as written.</span>
                )}
                <Button variant="secondary" size="sm" onClick={() => file.current?.click()}>
                  <FileUp /> {cfg.testData ? 'Replace file' : 'Upload CSV'}
                </Button>
                {cfg.testData && (
                  <Button variant="ghost" size="sm" onClick={() => set({ testData: null })}>
                    Remove
                  </Button>
                )}
              </div>
            </Field>
          </Section>

          <Section n={3} title="Load profile">
            <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-5">
              <NumberField id="lt-start" label="Start users" value={cfg.startUsers} onChange={(n) => set({ startUsers: n })} max={5000} />
              <NumberField id="lt-steady" label="Steady users" value={cfg.concurrentUsers} onChange={(n) => set({ concurrentUsers: n, ...(cfg.type === 'soak' ? { peakUsers: n } : {}) })} min={1} max={5000} />
              <NumberField id="lt-peak" label="Peak users" value={cfg.peakUsers} onChange={(n) => set({ peakUsers: n })} min={1} max={5000} />
              <NumberField id="lt-rps" label="Requests / s limit" value={cfg.rpsLimit} onChange={(n) => set({ rpsLimit: n })} helper="0 for no limit." />
              <NumberField id="lt-think" label="Think time" value={cfg.thinkTimeMs} onChange={(n) => set({ thinkTimeMs: n })} max={60_000} suffix="ms" />
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <DurationField id="lt-ramp" label="Ramp-up" value={cfg.rampUpSec} onChange={(v) => set({ rampUpSec: v })} />
              <DurationField id="lt-steady-for" label="Steady state" value={cfg.steadySec} onChange={(v) => set({ steadySec: v })} />
              <DurationField id="lt-peak-for" label="Peak" value={cfg.peakSec} onChange={(v) => set({ peakSec: v })} />
              <DurationField id="lt-down" label="Ramp-down" value={cfg.rampDownSec} onChange={(v) => set({ rampDownSec: v })} />
            </div>
            <div className="rounded-card border border-border p-4">
              <p className="mb-2 flex flex-wrap items-baseline justify-between gap-2 text-caption text-text-secondary">
                <span className="font-semibold text-text-primary">Users over time</span>
                <span className="tabular">{simulatedLength(total)} in total</span>
              </p>
              <div className="h-36" aria-label="Load profile preview">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={preview} margin={{ top: 4, right: 8, left: -12, bottom: 0 }}>
                    <CartesianGrid stroke={CHART_GRID} vertical={false} />
                    <XAxis dataKey="t" type="number" domain={[0, total]} {...axisProps} tickFormatter={(v: number) => clockLabel(v, total)} minTickGap={40} />
                    <YAxis {...axisProps} width={44} />
                    <Tooltip content={<ChartTooltip labelFormatter={(l) => clockLabel(Number(l), total)} valueFormatter={(v) => `${formatInt(v)} users`} />} />
                    <Area type="linear" dataKey="users" name="Users" stroke={CHART_COLORS[0]} fill={CHART_COLORS[0]} fillOpacity={0.12} strokeWidth={2} isAnimationActive={false} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          </Section>

          <Section n={4} title="Pass criteria">
            <div className="grid gap-4 sm:grid-cols-3">
              <NumberField id="lt-p95" label="p95 response time under" value={cfg.targetP95Ms} onChange={(n) => set({ targetP95Ms: n })} min={1} max={60_000} suffix="ms" />
              <NumberField id="lt-err" label="Error rate under" value={cfg.maxErrorPct} onChange={(n) => set({ maxErrorPct: n })} max={50} suffix="%" />
              <NumberField id="lt-target-rps" label="At least" value={cfg.targetRps} onChange={(n) => set({ targetRps: n })} suffix="requests / s" helper="0 for no throughput target." />
            </div>
          </Section>

          {error && (
            <p className="rounded-control bg-status-rejected-bg px-3 py-2.5 text-sm text-status-rejected-fg" role="alert">
              {error}
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          <p className={cn('mr-auto self-center text-caption text-text-secondary')}>
            Simulated {simulatedLength(total)}, replayed in about {Math.round((LOAD_TICKS * LOAD_TICK_MS) / 1000)} s · load generator about {formatInt(testCost(cfg))} credits
          </p>
          <DialogClose asChild>
            <Button variant="secondary">Cancel</Button>
          </DialogClose>
          <Button onClick={start}>
            <Play /> Start load test
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
