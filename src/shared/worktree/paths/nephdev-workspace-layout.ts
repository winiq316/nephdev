export type NephdevWorkspaceLayout = {
  path: string
  nestWorkspaces: boolean
}

export function normalizeWorkspaceDirHistory(value: unknown): NephdevWorkspaceLayout[] {
  return Array.isArray(value) ? value.filter(isNephdevWorkspaceLayout) : []
}

function isNephdevWorkspaceLayout(value: unknown): value is NephdevWorkspaceLayout {
  return (
    typeof value === 'object' &&
    value !== null &&
    'path' in value &&
    typeof value.path === 'string' &&
    'nestWorkspaces' in value &&
    typeof value.nestWorkspaces === 'boolean'
  )
}
