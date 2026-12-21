import { useLayoutEffect, useState } from 'react'
import type { RecorderState } from '@/components/audio/AudioRecorder'
import { useRecordingGuard } from '@/contexts/recordingGuardContext'
import { getRecordingPhase, isRecordingBusy } from '@/lib/recordingPhase'

/** Connects a session page's recorder to the app-wide recording guard. */
export function useSessionRecordingGuard(isExtracting: boolean) {
  const { setPhase, requestLeave } = useRecordingGuard()
  const [recorderState, setRecorderState] = useState<RecorderState>('idle')
  const phase = getRecordingPhase(recorderState, isExtracting)

  // Layout effects: no moment where the page looks locked but leaving is still allowed
  useLayoutEffect(() => { setPhase(phase) }, [phase, setPhase])
  useLayoutEffect(() => () => setPhase('idle'), [setPhase])

  const statusText =
    phase === 'recording' ? 'Stop the recording to continue'
    : phase === 'processing' ? 'Processing recording...'
    : null

  return {
    busy: isRecordingBusy(phase),
    atRisk: phase !== 'idle',
    statusText,
    onRecorderStateChange: setRecorderState,
    requestLeave,
  }
}
