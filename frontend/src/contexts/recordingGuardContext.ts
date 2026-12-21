import { createContext, useContext } from 'react'
import type { RecordingPhase } from '@/lib/recordingPhase'

export interface RequestLeaveOptions {
  /** The action unloads the page after it resolves (e.g. logout), so the browser's own warning must stay off. */
  unloadsPage?: boolean
}

export interface RecordingGuard {
  phase: RecordingPhase
  setPhase: (phase: RecordingPhase) => void
  /** Runs `action` now, or after the teacher accepts losing the recording when there is one at risk. */
  requestLeave: (action: () => unknown, options?: RequestLeaveOptions) => void
}

// The default lets components render without the provider: nothing is ever at risk.
export const RecordingGuardContext = createContext<RecordingGuard>({
  phase: 'idle',
  setPhase: () => {},
  requestLeave: (action) => { void action() },
})

export function useRecordingGuard(): RecordingGuard {
  return useContext(RecordingGuardContext)
}
