export type Role = 'super_admin' | 'tenant_admin' | 'user' | 'qa'
export type ActorRole = Role | 'system'

export type TenantStatus = 'active' | 'suspended'
export type OrgType = 'NGO' | 'Social enterprise' | 'Foundation' | 'Government partner' | 'System'

export type CatalogCategory = 'llm' | 'asr' | 'embedding' | 'agent-framework' | 'vector-db' | 'evaluation' | 'low-code'

export interface Quota {
  vcpu: number
  ramGb: number
  gpus: number
  storageGb: number
}

export interface Tenant {
  id: string
  name: string
  code: string
  description: string
  orgType: OrgType
  city: string
  state: string
  contactName: string
  contactEmail: string
  quota: Quota
  /** Catalog items this tenant has switched on (subset of what the Super Admin made available). */
  enabledItemIds: string[]
  /** Infrastructure providers the Super Admin approved for this tenant, with regions and a monthly budget cap. */
  approvedProviders: ProviderApproval[]
  /** Key names connected for this organisation (a stand-in until key management lands). Env vars reference them as ${NAME}. */
  connectedKeys: string[]
  status: TenantStatus
  isSystem: boolean
  createdAt: string
}

export interface User {
  id: string
  name: string
  email: string
  title: string
  tenantId: string
  role: Role
  status: 'active' | 'deactivated'
  lastActiveAt: string
  /** QA Engineers only: projects they test, and whether the Tenant Admin allows a tenant-wide view. */
  qa?: QaAssignment
}

export interface QaAssignment {
  projectIds: string[]
  tenantWideAllowed: boolean
}

export type ProjectType = 'api' | 'web' | 'agent' | 'pipeline' | 'other'
export type ProjectAccess = 'viewer' | 'editor'

export interface Project {
  id: string
  tenantId: string
  name: string
  description: string
  type: ProjectType
  repoUrl: string
  defaultBranch: string
  defaultRuntime: Runtime
  defaultRuntimeVersion: string
  ownerId: string
  memberIds: string[]
  /** Access per member; members not listed are viewers. */
  memberAccess: Record<string, ProjectAccess>
  status: 'active' | 'archived'
  limits: Quota
  capabilityIds: string[]
  /** Version this project pins for each capability; falls back to the catalog's current version. */
  capabilityVersions: Record<string, string>
  createdAt: string
  updatedAt: string
  updatedById: string
  /** Model a QA Engineer recommended after a comparison. */
  recommendation?: Recommendation
  /** How each model is reached from this project. */
  modelAccess?: Record<string, AccessMode>
}

export type AccessMode = 'direct' | 'openrouter' | 'bedrock' | 'azure_openai' | 'vertex'

export interface Recommendation {
  modelId: string
  runId: string
  byId: string
  at: string
  note: string
}

export type Purpose = 'development' | 'functional-testing' | 'load-testing' | 'evaluation' | 'pilot'
export type ComputeTier = 'cpu' | 't4' | 'l4' | 'a10' | 'a100'
export type DataClassification = 'public' | 'internal' | 'personal' | 'children'
export type Language = 'Hindi' | 'Kannada' | 'Tamil' | 'Telugu' | 'Marathi' | 'Bengali' | 'English'

export interface LlmSelection {
  id: string
  /** Millions of tokens per month */
  tokenBudget: number
}

/** Snapshot of the instance type chosen, so quota maths needs no lookup. */
export interface InstanceSnapshot {
  name: string
  vcpu: number
  ramGb: number
  gpuType: GpuType | 'none'
  gpuCount: number
}

export interface EnvSpec {
  name: string
  description: string
  /** Projects to host on the environment; may be empty (projects can be added later). */
  projectIds: string[]
  purpose: Purpose
  durationWeeks: number
  /** Infrastructure provider, region and instance type (from the provider's rate card). */
  providerId: string
  regionId: string
  instanceTypeId: string
  instance: InstanceSnapshot
  instanceCount: number
  egressGbPerMonth: number
  /** Derived from the instance: GPU family, kept for labels, load tests and monitoring. */
  compute: ComputeTier
  /** Derived: total GPUs (instance GPUs × instance count). */
  gpuCount: number
  storageGb: number
  /** Idle hours before auto-shutdown; 0 means off */
  autoShutdownHours: number
  llms: LlmSelection[]
  asr: string[]
  languages: Language[]
  asrHoursPerMonth: number
  capabilities: string[]
  dataClassification: DataClassification
  containsPii: boolean
  justification: string
  /** Only for purpose 'load-testing': what is tested, on which platform, and how the network is set up. */
  loadTest?: LoadTestSetup
}

export type RequestStatus =
  | 'draft'
  | 'submitted'
  | 'under_review'
  | 'changes_requested'
  | 'resubmitted'
  | 'escalated'
  | 'approved'
  | 'rejected'
  | 'cancelled'

export type EnvStatus = 'provisioning' | 'active' | 'stopped' | 'suspended' | 'provisioning_failed' | 'terminated'

export type LifecycleStatus = RequestStatus | EnvStatus

export interface LifecycleEvent {
  status: LifecycleStatus
  at: string
  actorId: string
  actorRole: ActorRole
  comment?: string
}

export interface SpecChange {
  field: string
  from: string
  to: string
}

export interface Comment {
  id: string
  authorId: string
  text: string
  at: string
}

export interface EnvRequest {
  id: string
  kind: 'new' | 'change'
  tenantId: string
  requesterId: string
  raisedByRole: Role
  /** For `new`: the environment created on approval. For `change`: the environment being changed. */
  envId: string | null
  spec: EnvSpec
  previousSpec: EnvSpec | null
  status: RequestStatus
  createdAt: string
  updatedAt: string
  history: LifecycleEvent[]
  comments: Comment[]
  /** Allocation edits an approver made before forwarding or approving. */
  adminChanges: SpecChange[]
  simulateFailure: boolean
  /** 'admin': created directly by a Super Admin or Tenant Admin (or escalated from that flow). */
  origin?: 'admin'
  admin?: AdminCreation
  /** Upgrade requests raised from a load test carry its findings. */
  evidence?: LoadEvidence
}

/** What a load test found, attached to the upgrade request it raised. */
export interface LoadEvidence {
  loadTestRunId: string
  health: LoadHealth
  testLabel: string
  bottlenecks: string[]
  recommendation: string
  expectedImprovement: string
  extraMonthlyCost: number
}

/** Ownership and reasons an admin chose when creating infrastructure directly. */
export interface AdminCreation {
  /** A user id, or TENANT_OWNER for a tenant-owned environment. */
  ownerId: string
  accessUserIds: string[]
  reason: string
  overrideReason?: string
  batchId?: string
  expiresAt?: string | null
  autoTerminate: boolean
}

/** A shared service or library installed on an environment, available to every project on it. */
export interface EnvCapability {
  itemId: string
  version: string
  addedById: string
  at: string
}

export interface Environment {
  id: string
  tenantId: string
  ownerId: string
  requestId: string
  status: EnvStatus
  spec: EnvSpec
  endpoint: string
  apiKey: string
  creditsUsed: number
  createdAt: string
  expiresAt: string | null
  history: LifecycleEvent[]
  failureReason: string | null
  /** When provisioning completes (ISO). Null for held or finished environments. */
  provisionDueAt: string | null
  /** Rate card version in force when it was provisioned. */
  rateCardVersion: number
  /** Keeps a seeded environment in Provisioning so the state stays visible. */
  hold: boolean
  loadProfile: 'normal' | 'hot'
  /** Environment-level capabilities (shared services such as a vector database). Projects are linked through deployments. */
  capabilities: EnvCapability[]
  /** Extra people (Users and QA Engineers) who can use the environment. */
  accessUserIds?: string[]
  /** Set when an admin created it directly, without the approval flow. */
  adminCreated?: { byId: string; byRole: 'super_admin' | 'tenant_admin'; reason: string; overrideReason?: string }
  /** Terminates automatically at expiresAt (admin-set expiry). */
  autoTerminate?: boolean
  /** Load-testing environments set to deprovision after their last test: when that happens (ISO). */
  deprovisionAt?: string | null
}

export type CatalogStatus = 'active' | 'beta' | 'deprecated'
export type CostUnit = 'per 1M tokens' | 'per audio hour' | 'per month' | 'free'

export interface CatalogItem {
  id: string
  name: string
  category: CatalogCategory
  provider: string
  hosting: 'hosted' | 'open-source'
  version: string
  versions: string[]
  licence: string
  gitUrl: string | null
  docsUrl: string | null
  costPerUnit: number
  costUnit: CostUnit
  languages: Language[]
  status: CatalogStatus
  description: string
  /** 'all' or the tenant IDs it is published to. */
  availability: 'all' | string[]
  origin: 'registry' | 'suggestion'
  dependencies: string
  installInstructions: string
  resourceRequirements: string
  runtimes: string[]
}

export type ProviderHealth = 'healthy' | 'degraded' | 'down'

export interface Provider {
  id: string
  name: string
  kind: 'llm' | 'asr'
  maskedKey: string
  enabled: boolean
  health: ProviderHealth
  latencyMs: number
  region: string
  serves: string[]
}

export interface UsagePoint {
  date: string
  tenantId: string
  credits: number
  gpuHours: number
  apiCalls: number
}

export type SuggestionStatus = 'submitted' | 'under_review' | 'needs_info' | 'approved_tenant' | 'published' | 'rejected'

export interface SuggestionEvent {
  status: SuggestionStatus
  at: string
  actorId: string
  actorRole: ActorRole
  comment?: string
}

export interface Suggestion {
  id: string
  tenantId: string
  suggestedById: string
  githubUrl: string
  name: string
  category: CatalogCategory
  description: string
  useCase: string
  licence: string
  docsUrl: string
  status: SuggestionStatus
  /** Tenant Admin has passed it to the Super Admin. */
  forwarded: boolean
  history: SuggestionEvent[]
  catalogItemId: string | null
  createdAt: string
}

export interface QuotaRequest {
  id: string
  tenantId: string
  requestedById: string
  current: Quota
  requested: Quota
  reason: string
  status: 'pending' | 'approved' | 'rejected'
  createdAt: string
  decidedAt: string | null
  decidedById: string | null
  comment: string | null
}

export interface TestRun {
  id: string
  envId: string
  tenantId: string
  actorId: string
  kind: 'functional' | 'load'
  at: string
  summary: string
  passed: boolean
  /** Load runs from the load testing workspace link to their report. */
  loadTestRunId?: string
}

export type AuditEntity =
  | 'request'
  | 'environment'
  | 'tenant'
  | 'user'
  | 'project'
  | 'catalog'
  | 'provider'
  | 'suggestion'
  | 'quota'
  | 'test'
  | 'settings'
  | 'capacity'
  | 'qa'
  | 'infra_provider'
  | 'deployment'

export interface AuditEntry {
  id: string
  at: string
  actorId: string
  actorRole: ActorRole
  tenantId: string | null
  action: string
  entityType: AuditEntity
  entityId: string
  summary: string
  comment?: string
}

export interface Notification {
  id: string
  userId: string
  at: string
  text: string
  link: string | null
  read: boolean
}

/* ---------- QA ---------- */

export interface DatasetRow {
  input: string
  expected: string
  context?: string
}

export interface Dataset {
  id: string
  tenantId: string
  name: string
  language: Language
  source: 'seeded' | 'upload'
  rows: DatasetRow[]
  createdById: string
  createdAt: string
}

export type TestType = 'functional' | 'evaluation' | 'load' | 'comparison'
export type QaMetric = 'accuracy' | 'faithfulness' | 'relevance' | 'toxicity' | 'latencyP95'
export type TestSchedule = 'manual' | 'daily' | 'on_new_environment'

export interface LoadProfile {
  /** Steady (concurrent) users. */
  vus: number
  /** Which load test this configuration runs. Older configurations have none and run as Soak. */
  testType?: LoadTestType
  /** Highest number of users; older configurations have none and use `vus`. */
  peakUsers?: number
  rampUpSec: number
  durationMin: number
  targetRps: number
}

export interface TestConfigSpec {
  name: string
  projectId: string
  type: TestType
  datasetId: string
  languages: Language[]
  temperature: number
  maxTokens: number
  systemPrompt: string
  /** Pass thresholds. Scores are 0–1 (toxicity: at most), latency in ms (at most). */
  thresholds: Record<QaMetric, number>
  metrics: QaMetric[]
  load: LoadProfile | null
  schedule: TestSchedule
  notifyOnFailure: boolean
}

export interface TestConfigVersion {
  version: number
  spec: TestConfigSpec
  at: string
  byId: string
  summary: string
}

export interface TestConfig {
  id: string
  tenantId: string
  archived: boolean
  versions: TestConfigVersion[]
  createdAt: string
}

export interface PromptResult {
  input: string
  expected: string
  output: string
  scores: Record<'accuracy' | 'faithfulness' | 'relevance' | 'toxicity', number>
  latencyMs: number
  tokens: number
  passed: boolean
}

export interface ModelSummary {
  modelId: string
  accuracy: number
  faithfulness: number
  relevance: number
  toxicity: number
  latencyP50: number
  latencyP95: number
  tokens: number
  costCredits: number
  passRate: number
  passed: boolean
  results: PromptResult[]
}

export type QaRunKind = 'single' | 'comparison' | 'functional' | 'load'

export interface QaRun {
  id: string
  tenantId: string
  projectId: string
  configId: string | null
  configVersion: number | null
  kind: QaRunKind
  envId: string | null
  actorId: string
  at: string
  title: string
  passed: boolean
  models: ModelSummary[]
  /** Load runs keep their headline numbers here. */
  load?: { vus: number; rps: number; p95: number; errorPct: number }
  /** The full load test run, for runs started from the load testing workspace. */
  loadRunId?: string
}

/* ---------- infrastructure providers ---------- */

export type GpuType = 'T4' | 'L4' | 'A10' | 'A100'
export type InfraProviderType = 'public_cloud' | 'indian_cloud' | 'on_premise'
export type AiService = 'bedrock' | 'azure_openai' | 'vertex'

export interface Region {
  id: string
  name: string
  indiaResident: boolean
  gpuTypes: GpuType[]
  /** Regional price relative to the rate card (1 = the card's own price). */
  priceFactor?: number
  /** Instance types offered in this region; all of the card's types when unset. */
  instanceTypeIds?: string[]
}

export type InstanceFamily = 'burstable' | 'general' | 'compute' | 'memory' | 'gpu'

export interface InstanceType {
  id: string
  name: string
  vcpu: number
  ramGb: number
  gpuType: GpuType | 'none'
  gpuCount: number
  /** ₹ per hour */
  hourlyRate: number
  /** Optional detail shown when sizing load-testing environments. */
  family?: InstanceFamily
  arch?: 'x86' | 'arm'
  /** Network bandwidth, up to this many Gbps. */
  networkGbps?: number
  /** Storage option, e.g. "EBS only" or "1 × 150 GB NVMe SSD". */
  storage?: string
  /** Dedicated bandwidth to network-attached storage, up to this many Gbps. */
  ebsGbps?: number
}

export interface RateCard {
  version: number
  /** YYYY-MM-DD */
  effectiveFrom: string
  source: string
  publishedAt: string
  publishedById: string
  instanceTypes: InstanceType[]
  /** ₹ per GB-month */
  storageRate: number
  /** ₹ per GB */
  egressRate: number
  platformFeePct: number
  ngoDiscountPct: number
  gstPct: number
}

export interface InfraProvider {
  id: string
  name: string
  code: string
  type: InfraProviderType
  logoUrl?: string
  status: 'active' | 'disabled'
  regions: Region[]
  rateCards: RateCard[]
  aiServices: AiService[]
  maxGpus: number
  allowedTenants: 'all' | string[]
  createdAt: string
}

/* ---------- provider access ---------- */

export interface ProviderApproval {
  providerId: string
  regionIds: string[]
  /** Monthly budget cap, in credits (₹). */
  budgetCap: number
  approvedAt: string
  approvedById: string
  requestId: string | null
  status: 'approved' | 'revoked'
  revokedAt?: string
  /** Revoked while environments still ran on it; they are flagged to move. */
  migrateLater?: boolean
}

export type ProviderWorkload = 'development' | 'testing' | 'gpu' | 'pilot'

export type ProviderRequestStatus =
  | 'submitted'
  | 'under_review'
  | 'escalated'
  | 'changes_requested'
  | 'resubmitted'
  | 'approved'
  | 'rejected'
  | 'revoked'
  | 'cancelled'

export interface ProviderRequestEvent {
  status: ProviderRequestStatus
  at: string
  actorId: string
  actorRole: ActorRole
  comment?: string
}

export interface ProviderRequest {
  id: string
  tenantId: string
  requesterId: string
  raisedByRole: Role
  providerId: string
  regionIds: string[]
  justification: string
  workloads: ProviderWorkload[]
  expectedMonthlySpend: number
  requestedCap: number
  dataClassification: DataClassification
  status: ProviderRequestStatus
  history: ProviderRequestEvent[]
  createdAt: string
  updatedAt: string
}

/* ---------- deployments (project ↔ environment) ---------- */

export type Runtime = 'node' | 'python' | 'docker' | 'static'
export type ProcessManager = 'systemd' | 'pm2' | 'compose' | 'kubernetes'
export type DeploymentStatus = 'not_deployed' | 'deploying' | 'running' | 'failed' | 'stopped'
export type DeployStepKey = 'connect' | 'runtime' | 'clone' | 'env' | 'install' | 'build' | 'pre' | 'service' | 'start' | 'nginx' | 'health' | 'post' | 'logs'
/** How a project reaches a service-type capability the environment doesn't host. */
export type ServiceAccess = 'environment' | 'platform' | 'external'

export type ComponentKind = 'frontend' | 'backend' | 'worker' | 'database' | 'cache'

/** One part of a multi-tier service: pods on the environment's cluster, or a managed cloud service. */
export interface ServiceComponent {
  key: string
  kind: ComponentKind
  name: string
  hosting: 'environment' | 'managed'
  /* environment-hosted */
  runtime?: Runtime
  command?: string
  port?: number
  /** Kubernetes pods at rest; maxReplicas is the autoscaler's limit. */
  replicas?: number
  maxReplicas?: number
  /** What the autoscaler watches, e.g. "CPU above 70%" or "queue length". */
  scaleOn?: string
  limits?: { vcpu: number; ramGb: number }
  /** Path the load balancer routes to this part. */
  ingressPath?: string
  /** Worker processes per pod (Celery). */
  concurrency?: number
  /* managed */
  service?: string
  instanceClass?: string
  engineVersion?: string
  storageGb?: number
  maxConnections?: number
  multiAz?: boolean
}
export type DeployStepStatus = 'pending' | 'running' | 'ok' | 'failed' | 'skipped'

export type DeploymentSource = { kind: 'git'; repoUrl: string; branch: string } | { kind: 'upload'; fileName: string }

export interface EnvVar {
  key: string
  value: string
}

export interface DeploymentConfig {
  runtime: Runtime
  /** '20' for Node.js, '3.11' for Python; empty for Docker and static sites. */
  runtimeVersion: string
  source: DeploymentSource
  installCmd: string
  buildCmd: string
  startCmd: string
  processManager: ProcessManager
  port: number
  basePath: string
  domain: string
  env: EnvVar[]
  healthPath: string
  healthStatus: number
  limits: { vcpu: number; ramGb: number }
  /** Catalog item ids (models, speech, vector DBs, frameworks) this project needs on the environment. */
  dependencies: string[]
  preDeployCmd: string
  postDeployCmd: string
  /** Service capabilities the environment lacks, reached through the platform or an external service instead. */
  serviceAccess: Record<string, ServiceAccess>
  /** Version chosen when the project and the environment pin different versions of the same capability. */
  capabilityChoice: Record<string, string>
  /** Parts of a multi-tier service. Absent for single-process deployments. */
  components?: ServiceComponent[]
}

export interface DeployLogLine {
  at: string
  level: 'INFO' | 'WARN' | 'ERROR'
  text: string
}

export interface DeployRun {
  id: string
  version: number
  startedAt: string
  finishedAt: string | null
  actorId: string
  steps: { key: DeployStepKey; status: DeployStepStatus }[]
  log: DeployLogLine[]
  failedStep: DeployStepKey | null
  error: string | null
}

export interface DeploymentVersion {
  version: number
  config: DeploymentConfig
  at: string
  byId: string
  commit: string
  status: 'running' | 'failed' | 'superseded' | 'rolled_back'
  note?: string
}

export interface Deployment {
  id: string
  tenantId: string
  envId: string
  projectId: string
  /** Slug used for the systemd unit, PM2 app and compose service. */
  serviceName: string
  config: DeploymentConfig
  status: DeploymentStatus
  lastRun: DeployRun | null
  history: DeploymentVersion[]
  createdAt: string
  updatedAt: string
  /** Simulated live usage while running. */
  usage: { cpuPct: number; ramGb: number }
  /** Seeded misconfiguration: the build fails until the install or build command changes. */
  breakBuild?: boolean
  /** Stopped because the environment stopped; restarts with it. */
  stoppedWithEnv?: boolean
}

/* ---------- load testing ---------- */

export type LoadTargetKind = 'api' | 'bot'
export type LoadPlatform = 'kubernetes' | 'docker'

export interface LoadScaling {
  minPods: number
  maxPods: number
  /** The HorizontalPodAutoscaler adds pods when average CPU passes this. */
  hpaCpuPct: number
  podVcpu: number
  podRamGb: number
  nodeAutoscaling: boolean
  maxNodes: number
}

export interface LoadNetwork {
  vpcCidr: string
  subnet: 'public' | 'private'
  loadBalancer: 'application' | 'network'
  publicEndpoint: boolean
  /** Comma-separated CIDR ranges allowed to reach the endpoint. */
  allowedCidrs: string
}

/** Asked when a load-testing environment is requested. */
export interface LoadTestSetup {
  targetKind: LoadTargetKind
  /** Project deployed and tested on the environment; empty until chosen. */
  targetProjectId: string
  platform: LoadPlatform
  scaling: LoadScaling
  network: LoadNetwork
  expectedPeakUsers: number
  afterTesting: 'retain' | 'deprovision'
  deprovisionAfterHours: number
}

export type LoadTestType = 'soak' | 'stress' | 'capacity' | 'spike' | 'scalability'
export type LoadPhase = 'ramp_up' | 'steady' | 'peak' | 'ramp_down'
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE'
export type LoadHealth = 'healthy' | 'warning' | 'insufficient'

export interface LoadEndpoint {
  method: HttpMethod
  path: string
  /** Share of traffic, relative to the other endpoints. */
  weight: number
}

/** Asked each time a load test is run. Phase lengths are in seconds of simulated time. */
export interface LoadTestConfig {
  type: LoadTestType
  targetKind: LoadTargetKind
  /** Project whose deployment is tested; empty for the environment's model API. */
  targetProjectId: string
  baseUrl: string
  endpoints: LoadEndpoint[]
  bots: { count: number; turns: number; prompts: string }
  auth: { kind: 'none' | 'api_key' | 'bearer' | 'basic'; header: string; secretRef: string }
  /** One "Name: value" header per line. */
  headers: string
  body: string
  testData: { fileName: string; rows: number } | null
  startUsers: number
  concurrentUsers: number
  peakUsers: number
  /** 0 means no limit. */
  rpsLimit: number
  thinkTimeMs: number
  rampUpSec: number
  steadySec: number
  peakSec: number
  rampDownSec: number
  targetP95Ms: number
  maxErrorPct: number
  /** 0 means no throughput target. */
  targetRps: number
}

export interface LoadPoint {
  /** Simulated seconds since the start. */
  t: number
  phase: LoadPhase
  users: number
  rps: number
  requests: number
  failed: number
  avg: number
  min: number
  max: number
  p50: number
  p90: number
  p95: number
  p99: number
  errorPct: number
  cpu: number
  mem: number
  netMbps: number
  disk: number
  pods: number
  nodes: number
  restarts: number
  healthyNodes: number
}

export interface LoadScalingEvent {
  t: number
  kind: 'pods_up' | 'pods_down' | 'node_added' | 'restart' | 'unhealthy' | 'at_max'
  text: string
}

/** The infrastructure a run used, kept with the run so later changes don't rewrite history. */
export interface LoadInfraSnapshot {
  providerId: string
  regionId: string
  instanceTypeId: string
  instanceName: string
  family: InstanceFamily
  arch: 'x86' | 'arm'
  vcpu: number
  ramGb: number
  gpuType: GpuType | 'none'
  instanceCount: number
  platform: LoadPlatform
  scaling: LoadScaling
  storageGb: number
  monthlyCost: number
  /** Parts of a multi-tier service (frontend, API, workers, managed database), when the target has them. */
  components?: ServiceComponent[]
}

export interface LoadSummary {
  totalRequests: number
  successful: number
  failed: number
  peakRps: number
  steadyRps: number
  avgMs: number
  minMs: number
  maxMs: number
  p50: number
  p90: number
  p95: number
  p99: number
  steadyP95: number
  peakP95: number
  errorPct: number
  peakUsers: number
  /** Most users served within the p95 and error targets. */
  maxUsersWithinTarget: number
  maxCpu: number
  avgCpu: number
  maxMem: number
  memGrowth: number
  maxPods: number
  maxNodes: number
  restarts: number
}

export interface LoadRecommendation {
  title: string
  detail: string
  spec: EnvSpec
  /** Simulated p95 and error rate on the recommended setup. */
  expectedP95Ms: number
  expectedErrorPct: number
  expectedHealth: LoadHealth
  extraMonthlyCost: number
  /** Changes that add no infrastructure apply straight away. */
  addsInfrastructure: boolean
}

export interface LoadAssessment {
  health: LoadHealth
  headline: string
  bottlenecks: { severity: 'critical' | 'warning'; text: string }[]
  recommendations: LoadRecommendation[]
}

export interface LoadTestRun {
  id: string
  tenantId: string
  envId: string
  projectId: string
  actorId: string
  actorRole: Role
  startedAt: string
  finishedAt: string | null
  status: 'running' | 'completed' | 'stopped'
  ticksDone: number
  config: LoadTestConfig
  infra: LoadInfraSnapshot
  points: LoadPoint[]
  events: LoadScalingEvent[]
  summary: LoadSummary | null
  assessment: LoadAssessment | null
  upgradeRequestId?: string
  /** A recommendation that needed no new infrastructure and was applied straight away. */
  appliedChange?: string
  /** Why a run ended early. */
  stopReason?: string
}
