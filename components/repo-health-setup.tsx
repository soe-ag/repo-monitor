'use client'

import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { ExclamationTriangleIcon, Link2Icon, ReloadIcon, TrashIcon } from '@radix-ui/react-icons'
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  CircleHelp,
  Filter,
  GitBranch,
  SlidersHorizontal,
  ShieldCheck,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { ModeToggle } from '@/components/mode-toggle'
import {
  getDemoRepositories,
  recordDemoScan,
  saveDemoRepositories,
} from '@/components/demo-repositories'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import {
  MAX_SCAN_SELECTION,
  checklistLabels,
  getEligiblePackageUpdates,
  getRepositoryDisplayName,
  getRequiredChecklistFailures,
  getStackLogos,
  hasRequiredChecklistAttention,
  isOptionalChecklistFinding,
  isRepositoryHealthy,
  normalizeSvglRoute,
  sortOptions,
  type ConnectionState,
  type ConnectionStatus,
  type DashboardFilter,
  type HealthStatus,
  type LatestCommitBuildStatus,
  type LatestDeploymentStatus,
  type PackageManager,
  type RepositoryHealthCard,
  type ScanActivity,
  type SortOption,
  type SvglApiEntry,
} from '@/components/repo-health-model'

function packageManagerBadgeClass(packageManager: PackageManager | undefined) {
  if (packageManager === 'npm') {
    return 'border-orange-200 bg-orange-100 dark:border-orange-700 dark:bg-orange-900'
  }
  if (packageManager === 'pnpm') {
    return 'border-sky-200 bg-sky-100 dark:border-sky-700 dark:bg-sky-900'
  }
  return undefined
}

function buildStatusLabel(status: LatestCommitBuildStatus) {
  return status === 'passing' ? 'Build passed' : 'Build failed'
}

function BuildStatusIcon({ status }: { status: LatestCommitBuildStatus }) {
  if (status === 'passing') {
    return <CheckCircle2 className="size-4 text-emerald-500" aria-hidden />
  }
  return <AlertTriangle className="size-4 text-red-500" aria-hidden />
}

function deploymentStatusLabel(status: LatestDeploymentStatus) {
  return status === 'deployed' ? 'Deployed' : 'Not deployed'
}

function DeploymentStatusIcon({ status }: { status: LatestDeploymentStatus }) {
  if (status === 'deployed') {
    return <CheckCircle2 className="size-4 text-emerald-500" aria-hidden />
  }
  return <AlertTriangle className="size-4 text-red-500" aria-hidden />
}

function ChecklistStatusIcon({
  status,
  optional = false,
}: {
  status: HealthStatus
  optional?: boolean
}) {
  if (optional && status !== 'ok') {
    return <CircleHelp className="size-4 text-muted-foreground" aria-hidden />
  }
  if (status === 'ok') {
    return <CheckCircle2 className="size-4 text-emerald-500" aria-hidden />
  }
  if (status === 'error') {
    return <AlertTriangle className="size-4 text-red-500" aria-hidden />
  }
  if (status === 'warning' || status === 'missing' || status === 'stale') {
    return <AlertTriangle className="size-4 text-amber-500" aria-hidden />
  }
  return <CircleHelp className="size-4 text-muted-foreground" aria-hidden />
}

function FilterGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="space-y-2">
      <legend className="font-semibold text-foreground">{title}</legend>
      {children}
    </fieldset>
  )
}

function FilterCheckbox({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange: () => void
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-muted-foreground">
      <input type="checkbox" checked={checked} onChange={onChange} className="size-4 accent-foreground" />
      <span>{label}</span>
    </label>
  )
}

export function RepoHealthSetup() {
  const pathname = usePathname()
  const currentYear = new Date().getFullYear()
  const [pat, setPat] = useState('')
  const [demoMode, setDemoMode] = useState(false)
  const demoModeRef = useRef(false)
  const [filter, setFilter] = useState<DashboardFilter>('all')
  const [sortBy, setSortBy] = useState<SortOption>('updated-desc')
  const [customFilters, setCustomFilters] = useState({
    scanned: false,
    notScanned: false,
    npm: false,
    pnpm: false,
    hasPackageJson: false,
    needsAttention: false,
    private: false,
    public: false,
    years: [] as number[],
  })
  const [appliedCustomFilters, setAppliedCustomFilters] = useState(customFilters)
  const [connectionState, setConnectionState] = useState<ConnectionState | null>(null)
  const [repositories, setRepositories] = useState<RepositoryHealthCard[]>([])
  const [message, setMessage] = useState<string | null>(null)
  const [repositoriesError, setRepositoriesError] = useState<string | null>(null)
  const [detailRepository, setDetailRepository] = useState<RepositoryHealthCard | null>(null)
  const [detailOpen, setDetailOpen] = useState(false)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [scanActivity, setScanActivity] = useState<ScanActivity | null>(null)
  const [selectedRepositoryIds, setSelectedRepositoryIds] = useState<string[]>([])
  const [svglMap, setSvglMap] = useState<Record<string, string>>({})
  const pollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const [loadingState, setLoadingState] = useState({
    connecting: false,
    deletingConnection: false,
    loadingConnection: true,
    loadingRepositories: true,
    refreshingRepositories: false,
    scanningAll: false,
    scanningSingle: '',
  })
  const isScanBusy =
    loadingState.scanningAll ||
    Boolean(loadingState.scanningSingle)

  const connectionBadge = useMemo(() => {
    if (demoMode) {
      return { text: 'demo', variant: 'outline' as const }
    }
    if (!connectionState) {
      return { text: 'loading', variant: 'secondary' as const }
    }
    if (connectionState.status === 'connected') {
      return { text: 'connected', variant: 'default' as const }
    }
    if (connectionState.status === 'rate-limited') {
      return { text: 'rate-limited', variant: 'outline' as const }
    }
    return { text: 'invalid', variant: 'destructive' as const }
  }, [connectionState, demoMode])

  useEffect(() => {
    const timeout = window.setTimeout(() => setAppliedCustomFilters(customFilters), 250)
    return () => window.clearTimeout(timeout)
  }, [customFilters])

  const filteredRepositories = useMemo(() => {
    if (filter === 'all') return repositories
    const selected = appliedCustomFilters
    const packageManagers = [selected.npm && 'npm', selected.pnpm && 'pnpm'].filter(Boolean)
    const visibilities = [selected.private && 'private', selected.public && 'public'].filter(Boolean)
    const scanStates = [selected.scanned, selected.notScanned].filter(Boolean)

    return repositories.filter((repository) => {
      if (scanStates.length > 0 && !scanStates.includes(Boolean(repository.lastScanAt))) return false
      if (
        packageManagers.length > 0 &&
        !packageManagers.includes(repository.packageManager as PackageManager)
      )
        return false
      if (selected.hasPackageJson && repository.hasPackageJson !== true) return false
      if (selected.needsAttention && !hasRequiredChecklistAttention(repository)) return false
      if (visibilities.length > 0 && !visibilities.includes(repository.visibility)) return false
      if (selected.years.length > 0) {
        const createdYear = repository.githubCreatedAt
          ? new Date(repository.githubCreatedAt).getFullYear()
          : null
        if (!createdYear || !selected.years.includes(createdYear)) return false
      }
      return true
    })
  }, [appliedCustomFilters, filter, repositories])

  const sortedRepositories = useMemo(() => {
    const list = [...filteredRepositories]
    if (sortBy === 'alphabetical') {
      return list.sort((a, b) => a.fullName.localeCompare(b.fullName))
    }
    if (sortBy === 'created-desc') {
      return list.sort((a, b) => {
        const aCreated = a.githubCreatedAt ?? a._creationTime
        const bCreated = b.githubCreatedAt ?? b._creationTime
        return bCreated - aCreated
      })
    }
    if (sortBy === 'created-asc') {
      return list.sort((a, b) => {
        const aCreated = a.githubCreatedAt ?? a._creationTime
        const bCreated = b.githubCreatedAt ?? b._creationTime
        return aCreated - bCreated
      })
    }
    return list.sort((a, b) => {
      const aUpdated = a.pushedAt ?? a.githubUpdatedAt ?? a.lastScanAt ?? 0
      const bUpdated = b.pushedAt ?? b.githubUpdatedAt ?? b.lastScanAt ?? 0
      return bUpdated - aUpdated
    })
  }, [filteredRepositories, sortBy])

  const checklistStats = useMemo(() => {
    const scannedRepositories = repositories.filter((repository) => Boolean(repository.lastScanAt))
    const failed = scannedRepositories.filter(hasRequiredChecklistAttention).length
    return { passed: scannedRepositories.length - failed, failed }
  }, [repositories])

  const lastScanAllRunAt = useMemo(() => {
    const latest = repositories.reduce<number>(
      (maxTimestamp, repository) => Math.max(maxTimestamp, repository.lastScanAt ?? 0),
      0
    )
    return latest > 0 ? latest : null
  }, [repositories])

  const availableYears = useMemo(
    () => Array.from({ length: Math.max(1, currentYear - 2022 + 1) }, (_, index) => currentYear - index),
    [currentYear]
  )

  function toggleCustomFilter(key: keyof Omit<typeof customFilters, 'years'>) {
    setCustomFilters((previous) => ({ ...previous, [key]: !previous[key] }))
  }

  function toggleCustomYear(year: number) {
    setCustomFilters((previous) => ({
      ...previous,
      years: previous.years.includes(year)
        ? previous.years.filter((value) => value !== year)
        : [...previous.years, year].sort((a, b) => b - a),
    }))
  }

  function clearCustomFilters() {
    setCustomFilters({
      scanned: false,
      notScanned: false,
      npm: false,
      pnpm: false,
      hasPackageJson: false,
      needsAttention: false,
      private: false,
      public: false,
      years: [],
    })
  }

  useEffect(() => {
    // `usePathname` can be null while the router initializes (and in isolated
    // component renders). Treat that as the home page until a pathname exists.
    if (pathname && pathname !== '/') return
    if (window.sessionStorage.getItem('repo-monitor-demo-mode') === 'true') {
      demoModeRef.current = true
      // Hydrating demo-mode state from sessionStorage on mount; sessionStorage
      // is only available client-side, so this cannot move into initial state.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setDemoMode(true)
      setConnectionState(null)
      setRepositories(getDemoRepositories())
      setLoadingState((previous) => ({
        ...previous,
        loadingConnection: false,
        loadingRepositories: false,
      }))
      void loadSvglCatalog()
      return () => {
        if (pollIntervalRef.current) clearInterval(pollIntervalRef.current)
      }
    }
    void loadConnection()
    void loadRepositories()
    void loadSvglCatalog()

    return () => {
      if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current)
      }
    }
  }, [pathname])

  async function loadSvglCatalog() {
    try {
      const response = await fetch('https://api.svgl.app?limit=1500')
      if (!response.ok) {
        return
      }
      const payload = (await response.json()) as SvglApiEntry[]
      const entries: Record<string, string> = {}
      for (const item of payload) {
        const normalizedRoute = normalizeSvglRoute(item.route)
        if (!normalizedRoute) {
          continue
        }
        entries[item.title.toLowerCase()] = normalizedRoute
      }
      setSvglMap(entries)
    } catch {
      // Ignore external logo API errors and keep dashboard functional.
    }
  }

  async function loadConnection() {
    setLoadingState((prev) => ({ ...prev, loadingConnection: true }))
    const response = await fetch('/api/github-connection')
    if (demoModeRef.current) return
    const payload = (await response.json()) as ConnectionState | { error: string }
    if ('error' in payload) {
      setMessage(payload.error ?? 'GitHub connection failed')
    } else {
      setConnectionState(payload)

      const isMissingAccountProfile =
        payload.connected &&
        !payload.accountLogin &&
        !payload.accountName &&
        !payload.accountAvatarUrl &&
        !payload.accountHtmlUrl

      if (isMissingAccountProfile) {
        const refreshResponse = await fetch('/api/github-connection', { method: 'PUT' })
        const refreshedPayload = (await refreshResponse.json()) as
          ConnectionState | { error: string }
        if (!('error' in refreshedPayload)) {
          setConnectionState(refreshedPayload)
        }
      }
    }
    setLoadingState((prev) => ({ ...prev, loadingConnection: false }))
  }

  async function loadRepositories() {
    setLoadingState((prev) => ({ ...prev, loadingRepositories: true }))
    setRepositoriesError(null)
    const response = await fetch('/api/scans')
    if (demoModeRef.current) return
    const payload = (await response.json()) as RepositoryHealthCard[] | { error: string }
    if ('error' in payload) {
      setRepositories([])
      setRepositoriesError(payload.error)
      setSelectedRepositoryIds([])
    } else {
      setRepositories(payload)
      setSelectedRepositoryIds((previous) => {
        const existingIds = new Set(payload.map((repository) => repository._id))
        const filteredPrevious = previous.filter((repositoryId) => existingIds.has(repositoryId))
        return filteredPrevious
      })
    }
    setLoadingState((prev) => ({ ...prev, loadingRepositories: false }))
  }

  function enterDemoMode() {
    window.sessionStorage.setItem('repo-monitor-demo-mode', 'true')
    demoModeRef.current = true
    setDemoMode(true)
    setConnectionState(null)
    setRepositories(getDemoRepositories())
    setSelectedRepositoryIds([])
    setMessage(null)
    setRepositoriesError(null)
    setScanActivity(null)
    setLoadingState({
      connecting: false,
      deletingConnection: false,
      loadingConnection: false,
      loadingRepositories: false,
      refreshingRepositories: false,
      scanningAll: false,
      scanningSingle: '',
    })
  }

  async function runDemoScan(repositoryIds: string[], mode: 'all' | 'single') {
    const selectedIds = repositoryIds.slice(0, MAX_SCAN_SELECTION)
    const totalCount = selectedIds.length
    const startedAt = Date.now()
    const selectedSet = new Set(selectedIds)
    let nextRepositories = [...repositories]

    setMessage(null)
    setLoadingState((previous) => ({
      ...previous,
      scanningAll: mode === 'all',
      scanningSingle: mode === 'single' ? selectedIds[0] ?? '' : '',
    }))
    setScanActivity({
      mode,
      status: 'running',
      startedAt,
      selectedRepositoryIds: selectedIds,
      repositoryId: mode === 'single' ? selectedIds[0] : undefined,
      repositoryName:
        mode === 'single'
          ? getRepositoryDisplayName(repositories.find((repo) => repo._id === selectedIds[0])?.fullName ?? 'sample repository')
          : undefined,
      currentRepositoryName: getRepositoryDisplayName(
        repositories.find((repo) => repo._id === selectedIds[0])?.fullName ?? 'sample repository'
      ),
      processedCount: 0,
      totalCount,
    })

    for (const [index, repositoryId] of selectedIds.entries()) {
      const repository = nextRepositories.find((repo) => repo._id === repositoryId)
      if (!repository) continue
      setScanActivity((previous) => previous ? {
        ...previous,
        processedCount: index,
        currentRepositoryName: getRepositoryDisplayName(repository.fullName),
      } : previous)
      await new Promise((resolve) => window.setTimeout(resolve, 650))
      const scannedAt = Date.now()
      const updatedRepository = { ...repository, lastScanAt: scannedAt }
      nextRepositories = nextRepositories.map((repo) => repo._id === repositoryId ? updatedRepository : repo)
      setRepositories(nextRepositories)
      saveDemoRepositories(nextRepositories)
      recordDemoScan(updatedRepository, scannedAt)
    }

    setScanActivity((previous) => previous ? {
      ...previous,
      status: 'completed',
      processedCount: totalCount,
      currentRepositoryName: undefined,
      lastCheckedAt: Date.now(),
    } : previous)
    setMessage(`Demo scan completed for ${selectedIds.length} sample ${selectedIds.length === 1 ? 'repository' : 'repositories'}. No GitHub or backend requests were made.`)
    setLoadingState((previous) => ({ ...previous, scanningAll: false, scanningSingle: '' }))
  }

  function exitDemoMode() {
    window.sessionStorage.removeItem('repo-monitor-demo-mode')
    demoModeRef.current = false
    setDemoMode(false)
    setRepositories([])
    setConnectionState(null)
    setLoadingState((previous) => ({
      ...previous,
      loadingConnection: true,
      loadingRepositories: true,
    }))
    void loadConnection()
    void loadRepositories()
  }

  async function refreshRepositories() {
    setLoadingState((prev) => ({ ...prev, refreshingRepositories: true }))
    setMessage(null)

    try {
      const response = await fetch('/api/repositories', { method: 'PUT' })
      const payload = (await response.json()) as
        { ok: true; repositoryCount: number } | { ok: false; message?: string } | { error: string }

      if ('error' in payload || !payload.ok) {
        setMessage(
          'error' in payload
            ? payload.error
            : (payload.message ?? 'Failed to refresh repository list')
        )
        return
      }

      await loadRepositories()
      setMessage(
        `Repository list refreshed. ${payload.repositoryCount} ${
          payload.repositoryCount === 1 ? 'repository' : 'repositories'
        } found.`
      )
    } catch {
      setMessage('Failed to refresh repository list')
    } finally {
      setLoadingState((prev) => ({ ...prev, refreshingRepositories: false }))
    }
  }

  async function pollQueuedScans(targetRepositoryId?: string, repositoryIds?: string[]) {
    if (pollIntervalRef.current) {
      clearInterval(pollIntervalRef.current)
      pollIntervalRef.current = null
    }

    const pollStartedAt = Date.now()
    let attempts = 0
    let stopped = false
    // A repository scan is capped at 10 seconds. Give the backend a small
    // margin to persist its result, then stop presenting an unresponsive run
    // as active (for example, after a Convex memory-limit termination).
    const maxAttempts = 5
    const isSingleScan = Boolean(targetRepositoryId)
    const selectedSet = new Set(repositoryIds ?? [])
    const selectedIds = repositoryIds ?? []

    const stopPolling = () => {
      stopped = true
      if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current)
        pollIntervalRef.current = null
      }
    }

    const pollOnce = async () => {
      attempts += 1
      try {
        const response = await fetch(
          isSingleScan ? `/api/scans?repositoryId=${targetRepositoryId}` : '/api/scans'
        )
        const payload = (await response.json()) as RepositoryHealthCard[] | { error: string }
        if ('error' in payload) {
          return
        }

        if (isSingleScan && targetRepositoryId) {
          setRepositories((prev) => {
            const updated = payload.find((repo) => repo._id === targetRepositoryId)
            if (!updated) {
              return prev
            }
            return prev.map((repo) => (repo._id === targetRepositoryId ? updated : repo))
          })
        } else {
          setRepositories(payload)
        }

        setScanActivity((prev) =>
          prev
            ? {
                ...prev,
                lastCheckedAt: Date.now(),
              }
            : prev
        )

        const processedCount = isSingleScan
          ? payload.some(
              (repo) => repo._id === targetRepositoryId && (repo.lastScanAt ?? 0) >= pollStartedAt
            )
            ? 1
            : 0
          : payload.filter(
              (repo) => selectedSet.has(repo._id) && (repo.lastScanAt ?? 0) >= pollStartedAt
            ).length

        let currentRepositoryName: string | undefined
        if (isSingleScan) {
          const targetRepository = payload.find((repo) => repo._id === targetRepositoryId)
          currentRepositoryName = targetRepository
            ? getRepositoryDisplayName(targetRepository.fullName)
            : undefined
        } else {
          const nextRepositoryId = selectedIds.find(
            (selectedId) =>
              !payload.some(
                (repo) => repo._id === selectedId && (repo.lastScanAt ?? 0) >= pollStartedAt
              )
          )
          if (nextRepositoryId) {
            const nextRepository = payload.find((repo) => repo._id === nextRepositoryId)
            currentRepositoryName = nextRepository
              ? getRepositoryDisplayName(nextRepository.fullName)
              : undefined
          }
        }

        setScanActivity((prev) =>
          prev
            ? {
                ...prev,
                processedCount,
                currentRepositoryName,
              }
            : prev
        )

        const hasCompleted = isSingleScan
          ? processedCount === 1
          : processedCount >= (repositoryIds?.length ?? 0)

        if (hasCompleted || attempts >= maxAttempts) {
          stopPolling()
          setScanActivity((prev) =>
            prev
              ? {
                  ...prev,
                  status: hasCompleted ? 'completed' : 'timed-out',
                  lastCheckedAt: Date.now(),
                }
              : prev
          )
          setMessage(
            hasCompleted
              ? `Scan finished at ${new Date().toLocaleTimeString('en-US')} and dashboard updated.`
              : 'Scan is still running. We stopped auto-checking; use Scan again or refresh later.'
          )
        }
      } catch {
        if (attempts >= maxAttempts) {
          stopPolling()
          setScanActivity((prev) =>
            prev
              ? {
                  ...prev,
                  status: 'timed-out',
                  lastCheckedAt: Date.now(),
                }
              : prev
          )
        }
      }
    }

    await pollOnce()
    if (!stopped) {
      pollIntervalRef.current = setInterval(() => {
        void pollOnce()
      }, 3500)
    }
  }

  function selectLastTenRepositories() {
    const nextIds = sortedRepositories
      .slice(0, MAX_SCAN_SELECTION)
      .map((repository) => repository._id)
    setSelectedRepositoryIds(nextIds)
    setMessage(
      nextIds.length > 0
        ? `Selected ${nextIds.length} repositories for scanning.`
        : 'No repositories available to select.'
    )
  }

  function selectAllRepositories() {
    const nextIds = sortedRepositories.map((repository) => repository._id)
    setSelectedRepositoryIds(nextIds)
    setMessage(`Selected ${nextIds.length} repositories for scanning.`)
  }

  function unselectAllRepositories() {
    setSelectedRepositoryIds([])
    setMessage('Cleared selected repositories.')
  }

  function toggleRepositorySelection(repositoryId: string, isChecked: boolean) {
    setSelectedRepositoryIds((previous) => {
      if (!isChecked) {
        return previous.filter((id) => id !== repositoryId)
      }

      if (previous.includes(repositoryId)) {
        return previous
      }

      return [...previous, repositoryId]
    })
  }

  async function connectWithPat(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setLoadingState((prev) => ({ ...prev, connecting: true }))
    setMessage(null)

    const response = await fetch('/api/github-connection', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pat }),
    })

    const payload = (await response.json()) as
      { ok: boolean; status: ConnectionStatus; error?: string } | { error: string }

    if ('error' in payload) {
      setMessage(payload.error ?? 'GitHub connection failed')
    } else if (!payload.ok) {
      setMessage(payload.error ?? 'GitHub connection failed')
    } else {
      setPat('')
      setMessage('GitHub token connected successfully')
    }

    await loadConnection()
    await loadRepositories()
    setLoadingState((prev) => ({ ...prev, connecting: false }))
  }

  async function triggerScanAll() {
    const selectedForScan = selectedRepositoryIds
    if (selectedForScan.length === 0) {
      setMessage('Select up to 10 repositories before running Scan all.')
      return
    }

    if (demoMode) {
      await runDemoScan(selectedForScan, 'all')
      return
    }

    setLoadingState((prev) => ({ ...prev, scanningAll: true }))
    setMessage(null)
    try {
      const response = await fetch('/api/scans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'all', repositoryIds: selectedForScan }),
      })
      const payload = (await response.json()) as { ok: boolean; message?: string } | { error: string }
      if ('error' in payload || !payload.ok) {
        setMessage('Failed to trigger scan all for selected repositories')
        return
      }

      const firstSelectedRepository = repositories.find(
        (repository) => repository._id === selectedForScan[0]
      )
      const firstSelectedName = firstSelectedRepository
        ? getRepositoryDisplayName(firstSelectedRepository.fullName)
        : 'selected repositories'
      setMessage(`Scan all queued for ${selectedForScan.length} repositories. Watching updates...`)
      setScanActivity({
        mode: 'all',
        status: 'running',
        startedAt: Date.now(),
        selectedRepositoryIds: selectedForScan,
        processedCount: 0,
        totalCount: selectedForScan.length,
        currentRepositoryName: firstSelectedName,
      })
      void pollQueuedScans(undefined, selectedForScan)
    } finally {
      setLoadingState((prev) => ({ ...prev, scanningAll: false }))
    }
  }

  async function triggerScanSingle(repositoryId: string) {
    if (demoMode) {
      await runDemoScan([repositoryId], 'single')
      return
    }
    setLoadingState((prev) => ({ ...prev, scanningSingle: repositoryId }))
    setMessage(null)
    try {
      const targetRepository = repositories.find((repository) => repository._id === repositoryId)
      const repositoryName = targetRepository
        ? getRepositoryDisplayName(targetRepository.fullName)
        : 'selected repository'
      const response = await fetch('/api/scans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'single', repositoryId }),
      })
      const payload = (await response.json()) as { ok: boolean; message?: string } | { error: string }
      if ('error' in payload) {
        setMessage(payload.error ?? 'Failed to trigger repository scan')
        return
      }
      if (!payload.ok) {
        setMessage(payload.message ?? 'Failed to trigger repository scan')
        return
      }

      setMessage(`Repository scan started for ${repositoryName}. Watching updates...`)
      setScanActivity({
        mode: 'single',
        status: 'running',
        startedAt: Date.now(),
        repositoryId,
        repositoryName,
        currentRepositoryName: repositoryName,
        processedCount: 0,
        totalCount: 1,
      })
      void pollQueuedScans(repositoryId)
    } finally {
      setLoadingState((prev) => ({ ...prev, scanningSingle: '' }))
    }
  }

  async function deletePatConnection() {
    setLoadingState((prev) => ({ ...prev, deletingConnection: true }))
    setMessage(null)

    const response = await fetch('/api/github-connection', {
      method: 'DELETE',
    })

    const payload = (await response.json()) as { ok: boolean; message?: string } | { error: string }
    if ('error' in payload || !payload.ok) {
      setMessage('Failed to delete GitHub connection')
    } else {
      setPat('')
      setConnectionState(null)
      setMessage('GitHub token removed')
      setDeleteDialogOpen(false)
      await loadConnection()
      await loadRepositories()
    }

    setLoadingState((prev) => ({ ...prev, deletingConnection: false }))
  }

  return (
    <>
      <a
        href="#repository-grid"
        className="sr-only z-50 rounded-md bg-background px-3 py-2 text-sm font-medium text-foreground focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Skip to repositories
      </a>
      <main
        className="mx-auto flex w-full max-w-8xl flex-1 flex-col gap-5 px-4 py-5 sm:px-6 sm:py-7 lg:px-8"
        aria-busy={isScanBusy || scanActivity?.status === 'running'}
      >
        <fieldset disabled={isScanBusy} className="contents">
        {demoMode ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-500/30 bg-sky-500/5 px-4 py-3 text-sm" role="status">
            <p><strong>Sample data demo</strong> · scans simulate results in this browser session only.</p>
            <Button type="button" size="sm" variant="outline" onClick={exitDemoMode}>Exit demo</Button>
          </div>
        ) : null}
        {message ? (
          <div
            className="rounded-xl border border-border/60 bg-card/90 px-4 py-2 text-sm text-foreground shadow-sm backdrop-blur"
            role="status"
            aria-live="polite"
          >
            {message}
          </div>
        ) : null}

        {!demoMode ? (
          <section className="rounded-2xl border border-border/60 bg-card px-4 py-4 shadow-sm" aria-label="Getting started">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold">Your repository health workflow</h2>
              <span className="text-xs text-muted-foreground">Connect · Select · Scan · Review</span>
            </div>
            <div className="grid gap-2 sm:grid-cols-4">
              {[
                { title: '1. Connect GitHub', done: Boolean(connectionState?.connected), current: !connectionState?.connected, detail: 'Grant read access to repositories.' },
                { title: '2. Choose repositories', done: selectedRepositoryIds.length > 0, current: Boolean(connectionState?.connected) && selectedRepositoryIds.length === 0, detail: `${selectedRepositoryIds.length} selected · up to 10 per scan.` },
                { title: '3. Run a scan', done: repositories.some((repository) => Boolean(repository.lastScanAt)), current: selectedRepositoryIds.length > 0 && !repositories.some((repository) => Boolean(repository.lastScanAt)), detail: 'Check packages, practices, builds, and alerts.' },
                { title: '4. Review actions', done: repositories.some((repository) => Boolean(repository.lastScanAt)), current: repositories.some((repository) => Boolean(repository.lastScanAt)), detail: 'Open a report to see priorities and history.' },
              ].map((step) => (
                <div key={step.title} className={`rounded-xl border px-3 py-2.5 ${step.current ? 'border-primary/40 bg-primary/5' : step.done ? 'border-emerald-500/25 bg-emerald-500/5' : 'border-border/60 bg-muted/20'}`}>
                  <p className="text-xs font-semibold">{step.title}</p>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{step.detail}</p>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="relative overflow-hidden gap-3 border-border/60 bg-linear-to-br from-card via-card to-emerald-500/5 py-4 shadow-sm">
            <div
              className="pointer-events-none absolute -right-12 -top-12 size-32 rounded-full bg-emerald-500/10 blur-3xl"
              aria-hidden="true"
            />
            <CardHeader className="relative gap-2 px-5 pb-2">
              <div className="flex items-center justify-between gap-3">
                <CardTitle className="inline-flex items-center gap-2 text-sm font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                  <span className="flex size-6 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-700">
                    <GitBranch className="size-3.5" aria-hidden="true" />
                  </span>
                  Repository overview
                </CardTitle>
                <div className="flex shrink-0 flex-col items-end gap-2">
                  <div className="flex items-center gap-2">
                    <ModeToggle />
                    <Badge
                      variant={connectionBadge.variant}
                      className="rounded-full px-3 py-1 text-xs"
                    >
                      {connectionBadge.text}
                    </Badge>
                  </div>
                  {connectionState?.connected ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 rounded-full px-3 text-xs"
                      onClick={() => setDeleteDialogOpen(true)}
                      disabled={loadingState.deletingConnection}
                    >
                      <TrashIcon />
                      Delete token
                    </Button>
                  ) : null}
                </div>
              </div>
              <div className="min-w-0">
                <h1 className="font-heading text-2xl leading-tight tracking-tight text-balance sm:text-3xl">
                  Repo health, at a glance.
                </h1>
                <CardDescription className="mt-1">
                  Connection, checklist results, and repository filters in one place.
                </CardDescription>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-3">
                {connectionState?.connected ? (
                  <div className="flex min-w-0 items-center gap-2.5">
                    {connectionState.accountAvatarUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={connectionState.accountAvatarUrl}
                        alt="GitHub avatar"
                        className="size-8 rounded-full border border-border/70 object-cover"
                      />
                    ) : (
                      <div className="size-8 rounded-full border border-border/70 bg-muted" />
                    )}
                    <div className="min-w-0">
                      {connectionState.accountHtmlUrl ? (
                        <a
                          href={connectionState.accountHtmlUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="block truncate text-sm font-semibold text-foreground underline-offset-2 hover:underline"
                        >
                          {connectionState.accountName ??
                            connectionState.accountLogin ??
                            'Unknown account'}
                        </a>
                      ) : (
                        <p className="truncate text-sm font-semibold text-foreground">
                          {connectionState.accountName ??
                            connectionState.accountLogin ??
                            'Unknown account'}
                        </p>
                      )}
                      {connectionState.accountLogin ? (
                        <p className="text-xs text-muted-foreground">
                          @{connectionState.accountLogin}
                        </p>
                      ) : null}
                    </div>
                  </div>
                ) : (
                  <div className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                    <ShieldCheck className="size-4" aria-hidden="true" />
                    {demoMode
                      ? 'Browsing fictional sample data. Your GitHub connection is unchanged.'
                      : 'Connect GitHub to start scanning repositories.'}
                  </div>
                )}
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {!demoMode ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 rounded-full px-3 text-xs"
                      onClick={enterDemoMode}
                    >
                      Explore sample demo
                    </Button>
                  ) : null}
                  <Link
                    href="/dashboard"
                    className="inline-flex h-8 items-center justify-center rounded-full border border-border/70 bg-background/80 px-3 text-xs font-medium text-foreground shadow-xs transition-colors hover:bg-background"
                  >
                    Summary dashboard
                  </Link>
                  <Link
                    href="/manual"
                    className="inline-flex h-8 items-center justify-center rounded-full border border-border/70 bg-background/80 px-3 text-xs font-medium text-foreground shadow-xs transition-colors hover:bg-background"
                  >
                    How scans work <span aria-hidden="true">&rarr;</span>
                  </Link>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8 rounded-full px-3 text-xs"
                    onClick={() => void refreshRepositories()}
                    disabled={demoMode || !connectionState?.connected || loadingState.refreshingRepositories}
                  >
                    <ReloadIcon className={loadingState.refreshingRepositories ? 'animate-spin' : undefined} />
                    {loadingState.refreshingRepositories ? 'Refreshing...' : 'Refresh repositories'}
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="relative space-y-3 px-5 pb-1">
              {!connectionState?.connected && !demoMode ? (
                  <form onSubmit={connectWithPat} className="space-y-2.5">
                  <label htmlFor="github-pat" className="sr-only">
                    GitHub personal access token
                  </label>
                  <Input
                    id="github-pat"
                    name="github-pat"
                    type="password"
                    placeholder="GitHub PAT (classic or fine-grained)"
                    autoComplete="off"
                    spellCheck={false}
                    value={pat}
                    onChange={(event) => setPat(event.target.value)}
                    required
                    className="h-10 rounded-xl"
                  />
                  <Button
                    type="submit"
                    disabled={loadingState.connecting}
                    className="h-9 rounded-full px-5"
                  >
                    {loadingState.connecting ? 'Connecting...' : 'Connect GitHub'}
                  </Button>
                </form>
              ) : null}

              {loadingState.loadingConnection ? (
                <p className="text-sm text-muted-foreground" role="status" aria-live="polite">
                  Loading connection...
                </p>
              ) : connectionState?.rateLimitResetAt || connectionState?.lastError ? (
                <div className="grid gap-1.5 text-xs text-muted-foreground">
                  {connectionState.rateLimitResetAt ? (
                    <p>
                      Rate limit resets:{' '}
                      {new Date(connectionState.rateLimitResetAt).toLocaleString('en-US')}
                    </p>
                  ) : null}
                  {connectionState.lastError ? <p>Error: {connectionState.lastError}</p> : null}
                </div>
              ) : null}
            </CardContent>
          </Card>

          <Card className="gap-3 border-border/60 bg-linear-to-br from-card via-card to-muted/30 py-4 shadow-sm">
            <CardHeader className="gap-1 px-5 pb-1">
              <CardTitle className="flex items-center gap-2 text-lg">
                <SlidersHorizontal className="size-4 text-muted-foreground" aria-hidden />
                Dashboard controls
              </CardTitle>
              <CardDescription>Run scans and track progress.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 px-5 pb-1">
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span className="w-full rounded-full border border-border/70 bg-background/90 px-3 py-1 font-medium sm:w-auto">
                  Selected: {selectedRepositoryIds.length}/{repositories.length}
                </span>
                <span className="w-full rounded-full border border-border/70 bg-background/90 px-3 py-1 font-medium sm:w-auto">
                  Last run:{' '}
                  {lastScanAllRunAt ? new Date(lastScanAllRunAt).toLocaleString('en-US') : 'Never'}
                </span>
                <span className="w-full rounded-full border border-border/70 bg-background/90 px-3 py-1 font-medium sm:w-auto">
                  Checklist:{' '}
                  <span className="text-emerald-700 dark:text-emerald-400">
                    {checklistStats.passed} passed
                  </span>
                  {' / '}
                  <span className="text-amber-700 dark:text-amber-400">
                    {checklistStats.failed} failed
                  </span>
                </span>
              </div>

              <div className="rounded-2xl border border-border/60 bg-background/75 p-3">
                <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <Activity className="size-3.5" aria-hidden />
                  Scan actions
                </p>
                <div className="mt-2 grid gap-2 sm:flex sm:flex-wrap sm:items-center">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => void triggerScanAll()}
                    disabled={loadingState.scanningAll || selectedRepositoryIds.length === 0}
                  >
                    {loadingState.scanningAll
                      ? 'Queueing...'
                      : sortedRepositories.length > 0 &&
                          sortedRepositories.every((repository) =>
                            selectedRepositoryIds.includes(repository._id)
                          )
                        ? 'Scan all'
                        : 'Scan selected'}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8 w-full rounded-full px-4 text-xs sm:w-auto"
                    onClick={selectAllRepositories}
                    disabled={sortedRepositories.length === 0}
                  >
                    Select all
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8 w-full rounded-full px-4 text-xs sm:w-auto"
                    onClick={selectLastTenRepositories}
                    disabled={repositories.length === 0}
                  >
                    Select 10
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8 w-full rounded-full px-4 text-xs sm:w-auto"
                    onClick={unselectAllRepositories}
                    disabled={selectedRepositoryIds.length === 0}
                  >
                    Unselect all
                  </Button>
                </div>
              </div>

              {scanActivity ? (
                <div className="rounded-xl border border-border/60 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                  <span className="font-semibold text-foreground">Scan status:</span>{' '}
                  {scanActivity.status === 'running'
                    ? scanActivity.mode === 'all'
                      ? `Running - processing ${scanActivity.processedCount ?? 0}/${scanActivity.totalCount ?? MAX_SCAN_SELECTION} - scanning ${scanActivity.currentRepositoryName ?? 'selected repositories'}`
                      : `Running - ${scanActivity.currentRepositoryName ?? scanActivity.repositoryName ?? 'selected repository'} (${scanActivity.processedCount ?? 0}/${scanActivity.totalCount ?? 1})`
                    : scanActivity.status === 'completed'
                      ? 'completed'
                      : 'stopped waiting for scan result'}
                  {scanActivity.lastCheckedAt
                    ? ` - last checked ${new Date(scanActivity.lastCheckedAt).toLocaleTimeString('en-US')}`
                    : ''}
                </div>
              ) : null}
            </CardContent>
          </Card>
        </div>

        <div className="rounded-2xl border border-border/60 bg-linear-to-r from-card via-card to-muted/25 p-3 shadow-sm">
          <div className="space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <p className="inline-flex items-center gap-2 text-sm font-semibold">
                  <Filter className="size-4 text-muted-foreground" aria-hidden />
                  Repository filters
                </p>
                <p className="text-xs text-muted-foreground">
                  Choose which repositories to show in the card grid.
                </p>
                <p className="text-xs font-medium text-foreground" aria-live="polite">
                  Showing {sortedRepositories.length} of {repositories.length} repositories
                </p>
              </div>
              <div className="grid w-full gap-1.5 rounded-2xl border border-border/60 bg-background/90 p-1.5 sm:inline-flex sm:w-auto sm:flex-wrap sm:items-center sm:gap-2">
                <Button
                  size="sm"
                  className="h-8 w-full rounded-full px-3 text-xs sm:h-7 sm:w-auto"
                  variant={filter === 'all' ? 'default' : 'ghost'}
                  onClick={() => setFilter('all')}
                  aria-pressed={filter === 'all'}
                >
                  All ({repositories.length})
                </Button>
                <Button
                  size="sm"
                  className="h-8 w-full rounded-full px-3 text-xs sm:h-7 sm:w-auto"
                  variant={filter === 'custom' ? 'default' : 'ghost'}
                  onClick={() => setFilter('custom')}
                  aria-pressed={filter === 'custom'}
                >
                  Custom
                </Button>

                <div className="grid w-full gap-1.5 sm:ml-auto sm:w-auto sm:grid-cols-[auto_1fr] sm:items-center sm:gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground sm:px-1">
                    Sort by
                  </span>
                  <Select value={sortBy} onValueChange={(value) => setSortBy(value as SortOption)}>
                    <SelectTrigger className="h-8 w-full rounded-full text-xs sm:w-40" size="sm">
                      <SelectValue placeholder="Select sorting" />
                    </SelectTrigger>
                    <SelectContent>
                      {sortOptions.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {filter === 'custom' ? (
                  <div className="basis-full rounded-xl border border-border/60 bg-muted/20 p-3">
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-xs font-semibold text-foreground">Detailed filters</p>
                      <Button type="button" size="sm" variant="ghost" className="h-7 rounded-full px-2 text-xs" onClick={clearCustomFilters}>
                        Uncheck all
                      </Button>
                    </div>
                    <div className="mt-3 grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
                      <FilterGroup title="Scan status">
                        <FilterCheckbox label="Scanned" checked={customFilters.scanned} onChange={() => toggleCustomFilter('scanned')} />
                        <FilterCheckbox label="Not yet scanned" checked={customFilters.notScanned} onChange={() => toggleCustomFilter('notScanned')} />
                      </FilterGroup>
                      <FilterGroup title="Stack & health">
                        <FilterCheckbox label="npm" checked={customFilters.npm} onChange={() => toggleCustomFilter('npm')} />
                        <FilterCheckbox label="pnpm" checked={customFilters.pnpm} onChange={() => toggleCustomFilter('pnpm')} />
                        <FilterCheckbox label="Has package.json" checked={customFilters.hasPackageJson} onChange={() => toggleCustomFilter('hasPackageJson')} />
                        <FilterCheckbox label="Needs attention" checked={customFilters.needsAttention} onChange={() => toggleCustomFilter('needsAttention')} />
                      </FilterGroup>
                      <FilterGroup title="Visibility">
                        <FilterCheckbox label="Private" checked={customFilters.private} onChange={() => toggleCustomFilter('private')} />
                        <FilterCheckbox label="Public" checked={customFilters.public} onChange={() => toggleCustomFilter('public')} />
                      </FilterGroup>
                      <FilterGroup title="Created year">
                        {availableYears.map((year) => (
                          <FilterCheckbox key={year} label={String(year)} checked={customFilters.years.includes(year)} onChange={() => toggleCustomYear(year)} />
                        ))}
                      </FilterGroup>
                    </div>
                  </div>
                ) : null}

              </div>
            </div>
          </div>
        </div>

        {loadingState.loadingRepositories ? (
          <div
            id="repository-grid"
            className="grid scroll-mt-6 gap-4 md:grid-cols-2 xl:grid-cols-4 2xl:grid-cols-5"
          >
            {Array.from({ length: 8 }).map((_, index) => (
              <Card key={index} className="h-full">
                <CardHeader>
                  <Skeleton className="h-5 w-48" />
                  <Skeleton className="h-4 w-20" />
                </CardHeader>
                <CardContent className="space-y-2">
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-4/5" />
                  <Skeleton className="h-9 w-20" />
                </CardContent>
              </Card>
            ))}
          </div>
        ) : repositoriesError ? (
          <Card>
            <CardContent className="pt-6 text-sm text-destructive">{repositoriesError}</CardContent>
          </Card>
        ) : sortedRepositories.length === 0 ? (
          <Card>
            <CardContent className="pt-6 text-sm text-muted-foreground">
              {repositories.length === 0
                ? 'No repositories found yet. Connect GitHub and run a scan.'
                : 'No repositories match the current filter.'}
            </CardContent>
          </Card>
        ) : (
          <div
            id="repository-grid"
            className="grid scroll-mt-6 gap-4 md:grid-cols-2 xl:grid-cols-4 2xl:grid-cols-5"
          >
            {sortedRepositories.map((repository) => {
              const eligibleUpdates = getEligiblePackageUpdates(repository)
              const failedChecklist = getRequiredChecklistFailures(repository)
              const isPerfect = isRepositoryHealthy(repository)
              const stackLogos = getStackLogos(repository, svglMap)

              return (
                <Card
                  key={repository._id}
                  className="h-full border-border/60 bg-card/95 shadow-sm transition-[border-color,box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:border-border hover:shadow-md"
                >
                  <CardHeader>
                    <CardTitle className="flex items-center justify-between gap-2 text-base">
                      <label className="mr-1 inline-flex items-center" title="Select repository">
                        <input
                          type="checkbox"
                          checked={selectedRepositoryIds.includes(repository._id)}
                          onChange={(event) =>
                            toggleRepositorySelection(repository._id, event.target.checked)
                          }
                          aria-label={`Select ${repository.fullName}`}
                          className="size-4 cursor-pointer rounded border border-border accent-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed"
                        />
                      </label>
                      <span className="line-clamp-1">
                        {getRepositoryDisplayName(repository.fullName)}
                      </span>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-7 shrink-0"
                        asChild
                        aria-label={`Open ${repository.fullName} on GitHub`}
                        title="Open GitHub repository"
                      >
                        <a href={repository.htmlUrl} target="_blank" rel="noreferrer">
                          <Link2Icon />
                        </a>
                      </Button>
                    </CardTitle>
                    <CardDescription className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline">{repository.visibility}</Badge>
                      <Badge
                        variant="outline"
                        className={packageManagerBadgeClass(repository.packageManager)}
                        title={
                          repository.packageManager
                            ? `Package manager: ${repository.packageManager}`
                            : 'Package manager not detected; scan this repository to detect it'
                        }
                      >
                        {repository.packageManager ?? 'unknown'}
                      </Badge>
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="flex h-full flex-col justify-between gap-4">
                    <div className="space-y-3">
                      <div className="flex min-h-8 items-center gap-2">
                        {stackLogos.length > 0 ? (
                          stackLogos.map((logo) => (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              key={`${repository._id}-${logo.name}`}
                              src={logo.iconUrl}
                              alt={logo.name}
                              title={logo.name}
                              className="size-5"
                            />
                          ))
                        ) : (
                          <span className="text-xs text-muted-foreground">
                            No stack logos detected
                          </span>
                        )}
                      </div>

                      <div className="grid gap-1 text-xs text-muted-foreground">
                        {repository.latestCommitBuildStatus || repository.latestDeploymentStatus ? (
                          <div className="flex min-w-0 items-center gap-1 whitespace-nowrap font-medium">
                            <Activity
                              className="size-4 shrink-0 text-muted-foreground"
                              aria-hidden
                            />
                            {repository.latestCommitBuildStatus ? (
                              <span
                                className={
                                  repository.latestCommitBuildStatus === 'failing'
                                    ? 'text-red-600'
                                    : 'text-emerald-600'
                                }
                                title={repository.latestCommitBuildDetail}
                              >
                                {repository.latestCommitUrl ? (
                                  <a
                                    href={repository.latestCommitUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="underline-offset-2 hover:underline"
                                  >
                                    {buildStatusLabel(repository.latestCommitBuildStatus)}
                                  </a>
                                ) : (
                                  buildStatusLabel(repository.latestCommitBuildStatus)
                                )}
                              </span>
                            ) : null}
                            {repository.latestCommitBuildStatus &&
                            repository.latestDeploymentStatus ? (
                              <span className="text-muted-foreground">/</span>
                            ) : null}
                            {repository.latestDeploymentStatus ? (
                              <span
                                className={`min-w-0 truncate ${
                                  repository.latestDeploymentStatus === 'not-deployed'
                                    ? 'text-red-600'
                                    : 'text-emerald-600'
                                }`}
                                title={repository.latestDeploymentDetail}
                              >
                                {repository.latestDeploymentUrl ? (
                                  <a
                                    href={repository.latestDeploymentUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="underline-offset-2 hover:underline"
                                  >
                                    {deploymentStatusLabel(repository.latestDeploymentStatus)}
                                  </a>
                                ) : (
                                  deploymentStatusLabel(repository.latestDeploymentStatus)
                                )}
                                {repository.latestDeploymentEnvironment
                                  ? ` (${repository.latestDeploymentEnvironment})`
                                  : ''}
                              </span>
                            ) : null}
                          </div>
                        ) : null}
                        {repository.hasPackageJson === false ? (
                          <p>No package.json found</p>
                        ) : (
                          <p>
                            Eligible updates:{' '}
                            <span className="font-semibold text-foreground">
                              {eligibleUpdates.length}
                            </span>
                          </p>
                        )}
                        <p>
                          Checklist warnings:{' '}
                          <span className="font-semibold text-foreground">
                            {failedChecklist.length}
                          </span>
                        </p>
                        <p className="text-[11px] leading-relaxed">
                          Created{' '}
                          {new Date(
                            repository.githubCreatedAt ?? repository._creationTime
                          ).toLocaleDateString('en-US')}
                          {' - '}
                          Updated{' '}
                          {new Date(
                            repository.pushedAt ??
                              repository.githubUpdatedAt ??
                              repository.lastScanAt ??
                              repository._creationTime
                          ).toLocaleDateString('en-US')}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          size="icon"
                          variant="outline"
                          className={`size-8 ${
                            isPerfect
                              ? 'text-emerald-600 hover:bg-emerald-50'
                              : 'text-amber-600 hover:bg-amber-50'
                          }`}
                          onClick={() => {
                            setDetailRepository(repository)
                            setDetailOpen(true)
                          }}
                          aria-label={isPerfect ? 'Open details (All good)' : 'Open details'}
                          title={isPerfect ? 'Everything looks good' : 'Warnings and details'}
                        >
                          {isPerfect ? (
                            <CheckCircle2 className="size-4" />
                          ) : (
                            <ExclamationTriangleIcon />
                          )}
                        </Button>
                        <span className="text-[11px] text-muted-foreground">
                          Last scan:{' '}
                          {repository.lastScanAt
                            ? new Date(repository.lastScanAt).toLocaleString('en-US')
                            : 'Never'}
                        </span>
                        <Link href={`/repositories/${encodeURIComponent(repository._id)}`} className="text-xs font-semibold underline underline-offset-4">
                          View report
                        </Link>
                      </div>

                      <Button
                        type="button"
                        size="icon"
                        variant="outline"
                        className="size-8"
                        onClick={() => void triggerScanSingle(repository._id)}
                        disabled={loadingState.scanningSingle === repository._id}
                        aria-label="Scan repository"
                        title="Scan repository"
                      >
                        <ReloadIcon
                          className={
                            loadingState.scanningSingle === repository._id ? 'animate-spin' : ''
                          }
                        />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              )
            })}
          </div>
        )}
        </fieldset>
      </main>
      <Dialog open={detailOpen} onOpenChange={setDetailOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{detailRepository?.fullName ?? 'Repository details'}</DialogTitle>
            <DialogDescription>Package update findings and checklist details.</DialogDescription>
          </DialogHeader>

          {detailRepository ? (
            <div className="space-y-4 text-sm">
              {detailRepository.latestCommitBuildStatus ? (
                <div>
                  <h3 className="mb-2 font-semibold">
                    Last completed {detailRepository.defaultBranch} build
                  </h3>
                  <div className="flex items-center gap-2 text-xs">
                    <BuildStatusIcon status={detailRepository.latestCommitBuildStatus} />
                    {detailRepository.latestCommitUrl ? (
                      <a
                        href={detailRepository.latestCommitUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="font-medium underline-offset-2 hover:underline"
                      >
                        {buildStatusLabel(detailRepository.latestCommitBuildStatus)}
                        {detailRepository.latestCommitSha
                          ? ` (${detailRepository.latestCommitSha.slice(0, 7)})`
                          : ''}
                      </a>
                    ) : (
                      <span className="font-medium">
                        {buildStatusLabel(detailRepository.latestCommitBuildStatus)}
                      </span>
                    )}
                    {detailRepository.latestCommitBuildDetail ? (
                      <span className="text-muted-foreground">
                        - {detailRepository.latestCommitBuildDetail}
                      </span>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {detailRepository.latestDeploymentStatus ? (
                <div>
                  <h3 className="mb-2 font-semibold">Deployment</h3>
                  <div className="flex items-center gap-2 text-xs">
                    <DeploymentStatusIcon status={detailRepository.latestDeploymentStatus} />
                    {detailRepository.latestDeploymentUrl ? (
                      <a
                        href={detailRepository.latestDeploymentUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="font-medium underline-offset-2 hover:underline"
                      >
                        {deploymentStatusLabel(detailRepository.latestDeploymentStatus)}
                      </a>
                    ) : (
                      <span className="font-medium">
                        {deploymentStatusLabel(detailRepository.latestDeploymentStatus)}
                      </span>
                    )}
                    {detailRepository.latestDeploymentEnvironment ? (
                      <span className="text-muted-foreground">
                        {detailRepository.latestDeploymentEnvironment}
                      </span>
                    ) : null}
                    {detailRepository.latestDeploymentDetail ? (
                      <span className="text-muted-foreground">
                        - {detailRepository.latestDeploymentDetail}
                      </span>
                    ) : null}
                  </div>
                </div>
              ) : null}

              <div>
                <h3 className="mb-2 font-semibold">Eligible package updates</h3>
                {detailRepository.packageFindings.filter((finding) => finding.status === 'warning')
                  .length === 0 ? (
                  <p className="text-muted-foreground">No package updates needed.</p>
                ) : (
                  <div className="max-h-56 space-y-1 overflow-auto rounded-md border border-border/60 p-3 text-xs">
                    {detailRepository.packageFindings
                      .filter((finding) => finding.status === 'warning')
                      .map((finding) => (
                        <p key={finding._id}>
                          <span className="font-medium">{finding.packageName}</span>:{' '}
                          {finding.currentVersion}
                          {' -> '}
                          {finding.latestVersion} ({finding.status})
                        </p>
                      ))}
                  </div>
                )}
              </div>

              <div>
                <h3 className="mb-2 font-semibold">Checklist</h3>
                {detailRepository.checklistFindings.length === 0 ? (
                  <p className="text-muted-foreground">No checklist findings available.</p>
                ) : (
                  <div className="space-y-2">
                    {detailRepository.checklistFindings.map((finding) => (
                      <div key={finding._id} className="flex items-start gap-2 text-xs">
                        <ChecklistStatusIcon
                          status={finding.status}
                          optional={isOptionalChecklistFinding(finding.checkKey)}
                        />
                        <span>
                          <span className="font-medium">
                            {checklistLabels[finding.checkKey] ?? finding.checkKey}
                            {isOptionalChecklistFinding(finding.checkKey) ? ' (optional)' : ''}
                          </span>
                          {finding.detail ? ` - ${finding.detail}` : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {detailRepository.lastScanError ? (
                <p className="text-xs text-destructive">
                  Last scan error: {detailRepository.lastScanError}
                </p>
              ) : null}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Delete GitHub token?</DialogTitle>
            <DialogDescription>
              This removes the saved PAT and disconnects the dashboard from GitHub.
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeleteDialogOpen(false)}
              disabled={loadingState.deletingConnection}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => void deletePatConnection()}
              disabled={loadingState.deletingConnection}
            >
              {loadingState.deletingConnection ? 'Deleting...' : 'Delete token'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
