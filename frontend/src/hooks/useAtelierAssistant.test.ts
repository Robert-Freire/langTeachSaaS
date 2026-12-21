import { act, renderHook } from '@testing-library/react'
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest'
import React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useAtelierAssistant } from './useAtelierAssistant'
import type { SessionLog } from '../api/sessionLogs'

function makeWrapper(qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  return ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client: qc }, children)
}

vi.mock('../api/assistant', () => ({
  proposeAssistant: vi.fn(),
  applyStudentProposal: vi.fn(),
  applyStudentProposalAppend: vi.fn(),
  applySessionProposal: vi.fn(),
  applyGroupSessionProposal: vi.fn(),
  applyTodoProposal: vi.fn(),
  applyNewSessionProposal: vi.fn(),
}))

vi.mock('../api/students', () => ({
  createStudent: vi.fn(),
}))

vi.mock('../api/sessionLogs', async importOriginal => ({
  ...await importOriginal<typeof import('../api/sessionLogs')>(),
  createSession: vi.fn(),
}))

vi.mock('../api/groups', () => ({ createGroupSession: vi.fn() }))
import { createGroupSession } from '../api/groups'
const mockCreateGroupSession = vi.mocked(createGroupSession)

import * as assistantApi from '../api/assistant'
import * as studentsApi from '../api/students'
import * as sessionLogsApi from '../api/sessionLogs'

const mockPropose = vi.mocked(assistantApi.proposeAssistant)
const mockApplyStudent = vi.mocked(assistantApi.applyStudentProposal)
const mockApplyStudentAppend = vi.mocked(assistantApi.applyStudentProposalAppend)
const mockApplySession = vi.mocked(assistantApi.applySessionProposal)
const mockApplyGroupSession = vi.mocked(assistantApi.applyGroupSessionProposal)
const mockApplyTodo = vi.mocked(assistantApi.applyTodoProposal)
const mockApplyNewSession = vi.mocked(assistantApi.applyNewSessionProposal)
const mockCreateStudent = vi.mocked(studentsApi.createStudent)
const mockCreateSession = vi.mocked(sessionLogsApi.createSession)

const sampleProposals = [
  { id: 'p1', type: 'student' as const, field: 'cefrLevel', label: 'CEFR Level', oldValue: 'A2', newValue: 'B1' },
  { id: 'p2', type: 'session' as const, field: 'title', label: 'Session Title', oldValue: null, newValue: 'Past Perfect' },
  { id: 'p3', type: 'todo' as const, field: 'text', label: 'Teaching Idea', oldValue: null, newValue: 'Review passive voice' },
]

function makeSession(overrides: Partial<SessionLog> = {}): SessionLog {
  return { id: 'session-1', studentId: 'student-1', groupId: null, targetType: 'student', targetName: 'Test', sessionDate: '2026-05-09', title: 'Session', isCancelled: false, createdAt: '', updatedAt: '', plannedContent: null, actualContent: null, homeworkAssigned: null, previousHomeworkStatus: 0, previousHomeworkStatusName: 'NotApplicable', nextSessionTopics: null, generalNotes: null, levelReassessmentSkill: null, levelReassessmentLevel: null, linkedLessonId: null, topicTags: '[]', status: 1, statusName: 'Confirmed', mentionedDifficultyPairs: '[]', suggestedDifficulties: '[]', duration: null, hasVoiceNote: false, ...overrides }
}

describe('useAtelierAssistant', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('initialises with null transcription, not processing, empty proposals', () => {
    const { result } = renderHook(() => useAtelierAssistant('student-1', 'session-1'), { wrapper: makeWrapper() })
    expect(result.current.transcription).toBeNull()
    expect(result.current.processing).toBe(false)
    expect(result.current.proposals).toHaveLength(0)
  })

  it('submit: sets transcription and processing immediately, then populates proposals', async () => {
    mockPropose.mockResolvedValueOnce({ proposals: sampleProposals })
    const { result } = renderHook(() => useAtelierAssistant('student-1', 'session-1'), { wrapper: makeWrapper() })

    act(() => { result.current.submit('We covered past perfect.') })
    expect(result.current.transcription).toBe('We covered past perfect.')
    expect(result.current.processing).toBe(true)

    await act(async () => { await vi.runAllTimersAsync() })
    expect(result.current.processing).toBe(false)
    expect(result.current.proposals).toHaveLength(3)
    expect(result.current.proposals[0].status).toBe('proposed')
  })

  it('submit: calls proposeAssistant with studentId and sessionId', async () => {
    mockPropose.mockResolvedValueOnce({ proposals: [] })
    const { result } = renderHook(() => useAtelierAssistant('student-1', 'session-1', undefined, undefined, { openSessionId: 'session-1' }), { wrapper: makeWrapper() })
    act(() => { result.current.submit('Some text') })
    await act(async () => { await vi.runAllTimersAsync() })
    expect(mockPropose).toHaveBeenCalledWith('Some text', 'student-1', 'session-1', undefined, undefined)
  })

  it('apply: routes student proposal to applyStudentProposal', async () => {
    mockPropose.mockResolvedValueOnce({ proposals: [sampleProposals[0]] })
    mockApplyStudent.mockResolvedValueOnce(undefined)
    const { result } = renderHook(() => useAtelierAssistant('student-1', null), { wrapper: makeWrapper() })

    act(() => { result.current.submit('text') })
    await act(async () => { await vi.runAllTimersAsync() })
    expect(result.current.proposals).toHaveLength(1)

    await act(async () => { await result.current.apply('p1') })
    expect(mockApplyStudent).toHaveBeenCalledWith('student-1', 'cefrLevel', 'B1')
    expect(result.current.proposals[0].status).toBe('applied')
  })

  it('apply: routes student append proposal to applyStudentProposalAppend', async () => {
    const appendPayload = { appendInterests: ['Flamenco', 'Cine de Almodóvar'] }
    const appendProposal = {
      id: 'pa1', type: 'student' as const, field: 'interests', label: 'Interests',
      oldValue: null, newValue: 'Flamenco, Cine de Almodóvar', action: 'append' as const,
      payload: appendPayload,
    }
    mockPropose.mockResolvedValueOnce({ proposals: [appendProposal] })
    mockApplyStudentAppend.mockResolvedValueOnce(undefined)
    const { result } = renderHook(() => useAtelierAssistant('student-1', null), { wrapper: makeWrapper() })

    act(() => { result.current.submit('text') })
    await act(async () => { await vi.runAllTimersAsync() })
    expect(result.current.proposals).toHaveLength(1)

    await act(async () => { await result.current.apply('pa1') })
    expect(mockApplyStudentAppend).toHaveBeenCalledWith('student-1', appendPayload)
    expect(mockApplyStudent).not.toHaveBeenCalled()
    expect(result.current.proposals[0].status).toBe('applied')
  })

  it('apply: routes session proposal to applySessionProposal', async () => {
    mockPropose.mockResolvedValueOnce({ proposals: [sampleProposals[1]] })
    mockApplySession.mockResolvedValueOnce(makeSession())
    const { result } = renderHook(() => useAtelierAssistant('student-1', 'session-1'), { wrapper: makeWrapper() })

    act(() => { result.current.submit('text') })
    await act(async () => { await vi.runAllTimersAsync() })
    expect(result.current.proposals).toHaveLength(1)

    await act(async () => { await result.current.apply('p2') })
    expect(mockApplySession).toHaveBeenCalledWith('student-1', 'session-1', 'title', 'Past Perfect')
    expect(result.current.proposals[0].status).toBe('applied')
  })

  it('apply: routes todo proposal to applyTodoProposal', async () => {
    mockPropose.mockResolvedValueOnce({ proposals: [sampleProposals[2]] })
    mockApplyTodo.mockResolvedValueOnce(undefined)
    const { result } = renderHook(() => useAtelierAssistant('student-1', null), { wrapper: makeWrapper() })

    act(() => { result.current.submit('text') })
    await act(async () => { await vi.runAllTimersAsync() })
    expect(result.current.proposals).toHaveLength(1)

    await act(async () => { await result.current.apply('p3') })
    expect(mockApplyTodo).toHaveBeenCalledWith('student-1', 'Review passive voice')
    expect(result.current.proposals[0].status).toBe('applied')
  })

  it('apply: calls applyTodoProposal with null dueDate', async () => {
    const todoProposal = { id: 'pt-date', type: 'todo' as const, field: 'text', label: 'Teaching Idea', oldValue: null, newValue: 'Repasar la voz pasiva', payload: null }
    mockPropose.mockResolvedValueOnce({ proposals: [todoProposal] })
    mockApplyTodo.mockResolvedValueOnce(undefined)
    const { result } = renderHook(() => useAtelierAssistant('student-1', null), { wrapper: makeWrapper() })

    act(() => { result.current.submit('text') })
    await act(async () => { await vi.runAllTimersAsync() })

    await act(async () => { await result.current.apply('pt-date') })
    expect(mockApplyTodo).toHaveBeenCalledWith('student-1', 'Repasar la voz pasiva')
  })

  it('apply: sets error status on failure without affecting other cards', async () => {
    mockPropose.mockResolvedValueOnce({ proposals: sampleProposals.slice(0, 2) })
    mockApplyStudent.mockRejectedValueOnce(new Error('Network error'))
    const { result } = renderHook(() => useAtelierAssistant('student-1', 'session-1'), { wrapper: makeWrapper() })

    act(() => { result.current.submit('text') })
    await act(async () => { await vi.runAllTimersAsync() })
    expect(result.current.proposals).toHaveLength(2)

    await act(async () => { await result.current.apply('p1') })
    expect(result.current.proposals.find(p => p.id === 'p1')?.status).toBe('error')
    expect(result.current.proposals.find(p => p.id === 'p2')?.status).toBe('proposed')
  })

  it('dismiss: sets status to dismissed and shows undo for 5s then hides', async () => {
    mockPropose.mockResolvedValueOnce({ proposals: [sampleProposals[0]] })
    const { result } = renderHook(() => useAtelierAssistant('student-1', null), { wrapper: makeWrapper() })

    act(() => { result.current.submit('text') })
    await act(async () => { await vi.runAllTimersAsync() })
    expect(result.current.proposals).toHaveLength(1)

    act(() => { result.current.dismiss('p1') })
    expect(result.current.proposals[0].status).toBe('dismissed')
    expect(result.current.proposals[0].undoVisible).toBe(true)

    act(() => { vi.advanceTimersByTime(5000) })
    expect(result.current.proposals[0].undoVisible).toBe(false)
  })

  it('undoDismiss: cancels timer and reverts to proposed', async () => {
    mockPropose.mockResolvedValueOnce({ proposals: [sampleProposals[0]] })
    const { result } = renderHook(() => useAtelierAssistant('student-1', null), { wrapper: makeWrapper() })

    act(() => { result.current.submit('text') })
    await act(async () => { await vi.runAllTimersAsync() })

    act(() => { result.current.dismiss('p1') })
    act(() => { result.current.undoDismiss('p1') })
    expect(result.current.proposals[0].status).toBe('proposed')
    expect(result.current.proposals[0].undoVisible).toBe(false)

    act(() => { vi.advanceTimersByTime(5000) })
    expect(result.current.proposals[0].status).toBe('proposed')
  })

  it('applyAll: applies only proposed cards sequentially', async () => {
    mockPropose.mockResolvedValueOnce({ proposals: sampleProposals.slice(0, 2) })
    mockApplyStudent.mockResolvedValueOnce(undefined)
    mockApplySession.mockResolvedValueOnce(makeSession())
    const { result } = renderHook(() => useAtelierAssistant('student-1', 'session-1'), { wrapper: makeWrapper() })

    act(() => { result.current.submit('text') })
    await act(async () => { await vi.runAllTimersAsync() })
    expect(result.current.proposals).toHaveLength(2)

    await act(async () => { await result.current.applyAll() })
    expect(result.current.proposals.every(p => p.status === 'applied')).toBe(true)
  })

  it('apply: routes newStudent proposal to createStudent and invalidates students query', async () => {
    const studentPayload = { name: 'Sofía', learningLanguage: 'inglés', cefrLevel: 'B1' }
    const newStudentProposal = { id: 'p4', type: 'newStudent' as const, field: 'profile', label: 'New Student', oldValue: null, newValue: 'Sofía', newStudentPayload: studentPayload }
    mockPropose.mockResolvedValueOnce({ proposals: [newStudentProposal] })
    mockCreateStudent.mockResolvedValueOnce({
      id: 'new-student-id', name: 'Sofía', learningLanguage: 'inglés',
      level: { cefrLevel: 'B1', officialCefrLevel: null, skillLevelOverrides: {} },
      languages: { nativeLanguages: [], spokenLanguages: [] },
      identity: { birthYear: null, age: null, profession: null, countryOfOrigin: null, cityOfOrigin: null, countryOfResidence: null, cityOfResidence: null, dateOfBirth: null, email: null },
      profile: { interests: [], personalNotes: null, teachingNotes: null, learningGoals: [], weaknesses: [], difficulties: [], shortTermObjectives: [], teachingTodos: [], reasonForStudying: null },
      commercial: { isActive: true, isCorporate: false, rate: null },
      createdAt: '', updatedAt: '',
      teachingChannel: null,
    })

    const { result } = renderHook(() => useAtelierAssistant(null, null), { wrapper: makeWrapper() })
    act(() => { result.current.submit('Nueva alumna Sofía') })
    await act(async () => { await vi.runAllTimersAsync() })
    expect(result.current.proposals).toHaveLength(1)

    await act(async () => { await result.current.apply('p4') })
    expect(mockCreateStudent).toHaveBeenCalledWith(expect.objectContaining({ name: 'Sofía', learningLanguage: 'English', cefrLevel: 'B1' }))
    expect(result.current.proposals[0].status).toBe('applied')
  })

  it('apply: passes cityOfResidence and countryOfResidence to createStudent', async () => {
    const studentPayload = { name: 'Sofía', learningLanguage: 'inglés', cefrLevel: 'B1', cityOfResidence: 'Madrid', countryOfResidence: 'Spain' }
    const newStudentProposal = { id: 'p4b', type: 'newStudent' as const, field: 'profile', label: 'New Student', oldValue: null, newValue: 'Sofía', newStudentPayload: studentPayload }
    mockPropose.mockResolvedValueOnce({ proposals: [newStudentProposal] })
    mockCreateStudent.mockResolvedValueOnce({
      id: 'new-student-id', name: 'Sofía', learningLanguage: 'English',
      level: { cefrLevel: 'B1', officialCefrLevel: null, skillLevelOverrides: {} },
      languages: { nativeLanguages: [], spokenLanguages: [] },
      identity: { birthYear: null, age: null, profession: null, countryOfOrigin: null, cityOfOrigin: null, countryOfResidence: 'Spain', cityOfResidence: 'Madrid', dateOfBirth: null, email: null },
      profile: { interests: [], personalNotes: null, teachingNotes: null, learningGoals: [], weaknesses: [], difficulties: [], shortTermObjectives: [], teachingTodos: [], reasonForStudying: null },
      commercial: { isActive: true, isCorporate: false, rate: null },
      createdAt: '', updatedAt: '',
      teachingChannel: null,
    })

    const { result } = renderHook(() => useAtelierAssistant(null, null), { wrapper: makeWrapper() })
    act(() => { result.current.submit('Nueva alumna Sofía de Madrid, España') })
    await act(async () => { await vi.runAllTimersAsync() })

    await act(async () => { await result.current.apply('p4b') })
    expect(mockCreateStudent).toHaveBeenCalledWith(expect.objectContaining({
      cityOfResidence: 'Madrid',
      countryOfResidence: 'Spain',
    }))
    expect(result.current.proposals[0].status).toBe('applied')
  })

  it('apply: normalizes Spanish language names to canonical English before creating student', async () => {
    const studentPayload = { name: 'María', learningLanguage: 'inglés', nativeLanguages: ['castellano'], cefrLevel: 'B1' }
    const newStudentProposal = { id: 'p5', type: 'newStudent' as const, field: 'profile', label: 'New Student', oldValue: null, newValue: 'María', newStudentPayload: studentPayload }
    mockPropose.mockResolvedValueOnce({ proposals: [newStudentProposal] })
    mockCreateStudent.mockResolvedValueOnce({
      id: 'new-id', name: 'María', learningLanguage: 'English',
      level: { cefrLevel: 'B1', officialCefrLevel: null, skillLevelOverrides: {} },
      languages: { nativeLanguages: ['Spanish'], spokenLanguages: [] },
      identity: { birthYear: null, age: null, profession: null, countryOfOrigin: null, cityOfOrigin: null, countryOfResidence: null, cityOfResidence: null, dateOfBirth: null, email: null },
      profile: { interests: [], personalNotes: null, teachingNotes: null, learningGoals: [], weaknesses: [], difficulties: [], shortTermObjectives: [], teachingTodos: [], reasonForStudying: null },
      commercial: { isActive: true, isCorporate: false, rate: null },
      createdAt: '', updatedAt: '',
      teachingChannel: null,
    })

    const { result } = renderHook(() => useAtelierAssistant(null, null), { wrapper: makeWrapper() })
    act(() => { result.current.submit('Nueva alumna María') })
    await act(async () => { await vi.runAllTimersAsync() })

    await act(async () => { await result.current.apply('p5') })
    expect(mockCreateStudent).toHaveBeenCalledWith(expect.objectContaining({
      learningLanguage: 'English',
      nativeLanguages: ['Spanish'],
    }))
    expect(result.current.proposals[0].status).toBe('applied')
  })

  it('apply: English-only input passes through without normalization regression', async () => {
    const studentPayload = { name: 'John', learningLanguage: 'Spanish', nativeLanguages: ['English'], cefrLevel: 'A2' }
    const newStudentProposal = { id: 'p6', type: 'newStudent' as const, field: 'profile', label: 'New Student', oldValue: null, newValue: 'John', newStudentPayload: studentPayload }
    mockPropose.mockResolvedValueOnce({ proposals: [newStudentProposal] })
    mockCreateStudent.mockResolvedValueOnce({
      id: 'new-id', name: 'John', learningLanguage: 'Spanish',
      level: { cefrLevel: 'A2', officialCefrLevel: null, skillLevelOverrides: {} },
      languages: { nativeLanguages: ['English'], spokenLanguages: [] },
      identity: { birthYear: null, age: null, profession: null, countryOfOrigin: null, cityOfOrigin: null, countryOfResidence: null, cityOfResidence: null, dateOfBirth: null, email: null },
      profile: { interests: [], personalNotes: null, teachingNotes: null, learningGoals: [], weaknesses: [], difficulties: [], shortTermObjectives: [], teachingTodos: [], reasonForStudying: null },
      commercial: { isActive: true, isCorporate: false, rate: null },
      createdAt: '', updatedAt: '',
      teachingChannel: null,
    })

    const { result } = renderHook(() => useAtelierAssistant(null, null), { wrapper: makeWrapper() })
    act(() => { result.current.submit('New student John') })
    await act(async () => { await vi.runAllTimersAsync() })

    await act(async () => { await result.current.apply('p6') })
    expect(mockCreateStudent).toHaveBeenCalledWith(expect.objectContaining({
      learningLanguage: 'Spanish',
      nativeLanguages: ['English'],
    }))
    expect(result.current.proposals[0].status).toBe('applied')
  })

  it('apply: mixed Spanish aliases and canonical English in nativeLanguages both normalize correctly', async () => {
    const studentPayload = { name: 'María', learningLanguage: 'Spanish', nativeLanguages: ['Portuguese', 'castellano'], cefrLevel: 'B2' }
    const newStudentProposal = { id: 'p8', type: 'newStudent' as const, field: 'profile', label: 'New Student', oldValue: null, newValue: 'María', newStudentPayload: studentPayload }
    mockPropose.mockResolvedValueOnce({ proposals: [newStudentProposal] })
    mockCreateStudent.mockResolvedValueOnce({
      id: 'new-id', name: 'María', learningLanguage: 'Spanish',
      level: { cefrLevel: 'B2', officialCefrLevel: null, skillLevelOverrides: {} },
      languages: { nativeLanguages: ['Portuguese', 'Spanish'], spokenLanguages: [] },
      identity: { birthYear: null, age: null, profession: null, countryOfOrigin: null, cityOfOrigin: null, countryOfResidence: null, cityOfResidence: null, dateOfBirth: null, email: null },
      profile: { interests: [], personalNotes: null, teachingNotes: null, learningGoals: [], weaknesses: [], difficulties: [], shortTermObjectives: [], teachingTodos: [], reasonForStudying: null },
      commercial: { isActive: true, isCorporate: false, rate: null },
      createdAt: '', updatedAt: '',
      teachingChannel: null,
    })

    const { result } = renderHook(() => useAtelierAssistant(null, null), { wrapper: makeWrapper() })
    act(() => { result.current.submit('Nueva alumna María') })
    await act(async () => { await vi.runAllTimersAsync() })

    await act(async () => { await result.current.apply('p8') })
    expect(mockCreateStudent).toHaveBeenCalledWith(expect.objectContaining({
      learningLanguage: 'Spanish',
      nativeLanguages: ['Portuguese', 'Spanish'],
    }))
    expect(result.current.proposals[0].status).toBe('applied')
  })

  it('apply: unrecognized language name sets proposal to error with offending value', async () => {
    const studentPayload = { name: 'Test', learningLanguage: 'klingon', cefrLevel: 'B1' }
    const newStudentProposal = { id: 'p7', type: 'newStudent' as const, field: 'profile', label: 'New Student', oldValue: null, newValue: 'Test', newStudentPayload: studentPayload }
    mockPropose.mockResolvedValueOnce({ proposals: [newStudentProposal] })

    const { result } = renderHook(() => useAtelierAssistant(null, null), { wrapper: makeWrapper() })
    act(() => { result.current.submit('Nueva alumna Test') })
    await act(async () => { await vi.runAllTimersAsync() })

    await act(async () => { await result.current.apply('p7') })
    expect(result.current.proposals[0].status).toBe('error')
    expect(result.current.proposals[0].errorMessage).toContain('klingon')
    expect(mockCreateStudent).not.toHaveBeenCalled()
  })

  it('onEditPayload: updates payload of proposal with matching id', async () => {
    const studentPayload = { name: 'Sofía', learningLanguage: 'inglés', cefrLevel: 'B1' }
    const newStudentProposal = { id: 'p4', type: 'newStudent' as const, field: 'profile', label: 'New Student', oldValue: null, newValue: 'Sofía', newStudentPayload: studentPayload }
    mockPropose.mockResolvedValueOnce({ proposals: [newStudentProposal] })

    const { result } = renderHook(() => useAtelierAssistant(null, null), { wrapper: makeWrapper() })
    act(() => { result.current.submit('text') })
    await act(async () => { await vi.runAllTimersAsync() })

    const updatedPayload = { name: 'Lucía', learningLanguage: 'inglés', cefrLevel: 'B1' }
    act(() => { result.current.onEditPayload('p4', updatedPayload) })
    expect(result.current.proposals[0].newStudentPayload).toEqual(updatedPayload)
  })

  it('reset: clears transcription, processing, and proposals', async () => {
    mockPropose.mockResolvedValueOnce({ proposals: [sampleProposals[0]] })
    const { result } = renderHook(() => useAtelierAssistant('student-1', null), { wrapper: makeWrapper() })

    act(() => { result.current.submit('text') })
    await act(async () => { await vi.runAllTimersAsync() })
    expect(result.current.proposals).toHaveLength(1)

    act(() => { result.current.reset() })
    expect(result.current.transcription).toBeNull()
    expect(result.current.proposals).toHaveLength(0)
  })

  it('modifyProposal: updates newValue on a proposed card', async () => {
    mockPropose.mockResolvedValueOnce({ proposals: [sampleProposals[0]] })
    const { result } = renderHook(() => useAtelierAssistant('student-1', null), { wrapper: makeWrapper() })

    act(() => { result.current.submit('text') })
    await act(async () => { await vi.runAllTimersAsync() })
    expect(result.current.proposals[0].newValue).toBe('B1')

    act(() => { result.current.modifyProposal('p1', 'B2') })
    expect(result.current.proposals[0].newValue).toBe('B2')
    expect(result.current.proposals[0].status).toBe('proposed')
  })

  it('modifyProposal: no-op on dismissed card', async () => {
    mockPropose.mockResolvedValueOnce({ proposals: [sampleProposals[0]] })
    const { result } = renderHook(() => useAtelierAssistant('student-1', null), { wrapper: makeWrapper() })

    act(() => { result.current.submit('text') })
    await act(async () => { await vi.runAllTimersAsync() })
    act(() => { result.current.dismiss('p1') })
    act(() => { result.current.modifyProposal('p1', 'B2') })

    expect(result.current.proposals[0].newValue).toBe('B1')
    expect(result.current.proposals[0].status).toBe('dismissed')
  })

  it('modifyProposal: no-op when newValue is empty', async () => {
    mockPropose.mockResolvedValueOnce({ proposals: [sampleProposals[0]] })
    const { result } = renderHook(() => useAtelierAssistant('student-1', null), { wrapper: makeWrapper() })

    act(() => { result.current.submit('text') })
    await act(async () => { await vi.runAllTimersAsync() })
    act(() => { result.current.modifyProposal('p1', '  ') })

    expect(result.current.proposals[0].newValue).toBe('B1')
  })

  it('submit follow-up: merges proposed card in place (updates newValue, keeps id)', async () => {
    mockPropose.mockResolvedValueOnce({ proposals: [sampleProposals[0]] })
    const { result } = renderHook(() => useAtelierAssistant('student-1', 'session-1'), { wrapper: makeWrapper() })

    act(() => { result.current.submit('first message') })
    await act(async () => { await vi.runAllTimersAsync() })
    expect(result.current.proposals).toHaveLength(1)
    expect(result.current.proposals[0].id).toBe('p1')
    expect(result.current.proposals[0].newValue).toBe('B1')

    const followUp = [{ id: 'px', type: 'student' as const, field: 'cefrLevel', label: 'CEFR Level', oldValue: 'A2', newValue: 'B2' }]
    mockPropose.mockResolvedValueOnce({ proposals: followUp })
    act(() => { result.current.submit('actually B2') })
    await act(async () => { await vi.runAllTimersAsync() })

    expect(result.current.proposals).toHaveLength(1)
    expect(result.current.proposals[0].id).toBe('p1')
    expect(result.current.proposals[0].newValue).toBe('B2')
  })

  it('submit follow-up: appends new proposal not matched by type+field', async () => {
    mockPropose.mockResolvedValueOnce({ proposals: [sampleProposals[0]] })
    const { result } = renderHook(() => useAtelierAssistant('student-1', 'session-1'), { wrapper: makeWrapper() })

    act(() => { result.current.submit('first') })
    await act(async () => { await vi.runAllTimersAsync() })
    expect(result.current.proposals).toHaveLength(1)

    const followUp = [{ id: 'px', type: 'session' as const, field: 'title', label: 'Session Title', oldValue: null, newValue: 'New Title' }]
    mockPropose.mockResolvedValueOnce({ proposals: followUp })
    act(() => { result.current.submit('also set title') })
    await act(async () => { await vi.runAllTimersAsync() })

    expect(result.current.proposals).toHaveLength(2)
    expect(result.current.proposals[1].field).toBe('title')
    expect(result.current.proposals[1].status).toBe('proposed')
  })

  it('submit follow-up: always appends todo cards (type+field not unique)', async () => {
    const firstTodo = { id: 'pt1', type: 'todo' as const, field: 'text', label: 'Teaching Idea', oldValue: null, newValue: 'Review passive voice' }
    mockPropose.mockResolvedValueOnce({ proposals: [sampleProposals[0], firstTodo] })
    const { result } = renderHook(() => useAtelierAssistant('student-1', 'session-1'), { wrapper: makeWrapper() })

    act(() => { result.current.submit('first') })
    await act(async () => { await vi.runAllTimersAsync() })
    expect(result.current.proposals).toHaveLength(2)

    const secondTodo = { id: 'pt2', type: 'todo' as const, field: 'text', label: 'Teaching Idea', oldValue: null, newValue: 'Practice subjunctive' }
    mockPropose.mockResolvedValueOnce({ proposals: [secondTodo] })
    act(() => { result.current.submit('also add another todo') })
    await act(async () => { await vi.runAllTimersAsync() })

    const todos = result.current.proposals.filter(p => p.type === 'todo')
    expect(todos).toHaveLength(2)
    expect(todos.find(p => p.newValue === 'Review passive voice')).toBeDefined()
    expect(todos.find(p => p.newValue === 'Practice subjunctive')).toBeDefined()
  })

  it('submit follow-up: does not re-propose applied card', async () => {
    mockPropose.mockResolvedValueOnce({ proposals: sampleProposals.slice(0, 2) })
    mockApplyStudent.mockResolvedValueOnce(undefined)
    const { result } = renderHook(() => useAtelierAssistant('student-1', 'session-1'), { wrapper: makeWrapper() })

    act(() => { result.current.submit('first') })
    await act(async () => { await vi.runAllTimersAsync() })
    await act(async () => { await result.current.apply('p1') })
    expect(result.current.proposals[0].status).toBe('applied')

    const followUp = [{ id: 'px', type: 'student' as const, field: 'cefrLevel', label: 'CEFR Level', oldValue: 'A2', newValue: 'C1' }]
    mockPropose.mockResolvedValueOnce({ proposals: followUp })
    act(() => { result.current.submit('actually C1') })
    await act(async () => { await vi.runAllTimersAsync() })

    const cefrCard = result.current.proposals.find(p => p.type === 'student' && p.field === 'cefrLevel')
    expect(cefrCard?.status).toBe('applied')
    expect(cefrCard?.newValue).toBe('B1')
  })

  it('apply: routes newSession proposal to applyNewSessionProposal and invalidates sessions query', async () => {
    const sessionPayload = { title: 'Subjunctive', sessionDate: '2026-05-12' }
    const newSessionProposal = { id: 'ps1', type: 'newSession' as const, field: 'newSession', label: 'New Session', oldValue: null, newValue: 'Subjunctive', payload: sessionPayload }
    mockPropose.mockResolvedValueOnce({ proposals: [newSessionProposal] })
    mockApplyNewSession.mockResolvedValueOnce(undefined)

    const { result } = renderHook(() => useAtelierAssistant('student-1', null), { wrapper: makeWrapper() })
    act(() => { result.current.submit('Next Monday I want to do a session on the subjunctive') })
    await act(async () => { await vi.runAllTimersAsync() })
    expect(result.current.proposals).toHaveLength(1)

    await act(async () => { await result.current.apply('ps1') })
    expect(mockApplyNewSession).toHaveBeenCalledWith('student-1', 'Subjunctive', '2026-05-12')
    expect(result.current.proposals[0].status).toBe('applied')
  })

  it('apply: newSession fails gracefully with error status when studentId is null', async () => {
    const sessionPayload = { title: 'Subjunctive', sessionDate: '2026-05-12' }
    const newSessionProposal = { id: 'ps1', type: 'newSession' as const, field: 'newSession', label: 'New Session', oldValue: null, newValue: 'Subjunctive', payload: sessionPayload }
    mockPropose.mockResolvedValueOnce({ proposals: [newSessionProposal] })

    const { result } = renderHook(() => useAtelierAssistant(null, null), { wrapper: makeWrapper() })
    act(() => { result.current.submit('Schedule a session') })
    await act(async () => { await vi.runAllTimersAsync() })

    await act(async () => { await result.current.apply('ps1') })
    expect(mockApplyNewSession).not.toHaveBeenCalled()
    expect(result.current.proposals[0].status).toBe('error')
  })

  it('apply: session proposal errors when sessionId is null (no open session)', async () => {
    mockPropose.mockResolvedValueOnce({ proposals: [sampleProposals[1]] })
    const { result } = renderHook(() => useAtelierAssistant('student-1', null), { wrapper: makeWrapper() })
    act(() => { result.current.submit('text') })
    await act(async () => { await vi.runAllTimersAsync() })

    await act(async () => { await result.current.apply('p2') })
    expect(mockApplySession).not.toHaveBeenCalled()
    expect(result.current.proposals[0].status).toBe('error')
  })

  it('apply: session proposal with sessionId "new" creates a session then applies', async () => {
    const fakeSession = { id: 'created-123', studentId: 'student-1', groupId: null, targetType: 'student' as const, targetName: 'Test', sessionDate: '2026-05-09', title: 'Session', isCancelled: false, createdAt: '', updatedAt: '', plannedContent: null, actualContent: null, homeworkAssigned: null, previousHomeworkStatus: 0, previousHomeworkStatusName: 'NotApplicable' as const, nextSessionTopics: null, generalNotes: null, levelReassessmentSkill: null, levelReassessmentLevel: null, linkedLessonId: null, topicTags: '[]', status: 1, statusName: 'Confirmed' as const, mentionedDifficultyPairs: '[]', suggestedDifficulties: '[]', duration: null, hasVoiceNote: false }
    mockCreateSession.mockResolvedValueOnce(fakeSession)
    mockApplySession.mockResolvedValueOnce(makeSession())
    const onAfterSessionApply = vi.fn()

    mockPropose.mockResolvedValueOnce({ proposals: [sampleProposals[1]] })
    const { result } = renderHook(() => useAtelierAssistant('student-1', 'new', onAfterSessionApply), { wrapper: makeWrapper() })
    act(() => { result.current.submit('text') })
    await act(async () => { await vi.runAllTimersAsync() })

    await act(async () => { await result.current.apply('p2') })
    expect(mockCreateSession).toHaveBeenCalledWith('student-1', expect.objectContaining({ title: 'Session', previousHomeworkStatus: 'NotApplicable' }))
    expect(mockApplySession).toHaveBeenCalledWith('student-1', 'created-123', 'title', 'Past Perfect')
    expect(result.current.proposals[0].status).toBe('applied')
    expect(onAfterSessionApply).toHaveBeenCalledWith('created-123')
  })

  it('apply: uses extractedSessionDate from propose response when creating new session', async () => {
    const fakeSession = { id: 'created-789', studentId: 'student-1', groupId: null, targetType: 'student' as const, targetName: 'Test', sessionDate: '2026-05-10T13:00', title: 'Session', isCancelled: false, createdAt: '', updatedAt: '', plannedContent: null, actualContent: null, homeworkAssigned: null, previousHomeworkStatus: 0, previousHomeworkStatusName: 'NotApplicable' as const, nextSessionTopics: null, generalNotes: null, levelReassessmentSkill: null, levelReassessmentLevel: null, linkedLessonId: null, topicTags: '[]', status: 1, statusName: 'Confirmed' as const, mentionedDifficultyPairs: '[]', suggestedDifficulties: '[]', duration: null, hasVoiceNote: false }
    mockCreateSession.mockResolvedValueOnce(fakeSession)
    mockApplySession.mockResolvedValueOnce(makeSession())

    mockPropose.mockResolvedValueOnce({ proposals: [sampleProposals[1]], extractedSessionDate: '2026-05-10T13:00' })
    const { result } = renderHook(() => useAtelierAssistant('student-1', 'new'), { wrapper: makeWrapper() })
    act(() => { result.current.submit('text') })
    await act(async () => { await vi.runAllTimersAsync() })

    await act(async () => { await result.current.apply('p2') })
    expect(mockCreateSession).toHaveBeenCalledWith('student-1', expect.objectContaining({ sessionDate: '2026-05-10T13:00' }))
  })

  it('applyAll with sessionId "new" reuses the same created session for all session proposals', async () => {
    const sessionProp2 = { id: 'p4', type: 'session' as const, field: 'generalNotes', label: 'Notes', oldValue: null, newValue: 'Reviewed past perfect' }
    const fakeSession = { id: 'created-456', studentId: 'student-1', groupId: null, targetType: 'student' as const, targetName: 'Test', sessionDate: '2026-05-09', title: 'Session', isCancelled: false, createdAt: '', updatedAt: '', plannedContent: null, actualContent: null, homeworkAssigned: null, previousHomeworkStatus: 0, previousHomeworkStatusName: 'NotApplicable' as const, nextSessionTopics: null, generalNotes: null, levelReassessmentSkill: null, levelReassessmentLevel: null, linkedLessonId: null, topicTags: '[]', status: 1, statusName: 'Confirmed' as const, mentionedDifficultyPairs: '[]', suggestedDifficulties: '[]', duration: null, hasVoiceNote: false }
    mockCreateSession.mockResolvedValueOnce(fakeSession)
    mockApplySession.mockResolvedValue(makeSession())

    mockPropose.mockResolvedValueOnce({ proposals: [sampleProposals[1], sessionProp2] })
    const { result } = renderHook(() => useAtelierAssistant('student-1', 'new'), { wrapper: makeWrapper() })
    act(() => { result.current.submit('text') })
    await act(async () => { await vi.runAllTimersAsync() })

    await act(async () => { await result.current.applyAll() })
    expect(mockCreateSession).toHaveBeenCalledTimes(1)
    expect(mockApplySession).toHaveBeenCalledTimes(2)
    expect(mockApplySession).toHaveBeenCalledWith('student-1', 'created-456', 'title', 'Past Perfect')
    expect(mockApplySession).toHaveBeenCalledWith('student-1', 'created-456', 'generalNotes', 'Reviewed past perfect')
  })

  it('applyAll: skips session proposals when sessionId is null', async () => {
    mockPropose.mockResolvedValueOnce({ proposals: sampleProposals })
    mockApplyStudent.mockResolvedValueOnce(undefined)
    mockApplyTodo.mockResolvedValueOnce(undefined)
    const { result } = renderHook(() => useAtelierAssistant('student-1', null), { wrapper: makeWrapper() })
    act(() => { result.current.submit('text') })
    await act(async () => { await vi.runAllTimersAsync() })

    await act(async () => { await result.current.applyAll() })
    expect(mockApplyStudent).toHaveBeenCalledOnce()
    expect(mockApplyTodo).toHaveBeenCalledOnce()
    expect(mockApplySession).not.toHaveBeenCalled()
    const sessionCard = result.current.proposals.find(p => p.type === 'session')
    expect(sessionCard?.status).toBe('proposed')
  })

  it('apply: routes skillLevel.writing student proposal to applyStudentProposal with dotted field', async () => {
    const skillProposal = { id: 'psk1', type: 'student' as const, field: 'skillLevel.writing', label: 'Writing Level', oldValue: null, newValue: 'B1' }
    mockPropose.mockResolvedValueOnce({ proposals: [skillProposal] })
    mockApplyStudent.mockResolvedValueOnce(undefined)

    const { result } = renderHook(() => useAtelierAssistant('student-1', null), { wrapper: makeWrapper() })
    act(() => { result.current.submit('text') })
    await act(async () => { await vi.runAllTimersAsync() })

    await act(async () => { await result.current.apply('psk1') })
    expect(mockApplyStudent).toHaveBeenCalledWith('student-1', 'skillLevel.writing', 'B1')
    expect(result.current.proposals[0].status).toBe('applied')
  })

  it('reset: prevents stale submit from repopulating proposals', async () => {
    let resolvePropose!: (v: { proposals: typeof sampleProposals }) => void
    mockPropose.mockReturnValueOnce(new Promise(r => { resolvePropose = r }))

    const { result } = renderHook(() => useAtelierAssistant('student-1', null), { wrapper: makeWrapper() })

    act(() => { result.current.submit('text') })
    expect(result.current.processing).toBe(true)

    act(() => { result.current.reset() })
    expect(result.current.processing).toBe(false)
    expect(result.current.proposals).toHaveLength(0)

    // Resolve the in-flight submit after reset
    await act(async () => { resolvePropose({ proposals: sampleProposals }); await vi.runAllTimersAsync() })

    // State must remain clear -- stale response discarded
    expect(result.current.proposals).toHaveLength(0)
    expect(result.current.processing).toBe(false)
  })

  describe('saving session proposals (#1419)', () => {
    const fields = ['title', 'generalNotes', 'nextSessionTopics']
    const sessionProposals = fields.map((field, i) => (
      { id: `s${i}`, type: 'session' as const, field, label: field, oldValue: null, newValue: `new ${field}` }
    ))

    async function setup(sessionId: string, groupId?: string) {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      const onAfterSessionApply = vi.fn()
      mockPropose.mockResolvedValueOnce({ proposals: sessionProposals })
      const hook = renderHook(
        () => useAtelierAssistant(groupId ? null : 'student-1', sessionId, onAfterSessionApply, groupId),
        { wrapper: makeWrapper(qc) },
      )
      act(() => { hook.result.current.submit('text') })
      await act(async () => { await vi.runAllTimersAsync() })
      return { qc, onAfterSessionApply, ...hook }
    }

    it('applyAll on a new session opens the page once, after the last proposal is saved', async () => {
      mockCreateSession.mockResolvedValueOnce(makeSession({ id: 'created-1' }))
      const { result, onAfterSessionApply } = await setup('new')
      mockApplySession.mockImplementation(async () => {
        expect(onAfterSessionApply).not.toHaveBeenCalled()
        return makeSession({ id: 'created-1' })
      })
      await act(async () => { await result.current.applyAll() })
      expect(result.current.proposals.map(p => p.status)).toEqual(['applied', 'applied', 'applied'])
      expect(onAfterSessionApply.mock.calls).toEqual([['created-1']])
    })

    it('a second applyAll while the first is running does nothing', async () => {
      mockCreateSession.mockResolvedValueOnce(makeSession({ id: 'created-1' }))
      const { result, onAfterSessionApply } = await setup('new')
      let saved = 0
      mockApplySession.mockImplementation(async () => {
        await new Promise(r => setTimeout(r, 50))
        saved++
        return makeSession({ id: 'created-1' })
      })
      onAfterSessionApply.mockImplementation(() => { expect(saved).toBe(3) })
      await act(async () => {
        const both = Promise.all([result.current.applyAll(), result.current.applyAll()])
        await vi.runAllTimersAsync()
        await both
      })
      expect(mockApplySession).toHaveBeenCalledTimes(3)
      expect(onAfterSessionApply).toHaveBeenCalledTimes(1)
    })

    it('a card applied on its own during applyAll leaves opening the page to applyAll', async () => {
      mockCreateSession.mockResolvedValueOnce(makeSession({ id: 'created-1' }))
      const { result, onAfterSessionApply } = await setup('new')
      let saved = 0
      mockApplySession.mockImplementation(async () => {
        await new Promise(r => setTimeout(r, 50))
        saved++
        return makeSession({ id: 'created-1' })
      })
      onAfterSessionApply.mockImplementation(() => { expect(saved).toBe(3) })
      await act(async () => {
        const both = Promise.all([result.current.applyAll(), result.current.apply('s1')])
        await vi.runAllTimersAsync()
        await both
      })
      expect(mockApplySession).toHaveBeenCalledTimes(3)
      expect(onAfterSessionApply).toHaveBeenCalledTimes(1)
    })

    it('applyAll works again right after a discard, while the old save is still running', async () => {
      const { result, onAfterSessionApply } = await setup('session-1')
      let finish!: (s: SessionLog) => void
      mockApplySession.mockReturnValueOnce(new Promise(r => { finish = r })).mockResolvedValue(makeSession())
      let first!: Promise<unknown>
      await act(async () => { first = Promise.resolve(result.current.applyAll()); await vi.advanceTimersByTimeAsync(10) })
      act(() => { result.current.reset() })
      mockPropose.mockResolvedValueOnce({ proposals: [{ ...sessionProposals[0], id: 'again' }] })
      act(() => { result.current.submit('text') })
      await act(async () => { await vi.advanceTimersByTimeAsync(10) })
      await act(async () => {
        const second = result.current.applyAll()
        finish(makeSession())
        await Promise.all([first, second])
      })
      expect(result.current.proposals.map(p => [p.id, p.status])).toEqual([['again', 'applied']])
      expect(onAfterSessionApply).toHaveBeenCalledTimes(1)
    })

    it('applyAll still opens the page when one proposal fails, and the failed one can be retried', async () => {
      mockCreateSession.mockResolvedValueOnce(makeSession({ id: 'created-1' }))
      const { result, onAfterSessionApply } = await setup('new')
      mockApplySession.mockResolvedValue(makeSession({ id: 'created-1' })).mockRejectedValueOnce(new Error('Network error'))
      await act(async () => { await result.current.applyAll() })
      expect(result.current.proposals.map(p => p.status)).toEqual(['error', 'applied', 'applied'])
      expect(onAfterSessionApply.mock.calls).toEqual([['created-1']])

      await act(async () => { await result.current.apply('s0') })
      expect(result.current.proposals[0].status).toBe('applied')
      expect(mockCreateSession).toHaveBeenCalledTimes(1)
    })

    it('applyAll does not open the page when every session proposal fails', async () => {
      mockCreateSession.mockResolvedValueOnce(makeSession({ id: 'created-1' }))
      const { result, onAfterSessionApply } = await setup('new')
      mockApplySession.mockRejectedValue(new Error('Network error'))
      await act(async () => { await result.current.applyAll() })
      expect(onAfterSessionApply).not.toHaveBeenCalled()
    })

    it('applyAll does not open the page when the assistant is discarded meanwhile', async () => {
      mockCreateSession.mockResolvedValueOnce(makeSession({ id: 'created-1' }))
      const { result, onAfterSessionApply } = await setup('new')
      let finish!: (s: SessionLog) => void
      mockApplySession.mockReturnValueOnce(new Promise(r => { finish = r }))
      let applying!: Promise<unknown>
      await act(async () => { applying = Promise.resolve(result.current.applyAll()); await vi.advanceTimersByTimeAsync(10) })
      act(() => { result.current.reset() })
      await act(async () => { finish(makeSession({ id: 'created-1' })); await applying })
      expect(mockApplySession).toHaveBeenCalledTimes(1)
      expect(onAfterSessionApply).not.toHaveBeenCalled()
    })

    it.each([
      ['student', undefined, ['session', 'student-1', 'session-1'], mockApplySession],
      ['group', 'group-1', ['group-session', 'group-1', 'session-1'], mockApplyGroupSession],
    ] as const)('puts each saved %s session in the cache the page reads from', async (_, groupId, key, mockPatch) => {
      const { result, qc } = await setup('session-1', groupId)
      mockPatch.mockResolvedValue(makeSession({ title: 'from the server' }))
      await act(async () => { await result.current.apply('s0') })
      expect(qc.getQueryData<SessionLog>(key)?.title).toBe('from the server')
    })

    it('saves cards applied at the same time one after another', async () => {
      const { result } = await setup('session-1')
      let running = 0, most = 0
      mockApplySession.mockImplementation(async () => {
        most = Math.max(most, ++running)
        await new Promise(r => setTimeout(r, 50))
        running--
        return makeSession()
      })
      await act(async () => {
        const all = Promise.all(['s0', 's1', 's2'].map(id => result.current.apply(id)))
        await vi.runAllTimersAsync()
        await all
      })
      expect(mockApplySession).toHaveBeenCalledTimes(3)
      expect(most).toBe(1)
    })
  })

  describe('which session the notes go to (#1422)', () => {
    const cards = ['homeworkAssigned', 'generalNotes'].map((field, i) => (
      { id: `s${i}`, type: 'session' as const, field, label: field, oldValue: null, newValue: `new ${field}` }
    ))
    type Props = { studentId?: string | null; groupId?: string | null; sessionId: string | null; openSessionId?: string | null }

    async function setup(initialProps: Props, extractedSessionDate?: string) {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      const onSessionCreated = vi.fn()
      mockPropose.mockResolvedValueOnce({ proposals: cards, extractedSessionDate })
      const hook = renderHook(
        ({ studentId = null, groupId, sessionId, openSessionId }: Props) =>
          useAtelierAssistant(studentId, sessionId, undefined, groupId, { openSessionId, onSessionCreated }),
        { wrapper: makeWrapper(qc), initialProps },
      )
      act(() => { hook.result.current.submit('text') })
      await act(async () => { await vi.runAllTimersAsync() })
      return { qc, onSessionCreated, ...hook }
    }
    const statuses = (r: { current: { proposals: { status: string }[] } }) => r.current.proposals.map(p => p.status)

    it.each([
      ['Apply all', async (a: ReturnType<typeof useAtelierAssistant>) => { await a.applyAll() }],
      ['two cards at once', async (a: ReturnType<typeof useAtelierAssistant>) => { await Promise.all([a.apply('s0'), a.apply('s1')]) }],
    ])('group, new session, %s: one session gets every field', async (_, applyThem) => {
      mockCreateGroupSession.mockResolvedValueOnce(makeSession({ id: 'g1' }))
      mockApplyGroupSession.mockResolvedValue(makeSession({ id: 'g1' }))
      const { result, onSessionCreated } = await setup({ groupId: 'group-1', sessionId: 'new' }, '2026-05-10')
      expect(result.current.newSessionDate).toBe('2026-05-10')
      await act(async () => { await applyThem(result.current) })
      expect(statuses(result)).toEqual(['applied', 'applied'])
      expect(mockCreateGroupSession.mock.calls).toEqual([['group-1', expect.objectContaining({ sessionDate: '2026-05-10' })]])
      expect(mockApplyGroupSession.mock.calls.map(c => [c[1], c[2]])).toEqual([['g1', 'homeworkAssigned'], ['g1', 'generalNotes']])
      expect(onSessionCreated.mock.calls).toEqual([['g1']])
    })

    it('Apply all still fills one session when it becomes the target halfway', async () => {
      mockCreateGroupSession.mockResolvedValueOnce(makeSession({ id: 'g1' }))
      const { result, onSessionCreated, rerender } = await setup({ groupId: 'group-1', sessionId: 'new' })
      onSessionCreated.mockImplementation(id => rerender({ groupId: 'group-1', sessionId: id }))
      mockApplyGroupSession.mockResolvedValue(makeSession({ id: 'g1' }))
      await act(async () => { await result.current.applyAll() })
      expect(statuses(result)).toEqual(['applied', 'applied'])
      expect(mockCreateGroupSession).toHaveBeenCalledTimes(1)
    })

    it('choosing New session again creates another one', async () => {
      mockCreateGroupSession.mockResolvedValueOnce(makeSession({ id: 'g1' })).mockResolvedValueOnce(makeSession({ id: 'g2' }))
      mockApplyGroupSession.mockResolvedValue(makeSession())
      const { result, rerender } = await setup({ groupId: 'group-1', sessionId: 'new' })
      await act(async () => { await result.current.apply('s0') })
      rerender({ groupId: 'group-1', sessionId: 'g1' })
      rerender({ groupId: 'group-1', sessionId: 'new' })
      await act(async () => { await result.current.apply('s1') })
      expect(mockApplyGroupSession.mock.calls.map(c => c[1])).toEqual(['g1', 'g2'])
    })

    it('a new session for another student is not the one made for the first', async () => {
      mockCreateSession.mockResolvedValueOnce(makeSession({ id: 'a1' })).mockResolvedValueOnce(makeSession({ id: 'b1' }))
      mockApplySession.mockResolvedValue(makeSession())
      const { result, rerender } = await setup({ studentId: 'a', sessionId: 'new' })
      await act(async () => { await result.current.apply('s0') })
      rerender({ studentId: 'b', sessionId: 'new' })
      await act(async () => { await result.current.apply('s1') })
      expect(mockApplySession.mock.calls.map(c => [c[0], c[1]])).toEqual([['a', 'a1'], ['b', 'b1']])
    })

    it.each([
      ['a second note is sent', false, [['a1']]],
      ['the assistant is closed', true, []],
    ])('when %s while the session is being created', async (_, close, reported) => {
      let create!: (s: SessionLog) => void
      mockCreateSession.mockReturnValueOnce(new Promise(r => { create = r }))
      mockApplySession.mockResolvedValue(makeSession())
      const { result, onSessionCreated } = await setup({ studentId: 'a', sessionId: 'new' })
      let applying!: Promise<unknown>
      act(() => { applying = Promise.resolve(result.current.apply('s0')) })
      if (!close) mockPropose.mockResolvedValueOnce({ proposals: [], extractedSessionDate: '2026-06-01' })
      act(() => { if (close) result.current.reset(); else result.current.submit('second') })
      await act(async () => { create(makeSession({ id: 'a1' })); await applying; await vi.runAllTimersAsync() })
      expect(onSessionCreated.mock.calls).toEqual(reported)
    })

    it('can be retried when the session could not be created', async () => {
      mockCreateSession.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(makeSession({ id: 'a1' }))
      mockApplySession.mockResolvedValue(makeSession())
      const { result } = await setup({ studentId: 'a', sessionId: 'new' })
      await act(async () => { await result.current.apply('s0') })
      expect(statuses(result)).toEqual(['error', 'proposed'])
      await act(async () => { await result.current.apply('s0') })
      expect(statuses(result)).toEqual(['applied', 'proposed'])
    })

    it('an applied card remembers the text it replaced', async () => {
      const { result, qc } = await setup({ groupId: 'group-1', sessionId: 'g1' })
      qc.setQueryData(['group-session', 'group-1', 'g1'], makeSession({ homeworkAssigned: 'before' }))
      mockApplyGroupSession.mockResolvedValue(makeSession({ homeworkAssigned: 'new homeworkAssigned' }))
      await act(async () => { await result.current.apply('s0') })
      expect(result.current.proposals[0]).toMatchObject({ status: 'applied', oldValue: 'before' })
    })

    it('tells the API about the open student session only', async () => {
      const { result, rerender } = await setup({ studentId: 'a', sessionId: 'new' })
      const again = async () => {
        mockPropose.mockResolvedValueOnce({ proposals: [] })
        act(() => { result.current.submit('second') })
        await act(async () => { await vi.runAllTimersAsync() })
      }
      rerender({ studentId: 'a', sessionId: 'picked' })
      await again()
      rerender({ studentId: 'a', sessionId: 'open', openSessionId: 'open' })
      await again()
      expect(mockPropose.mock.calls.map(c => c[2])).toEqual([undefined, undefined, 'open'])
    })

    it('a second note without a date keeps the first date while cards are waiting', async () => {
      const { result } = await setup({ studentId: 'a', sessionId: 'new' }, '2026-05-10')
      mockPropose.mockResolvedValueOnce({ proposals: [] })
      act(() => { result.current.submit('second') })
      await act(async () => { await vi.runAllTimersAsync() })
      expect(result.current.newSessionDate).toBe('2026-05-10')
    })
  })
})
