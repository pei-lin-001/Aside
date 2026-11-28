import { useChat } from './store'

/**
 * The one door from browsing into the reading column.
 *
 * RailBrowser and QuickOpen both call it and neither knows the store action's
 * name: the action lives in store/file.ts, where `openProjectPath` probes the
 * path and puts the file in the middle column or opens the popover on a folder.
 */
export function openProjectFile(projectId: string, path: string): void {
  void useChat.getState().openProjectPath(projectId, path)
}
