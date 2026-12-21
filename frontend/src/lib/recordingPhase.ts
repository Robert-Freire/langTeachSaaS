import type { RecorderState } from '@/components/audio/AudioRecorder'

/**
 * Where a page's recording stands:
 * - idle: nothing that could be lost
 * - recording: the microphone is on
 * - processing: uploading, transcribing or filling in the fields
 * - unsent: the upload failed and the audio only exists in this page
 */
export type RecordingPhase = 'idle' | 'recording' | 'processing' | 'unsent'

export function getRecordingPhase(recorderState: RecorderState, isExtracting: boolean): RecordingPhase {
  if (recorderState === 'recording') return 'recording'
  if (recorderState === 'uploading' || isExtracting) return 'processing'
  if (recorderState === 'error') return 'unsent'
  return 'idle'
}

/** The page must not be edited or finished while this is true. */
export function isRecordingBusy(phase: RecordingPhase): boolean {
  return phase === 'recording' || phase === 'processing'
}
