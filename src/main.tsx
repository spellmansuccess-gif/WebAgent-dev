import React from 'react'
import ReactDOM from 'react-dom/client'
import './styles/globals.css'
import App from './App'

async function bootstrap() {
  // Detect runtime: Tauri sets __TAURI_INTERNALS__, Electron exposes window.api
  const isTauri = '__TAURI_INTERNALS__' in window

  if (isTauri) {
    const { api } = await import('./lib/tauri-api')
    // Expose as window.api so all stores work unchanged
    ;(window as unknown as Record<string, unknown>).api = api
  }

  ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  )
}

bootstrap().catch(console.error)
