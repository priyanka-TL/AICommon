import { useEffect } from 'react'
import { STORAGE_KEY, useAppStore } from '@/store/useAppStore'
import { LIVE_INTERVAL_MS } from '@/lib/metrics'

/** App-wide background work: provisioning timers, cross-tab sync and utilisation alerts. */
export function AppEffects() {
  const environments = useAppStore((s) => s.environments)
  const scheduleProvisioning = useAppStore((s) => s.scheduleProvisioning)
  const checkAlerts = useAppStore((s) => s.checkAlerts)

  useEffect(() => {
    scheduleProvisioning()
  }, [environments, scheduleProvisioning])

  // Runs left half-way by a reload have no timer any more; mark them failed once, on first load.
  useEffect(() => {
    useAppStore.getState().recoverDeployments()
    // Load tests keep going after a reload: their progress comes from the clock.
    useAppStore.getState().resumeLoadTests()
  }, [])

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) void useAppStore.persist.rehydrate()
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  useEffect(() => {
    checkAlerts()
    const t = setInterval(checkAlerts, LIVE_INTERVAL_MS)
    return () => clearInterval(t)
  }, [checkAlerts])

  return null
}
