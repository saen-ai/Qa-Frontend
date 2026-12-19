// The automated tests run the real app many times over. With DHQA_HIDDEN=1 it stays out of the owner's way.
import { app, type BaseWindow } from 'electron'

export const quiet = process.env.DHQA_HIDDEN === '1'

/** No Dock icon, and never takes over from the app the owner is using. Call it before the app is ready. */
export function hideApp(): void {
  if (!quiet) return
  if (process.platform === 'darwin') app.setActivationPolicy('accessory')
  app.dock?.hide()
}

/** Open but invisible: a window that is really hidden stops drawing, and the tests need pages to draw. */
export function hideWindow(win: BaseWindow): void {
  if (!quiet) return
  win.setOpacity(0)
  win.setIgnoreMouseEvents(true)
  if (process.platform === 'darwin') win.setHiddenInMissionControl(true)
  else win.setSkipTaskbar(true)
  win.showInactive()
}
