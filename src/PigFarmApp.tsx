import { useState } from 'react'
import { PiggyBank, ShieldCheck } from 'lucide-react'
import { PigFarmView } from './PigFarmView'
import { loadFarm, storeFarm } from './farm-data'
import type { FarmData, SowCardImport } from './farm-data'

export default function PigFarmApp() {
  const [farm, setFarm] = useState<FarmData>(loadFarm)

  const updateFarm = (next: FarmData) => {
    setFarm(next)
    try {
      storeFarm(next)
    } catch {
      window.alert('Farm data could not be saved in this browser. Export reports and keep regular backups.')
    }
  }

  const importSowcard = (file: File) => new Promise<SowCardImport>((resolve, reject) => {
    const request = new XMLHttpRequest()
    request.open('POST', `/api/import-sowcard?filename=${encodeURIComponent(file.name)}`)
    request.setRequestHeader('Content-Type', 'application/octet-stream')
    request.onerror = () => reject(new Error('Could not reach the local sowcard importer. Start the app with npm run dev.'))
    request.onload = () => {
      let result: SowCardImport & { detail?: string }
      try {
        result = JSON.parse(request.responseText) as SowCardImport & { detail?: string }
      } catch {
        reject(new Error('The sowcard importer returned an unreadable response.'))
        return
      }
      if (request.status < 200 || request.status >= 300) {
        reject(new Error(result.detail || `Sowcard import failed (${request.status}).`))
        return
      }
      resolve(result)
    }
    request.send(file)
  })

  return (
    <div className="pig-app-shell">
      <header className="pig-app-header">
        <div className="pig-app-brand"><span><PiggyBank size={19} /></span><strong>AMS AgriPro</strong><small>Farm management</small></div>
        <div className="pig-app-privacy"><ShieldCheck size={15} /> Local browser data</div>
      </header>
      <main className="pig-app-main">
        <PigFarmView farm={farm} onChange={updateFarm} onImportSowcard={importSowcard} />
      </main>
    </div>
  )
}