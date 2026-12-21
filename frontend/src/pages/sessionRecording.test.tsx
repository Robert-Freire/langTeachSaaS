import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import { RecordingGuardProvider } from '@/components/RecordingGuardProvider'
import LogSession from './LogSession'
import GroupLogSession from './GroupLogSession'
import * as voiceNotesApi from '@/api/voiceNotes'
import * as sessionLogsApi from '@/api/sessionLogs'
import * as groupsApi from '@/api/groups'

// Real recorder, guard and router: these tests cover how they work together on both session pages.

vi.mock('@/api/voiceNotes', () => ({ uploadVoiceNote: vi.fn() }))
vi.mock('@/api/students', () => ({
  getStudent: vi.fn(),
  appendTeachingTodo: vi.fn(),
  updateTeachingTodo: vi.fn(),
  deleteTeachingTodo: vi.fn(),
}))
vi.mock('@/api/followups', () => ({
  getFollowups: vi.fn().mockResolvedValue([]),
  createFollowup: vi.fn(),
  updateFollowupStatus: vi.fn(),
}))
vi.mock('@/api/lessons', () => ({
  getLessons: vi.fn().mockResolvedValue({ items: [], totalCount: 0, page: 1, pageSize: 100 }),
}))
vi.mock('@/api/sessionLogs', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/api/sessionLogs')>(),
  getSession: vi.fn(),
  listSessions: vi.fn(),
  createSession: vi.fn(),
  updateSession: vi.fn(),
  extractSessionReflection: vi.fn(),
}))
vi.mock('@/api/groups', () => ({
  getGroup: vi.fn(),
  listGroupSessions: vi.fn(),
  getGroupSession: vi.fn(),
  createGroupSession: vi.fn(),
  updateGroupSession: vi.fn(),
  appendGroupTeachingIdea: vi.fn(),
  extractGroupSessionReflection: vi.fn(),
}))
vi.mock('@/components/session/TopicTagsInput', () => ({ TopicTagsInput: () => <div /> }))

import { getStudent } from '@/api/students'

const stopTrack = vi.fn()
class MockMediaRecorder {
  static isTypeSupported = () => true
  ondataavailable: ((e: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  mimeType = 'audio/webm'
  state = 'inactive'
  start() { this.state = 'recording' }
  stop() {
    this.state = 'inactive'
    this.ondataavailable?.({ data: new Blob(['audio']) })
    this.onstop?.()
  }
}
vi.stubGlobal('MediaRecorder', MockMediaRecorder)
Object.defineProperty(window.navigator, 'mediaDevices', {
  value: { getUserMedia: async () => ({ getTracks: () => [{ stop: stopTrack }] }) },
  configurable: true,
})

const SESSION = {
  id: 'session-1', sessionDate: '2026-04-15T10:00:00Z', actualContent: 'Before', homeworkAssigned: null,
  nextSessionTopics: null, generalNotes: null, topicTags: '[]', isCancelled: false, duration: 60, title: null,
  previousHomeworkStatusName: 'NotApplicable', mentionedDifficultyPairs: '[]', suggestedDifficulties: '[]',
  createdAt: '2026-04-15T10:00:00Z', updatedAt: '2026-04-15T10:00:00Z',
} as unknown as sessionLogsApi.SessionLog

const STUDENT = {
  id: 'x1', name: 'Ana Seed',
  level: { cefrLevel: 'B1', skillLevelOverrides: {} },
  languages: { nativeLanguages: [] },
  profile: { shortTermObjectives: [], teachingTodos: [], difficulties: [], teachingNotes: null },
}
const GROUP = { id: 'x1', name: 'Martes B1', cefrLevel: 'B1', memberCount: 0, members: [], teachingIdeas: [] }

const NOTE = { id: 'note-1', transcription: 'Hoy hemos trabajado el subjuntivo' } as voiceNotesApi.VoiceNote
const EXTRACTED = { whatWasCovered: { value: 'Subjunctive', mode: 'replace' } }

function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: Error) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

const pages = [
  { name: 'student, create', path: '/students/x1/log-session', home: '/students/x1' },
  { name: 'student, edit', path: '/students/x1/sessions/session-1/edit', home: '/students/x1' },
  { name: 'group, create', path: '/groups/x1/log-session', home: '/groups/x1' },
  { name: 'group, edit', path: '/groups/x1/sessions/session-1/edit', home: '/groups/x1' },
]

describe.each(pages)('recording a session ($name)', ({ path, home }) => {
  const extract = path.startsWith('/students')
    ? vi.mocked(sessionLogsApi.extractSessionReflection)
    : vi.mocked(groupsApi.extractGroupSessionReflection)

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getStudent).mockResolvedValue(STUDENT as never)
    vi.mocked(groupsApi.getGroup).mockResolvedValue(GROUP as never)
    vi.mocked(sessionLogsApi.listSessions).mockResolvedValue([])
    vi.mocked(groupsApi.listGroupSessions).mockResolvedValue([])
    for (const fn of [
      sessionLogsApi.getSession, sessionLogsApi.createSession, sessionLogsApi.updateSession,
      groupsApi.getGroupSession, groupsApi.createGroupSession, groupsApi.updateGroupSession,
    ]) vi.mocked(fn).mockResolvedValue(SESSION as never)
    vi.mocked(voiceNotesApi.uploadVoiceNote).mockResolvedValue(NOTE)
    extract.mockResolvedValue(EXTRACTED as never)
  })

  async function renderPage() {
    const router = createMemoryRouter([
      { path: '/students/:id/log-session', element: <LogSession /> },
      { path: '/students/:id/sessions/:sessionId/edit', element: <LogSession /> },
      { path: '/groups/:id/log-session', element: <GroupLogSession /> },
      { path: '/groups/:id/sessions/:sessionId/edit', element: <GroupLogSession /> },
      { path: '*', element: <p>Elsewhere</p> },
    ].map(r => ({ ...r, element: <RecordingGuardProvider>{r.element}</RecordingGuardProvider> })), { initialEntries: [path] })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>)
    await screen.findByTestId('actual-content')
    return router
  }

  async function record() {
    await userEvent.click(screen.getByTestId('record-button'))
    await screen.findByTestId('stop-button')
  }

  function expectLocked(status: string) {
    expect(screen.getByTestId('done-btn')).toBeDisabled()
    expect(screen.getByTestId('actual-content')).toBeDisabled()
    expect(screen.getByTestId('duration-select')).toBeDisabled()
    expect(screen.getByTestId('back-button')).toBeEnabled()
    expect(screen.getByTestId('recording-status')).toHaveTextContent(status)
  }

  async function expectUnlocked() {
    await waitFor(() => expect(screen.getByTestId('done-btn')).toBeEnabled())
    expect(screen.getByTestId('actual-content')).toBeEnabled()
    expect(screen.getByTestId('recording-status')).toBeEmptyDOMElement()
  }

  it('locks the page from recording until the fields are filled in, then Done leaves without a question', async () => {
    const upload = deferred<voiceNotesApi.VoiceNote>()
    const extraction = deferred<never>()
    vi.mocked(voiceNotesApi.uploadVoiceNote).mockReturnValue(upload.promise)
    extract.mockReturnValue(extraction.promise)
    const router = await renderPage()
    await expectUnlocked()

    await record()
    expectLocked('Stop the recording to continue')
    fireEvent.keyDown(document, { key: 'Enter', ctrlKey: true })
    expect(router.state.location.pathname).toBe(path)

    await userEvent.click(screen.getByTestId('stop-button'))
    expectLocked('Processing recording...')
    await act(async () => upload.resolve(NOTE))
    await screen.findByTestId('extracting-indicator')
    expectLocked('Processing recording...')
    expect(screen.getByTestId('record-again-button')).toBeDisabled()
    await act(async () => extraction.resolve(EXTRACTED as never))
    await expectUnlocked()
    expect(screen.getByTestId('record-again-button')).toBeEnabled()
    expect(screen.getByTestId('actual-content')).toHaveValue('Subjunctive')

    await userEvent.click(screen.getByTestId('done-btn'))
    await waitFor(() => expect(router.state.location.pathname).toBe(home))
  })

  it('Back asks, staying keeps the recording, leaving releases the microphone', async () => {
    const router = await renderPage()
    await record()
    await userEvent.click(screen.getByTestId('back-button'))
    await userEvent.click(await screen.findByRole('button', { name: 'Keep recording' }))
    expect(screen.getByTestId('stop-button')).toBeInTheDocument()
    expect(stopTrack).not.toHaveBeenCalled()

    await userEvent.click(screen.getByTestId('back-button'))
    await userEvent.click(await screen.findByTestId('recording-leave-btn'))
    await waitFor(() => expect(router.state.location.pathname).toBe(home))
    expect(stopTrack).toHaveBeenCalled()
    expect(voiceNotesApi.uploadVoiceNote).not.toHaveBeenCalled()
  })

  it('keeps the audio after a failed upload: Done asks, and Try again sends the same file', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(voiceNotesApi.uploadVoiceNote).mockRejectedValueOnce(new Error('offline'))
    const router = await renderPage()
    await record()
    await userEvent.click(screen.getByTestId('stop-button'))
    await screen.findByTestId('retry-button')
    await expectUnlocked()

    await userEvent.click(screen.getByTestId('done-btn'))
    await userEvent.click(await screen.findByRole('button', { name: 'Stay on this page' }))
    expect(router.state.location.pathname).toBe(path)

    await userEvent.click(screen.getByTestId('retry-button'))
    await waitFor(() => expect(screen.getByTestId('actual-content')).toHaveValue('Subjunctive'))
    const [[first], [second]] = vi.mocked(voiceNotesApi.uploadVoiceNote).mock.calls
    expect(second).toBe(first)
  })

  it('Leave anyway from Done saves the fields typed after a failed upload', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(voiceNotesApi.uploadVoiceNote).mockRejectedValue(new Error('offline'))
    const router = await renderPage()
    await record()
    await userEvent.click(screen.getByTestId('stop-button'))
    await screen.findByTestId('retry-button')
    fireEvent.change(screen.getByTestId('actual-content'), { target: { value: 'Typed by hand' } })
    await userEvent.click(screen.getByTestId('done-btn'))
    await userEvent.click(await screen.findByTestId('recording-leave-btn'))
    await waitFor(() => expect(router.state.location.pathname).toBe(home))
    const saves = [
      sessionLogsApi.createSession, sessionLogsApi.updateSession,
      groupsApi.createGroupSession, groupsApi.updateGroupSession,
    ].flatMap(fn => vi.mocked(fn).mock.calls as unknown[][])
    expect(JSON.stringify(saves)).toContain('Typed by hand')
  })

  it('protects an existing audio file while it is processed', async () => {
    const upload = deferred<voiceNotesApi.VoiceNote>()
    vi.mocked(voiceNotesApi.uploadVoiceNote).mockReturnValue(upload.promise)
    const router = await renderPage()
    fireEvent.change(screen.getByTestId('audio-file-input'), {
      target: { files: [new File(['x'], 'class.webm', { type: 'audio/webm' })] },
    })
    await waitFor(() => expectLocked('Processing recording...'))
    await userEvent.click(screen.getByTestId('back-button'))
    await userEvent.click(await screen.findByRole('button', { name: 'Stay on this page' }))
    expect(router.state.location.pathname).toBe(path)
    await act(async () => upload.resolve(NOTE))
    await expectUnlocked()
    expect(screen.getByTestId('actual-content')).toHaveValue('Subjunctive')
  })

  it('unlocks without a leave question when the analysis fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    extract.mockRejectedValue(new Error('boom'))
    const router = await renderPage()
    await record()
    await userEvent.click(screen.getByTestId('stop-button'))
    await screen.findByTestId('extraction-error')
    await expectUnlocked()
    await userEvent.click(screen.getByTestId('done-btn'))
    await waitFor(() => expect(router.state.location.pathname).toBe(home))
  })
})
