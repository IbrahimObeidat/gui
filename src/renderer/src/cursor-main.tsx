import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { AgentCursor } from './cursor/agent-cursor'
import { ErrorBoundary } from './lib/error-boundary'
import './styles.css'

const root = document.getElementById('root')
if (!root) throw new Error('Missing #root')
createRoot(root).render(
  <StrictMode>
    <ErrorBoundary fallback={() => null}>
      <AgentCursor />
    </ErrorBoundary>
  </StrictMode>,
)
