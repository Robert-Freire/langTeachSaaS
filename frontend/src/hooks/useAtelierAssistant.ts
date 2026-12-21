import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  applyGroupSessionProposal,
  applyNewSessionProposal,
  applySessionProposal,
  applyStudentProposal,
  applyStudentProposalAppend,
  applyTodoProposal,
  type NewSessionData,
  type NewStudentData,
  type ProposalDto,
  proposeAssistant,
} from '../api/assistant'
// Re-export so consumers don't need to import from api/assistant directly
export type { NewSessionData, NewStudentData }
import { createStudent } from '../api/students'
import { createSession, type SessionLog } from '../api/sessionLogs'
import { createGroupSession } from '../api/groups'
import { saveAssistantField } from '../lib/sessionSaves'
import { savedFieldValue, sessionListQueryKey, sessionQueryKey, type SessionOwner } from '../lib/sessionTarget'
import { todayLocalDateStr } from '../utils/formatDate'
import { normalizeLanguage, normalizeLanguages } from '../lib/extractionNormalizer'

export type ProposalStatus = 'proposed' | 'applying' | 'applied' | 'dismissed' | 'error'

export interface ProposalWithStatus extends ProposalDto {
  status: ProposalStatus
  errorMessage?: string
  undoVisible: boolean
}

export interface AtelierAssistantState {
  transcription: string | null
  processing: boolean
  proposals: ProposalWithStatus[]
  /** When a new session will be created: the date in the note, or today. */
  newSessionDate: string
}

export interface AtelierAssistantActions {
  submit: (text: string) => void
  apply: (id: string) => void
  dismiss: (id: string) => void
  undoDismiss: (id: string) => void
  modifyProposal: (id: string, newValue: string) => void
  applyAll: () => void
  dismissAll: () => void
  reset: () => void
  onEditPayload: (id: string, payload: NewStudentData | NewSessionData | Record<string, unknown>) => void
}

interface SessionOptions {
  /** The session whose page is open; unlike a picked one, it cannot change under the proposals. */
  openSessionId?: string | null
  /** The 'new' session now exists. */
  onSessionCreated?: (sessionId: string) => void
}

const ownerKey = ({ studentId, groupId }: SessionOwner) => sessionListQueryKey({ studentId, groupId }).join('/')

/** `sessionId` is the session the notes go to: an existing one, 'new', or null while none is chosen. */
export function useAtelierAssistant(
  studentId: string | null,
  sessionId: string | null,
  onAfterSessionApply?: (sessionId: string) => void,
  groupId?: string | null,
  { openSessionId, onSessionCreated }: SessionOptions = {},
): AtelierAssistantState & AtelierAssistantActions {
  const queryClient = useQueryClient()
  const [transcription, setTranscription] = useState<string | null>(null)
  const [processing, setProcessing] = useState(false)
  const [proposals, setProposals] = useState<ProposalWithStatus[]>([])
  const undoTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())
  const applyingRef = useRef<Map<string, Promise<string | null>>>(new Map())
  const generationRef = useRef(0)
  // Ref keeps apply/applyAll free of stale closure on proposals
  const proposalsRef = useRef<ProposalWithStatus[]>([])
  useEffect(() => { proposalsRef.current = proposals }, [proposals])
  // The session created for each student or group when 'new' is chosen; every save of that choice shares it
  const newSessionsRef = useRef<Map<string, Promise<string>>>(new Map())
  // The Apply all that is running, with the student session it has changed so far
  const batchRef = useRef<{ changedSessionId: string | null } | null>(null)
  // Session date+time found in the note (e.g. "2026-05-10T13:00")
  const [extractedSessionDate, setExtractedSessionDate] = useState<string | null>(null)
  const newSessionDate = extractedSessionDate ?? todayLocalDateStr()

  // Choosing 'new' again means another session
  useEffect(() => {
    if (sessionId === 'new') newSessionsRef.current.delete(ownerKey({ studentId, groupId }))
  }, [sessionId, studentId, groupId])

  // Clear all undo timers on unmount to prevent memory leaks
  useEffect(() => {
    return () => {
      undoTimers.current.forEach(timer => clearTimeout(timer))
      undoTimers.current.clear()
    }
  }, [])

  const updateProposal = useCallback((id: string, patch: Partial<ProposalWithStatus>) => {
    setProposals(prev => prev.map(p => p.id === id ? { ...p, ...patch } : p))
  }, [])

  const submit = useCallback(async (text: string) => {
    const gen = ++generationRef.current
    setTranscription(text)
    setProcessing(true)
    const hasPending = proposalsRef.current.some(p => p.status === 'proposed')
    if (!hasPending) setProposals([])
    try {
      const { proposals: raw, extractedSessionDate: dateInNote } = await proposeAssistant(
        text,
        studentId ?? undefined,
        // Not a picked session: the API leaves out what that session already has, and the teacher
        // can still change it for one that has not. An open group session is not sent either.
        (studentId && openSessionId) || undefined,
        undefined,
        groupId,
      )
      if (generationRef.current !== gen) return
      // A second note without a date does not move the cards that are still waiting
      setExtractedSessionDate(prev => dateInNote ?? (hasPending ? prev : null))
      if (!hasPending) {
        setProposals(raw.map(p => ({ ...p, status: 'proposed', undoVisible: false })))
      } else {
        setProposals(prev => {
          const updated = [...prev]
          for (const incoming of raw) {
            // todos share type+field ('todo'+'text') so type+field is not a unique key;
            // always append them rather than risk overwriting the wrong card
            if (incoming.type === 'todo') {
              updated.push({ ...incoming, status: 'proposed', undoVisible: false })
              continue
            }
            const idx = updated.findIndex(
              e => e.type === incoming.type && e.field === incoming.field
            )
            if (idx !== -1) {
              if (updated[idx].status === 'proposed') {
                updated[idx] = {
                  ...updated[idx],
                  newValue: incoming.newValue,
                  oldValue: incoming.oldValue,
                  payload: incoming.payload ?? updated[idx].payload,
                  newStudentPayload: incoming.newStudentPayload ?? updated[idx].newStudentPayload,
                }
              }
              // applied/dismissed — leave untouched
            } else {
              updated.push({ ...incoming, status: 'proposed', undoVisible: false })
            }
          }
          return updated
        })
      }
    } catch {
      // Error shown via empty proposals list; processing clears
    } finally {
      if (generationRef.current === gen) setProcessing(false)
    }
  }, [studentId, openSessionId, groupId])

  const createNewSession = useCallback((): Promise<string> => {
    const owner = { studentId, groupId }
    const key = ownerKey(owner)
    const existing = newSessionsRef.current.get(key)
    if (existing) return existing
    const data = { title: 'Session', sessionDate: newSessionDate, previousHomeworkStatus: 'NotApplicable' }
    const creating = (studentId ? createSession(studentId, data) : createGroupSession(groupId!, data)).then(created => {
      queryClient.setQueryData<SessionLog>(sessionQueryKey(owner, created.id), created)
      void queryClient.invalidateQueries({ queryKey: sessionListQueryKey(owner) })
      // Not after closing the assistant, which forgets this session; a second note does not matter
      if (newSessionsRef.current.get(key) === creating) onSessionCreated?.(created.id)
      return created.id
    })
    newSessionsRef.current.set(key, creating)
    creating.catch(() => {
      if (newSessionsRef.current.get(key) === creating) newSessionsRef.current.delete(key)
    })
    return creating
  }, [studentId, groupId, newSessionDate, queryClient, onSessionCreated])

  const saveProposal = useCallback(async (id: string): Promise<string | null> => {
    const proposal = proposalsRef.current.find(p => p.id === id)
    if (!proposal || (proposal.status !== 'proposed' && proposal.status !== 'error')) return null
    let changedSessionId: string | null = null

    const gen = generationRef.current
    // Once applied the session holds the new value, so the card remembers what it replaced
    const target = sessionId && queryClient.getQueryData<SessionLog>(sessionQueryKey({ studentId, groupId }, sessionId))
    const oldValue = proposal.type !== 'session' ? proposal.oldValue
      : sessionId === 'new' ? null
      : target ? savedFieldValue(target, proposal.field)
      : proposal.oldValue
    updateProposal(id, { status: 'applying', errorMessage: undefined, oldValue })

    try {
      if (proposal.type === 'student' && studentId) {
        if (proposal.action === 'append' && proposal.payload) {
          await applyStudentProposalAppend(studentId, proposal.payload as Record<string, unknown>)
        } else {
          await applyStudentProposal(studentId, proposal.field, proposal.newValue)
        }
      } else if (proposal.type === 'session' && (studentId || groupId)) {
        if (!sessionId) throw new Error('Choose a session to apply these notes to.')
        const targetId = sessionId === 'new' ? await createNewSession() : sessionId
        await saveAssistantField(queryClient, targetId, sessionQueryKey({ studentId, groupId }, targetId), proposal.field,
          () => studentId
            ? applySessionProposal(studentId, targetId, proposal.field, proposal.newValue)
            : applyGroupSessionProposal(groupId!, targetId, proposal.field, proposal.newValue))
        if (studentId) changedSessionId = targetId
      } else if (proposal.type === 'todo' && studentId) {
        await applyTodoProposal(studentId, proposal.newValue)
      } else if (proposal.type === 'newStudent') {
        const data = proposal.newStudentPayload as NewStudentData | null | undefined
        if (!data) throw new Error('Student data is missing.')
        if (!data.name?.trim()) throw new Error('Name is required.')
        if (!data.learningLanguage?.trim()) throw new Error('Learning Language is required.')
        if (!data.cefrLevel?.trim()) throw new Error('CEFR Level is required.')
        // Guard against creating a duplicate if the students list is cached
        const cached = queryClient.getQueryData<{ items: Array<{ name: string }> }>(['students'])
        if (cached && data.name) {
          const exists = cached.items.some(
            s => s.name.trim().toLowerCase() === data.name!.trim().toLowerCase()
          )
          if (exists) throw new Error(`A student named "${data.name}" already exists.`)
        }
        const normalizedLearningLanguage = normalizeLanguage(data.learningLanguage)
        if (!normalizedLearningLanguage) {
          throw new Error(`Could not recognize learning language: "${data.learningLanguage}". Please edit it before applying.`)
        }
        const rawNativeLanguages = data.nativeLanguages ?? []
        const badLang = rawNativeLanguages.find(lang => !normalizeLanguage(lang))
        if (badLang) {
          throw new Error(`Could not recognize language: "${badLang}". Please edit it before applying.`)
        }
        const normalizedNativeLanguages = normalizeLanguages(rawNativeLanguages)
        await createStudent({
          name: data.name,
          learningLanguage: normalizedLearningLanguage,
          cefrLevel: data.cefrLevel,
          birthYear: data.birthYear ?? null,
          profession: data.profession ?? null,
          cityOfResidence: data.cityOfResidence ?? null,
          countryOfResidence: data.countryOfResidence ?? null,
          nativeLanguages: normalizedNativeLanguages,
          reasonForStudying: data.reasonForStudying ?? null,
          interests: [],
          learningGoals: [],
          weaknesses: [],
          difficulties: [],
        })
      } else if (proposal.type === 'newSession') {
        const data = proposal.payload as NewSessionData | null | undefined
        if (!data?.title?.trim()) throw new Error('Session title is missing.')
        if (data?.requiresConfirmation) throw new Error('Select a group before applying.')
        if (data?.groupId) {
          // Group-targeted session: land as group session log
          await createGroupSession(data.groupId, {
            title: data.title,
            sessionDate: data.sessionDate ?? new Date().toISOString().split('T')[0],
            previousHomeworkStatus: 'NotApplicable',
          })
        } else {
          if (!studentId) throw new Error('Open from a student\'s screen to schedule a session.')
          await applyNewSessionProposal(studentId, data.title, data.sessionDate)
        }
      }
      if (generationRef.current !== gen) return null
      updateProposal(id, { status: 'applied' })
      // Invalidate relevant queries so the rest of the UI reflects the change
      if (proposal.type === 'student' && studentId) {
        await queryClient.invalidateQueries({ queryKey: ['student', studentId] })
      } else if (changedSessionId) {
        await queryClient.invalidateQueries({ queryKey: ['sessions', studentId] })
        await queryClient.invalidateQueries({ queryKey: ['sessions-all', studentId] })
      } else if (proposal.type === 'session' && groupId) {
        await queryClient.invalidateQueries({ queryKey: ['group-sessions', groupId] })
        if (sessionId === 'new') await queryClient.invalidateQueries({ queryKey: ['groups'] })
      } else if (proposal.type === 'newStudent') {
        await queryClient.invalidateQueries({ queryKey: ['students'] })
      } else if (proposal.type === 'newSession') {
        const invalidateData = proposal.payload as NewSessionData | null | undefined
        if (invalidateData?.groupId) {
          await queryClient.invalidateQueries({ queryKey: ['group-sessions', invalidateData.groupId] })
          await queryClient.invalidateQueries({ queryKey: ['groups'] })
        } else if (studentId) {
          await queryClient.invalidateQueries({ queryKey: ['sessions', studentId] })
          await queryClient.invalidateQueries({ queryKey: ['sessions-all', studentId] })
        }
      } else if (proposal.type === 'todo' && studentId) {
        await queryClient.invalidateQueries({ queryKey: ['student', studentId] })
        await queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      }
    } catch (err) {
      if (generationRef.current !== gen) return null
      const message = err instanceof Error ? err.message : 'Failed to apply change.'
      updateProposal(id, { status: 'error', errorMessage: message })
    }
    return changedSessionId
  }, [studentId, sessionId, groupId, updateProposal, queryClient, createNewSession])

  /**
   * Applies one proposal, or joins the save already running for it. Returns the id of the student
   * session it changed, or null.
   */
  const applyOne = useCallback((id: string): Promise<string | null> => {
    const running = applyingRef.current.get(id)
    if (running) return running
    const saving = saveProposal(id).finally(() => applyingRef.current.delete(id))
    applyingRef.current.set(id, saving)
    return saving
  }, [saveProposal])

  const apply = useCallback(async (id: string) => {
    const gen = generationRef.current
    const changedSessionId = await applyOne(id)
    if (!changedSessionId || generationRef.current !== gen) return
    // During Apply all the page opens at the end, with every proposal saved
    if (batchRef.current) batchRef.current.changedSessionId = changedSessionId
    else onAfterSessionApply?.(changedSessionId)
  }, [applyOne, onAfterSessionApply])

  const dismiss = useCallback((id: string) => {
    updateProposal(id, { status: 'dismissed', undoVisible: true })
    const timer = setTimeout(() => {
      updateProposal(id, { undoVisible: false })
      undoTimers.current.delete(id)
    }, 5000)
    undoTimers.current.set(id, timer)
  }, [updateProposal])

  const modifyProposal = useCallback((id: string, newValue: string) => {
    if (!newValue.trim()) return
    setProposals(prev => prev.map(p =>
      p.id === id && p.status === 'proposed' ? { ...p, newValue } : p
    ))
  }, [])

  const undoDismiss = useCallback((id: string) => {
    const timer = undoTimers.current.get(id)
    if (timer) {
      clearTimeout(timer)
      undoTimers.current.delete(id)
    }
    updateProposal(id, { status: 'proposed', undoVisible: false })
  }, [updateProposal])

  const applyAll = useCallback(async () => {
    // A second click must not start a batch that could open the page before the first has finished
    if (batchRef.current) return
    const batch: { changedSessionId: string | null } = { changedSessionId: null }
    batchRef.current = batch
    const pending = proposalsRef.current.filter(p =>
      p.status === 'proposed' && !(p.type === 'session' && !sessionId)
    )
    const gen = generationRef.current
    for (const p of pending) {
      batch.changedSessionId = await applyOne(p.id) ?? batch.changedSessionId
    }
    // reset() may have let a newer batch start
    if (batchRef.current === batch) batchRef.current = null
    // Only now, with every proposal saved, may the session page open (#1419)
    if (batch.changedSessionId && generationRef.current === gen) onAfterSessionApply?.(batch.changedSessionId)
  }, [applyOne, sessionId, onAfterSessionApply])

  const dismissAll = useCallback(() => {
    proposalsRef.current.filter(p => p.status === 'proposed').forEach(p => dismiss(p.id))
  }, [dismiss])

  const onEditPayload = useCallback((id: string, payload: NewStudentData | NewSessionData | Record<string, unknown>) => {
    setProposals(prev => prev.map(p => {
      if (p.id !== id) return p
      if (p.type === 'newStudent') return { ...p, newStudentPayload: payload as NewStudentData }
      if (p.type === 'todo') return { ...p, payload: payload as Record<string, unknown> }
      return { ...p, payload: payload as NewSessionData }
    }))
  }, [])

  const reset = useCallback(() => {
    generationRef.current++
    applyingRef.current.clear()
    batchRef.current = null
    newSessionsRef.current.clear()
    undoTimers.current.forEach(timer => clearTimeout(timer))
    undoTimers.current.clear()
    setTranscription(null)
    setProcessing(false)
    setProposals([])
    setExtractedSessionDate(null)
  }, [])

  return {
    transcription,
    processing,
    proposals,
    newSessionDate,
    submit,
    apply,
    dismiss,
    undoDismiss,
    modifyProposal,
    applyAll,
    dismissAll,
    reset,
    onEditPayload,
  }
}
