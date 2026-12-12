import { View, Text } from 'react-native'
import { Copy, ExternalLink, FolderOpen, GitBranch } from 'lucide-react-native'
import type { ConnectionPresentationModel } from '../screen-state/use-mobile-tasks-connection-presentation'
import { BottomDrawer } from '../../components/bottom-drawer/BottomDrawer'
import { LIST_LEADING_INSET, ListGroup, ListRow } from '../../components/list/ListGroup'
import { SheetHeader } from '../../components/nav-bar/SheetHeader'
import { openExternalLink } from '../../platform/external-links/external-link'
import {
  AddProjectView,
  addProjectViewBusy,
  addProjectViewFills
} from '../../project-admission/AddProjectView'
import { TASK_SECONDARY_DRAWER_Z_INDEX } from '../task-list/mobile-tasks-options'
import type { MobileTasksAddProject } from './use-mobile-tasks-add-project'

// "Repository not in NephDev" for a GitHub Project item: clone it or pick its folder, as views of this one drawer.
export function renderMobileTasksProjectMissingRepoDrawer(
  model: ConnectionPresentationModel,
  addProject: MobileTasksAddProject
) {
  const {
    colors,
    styles,
    t,
    copiedLinkKey,
    copyTextToClipboard,
    projectRepoNotInNephdev,
    setProjectRepoNotInNephdev,
    taskUiReady
  } = model
  // Only an item whose repository is known can be cloned or matched to a folder; older hosts can't add one.
  const addHere = projectRepoNotInNephdev?.row ? addProject.hostLabel : null
  const adding = addProject.flow.page !== null
  const fills = addProjectViewFills(addProject.flow.page)
  return (
    <BottomDrawer
      visible={taskUiReady && (projectRepoNotInNephdev != null || adding)}
      onClose={() => {
        setProjectRepoNotInNephdev(null)
        if (adding) {
          addProject.flow.exit()
        }
      }}
      // Layer above the project detail rendered later in the shared host.
      zIndex={TASK_SECONDARY_DRAWER_Z_INDEX}
      // Clone and Choose its folder are this drawer's own views, never a sheet over it.
      dismissible={!addProjectViewBusy(addProject.flow)}
      fillAvailable={fills}
      contentScrollable={!fills}
      dragContentToDismiss={!fills}
    >
      {adding ? (
        <AddProjectView flow={addProject.flow} />
      ) : projectRepoNotInNephdev ? (
        <View>
          {addHere ? (
            <>
              <SheetHeader
                title={t('tasks.projectDetailDrawer.notInNephdev', 'Not in NephDev')}
                subtitle={`${projectRepoNotInNephdev.owner}/${projectRepoNotInNephdev.repo}`}
              />
              <ListGroup separatorInset={LIST_LEADING_INSET}>
                <ListRow
                  key="clone"
                  title={t('tasks.projectDetailDrawer.cloneTo', 'Clone to {{host}}', {
                    host: addHere
                  })}
                  leading={<GitBranch size={16} color={colors.textPrimary} />}
                  onPress={() => addProject.start('clone')}
                />
                <ListRow
                  key="folder"
                  title={t('tasks.projectDetailDrawer.chooseItsFolder', 'Choose its folder…')}
                  leading={<FolderOpen size={16} color={colors.textPrimary} />}
                  onPress={() => addProject.start('folder')}
                />
              </ListGroup>
              <View style={styles.groupGap} />
            </>
          ) : (
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>
                {t('tasks.projectDetailDrawer.repositoryNotInNephdev', 'Repository not in NephDev')}
              </Text>
              <Text style={styles.sheetSubtitle}>
                {t(
                  'tasks.projectDetailDrawer.addRepositoryFromDesktop',
                  '{{repository}} is not added to NephDev. Add this repository from the desktop app, then refresh mobile Tasks.',
                  { repository: `${projectRepoNotInNephdev.owner}/${projectRepoNotInNephdev.repo}` }
                )}
              </Text>
            </View>
          )}

          <ListGroup separatorInset={LIST_LEADING_INSET}>
            {projectRepoNotInNephdev.url ? (
              <ListRow
                key="open"
                title={t('tasks.projectDetailDrawer.openInGitHub', 'Open in GitHub')}
                leading={<ExternalLink size={16} color={colors.textPrimary} />}
                onPress={() => {
                  if (projectRepoNotInNephdev.url) {
                    void openExternalLink(projectRepoNotInNephdev.url)
                  }
                }}
              />
            ) : null}
            <ListRow
              key="copy"
              title={
                copiedLinkKey ===
                `project-repo:${projectRepoNotInNephdev.owner}/${projectRepoNotInNephdev.repo}`
                  ? t('common.copied', 'Copied')
                  : t('tasks.projectDetailDrawer.copyRepository', 'Copy repository')
              }
              leading={<Copy size={16} color={colors.textPrimary} />}
              onPress={() =>
                void copyTextToClipboard(
                  `project-repo:${projectRepoNotInNephdev.owner}/${projectRepoNotInNephdev.repo}`,
                  `${projectRepoNotInNephdev.owner}/${projectRepoNotInNephdev.repo}`
                )
              }
            />
          </ListGroup>
        </View>
      ) : null}
    </BottomDrawer>
  )
}
