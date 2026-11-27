import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Download, Pause, Play } from 'lucide-react'
import type { LoadTestRun } from '@/data/types'
import { backfillLogs, eventLogLines, logsAsText, makeK8sLogLine, RANGES, SOURCE_LABELS, type K8sLogLine, type K8sPod, type K8sTopology, type LogRange, type LogSource } from '@/lib/k8s'
import { downloadText } from '@/lib/metrics'
import { formatInt } from '@/lib/format'
import { cn } from '@/lib/utils'
import { SearchInput } from '@/components/shared/SearchInput'
import { StatusBadge, Tag } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

type Level = 'all' | 'WARN' | 'ERROR'
const ALL = '__all'
const MAX_LINES = 300
const STREAM_MS = 1200
const BACKFILL: Record<Exclude<LogRange, 'Live'>, number> = { '15m': 120, '1h': 200, '6h': 300, '24h': 400 }

const clock = (iso: string) => {
  const d = new Date(iso)
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':')
}

function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="flex w-fit rounded-control border border-border bg-bg-surface p-0.5" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          className={cn('rounded-[8px] px-2.5 py-1 text-caption font-semibold', value === v ? 'bg-indigo-50 text-indigo-text' : 'text-text-secondary hover:text-text-primary')}
        >
          {text}
        </button>
      ))}
    </div>
  )
}

function FilterSelect({ id, label, value, onChange, options, allLabel }: { id: string; label: string; value: string; onChange: (v: string) => void; options: [string, string][]; allLabel: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-caption font-semibold text-text-secondary">
        {label}
      </label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="h-9">
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="max-h-72 overflow-y-auto">
          <SelectItem value={ALL}>{allLabel}</SelectItem>
          {options.map(([v, text]) => (
            <SelectItem key={v} value={v}>
              {text}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

/**
 * Kubernetes logs for an environment: container output, pod events, deployment and service events.
 * Streams while the environment runs (and follows a load test when one is passed), or shows an earlier time range.
 */
export function K8sLogViewer({
  topo,
  pods,
  run,
  running,
  lockLive,
  defaultNamespace,
  defaultPod,
  title = 'Kubernetes logs',
  heightClass = 'h-96',
  idPrefix = 'k8s',
}: {
  topo: K8sTopology
  pods: K8sPod[]
  /** A load test to follow: error rate, restarts and scaling events come from its latest point. */
  run?: LoadTestRun | null
  /** False when the environment isn't running: no new lines arrive. */
  running: boolean
  /** Only the live stream (inside a running load test). */
  lockLive?: boolean
  defaultNamespace?: string
  defaultPod?: string
  title?: string
  heightClass?: string
  idPrefix?: string
}) {
  const [range, setRange] = useState<LogRange>('Live')
  const [ns, setNs] = useState(defaultNamespace ?? ALL)
  const [pod, setPod] = useState(defaultPod ?? ALL)
  const [container, setContainer] = useState(ALL)
  const [source, setSource] = useState<string>(ALL)
  const [level, setLevel] = useState<Level>('all')
  const [query, setQuery] = useState('')
  const [paused, setPaused] = useState(false)
  const [open, setOpen] = useState<Set<string>>(new Set())
  const box = useRef<HTMLDivElement>(null)

  // Latest inputs for the stream, without restarting the interval on every store update.
  const podsRef = useRef(pods)
  const runRef = useRef(run)
  podsRef.current = pods
  runRef.current = run
  const seq = useRef(0)
  const seenEvents = useRef(run?.events.length ?? 0)

  const [live, setLive] = useState<K8sLogLine[]>(() => backfillLogs(topo, pods, 900, 40))
  const streaming = range === 'Live' && running && !paused

  useEffect(() => {
    if (!streaming) return
    const t = setInterval(() => {
      const r = runRef.current
      const point = r?.status === 'running' ? r.points[r.points.length - 1] : undefined
      const now = new Date()
      const add: K8sLogLine[] = []
      if (r && r.events.length > seenEvents.current) {
        r.events.slice(seenEvents.current).forEach((e, i) => add.push(...eventLogLines(topo, podsRef.current, e, now, seenEvents.current + i)))
        seenEvents.current = r.events.length
      }
      // Busier logs under load.
      const n = point ? 1 + Math.min(3, Math.floor(point.rps / 150)) : 1
      for (let i = 0; i < n; i++) {
        seq.current += 1
        const line = makeK8sLogLine(topo, podsRef.current, seq.current, now, point)
        if (line) add.push(line)
      }
      if (add.length) setLive((l) => [...l, ...add].slice(-MAX_LINES))
    }, STREAM_MS)
    return () => clearInterval(t)
  }, [streaming, topo])

  const history = useMemo(() => (range === 'Live' ? [] : backfillLogs(topo, pods, RANGES[range], BACKFILL[range])), [range, topo, pods])
  const lines = range === 'Live' ? live : history

  const podOptions = pods.filter((p) => ns === ALL || p.namespace === ns)
  const containerOptions = [...new Set((pod === ALL ? podOptions : pods.filter((p) => p.name === pod)).flatMap((p) => p.containers))]
  const q = query.trim().toLowerCase()
  const inScope = lines.filter((l) => (ns === ALL || l.namespace === ns) && (source === ALL || l.source === source))
  const shown = inScope.filter(
    (l) =>
      (pod === ALL || l.pod === pod) &&
      (container === ALL || l.container === container) &&
      (level === 'all' || (level === 'WARN' ? l.level !== 'INFO' : l.level === 'ERROR')) &&
      (!q || l.message.toLowerCase().includes(q) || l.pod.toLowerCase().includes(q) || (l.exception ?? '').toLowerCase().includes(q)),
  )
  const errorsByPod = Object.entries(
    inScope.reduce<Record<string, number>>((acc, l) => {
      if (l.level === 'ERROR' && l.pod !== '—') acc[l.pod] = (acc[l.pod] ?? 0) + 1
      return acc
    }, {}),
  )
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)

  useEffect(() => {
    if (!paused && box.current) box.current.scrollTop = box.current.scrollHeight
  }, [shown.length, paused])

  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  const clearFilters = () => {
    setNs(ALL)
    setPod(ALL)
    setContainer(ALL)
    setSource(ALL)
    setLevel('all')
    setQuery('')
  }
  const filtered = ns !== ALL || pod !== ALL || container !== ALL || source !== ALL || level !== 'all' || !!q

  return (
    <section className="card flex flex-col gap-4 p-5" aria-label={title}>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h3 className="font-heading text-h3 text-text-primary">{title}</h3>
          {range === 'Live' && running && !paused && <StatusBadge status="active" label="Live" />}
          {range === 'Live' && paused && <Tag>Paused</Tag>}
          {!running && <Tag>Not running</Tag>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!lockLive && <Segmented label="Time range" value={range} onChange={setRange} options={(Object.keys(RANGES) as LogRange[]).map((r) => [r, r === 'Live' ? 'Live' : `Last ${r}`])} />}
          {range === 'Live' && running && (
            <Button variant="ghost" size="sm" onClick={() => setPaused((p) => !p)}>
              {paused ? <Play /> : <Pause />} {paused ? 'Resume' : 'Pause'}
            </Button>
          )}
          <Button variant="secondary" size="sm" onClick={() => downloadText(`${topo.cluster}-logs.log`, logsAsText(shown))} disabled={!shown.length}>
            <Download /> Download logs
          </Button>
        </div>
      </header>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <FilterSelect
          id={`${idPrefix}-ns`}
          label="Namespace"
          value={ns}
          allLabel="All namespaces"
          options={topo.namespaces.map((n) => [n, n])}
          onChange={(v) => {
            setNs(v)
            setPod(ALL)
            setContainer(ALL)
          }}
        />
        <FilterSelect
          id={`${idPrefix}-pod`}
          label="Pod"
          value={pod}
          allLabel="All pods"
          options={podOptions.map((p) => [p.name, p.name])}
          onChange={(v) => {
            setPod(v)
            setContainer(ALL)
          }}
        />
        <FilterSelect id={`${idPrefix}-container`} label="Container" value={container} allLabel="All containers" options={containerOptions.map((c) => [c, c])} onChange={setContainer} />
        <FilterSelect id={`${idPrefix}-source`} label="Source" value={source} allLabel="All sources" options={(Object.keys(SOURCE_LABELS) as LogSource[]).map((s) => [s, SOURCE_LABELS[s]])} onChange={setSource} />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Segmented
          label="Log level"
          value={level}
          onChange={setLevel}
          options={[
            ['all', 'All'],
            ['WARN', 'Warnings and errors'],
            ['ERROR', 'Errors and exceptions only'],
          ]}
        />
        <SearchInput value={query} onChange={setQuery} placeholder="Search log lines" className="min-w-[200px] flex-1" />
        {filtered && (
          <Button variant="ghost" size="sm" onClick={clearFilters}>
            Clear filters
          </Button>
        )}
      </div>

      {errorsByPod.length > 0 && (
        <div className="flex flex-wrap items-center gap-2" aria-label="Errors by pod">
          <span className="text-caption text-text-secondary">Errors by pod:</span>
          {errorsByPod.map(([name, n]) => (
            <button
              key={name}
              type="button"
              onClick={() => {
                const p = pods.find((x) => x.name === name)
                if (p) setNs(p.namespace)
                setPod(name)
                setLevel('ERROR')
              }}
              className="inline-flex h-6 items-center gap-1.5 rounded-full bg-status-rejected-bg px-2.5 text-xs font-semibold text-status-rejected-fg hover:underline"
            >
              <span className="max-w-[220px] truncate font-mono">{name}</span>
              <span className="tabular">{formatInt(n)}</span>
            </button>
          ))}
        </div>
      )}

      <div ref={box} className={cn('overflow-y-auto rounded-control border border-border bg-bg-subtle p-3 font-mono text-[12px] leading-5', heightClass)} role="log" aria-live="off" aria-label={`${title} lines`}>
        {shown.length === 0 ? (
          <p className="font-sans text-sm text-text-muted">{lines.length ? 'No log lines match these filters. Clear a filter to see more.' : running ? 'Waiting for the first log lines.' : 'No logs: the environment isn’t running.'}</p>
        ) : (
          shown.map((l) => (
            <div key={l.id} className="py-px" data-level={l.level}>
              <div className="flex flex-wrap gap-x-3 sm:flex-nowrap">
                <span className="shrink-0 text-text-muted">{clock(l.at)}</span>
                <span className={cn('w-12 shrink-0 font-semibold', l.level === 'INFO' && 'text-text-secondary', l.level === 'WARN' && 'text-status-pending-fg', l.level === 'ERROR' && 'text-red-text')}>{l.level}</span>
                <span className="hidden w-56 shrink-0 truncate text-purple-text lg:inline" title={`${l.namespace}/${l.pod}/${l.container}`}>
                  {l.pod === '—' ? `${l.namespace} · ${SOURCE_LABELS[l.source].toLowerCase()}` : `${l.pod}/${l.container}`}
                </span>
                <span className="min-w-0 basis-full whitespace-pre-wrap break-words text-text-primary sm:basis-auto sm:flex-1">
                  {l.message}
                  {l.stack && (
                    <button type="button" onClick={() => toggle(l.id)} aria-expanded={open.has(l.id)} className="ml-2 inline-flex items-center gap-0.5 font-sans text-caption font-semibold text-indigo-text hover:underline">
                      {open.has(l.id) ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
                      {open.has(l.id) ? 'Hide stack trace' : 'Show stack trace'}
                    </button>
                  )}
                </span>
              </div>
              {l.stack && open.has(l.id) && <pre className="mt-1 whitespace-pre-wrap sm:ml-[132px] rounded-md border border-border bg-bg-surface p-2 text-red-text">{l.stack}</pre>}
            </div>
          ))
        )}
      </div>
      <p className="text-caption text-text-muted">
        Showing {formatInt(shown.length)} of {formatInt(lines.length)} lines{range === 'Live' ? ` (the latest ${MAX_LINES} are kept)` : ` from the last ${range}`} · cluster {topo.cluster}
      </p>
    </section>
  )
}
