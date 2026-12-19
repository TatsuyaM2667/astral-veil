import { createRoot } from 'react-dom/client'
import { useEffect, useState } from 'react'
import { initTerrain } from './game/terrain'
import './tokens.css'
import './styles.css'

const root = document.getElementById('root')
if (!root) throw new Error('Root element not found')

function Boot() {
  const [stage, setStage] = useState('起動中')
  const [error, setError] = useState<string | null>(null)
  const [App, setApp] = useState<React.ComponentType | null>(null)

  useEffect(() => {
    // terrain must exist before any module samples terrainHeight(), so the app is imported afterwards
    initTerrain(setStage)
      .then(() => import('./App'))
      .then((m) => setApp(() => m.default))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
  }, [])

  if (App) return <App />
  return (
    <div className="loading">
      <div className="loading-inner">
        <h1>ASTRAL VEIL</h1>
        <div className="loading-bar"><i /></div>
        <p className={error ? 'loading-error' : ''}>{error ?? stage}</p>
      </div>
    </div>
  )
}

createRoot(root).render(<Boot />)
