import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useBlocker } from 'react-router-dom'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { RecordingGuardContext, type RequestLeaveOptions } from '@/contexts/recordingGuardContext'
import type { RecordingPhase } from '@/lib/recordingPhase'
import { logger } from '@/lib/logger'

const DESCRIPTIONS: Record<RecordingPhase, string> = {
  idle: '',
  recording: 'You are still recording. If you leave now, what you have said will not be saved.',
  processing: 'The recording is still being processed. If you leave now, it will not fill in the session.',
  unsent: 'The recording could not be sent. Stay and press Try again to keep it.',
}

interface PendingLeave extends RequestLeaveOptions {
  action: () => unknown
}

/**
 * Asks before anything discards a recording: in-app navigation, browser Back,
 * and actions passed to `requestLeave`. Closing or refreshing the tab gets the
 * browser's generic warning. Must be rendered inside a data router.
 */
export function RecordingGuardProvider({ children }: { children: ReactNode }) {
  const [phase, setPhaseState] = useState<RecordingPhase>('idle')
  const [pending, setPending] = useState<PendingLeave | null>(null)
  // Refs because navigation and unload events read these outside of render.
  const phaseRef = useRef<RecordingPhase>('idle')
  const leaveAcceptedRef = useRef(false)

  const setPhase = useCallback((next: RecordingPhase) => {
    phaseRef.current = next
    setPhaseState(next)
    if (next === 'idle') {
      leaveAcceptedRef.current = false
      setPending(null)
    }
  }, [])

  const requestLeave = useCallback((action: () => unknown, options?: RequestLeaveOptions) => {
    if (phaseRef.current === 'idle') {
      void action()
      return
    }
    setPending({ action, ...options })
  }, [])

  const blocker = useBlocker(useCallback(
    () => phaseRef.current !== 'idle' && !leaveAcceptedRef.current,
    [],
  ))

  // The recording was used while the question was open: nothing is lost any more, so stay for the review.
  useEffect(() => {
    if (phase === 'idle' && blocker.state === 'blocked') blocker.reset()
  }, [phase, blocker])

  useEffect(() => {
    if (phase === 'idle') return
    function onBeforeUnload(e: BeforeUnloadEvent) {
      if (!leaveAcceptedRef.current) e.preventDefault()
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [phase])

  function stay() {
    setPending(null)
    if (blocker.state === 'blocked') blocker.reset()
  }

  async function leave() {
    if (blocker.state === 'blocked') {
      blocker.proceed()
      return
    }
    if (!pending) return
    setPending(null)
    leaveAcceptedRef.current = true
    try {
      await pending.action()
      if (!pending.unloadsPage) leaveAcceptedRef.current = false
    } catch (err) {
      leaveAcceptedRef.current = false
      logger.error('RecordingGuard', 'leave action failed', err)
    }
  }

  const value = useMemo(() => ({ phase, setPhase, requestLeave }), [phase, setPhase, requestLeave])
  const open = phase !== 'idle' && (pending !== null || blocker.state === 'blocked')

  return (
    <RecordingGuardContext.Provider value={value}>
      {children}
      <AlertDialog open={open} onOpenChange={(next) => { if (!next) stay() }}>
        <AlertDialogContent data-testid="recording-leave-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>The recording will be lost.</AlertDialogTitle>
            <AlertDialogDescription>{DESCRIPTIONS[phase]}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="recording-stay-btn">
              {phase === 'recording' ? 'Keep recording' : 'Stay on this page'}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void leave()}
              className="bg-red-600 text-white hover:bg-red-700"
              data-testid="recording-leave-btn"
            >
              Leave anyway
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </RecordingGuardContext.Provider>
  )
}
