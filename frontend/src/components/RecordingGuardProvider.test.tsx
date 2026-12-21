import { useEffect } from 'react'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Link, Outlet, RouterProvider, createMemoryRouter } from 'react-router-dom'
import { RecordingGuardProvider } from './RecordingGuardProvider'
import { useRecordingGuard, type RecordingGuard } from '@/contexts/recordingGuardContext'
import type { RecordingPhase } from '@/lib/recordingPhase'

let guard: RecordingGuard

function Page() {
  const value = useRecordingGuard()
  useEffect(() => { guard = value }, [value])
  return <Link to="/other">Other page</Link>
}

function renderGuard() {
  const router = createMemoryRouter([
    {
      element: <RecordingGuardProvider><Outlet /></RecordingGuardProvider>,
      children: [
        { path: '/before', element: <p>Before</p> },
        { path: '/session', element: <Page /> },
        { path: '/other', element: <p>Other</p> },
      ],
    },
  ], { initialEntries: ['/before', '/session'], initialIndex: 1 })
  render(<RouterProvider router={router} />)
  return router
}

const setPhase = (phase: RecordingPhase) => act(() => guard.setPhase(phase))

function closeTabIsBlocked() {
  const event = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(event)
  return event.defaultPrevented
}

describe('RecordingGuardProvider', () => {
  beforeEach(() => vi.clearAllMocks())

  it('lets navigation, actions and tab closing through when nothing is at risk', async () => {
    const router = renderGuard()
    const action = vi.fn()
    act(() => guard.requestLeave(action))
    expect(action).toHaveBeenCalledOnce()
    expect(closeTabIsBlocked()).toBe(false)
    await userEvent.click(screen.getByText('Other page'))
    expect(router.state.location.pathname).toBe('/other')
  })

  it.each([
    ['recording', 'Keep recording'],
    ['processing', 'Stay on this page'],
    ['unsent', 'Stay on this page'],
  ] as const)('asks before a link leaves while %s', async (phase, stayLabel) => {
    const router = renderGuard()
    await setPhase(phase)
    await userEvent.click(screen.getByText('Other page'))
    expect(await screen.findByText('The recording will be lost.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: stayLabel }))
    await waitFor(() => expect(screen.queryByTestId('recording-leave-dialog')).not.toBeInTheDocument())
    expect(router.state.location.pathname).toBe('/session')

    await userEvent.click(screen.getByText('Other page'))
    await userEvent.click(await screen.findByTestId('recording-leave-btn'))
    await waitFor(() => expect(router.state.location.pathname).toBe('/other'))
  })

  it('asks before browser Back leaves', async () => {
    const router = renderGuard()
    await setPhase('recording')
    await act(() => router.navigate(-1))
    expect(router.state.location.pathname).toBe('/session')
    await userEvent.click(await screen.findByTestId('recording-leave-btn'))
    await waitFor(() => expect(router.state.location.pathname).toBe('/before'))
  })

  it('asks only once when an accepted action navigates', async () => {
    const router = renderGuard()
    await setPhase('unsent')
    act(() => guard.requestLeave(async () => {
      await Promise.resolve()
      await router.navigate('/other')
    }))
    await userEvent.click(await screen.findByTestId('recording-leave-btn'))
    await waitFor(() => expect(router.state.location.pathname).toBe('/other'))
    expect(screen.queryByTestId('recording-leave-dialog')).not.toBeInTheDocument()
  })

  it('protects the recording again when an accepted action does not leave', async () => {
    const router = renderGuard()
    await setPhase('unsent')
    act(() => guard.requestLeave(() => {}))
    await userEvent.click(await screen.findByTestId('recording-leave-btn'))
    await waitFor(() => expect(screen.queryByTestId('recording-leave-dialog')).not.toBeInTheDocument())
    await userEvent.click(screen.getByText('Other page'))
    expect(await screen.findByTestId('recording-leave-dialog')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/session')
  })

  it('closes the question and stays when the recording has been used meanwhile', async () => {
    const router = renderGuard()
    await setPhase('processing')
    await userEvent.click(screen.getByText('Other page'))
    await screen.findByTestId('recording-leave-dialog')
    await setPhase('idle')
    await waitFor(() => expect(screen.queryByTestId('recording-leave-dialog')).not.toBeInTheDocument())
    expect(router.state.location.pathname).toBe('/session')
    await userEvent.click(screen.getByText('Other page'))
    expect(router.state.location.pathname).toBe('/other')
  })

  it('triggers the browser warning on tab close, but not after logout was accepted', async () => {
    renderGuard()
    await setPhase('recording')
    expect(closeTabIsBlocked()).toBe(true)
    const logout = vi.fn().mockResolvedValue(undefined)
    act(() => guard.requestLeave(logout, { unloadsPage: true }))
    expect(logout).not.toHaveBeenCalled()
    await userEvent.click(await screen.findByTestId('recording-leave-btn'))
    await waitFor(() => expect(logout).toHaveBeenCalledOnce())
    expect(closeTabIsBlocked()).toBe(false)
  })

  it('restores the browser warning when logout fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    renderGuard()
    await setPhase('recording')
    act(() => guard.requestLeave(() => Promise.reject(new Error('offline')), { unloadsPage: true }))
    await userEvent.click(await screen.findByTestId('recording-leave-btn'))
    await waitFor(() => expect(closeTabIsBlocked()).toBe(true))
  })
})
