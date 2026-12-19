import { todayIso } from './dates.ts'
import type { Change } from './dialogs.tsx'
import type { FarmData } from './farm-data.ts'
import { download, fileSafe } from './format.ts'

export const saveBackup = (farm: FarmData, change: Change) => {
  const lastBackup = todayIso()
  download(`${fileSafe(farm.farmName)}-backup-${lastBackup}.json`, JSON.stringify({ ...farm, lastBackup }), 'application/json')
  change((f) => ({ ...f, lastBackup }), 'Backup saved to your downloads. Keep a copy somewhere else too, such as your email.')
}
