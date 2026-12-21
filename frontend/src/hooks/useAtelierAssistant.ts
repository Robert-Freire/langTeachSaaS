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
import { createSession } from '../api/sessionLogs'
import { createGroupSession } from '../api/groups'
import { saveAssistantField } from '../lib/sessionSaves'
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

export function useAtelierAssistant(
  studentId: string | null,
  sessionId: string | null,
  onAfterSessionApply?: (sessionId: string) => void,
  groupId?: string | null,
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
  // Tracks the session created when sessionId === 'new', so applyAll reuses one session
  const newlyCreatedSessionRef = useRef<string | null>(null)
  // In-flight guard: concurrent apply() calls share this promise instead of each calling createSession
  const creatingSessionPromiseRef = useRef<Promise<string> | null>(null)
  // The Apply all that is running, with the student session it has changed so far
  const batchRef = useRef<{ changedSessionId: string | null } | null>(null)
  // Extracted session date+time from the most recent propose response (e.g. "2026-05-10T13:00")
  const extractedSessionDateRef = useRef<string | null>(null)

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
      const { proposals: raw, extractedSessionDate } = await proposeAssistant(
        text,
        studentId ?? undefined,
        sessionId ?? undefined,
        undefined,
        groupId,
      )
      if (generationRef.current !== gen) return
      extractedSessionDateRef.current = extractedSessionDate ?? null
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
  }, [studentId, sessionId, groupId])

  const saveProposal = useCallback(async (id: string): Promise<string | null> => {
    const proposal = proposalsRef.current.find(p => p.id === id)
    if (!proposal || (proposal.status !== 'proposed' && proposal.status !== 'error')) return null
    let changedSessionId: string | null = null

    const gen = generationRef.current
    updateProposal(id, { status: 'applying', errorMessage: undefined })

    try {
      if (proposal.type === 'student' && studentId) {
        if (proposal.action === 'append' && proposal.payload) {
          await applyStudentProposalAppend(studentId, proposal.payload as Record<string, unknown>)
        } else {
          await applyStudentProposal(studentId, proposal.field, proposal.newValue)
        }
      } else if (proposal.type === 'session' && studentId && sessionId === 'new') {
        // Create one session for this "new" selection; concurrent calls share the same promise
        if (!newlyCreatedSessionRef.current) {
          if (!creatingSessionPromiseRef.current) {
            const now = new Date()
            const localDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
            const sessionDate = extractedSessionDateRef.current ?? localDate
            creatingSessionPromiseRef.current = createSession(studentId, {
              title: 'Session',
              sessionDate,
              previousHomeworkStatus: 'NotApplicable',
            }).then(s => {
              newlyCreatedSessionRef.current = s.id
              creatingSessionPromiseRef.current = null
              return s.id
            })
          }
          await creatingSessionPromiseRef.current
        }
        const createdId = newlyCreatedSessionRef.current!
        await saveAssistantField(queryClient, createdId, ['session', studentId, createdId], proposal.field,
          () => applySessionProposal(studentId, createdId, proposal.field, proposal.newValue))
        changedSessionId = createdId
      } else if (proposal.type === 'session' && studentId && !sessionId) {
        throw new Error('Cannot apply session update: no session is open on this screen.')
      } else if (proposal.type === 'session' && studentId && sessionId) {
        await saveAssistantField(queryClient, sessionId, ['session', studentId, sessionId], proposal.field,
          () => applySessionProposal(studentId, sessionId, proposal.field, proposal.newValue))
        changedSessionId = sessionId
      } else if (proposal.type === 'session' && groupId && sessionId && sessionId !== 'new') {
        await saveAssistantField(queryClient, sessionId, ['group-session', groupId, sessionId], proposal.field,
          () => applyGroupSessionProposal(groupId, sessionId, proposal.field, proposal.newValue))
      } else if (proposal.type === 'session' && groupId) {
        throw new Error('Select an existing session to apply these notes to.')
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
      } else if (proposal.type === 'session' && groupId && sessionId && sessionId !== 'new') {
        await queryClient.invalidateQueries({ queryKey: ['group-sessions', groupId] })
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
  }, [studentId, sessionId, groupId, updateProposal, queryClient])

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
    newlyCreatedSessionRef.current = null
    creatingSessionPromiseRef.current = null
    undoTimers.current.forEach(timer => clearTimeout(timer))
    undoTimers.current.clear()
    setTranscription(null)
    setProcessing(false)
    setProposals([])
  }, [])

  return {
    transcription,
    processing,
    proposals,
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
