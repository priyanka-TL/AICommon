import { useMemo, useState } from 'react'
import { CheckCircle2, ChevronDown, ChevronRight, Download } from 'lucide-react'
import type { Environment, LoadTestRun } from '@/data/types'
import { groupErrors, logsAsText, runErrorLines } from '@/lib/k8s'
import { downloadText } from '@/lib/metrics'
import { formatInt, formatTime } from '@/lib/format'
import { EmptyState } from '@/components/shared/EmptyState'
import { Button } from '@/components/ui/button'
import { useK8sTopology } from './K8sMonitoring'

/** Errors and exceptions the cluster logged during a finished load test, grouped by exception and workload. */
export function RunErrors({ env, run }: { env: Environment; run: LoadTestRun }) {
  const topo = useK8sTopology(env)
  const lines = useMemo(() => runErrorLines(topo, run), [topo, run])
  const groups = useMemo(() => groupErrors(lines, topo), [lines, topo])
  const [open, setOpen] = useState<string | null>(null)

  return (
    <section className="card p-5" aria-label="Errors during this run">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-heading text-h3 text-text-primary">Errors during this run</h3>
          <p className="mt-0.5 text-caption text-text-secondary">From the Kubernetes container and pod logs, grouped by exception and deployment.</p>
        </div>
        {lines.length > 0 && (
          <Button variant="secondary" size="compact" onClick={() => downloadText(`load-test-${run.id}-errors.log`, logsAsText(lines))}>
            <Download /> Download error logs
          </Button>
        )}
      </div>
      {groups.length === 0 ? (
        <EmptyState icon={CheckCircle2} title="No errors logged" description="The pods logged no errors or exceptions during this run." className="py-8" />
      ) : (
        <ul className="divide-y divide-border rounded-control border border-border">
          {groups.map((g) => {
            const expanded = open === g.key
            return (
              <li key={g.key}>
                <button type="button" onClick={() => setOpen(expanded ? null : g.key)} aria-expanded={expanded} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-bg-subtle">
                  {expanded ? <ChevronDown className="size-4 shrink-0 text-text-secondary" aria-hidden /> : <ChevronRight className="size-4 shrink-0 text-text-secondary" aria-hidden />}
                  <span className="min-w-0 flex-1">
                    <span className="block font-mono text-[13px] font-semibold text-red-text">{g.exception}</span>
                    <span className="block truncate text-caption text-text-secondary">
                      {g.workload} · {g.pods.length ? `${g.pods.length} pod${g.pods.length === 1 ? '' : 's'}` : 'cluster event'} · first {formatTime(g.first)}, last {formatTime(g.last)}
                    </span>
                  </span>
                  <span className="tabular shrink-0 text-sm font-semibold text-text-primary">{formatInt(g.count)}×</span>
                </button>
                {expanded && (
                  <div className="flex flex-col gap-2 px-4 pb-4 pl-11">
                    <p className="font-mono text-[12px] text-text-primary">{g.sample.message}</p>
                    {g.sample.stack && <pre className="overflow-x-auto whitespace-pre-wrap rounded-md border border-border bg-bg-subtle p-2 font-mono text-[12px] text-red-text">{g.sample.stack}</pre>}
                    {g.pods.length > 0 && <p className="break-all text-caption text-text-secondary">Pods: {g.pods.join(', ')}</p>}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
