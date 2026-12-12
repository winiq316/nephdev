const NEPHDEV_JOURNAL_SESSION_MARKER = '#nephdev-journal:'

export function buildNephdevJournalSessionPath(dbPath: string, nephdevSessionId: string): string {
  return `${dbPath}${NEPHDEV_JOURNAL_SESSION_MARKER}${nephdevSessionId}`
}

export function splitNephdevJournalSessionPath(
  filePath: string
): { dbPath: string; nephdevSessionId: string } | null {
  const index = filePath.lastIndexOf(NEPHDEV_JOURNAL_SESSION_MARKER)
  if (index <= 0) {
    return null
  }
  const dbPath = filePath.slice(0, index)
  const nephdevSessionId = filePath.slice(index + NEPHDEV_JOURNAL_SESSION_MARKER.length)
  if (
    !nephdevSessionId ||
    nephdevSessionId.includes('/') ||
    nephdevSessionId.includes('\\') ||
    nephdevSessionId.includes('#')
  ) {
    return null
  }
  return { dbPath, nephdevSessionId }
}

export function isNephdevJournalSessionPath(filePath: string): boolean {
  return splitNephdevJournalSessionPath(filePath) !== null
}
