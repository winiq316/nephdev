import { defineMethod, defineStreamingMethod, type RpcContext } from '../core'
import { rpcCallerOperationKey } from '../callers/rpc-caller-identity'
import type { NephdevServerSignIn } from '../../../nephdev-profiles/nephdev-server-sign-in'
import { resolveNephdevServerSignIn } from '../../../nephdev-profiles/nephdev-server-sign-in-slot'
import {
  NephdevAccountSelectOrgParams,
  NephdevAccountSignInCompleteParams,
  NephdevAccountSignInFlowParams,
  NephdevAccountSignInStartParams,
  NephdevAccountSignInWaitParams,
  NephdevAccountUnsubscribeParams
} from '../../../../shared/rpc-contract/nephdev-account-params'

// Per-process counter: same-millisecond subscriptions must not evict each other's cleanup.
let subscriptionSeq = 0

async function server(): Promise<NephdevServerSignIn> {
  const installed = await resolveNephdevServerSignIn()
  if (!installed) {
    throw new Error('Signing in to NephDev is not available on this host. Update NephDev on it.')
  }
  return installed
}

function flowOwner({ caller }: Pick<RpcContext, 'caller'>): string {
  if (!caller) {
    throw new Error('This client cannot sign this host in.')
  }
  return rpcCallerOperationKey(caller)
}

// `workspace`: anyone who can run commands here could run the sign-in in a terminal anyway.
export const NEPHDEV_ACCOUNT_METHODS = [
  defineMethod({
    name: 'nephdevAccount.status',
    permission: 'workspace',
    share: 'not-shared',
    params: null,
    handler: async () => (await server()).status()
  }),
  defineMethod({
    name: 'nephdevAccount.signIn.start',
    permission: 'workspace',
    share: 'not-shared',
    params: NephdevAccountSignInStartParams,
    handler: async ({ switchAccount, approveInBrowser }, ctx) =>
      (await server()).startSignIn(flowOwner(ctx), switchAccount ? 'switch-account' : 'sign-in', {
        approveInBrowser
      })
  }),
  defineMethod({
    name: 'nephdevAccount.signIn.wait',
    permission: 'workspace',
    share: 'not-shared',
    params: NephdevAccountSignInWaitParams,
    handler: async ({ flowId, afterRevision }, ctx) =>
      (await server()).waitSignIn(flowOwner(ctx), flowId, afterRevision, ctx.signal)
  }),
  defineMethod({
    name: 'nephdevAccount.signIn.complete',
    permission: 'workspace',
    share: 'not-shared',
    params: NephdevAccountSignInCompleteParams,
    handler: async ({ flowId, code, state, redirectUri }, ctx) =>
      (await server()).completeSignIn(flowOwner(ctx), flowId, { code, state, redirectUri })
  }),
  defineMethod({
    name: 'nephdevAccount.signIn.cancel',
    permission: 'workspace',
    share: 'not-shared',
    params: NephdevAccountSignInFlowParams,
    handler: async ({ flowId }, ctx) => (await server()).cancelSignIn(flowOwner(ctx), flowId)
  }),
  defineMethod({
    name: 'nephdevAccount.selectOrg',
    permission: 'workspace',
    share: 'not-shared',
    params: NephdevAccountSelectOrgParams,
    handler: async ({ orgId }) => (await server()).selectOrg(orgId)
  }),
  defineMethod({
    name: 'nephdevAccount.signOut',
    permission: 'workspace',
    share: 'not-shared',
    params: null,
    handler: async () => (await server()).signOut()
  }),
  defineStreamingMethod({
    name: 'nephdevAccount.subscribe',
    permission: 'workspace',
    share: 'not-shared',
    params: null,
    handler: async (_params, { runtime, connectionId }, emit) => {
      const account = await server()
      await new Promise<void>((resolve) => {
        const unsubscribe = account.onChanged((status) => emit({ type: 'status', status }))
        const subscriptionId = `nephdev-account-${connectionId ?? 'inproc'}-${++subscriptionSeq}`
        runtime.registerSubscriptionCleanup(
          subscriptionId,
          () => {
            unsubscribe()
            emit({ type: 'end' })
            resolve()
          },
          connectionId
        )
        emit({ type: 'ready', subscriptionId, status: account.status() })
      })
    }
  }),
  defineMethod({
    name: 'nephdevAccount.unsubscribe',
    permission: 'workspace',
    share: 'not-shared',
    params: NephdevAccountUnsubscribeParams,
    handler: async ({ subscriptionId }, { runtime }) => {
      runtime.cleanupSubscription(subscriptionId)
      return { unsubscribed: true }
    }
  })
]
