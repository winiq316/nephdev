// Sample plugin runs in a lazily forked plain-Node worker; its default export receives commands, events and capability-gated host API.
export default function activate(nephdev) {
  nephdev.commands.register('hello-ping', async () => {
    const stored = await nephdev.host.call('storage.get', { key: 'pings' })
    const count = (typeof stored?.value === 'number' ? stored.value : 0) + 1
    await nephdev.host.call('storage.set', { key: 'pings', value: count })
    // A string result is shown as-is in NephDev; objects are shown as JSON.
    return count === 1 ? 'Pong! First ping.' : `Pong! ${count} pings so far.`
  })

  nephdev.events.on('workspace.created', async (payload) => {
    nephdev.log(`${payload.kind} created: ${payload.workspaceId} at ${payload.path}`)
    await nephdev.host.call('notifications.show', {
      title: 'Workspace created',
      body: payload.path
    })
  })

  nephdev.events.on('agent.status.changed', (payload) => {
    nephdev.log(`agent status: ${payload.state} in ${payload.workspaceId ?? 'unknown workspace'}`)
  })
}
