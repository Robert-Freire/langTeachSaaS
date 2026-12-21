import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import { Auth0ProviderWithNavigate } from './Auth0ProviderWithNavigate'
import { MockAuth0Provider } from './test-utils/MockAuth0Provider'
import { RecordingGuardProvider } from './components/RecordingGuardProvider'
import './index.css'
import App from './App'

const isE2ETestMode = import.meta.env.DEV && import.meta.env.VITE_E2E_TEST_MODE === 'true'

const app = (
  <RecordingGuardProvider>
    <App />
  </RecordingGuardProvider>
)

// A data router because only it can block navigation (see RecordingGuardProvider).
// The route table itself stays in App.
const router = createBrowserRouter([
  {
    path: '*',
    element: isE2ETestMode
      ? <MockAuth0Provider>{app}</MockAuth0Provider>
      : <Auth0ProviderWithNavigate>{app}</Auth0ProviderWithNavigate>,
  },
])

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
)
