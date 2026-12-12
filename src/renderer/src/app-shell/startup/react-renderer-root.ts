import { createRoot, type Root } from 'react-dom/client'

type RendererRootHotData = {
  nephdevRendererRoot?: Root
}

export function getOrCreateRendererRoot(
  container: HTMLElement,
  hotData?: RendererRootHotData
): Root {
  const existingRoot = hotData?.nephdevRendererRoot
  if (existingRoot) {
    return existingRoot
  }
  const root = createRoot(container)
  if (hotData) {
    hotData.nephdevRendererRoot = root
  }
  return root
}
