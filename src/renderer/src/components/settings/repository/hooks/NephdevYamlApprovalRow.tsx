import { useEffect, useMemo, useRef, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { reviewNephdevYamlApproval } from '@/runtime/repo-hooks/ensure-hooks-confirmed'
import {
  isDesktopHookRepoTrusted,
  showNephdevYamlReviewInspectionError
} from '@/runtime/repo-hooks/hook-script-confirmation'
import { useAppStore } from '@/store/index'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { SearchableSetting } from '../../section-layout/SearchableSetting'

type NephdevYamlApprovalRowProps = {
  repoId: string
  hostId: ExecutionHostId
  hasSharedSetup: boolean
  forceVisible?: boolean
}

export async function requestSettingsNephdevYamlApproval(
  repoId: string,
  scriptKind: 'setup' | 'archive',
  hostId: ExecutionHostId,
  signal: AbortSignal,
  onSettled: () => void,
  getState: () => ReturnType<typeof useAppStore.getState> = useAppStore.getState
): Promise<void> {
  try {
    const result = await reviewNephdevYamlApproval(
      getState,
      repoId,
      scriptKind,
      hostId,
      'settings',
      undefined,
      signal
    )
    if (
      !signal.aborted &&
      result.decision === 'skip' &&
      result.skipReason === 'inspection-failed'
    ) {
      showNephdevYamlReviewInspectionError()
    }
  } catch (error) {
    if (!signal.aborted) {
      console.error('Failed to review nephdev.yaml approval:', error)
      showNephdevYamlReviewInspectionError()
    }
  } finally {
    if (!signal.aborted) {
      onSettled()
    }
  }
}

export function NephdevYamlApprovalRow({
  repoId,
  hostId,
  hasSharedSetup,
  forceVisible = false
}: NephdevYamlApprovalRowProps): React.JSX.Element {
  const t = useTranslate()
  const [pending, setPending] = useState(false)
  const abortRef = useRef<AbortController | null>(null)
  useEffect(
    () => () => {
      abortRef.current?.abort()
      abortRef.current = null
    },
    []
  )
  const repos = useAppStore((state) => state.repos)
  const projectGroups = useAppStore((state) => state.projectGroups)
  const repoTrust = useAppStore((state) => state.trustedNephdevHooks[repoId])
  // Why 'archive': folders require repo-wide trust for archive scripts, matching delete checks.
  const isApproved = useMemo(
    () =>
      isDesktopHookRepoTrusted(
        { repos, projectGroups, trustedNephdevHooks: repoTrust ? { [repoId]: repoTrust } : {} },
        repoId,
        'workspace',
        'archive',
        hostId
      ),
    [repos, projectGroups, repoTrust, repoId, hostId]
  )
  const clearNephdevHookTrustForRepo = useAppStore((state) => state.clearNephdevHookTrustForRepo)

  const title = t(
    'components.settings.RepositoryHooksSection.nephdevYamlApprovalTitle',
    'nephdev.yaml scripts'
  )
  const description = t(
    'components.settings.RepositoryHooksSection.nephdevYamlApprovalDescription',
    'Approve shared repository scripts to run without prompting.'
  )

  const handleApprove = (): void => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setPending(true)
    void requestSettingsNephdevYamlApproval(
      repoId,
      hasSharedSetup ? 'setup' : 'archive',
      hostId,
      controller.signal,
      () => {
        if (abortRef.current === controller) {
          abortRef.current = null
          setPending(false)
        }
      }
    )
  }

  return (
    <SearchableSetting
      title={title}
      description={description}
      className="py-4"
      forceVisible={forceVisible}
      keywords={['nephdev.yaml', 'approve', 'approval', 'trust', 'revoke', 'scripts', 'hooks']}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h5 className="text-sm font-semibold">{title}</h5>
            {isApproved ? (
              <Badge variant="success">
                {t('components.settings.RepositoryHooksSection.nephdevYamlApproved', 'Approved')}
              </Badge>
            ) : (
              <Badge variant="warning">
                {t(
                  'components.settings.RepositoryHooksSection.nephdevYamlNeedsApproval',
                  'Needs approval'
                )}
              </Badge>
            )}
          </div>
          <p className="text-xs text-muted-foreground">{description}</p>
        </div>
        {isApproved ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => clearNephdevHookTrustForRepo(repoId)}
            aria-label={t(
              'components.settings.RepositoryHooksSection.revokeNephdevYamlApprovalAria',
              'Revoke approval of nephdev.yaml scripts'
            )}
          >
            {t('components.settings.RepositoryHooksSection.revokeNephdevYamlApproval', 'Revoke')}
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={pending}
            onClick={handleApprove}
            aria-label={t(
              'components.settings.RepositoryHooksSection.approveNephdevYamlAria',
              'Approve nephdev.yaml scripts'
            )}
          >
            {t('components.settings.RepositoryHooksSection.approveNephdevYaml', 'Approve')}
          </Button>
        )}
      </div>
    </SearchableSetting>
  )
}
