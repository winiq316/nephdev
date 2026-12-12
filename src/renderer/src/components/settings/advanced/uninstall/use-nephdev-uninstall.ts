import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type {
  NephdevUninstallFinishAction,
  NephdevUninstallPlan,
  NephdevUninstallRunStepArgs,
  NephdevUninstallStep
} from '../../../../../../shared/uninstall/nephdev-uninstall-types'
import { useMountedRef } from '@/hooks/useMountedRef'
import { translate } from '@/i18n/i18n'
import {
  markNephdevUninstallStepFailed,
  mergeNephdevUninstallStepResult,
  runNephdevUninstallSteps,
  shouldRemoveHookScriptsAfterAgentRetry
} from './nephdev-uninstall-plan-state'

export type NephdevUninstallPhase = 'idle' | 'running' | 'done'

export type NephdevUninstallModel = {
  plan: NephdevUninstallPlan | null
  loadFailed: boolean
  phase: NephdevUninstallPhase
  runningStep: NephdevUninstallStep | null
  /** `step` or `step:id` keys with a retry in flight. */
  retrying: ReadonlySet<string>
  start: () => void
  retry: (args: NephdevUninstallRunStepArgs) => void
  reload: () => void
  finish: (action: NephdevUninstallFinishAction) => void
}

export function nephdevUninstallRetryKey(step: NephdevUninstallStep, id?: string): string {
  return id ? `${step}:${id}` : step
}

const failureDetail = (): string =>
  translate('settings.uninstall.stepFailed', 'NephDev could not finish this step.')

/** Loads the plan on mount (the collapsed summary names every part) and drives the step runner. */
export function useNephdevUninstall(): NephdevUninstallModel {
  const mountedRef = useMountedRef()
  const [plan, setPlan] = useState<NephdevUninstallPlan | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [phase, setPhase] = useState<NephdevUninstallPhase>('idle')
  const [runningStep, setRunningStep] = useState<NephdevUninstallStep | null>(null)
  const [retrying, setRetrying] = useState<ReadonlySet<string>>(() => new Set())
  const planRef = useRef<NephdevUninstallPlan | null>(null)

  const applyPlan = useCallback((next: NephdevUninstallPlan): void => {
    planRef.current = next
    setPlan(next)
  }, [])

  const reload = useCallback((): void => {
    setLoadFailed(false)
    window.api.nephdevUninstall.getPlan().then(
      (next) => {
        if (mountedRef.current) {
          applyPlan(next)
        }
      },
      (error) => {
        console.error('[uninstall] failed to read the uninstall plan:', error)
        if (mountedRef.current) {
          setLoadFailed(true)
        }
      }
    )
  }, [applyPlan, mountedRef])

  useEffect(() => {
    reload()
  }, [reload])

  const start = useCallback((): void => {
    const initial = planRef.current
    if (!initial || phase !== 'idle') {
      return
    }
    setPhase('running')
    void runNephdevUninstallSteps(
      initial,
      (args) => window.api.nephdevUninstall.runStep(args),
      failureDetail(),
      (next, step) => {
        if (mountedRef.current) {
          applyPlan(next)
          setRunningStep(step)
        }
      }
    ).then(() => {
      if (mountedRef.current) {
        setPhase('done')
      }
    })
  }, [applyPlan, mountedRef, phase])

  const retry = useCallback(
    (args: NephdevUninstallRunStepArgs): void => {
      const run = (stepArgs: NephdevUninstallRunStepArgs): void => {
        const keys = stepArgs.only?.map((id) => nephdevUninstallRetryKey(stepArgs.step, id)) ?? [
          nephdevUninstallRetryKey(stepArgs.step)
        ]
        setRetrying((prev) => new Set([...prev, ...keys]))
        const fold = (update: (current: NephdevUninstallPlan) => NephdevUninstallPlan): void => {
          if (mountedRef.current && planRef.current) {
            // Into the latest plan, since retries can finish out of order.
            applyPlan(update(planRef.current))
          }
        }
        window.api.nephdevUninstall
          .runStep(stepArgs)
          .then(
            (next) => {
              fold((current) => mergeNephdevUninstallStepResult(current, next, stepArgs))
              // The run kept the scripts for the agent that failed; now nothing uses them.
              if (
                stepArgs.step === 'agent-hooks' &&
                mountedRef.current &&
                planRef.current &&
                shouldRemoveHookScriptsAfterAgentRetry(planRef.current)
              ) {
                run({ step: 'hook-scripts' })
              }
            },
            (error) => {
              console.error(`[uninstall] retry of ${stepArgs.step} failed:`, error)
              fold((current) => markNephdevUninstallStepFailed(current, stepArgs, failureDetail()))
            }
          )
          .finally(() => {
            if (mountedRef.current) {
              setRetrying((prev) => new Set([...prev].filter((key) => !keys.includes(key))))
            }
          })
      }
      run(args)
    },
    [applyPlan, mountedRef]
  )

  const finish = useCallback((action: NephdevUninstallFinishAction): void => {
    window.api.nephdevUninstall.finish(action).catch((error) => {
      console.error(`[uninstall] finish(${action}) failed:`, error)
      toast.error(translate('settings.uninstall.finishFailed', 'NephDev could not do that.'))
    })
  }, [])

  return { plan, loadFailed, phase, runningStep, retrying, start, retry, reload, finish }
}
