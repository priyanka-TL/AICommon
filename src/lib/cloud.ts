import type { InfraProvider, InstanceFamily, InstanceType, LoadPlatform, LoadTestSetup } from '@/data/types'

/** Load-testing environments run on the three public clouds only. */
export const LOAD_TEST_PROVIDER_IDS = ['ip-aws', 'ip-azure', 'ip-gcp']

export const isLoadTestProvider = (providerId: string) => LOAD_TEST_PROVIDER_IDS.includes(providerId)

interface CloudNames {
  kubernetes: string
  vm: string
  network: string
  disk: string
  lb: { application: string; network: string }
  region: Record<string, string>
}

const NAMES: Record<string, CloudNames> = {
  'ip-aws': {
    kubernetes: 'Amazon EKS',
    vm: 'Amazon EC2',
    network: 'VPC',
    disk: 'EBS gp3',
    lb: { application: 'Application Load Balancer (ALB)', network: 'Network Load Balancer (NLB)' },
    region: { 'aws-mum': 'ap-south-1', 'aws-hyd': 'ap-south-2', 'aws-sin': 'ap-southeast-1' },
  },
  'ip-azure': {
    kubernetes: 'Azure Kubernetes Service (AKS)',
    vm: 'Azure Virtual Machines',
    network: 'VNet',
    disk: 'Premium SSD managed disk',
    lb: { application: 'Application Gateway', network: 'Azure Load Balancer' },
    region: { 'azr-cin': 'centralindia', 'azr-sin': 'southindia', 'azr-sea': 'southeastasia' },
  },
  'ip-gcp': {
    kubernetes: 'Google Kubernetes Engine (GKE)',
    vm: 'Compute Engine',
    network: 'VPC network',
    disk: 'Persistent Disk (balanced)',
    lb: { application: 'External Application Load Balancer', network: 'External Network Load Balancer' },
    region: { 'gcp-mum': 'asia-south1', 'gcp-del': 'asia-south2', 'gcp-sin': 'asia-southeast1' },
  },
}

const FALLBACK: CloudNames = {
  kubernetes: 'Managed Kubernetes',
  vm: 'Virtual machines',
  network: 'Private network',
  disk: 'SSD volume',
  lb: { application: 'Application load balancer', network: 'Network load balancer' },
  region: {},
}

export const cloudNames = (providerId: string) => NAMES[providerId] ?? FALLBACK

/** "Amazon EKS" or "Docker on Amazon EC2". */
export function platformLabel(providerId: string, platform: LoadPlatform) {
  const n = cloudNames(providerId)
  return platform === 'kubernetes' ? n.kubernetes : `Docker on ${n.vm}`
}

/** Short platform name for tables: EKS, AKS, GKE or Docker. */
export function platformShort(providerId: string, platform: LoadPlatform) {
  if (platform === 'docker') return 'Docker'
  return { 'ip-aws': 'EKS', 'ip-azure': 'AKS', 'ip-gcp': 'GKE' }[providerId] ?? 'Kubernetes'
}

export const regionCode = (providerId: string, regionId: string) => cloudNames(providerId).region[regionId] ?? ''

export const FAMILY_LABELS: Record<InstanceFamily, string> = {
  burstable: 'Burstable',
  general: 'General purpose',
  compute: 'Compute optimised',
  memory: 'Memory optimised',
  gpu: 'GPU',
}

export const FAMILY_ORDER: InstanceFamily[] = ['general', 'burstable', 'compute', 'memory', 'gpu']

/** Family for instance types published without one. */
export function familyOf(it: Pick<InstanceType, 'family' | 'gpuType' | 'name'>): InstanceFamily {
  if (it.family) return it.family
  if (it.gpuType !== 'none') return 'gpu'
  const n = it.name.toLowerCase()
  if (/^(t3|t4g|b\d|e2-medium)/.test(n)) return 'burstable'
  if (/^(c\d|f\d|c2-)/.test(n)) return 'compute'
  if (/^(r\d|e\d|m\d-ultramem)/.test(n)) return 'memory'
  return 'general'
}

export const archOf = (it: Pick<InstanceType, 'arch'>) => it.arch ?? 'x86'

/** Defaults for the "Load test setup" step. */
export const DEFAULT_LOAD_SETUP: LoadTestSetup = {
  targetKind: 'api',
  targetProjectId: '',
  platform: 'kubernetes',
  scaling: { minPods: 2, maxPods: 8, hpaCpuPct: 70, podVcpu: 1, podRamGb: 2, nodeAutoscaling: true, maxNodes: 4 },
  network: { vpcCidr: '10.20.0.0/16', subnet: 'private', loadBalancer: 'application', publicEndpoint: true, allowedCidrs: '0.0.0.0/0' },
  expectedPeakUsers: 200,
  afterTesting: 'deprovision',
  deprovisionAfterHours: 2,
}

export const POD_SIZES: { vcpu: number; ramGb: number }[] = [
  { vcpu: 0.5, ramGb: 1 },
  { vcpu: 1, ramGb: 2 },
  { vcpu: 2, ramGb: 4 },
  { vcpu: 4, ramGb: 8 },
]

export const DEPROVISION_HOURS = [1, 2, 4, 8, 24]

/** Valid IPv4 CIDR with a prefix between /8 and /28. */
export function isCidr(value: string) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/.exec(value.trim())
  if (!m) return false
  const octets = m.slice(1, 5).map(Number)
  const prefix = Number(m[5])
  return octets.every((o) => o >= 0 && o <= 255) && prefix >= 0 && prefix <= 32
}

/** Problems with a setup, keyed by field, for the wizard. */
export function setupProblems(setup: LoadTestSetup, nodes: number, projectIds: string[]): Partial<Record<'target' | 'pods' | 'nodes' | 'cidr' | 'allowed' | 'peak', string>> {
  const e: Partial<Record<'target' | 'pods' | 'nodes' | 'cidr' | 'allowed' | 'peak', string>> = {}
  if (!setup.targetProjectId) e.target = projectIds.length ? 'Choose the project to deploy and test.' : 'Add the project to test on the Purpose step, then choose it here.'
  else if (!projectIds.includes(setup.targetProjectId)) e.target = 'The project to test must be one of the projects on the Purpose step.'
  if (setup.platform === 'kubernetes') {
    const s = setup.scaling
    if (s.minPods < 1) e.pods = 'Run at least one pod.'
    else if (s.minPods > s.maxPods) e.pods = 'The minimum number of pods can’t be more than the maximum.'
    if (s.nodeAutoscaling && s.maxNodes < nodes) e.nodes = `The node limit must be at least the ${nodes} nodes on the Compute step.`
  }
  if (!isCidr(setup.network.vpcCidr)) e.cidr = 'Enter a private range such as 10.20.0.0/16.'
  if (setup.network.publicEndpoint) {
    const ranges = setup.network.allowedCidrs.split(',').map((x) => x.trim()).filter(Boolean)
    if (!ranges.length || ranges.some((r) => !isCidr(r))) e.allowed = 'Enter one or more ranges such as 0.0.0.0/0 or 203.0.113.0/24, separated by commas.'
  }
  if (!(setup.expectedPeakUsers >= 1)) e.peak = 'Enter how many people you expect at the busiest time.'
  return e
}

/** Load-testing providers a tenant can see in the wizard, keeping the platform's order. */
export const loadTestProviders = (providers: InfraProvider[]) => providers.filter((p) => isLoadTestProvider(p.id))
