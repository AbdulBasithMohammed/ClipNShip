import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'
import { importPaths } from './lib/media'

// test hook used by the main process dev screenshot mode
;(window as unknown as { __importForTest: typeof importPaths }).__importForTest = importPaths

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
