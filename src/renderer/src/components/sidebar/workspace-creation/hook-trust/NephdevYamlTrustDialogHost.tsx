import { ModalBoundary } from '@/app-shell/root-surfaces/app-root-surface-boundaries'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { useAppStore } from '@/store/index'

const NephdevYamlTrustDialog = lazy(() => import('./NephdevYamlTrustDialog'))

/** Mounted at the app root so trust prompts work from Settings and toasts when the sidebar is unmounted. */
export function NephdevYamlTrustDialogHost(): React.JSX.Element | null {
  const open = useAppStore((s) => s.activeModal === 'confirm-nephdev-yaml-hooks')
  return open ? (
    <ModalBoundary boundaryId="modal.nephdev-yaml-trust" resetKey>
      <NephdevYamlTrustDialog />
    </ModalBoundary>
  ) : null
}
