import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import './index.css'
import { importPaths, replaceSource } from './lib/media'
import { useStore } from './state/project'

// Test hook for scripted runs (see devHooks in src/main/index.ts).
;(window as unknown as { __test: unknown }).__test = { importPaths, replaceSource, store: useStore }

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
