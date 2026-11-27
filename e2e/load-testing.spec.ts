import { expect, test, type Page } from '@playwright/test'

const consoleErrors: string[] = []

test.beforeEach(async ({ page }) => {
  consoleErrors.length = 0
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text())
  })
  page.on('pageerror', (err) => consoleErrors.push(err.message))
})

test.afterEach(async () => {
  expect(consoleErrors, 'console errors').toEqual([])
})

async function noDemoText(page: Page) {
  const text = await page.locator('body').innerText()
  expect(text.replace(/demo123/g, '')).not.toMatch(/demo/i)
}

async function signIn(page: Page, who: string, fresh = false) {
  await page.goto('/login')
  await page.evaluate((clear) => {
    sessionStorage.removeItem('aic-session')
    if (clear) localStorage.clear()
  }, fresh)
  await page.goto('/login')
  await page.getByRole('button', { name: new RegExp(`^${who.replace(/[·]/g, '.')}`) }).click()
  await expect(page.getByRole('button', { name: 'Open user menu' })).toBeVisible()
}

async function go(page: Page, path: string) {
  await page.goto(path)
  await page.waitForLoadState('networkidle')
  await noDemoText(page)
}

const dialog = (page: Page) => page.getByRole('dialog')
const next = (page: Page) => page.getByRole('button', { name: /^Next:/ }).click()
const currentStep = (page: Page) => page.getByRole('list', { name: 'Status history' }).locator('li', { hasText: 'Current' })

test('a load-testing environment is requested with its setup, forwarded, approved and becomes Active', async ({ page }) => {
  await signIn(page, 'ShikshaLokam · User', true)
  await go(page, '/app/environments/new')
  await page.getByRole('checkbox', { name: 'Host AI Education Assistant' }).click()
  await page.getByRole('radiogroup', { name: 'Purpose' }).getByRole('radio', { name: /Load testing/ }).click()
  await expect(page.getByText(/run on Amazon Web Services, Microsoft Azure or Google Cloud/)).toBeVisible()
  await page.getByLabel('Environment name').fill('Rollout rehearsal')
  await expect(page.getByRole('button', { name: /Load test setup/ })).toBeVisible()

  await next(page)
  const providers = page.getByRole('radiogroup', { name: 'Provider' })
  await expect(providers.getByRole('radio', { name: /Amazon Web Services/ })).toBeVisible()
  await expect(providers.getByRole('radio', { name: /E2E Networks/ })).toHaveCount(0)

  await next(page)
  await expect(page.getByRole('combobox', { name: 'Instance type' })).toContainText('t3.xlarge')
  await expect(page.getByText('Number of nodes')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Selected configuration' })).toContainText('2 × t3.xlarge')

  await next(page)
  await expect(page.getByRole('heading', { name: 'Load test setup', level: 2 })).toBeVisible()
  await expect(page.getByRole('radio', { name: /Kubernetes \(Amazon EKS\)/ })).toBeChecked()
  await page.getByLabel('VPC range').fill('10.300.0.0/16')
  await next(page)
  await expect(page.getByText('Enter a private range such as 10.20.0.0/16.')).toBeVisible()
  await page.getByLabel('VPC range').fill('10.30.0.0/16')
  for (let i = 0; i < 5; i++) await next(page)

  await expect(page.getByRole('region', { name: 'Infrastructure to be provisioned' })).toContainText('t3.xlarge')
  await expect(page.getByRole('region', { name: 'Infrastructure to be provisioned' })).toContainText('Amazon EKS')
  await page.getByLabel(/Why does your organisation need this/).fill('We need to know the assistant holds 100 teachers before January.')
  await page.getByRole('button', { name: 'Submit request' }).click()
  await expect(page).toHaveURL(/\/app\/requests\/req-/)
  const id = page.url().split('/').pop()!

  await signIn(page, 'ShikshaLokam · Tenant Admin')
  await go(page, `/tenant-admin/requests/${id}`)
  await expect(page.getByText('Load test setup')).toBeVisible()
  await page.getByRole('button', { name: 'Forward to Super Admin' }).click()
  await dialog(page).getByRole('button', { name: 'Forward to Super Admin' }).click()

  await signIn(page, 'Super Admin')
  await go(page, `/super-admin/requests/${id}`)
  await page.getByRole('button', { name: 'Approve request' }).click()
  await dialog(page).getByRole('button', { name: /^Approve/ }).click()
  await expect(currentStep(page)).toContainText('Active', { timeout: 15_000 })
})

test('the instance type dropdown shows specs, prices by region and a live configuration summary', async ({ page }) => {
  await signIn(page, 'ShikshaLokam · User', true)
  await go(page, '/app/environments/new')
  await page.getByRole('checkbox', { name: 'Host AI Education Assistant' }).click()
  await page.getByRole('radiogroup', { name: 'Purpose' }).getByRole('radio', { name: /Load testing/ }).click()
  await page.getByLabel('Environment name').fill('Sizing check')
  await next(page)
  await next(page)

  const picker = page.getByRole('combobox', { name: 'Instance type' })
  await picker.click()
  const list = page.getByRole('listbox')
  await expect(list.getByRole('option', { name: /m5\.xlarge/ })).toContainText('4 vCPU · 16 GB RAM · EBS only · up to 10 Gbps · ₹17/hr')
  await expect(list.getByRole('option', { name: /t4g\.xlarge/ })).toBeVisible()
  await expect(list.getByRole('option', { name: /m5d\.xlarge/ })).toContainText('NVMe')
  await list.getByRole('option', { name: /m5\.2xlarge/ }).click()
  await page.getByRole('combobox', { name: 'Number of nodes' }).click()
  await page.getByRole('option', { name: '3 nodes' }).click()
  const summary = page.getByRole('region', { name: 'Selected configuration' })
  await expect(summary).toContainText('3 × m5.2xlarge')
  await expect(summary).toContainText('24 in total')
  await expect(summary).toContainText('₹102 an hour for 3 nodes')

  // Hyderabad: no Graviton burstables, prices 4% higher.
  await page.getByRole('button', { name: 'Change provider or region' }).click()
  await page.getByRole('radiogroup', { name: 'Region' }).getByRole('radio', { name: /Hyderabad/ }).click()
  await next(page)
  await expect(summary).toContainText('ap-south-2')
  await picker.click()
  await expect(page.getByRole('listbox').getByRole('option', { name: /t4g/ })).toHaveCount(0)
  await expect(page.getByRole('listbox').getByRole('option', { name: /m5\.xlarge/ })).toContainText('₹17.5/hr')
  await page.keyboard.press('Escape')
})

test('Kubernetes logs and pods can be filtered by namespace, pod and level', async ({ page }) => {
  await signIn(page, 'ShikshaLokam · User', true)
  await go(page, '/app/environments/env-sl-mitra-lt?tab=logs')
  const pods = page.getByRole('region', { name: 'Pods' })
  await expect(pods).toContainText('-web-')
  await expect(pods).toContainText('-api-')
  await expect(pods).toContainText('-celery-')
  await expect(pods).toContainText('coredns')

  const logs = page.getByRole('region', { name: 'Kubernetes logs' })
  const box = logs.getByRole('log')
  await expect(box.locator('[data-level]').first()).toBeVisible()
  await logs.getByRole('combobox', { name: 'Namespace' }).click()
  await page.getByRole('option', { name: 'kube-system' }).click()
  await logs.getByRole('button', { name: 'Last 1h' }).click()
  await expect(box).not.toContainText('-api-')

  await logs.getByRole('button', { name: 'Clear filters' }).click()
  await logs.getByRole('button', { name: 'Errors and exceptions only' }).click()
  await expect(box.locator('[data-level]').first()).toBeVisible()
  await expect(box.locator('[data-level="INFO"], [data-level="WARN"]')).toHaveCount(0)

  await pods.getByRole('row').filter({ hasText: '-api-' }).first().click()
  await expect(dialog(page).getByRole('region', { name: 'Pod logs' })).toBeVisible()
  await expect(dialog(page)).toContainText('Containers')
})

test('a finished Kubernetes load test lists the errors and exceptions its pods logged', async ({ page }) => {
  await signIn(page, 'ShikshaLokam · User', true)
  await go(page, '/app/load-tests/lt-seed-mitra-stress')
  const errors = page.getByRole('region', { name: 'Errors during this run' })
  await expect(errors).toBeVisible()
  const group = errors.getByRole('button', { expanded: false }).filter({ hasText: /TimeoutError|OperationalError|MemoryError|SoftTimeLimitExceeded|ECONNRESET/ }).first()
  await expect(group).toContainText('×')
  await group.click()
  await expect(errors.locator('pre').first()).toBeVisible()
})

test('a stress test runs live, survives a reload and ends with a health assessment', async ({ page }) => {
  await signIn(page, 'ShikshaLokam · User', true)
  await go(page, '/app/environments/env-sl-loadtest?tab=load')
  await expect(page.getByRole('region', { name: 'Provisioned infrastructure' })).toContainText('t3.xlarge')
  await expect(page.getByRole('region', { name: 'Run history' })).toContainText('Stress')

  await page.getByRole('button', { name: 'Configure and run test' }).click()
  await dialog(page).getByRole('radio', { name: /Stress/ }).click()
  await dialog(page).getByRole('button', { name: 'Start load test' }).click()
  await expect(page.getByRole('region', { name: 'Live load test' })).toBeVisible()
  await expect(page.getByRole('progressbar', { name: 'Test progress' })).toBeVisible()

  await page.reload()
  await expect(page.getByRole('region', { name: 'Live load test' })).toBeVisible()
  const liveLogs = page.getByRole('region', { name: 'Live Kubernetes logs' })
  await expect(liveLogs.getByRole('log').locator('[data-level]').first()).toBeVisible()
  await expect(page.getByRole('region', { name: 'Live Kubernetes logs and pods' }).getByRole('region', { name: 'Pods' })).toContainText('Running')
  await expect(page.getByRole('region', { name: 'Infrastructure health assessment' })).toBeVisible({ timeout: 40_000 })
  await expect(page.getByRole('region', { name: 'Infrastructure health assessment' })).toContainText('Insufficient')
  await noDemoText(page)
})

test('an upgrade request from a load test carries its evidence to the Tenant Admin', async ({ page }) => {
  await signIn(page, 'ShikshaLokam · User', true)
  await go(page, '/app/load-tests/lt-seed-sl-stress')
  const assessment = page.getByRole('region', { name: 'Infrastructure health assessment' })
  await expect(assessment).toContainText('Insufficient')
  await assessment.getByRole('radio', { name: /Let the cluster grow/ }).click()
  await assessment.getByRole('button', { name: 'Request upgrade' }).click()
  await dialog(page).getByLabel(/Why do you need this/).fill('The January rollout reaches 40 districts at once.')
  await dialog(page).getByRole('button', { name: 'Send upgrade request' }).click()
  await expect(page).toHaveURL(/\/app\/requests\/req-/)
  await expect(page.getByText('Evidence from load test')).toBeVisible()
  const id = page.url().split('/').pop()!

  await signIn(page, 'ShikshaLokam · Tenant Admin')
  await go(page, `/tenant-admin/requests/${id}`)
  await expect(page.getByText('Evidence from load test')).toBeVisible()
  await expect(page.getByText(/CPU stayed above 95%/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Forward to Super Admin' })).toBeVisible()
})

test('a QA Engineer runs a load test and it appears in Test Reports; runs can be compared', async ({ page }) => {
  await signIn(page, 'ShikshaLokam · QA Engineer', true)
  await go(page, '/qa/load')
  await expect(page.getByRole('region', { name: 'Provisioned infrastructure' })).toBeVisible()
  await page.getByRole('button', { name: 'Configure and run test' }).click()
  await dialog(page).getByRole('radio', { name: /Spike/ }).click()
  await dialog(page).getByRole('button', { name: 'Start load test' }).click()
  await expect(page.getByRole('region', { name: 'Infrastructure health assessment' })).toBeVisible({ timeout: 40_000 })
  await go(page, '/qa/reports?kind=load')
  await expect(page.getByText(/Spike test/).first()).toBeVisible()

  await go(page, '/qa/load-tests/compare?runs=lt-seed-sl-stress,lt-seed-sl-soak')
  await expect(page.getByRole('heading', { name: 'Compare load tests' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Comparison' })).toContainText('Peak requests / s')
})

test('a QA Engineer sets steady and peak users, watches Kubernetes pods and reaches them after the run', async ({ page }) => {
  await signIn(page, 'ShikshaLokam · QA Engineer', true)
  await go(page, '/qa/load')

  // Only load-testing environments are offered.
  const envSelect = page.getByRole('combobox', { name: 'Environment to test' })
  await envSelect.click()
  await expect(page.getByRole('option', { name: /Kannada reading tutor/ })).toHaveCount(0)
  await page.getByRole('option', { name: /Project Mitra load test/ }).click()

  await page.getByRole('button', { name: 'Configure and run test' }).click()
  await dialog(page).getByRole('radio', { name: /Stress/ }).click()
  await dialog(page).getByLabel('Steady users').fill('200')
  await dialog(page).getByLabel('Peak users').fill('900')
  await dialog(page).getByRole('button', { name: 'Start load test' }).click()

  const live = page.getByRole('region', { name: 'Live Kubernetes logs and pods' })
  await expect(live.getByRole('region', { name: 'Pods' })).toContainText('Running')
  await expect(page.getByRole('region', { name: 'Infrastructure health assessment' })).toBeVisible({ timeout: 40_000 })
  await expect(page.getByRole('region', { name: 'Run history' })).toContainText('900')

  await page.getByRole('link', { name: 'View pods and logs' }).click()
  await expect(page).toHaveURL(/\/qa\/environments\/env-sl-mitra-lt\?tab=logs/)
  await expect(page.getByRole('region', { name: 'Pods' })).toBeVisible()
})

test('a saved QA load configuration carries its test type, steady and peak users into the run', async ({ page }) => {
  await signIn(page, 'ShikshaLokam · QA Engineer', true)
  await go(page, '/qa/configurations')
  await page.getByRole('row', { name: /Education assistant – exam week load/ }).click()
  await expect(page.getByText(/Spike · 250 steady → 600 peak users/).first()).toBeVisible()
  await page.keyboard.press('Escape')

  await go(page, '/qa/load?env=env-sl-loadtest')
  await expect(page.getByText(/Spike · 250 steady → 600 peak users/)).toBeVisible()
  await page.getByRole('button', { name: 'Configure and run test' }).click()
  await expect(dialog(page).getByRole('radio', { name: /Spike/ })).toBeChecked()
  await expect(dialog(page).getByLabel('Steady users')).toHaveValue('250')
  await expect(dialog(page).getByLabel('Peak users')).toHaveValue('600')
})

test('Project Mitra runs as web, API, Celery workers and RDS on its own load-testing environment', async ({ page }) => {
  await signIn(page, 'ShikshaLokam · User', true)
  await go(page, '/app/environments/env-sl-mitra-lt?tab=projects')
  const table = page.locator('table')
  await expect(table.getByText('Project Mitra', { exact: true })).toBeVisible()
  await expect(table.getByText(/5 parts: frontend, backend api, background workers, database/)).toBeVisible()
  await table.getByText('Project Mitra', { exact: true }).click()
  const sheet = dialog(page)
  await expect(sheet.getByRole('heading', { name: 'Components' })).toBeVisible()
  for (const part of ['Mitra web', 'Mitra API', 'Celery workers', 'Mitra database', 'Celery broker']) await expect(sheet.getByText(part).first()).toBeVisible()
  await expect(sheet.getByText(/Amazon RDS for PostgreSQL 16 · db\.t4g\.large/)).toBeVisible()
  await page.keyboard.press('Escape')

  await go(page, '/app/environments/env-sl-mitra-lt?tab=load')
  const infra = page.getByRole('region', { name: 'Provisioned infrastructure' })
  await expect(infra).toContainText('m6i.xlarge')
  await expect(infra).toContainText('Amazon RDS for PostgreSQL')
  await expect(page.getByRole('region', { name: 'Run history' })).toContainText('Capacity')

  await go(page, '/app/load-tests/lt-seed-mitra-capacity')
  const assessment = page.getByRole('region', { name: 'Infrastructure health assessment' })
  await expect(assessment).toContainText('Warning')
  await expect(assessment).toContainText(/RDS for PostgreSQL \(db\.t4g\.large\) used \d+% of its 400 connections/)

  await go(page, '/app/environments/env-sl-mitra-lt?tab=load')
  await page.getByRole('button', { name: 'Configure and run test' }).click()
  await dialog(page).getByRole('radio', { name: /Stress/ }).click()
  await dialog(page).getByRole('button', { name: 'Start load test' }).click()
  await expect(page.getByRole('region', { name: 'Infrastructure health assessment' })).toBeVisible({ timeout: 40_000 })
})
