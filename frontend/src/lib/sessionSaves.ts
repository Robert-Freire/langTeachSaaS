import type { QueryClient } from '@tanstack/react-query'
import { parseTopicTags, serializeTopicTags, type CreateSessionLogRequest, type SessionLog } from '../api/sessionLogs'

/**
 * Two things save the same session row: its page saves the whole form, and the assistant saves
 * single fields. Their saves run one at a time per session, and a page save that had to wait picks
 * up what the assistant saved meanwhile. Otherwise one would overwrite the other (#1419).
 */

type AssistantField =
  'title' | 'actualContent' | 'generalNotes' | 'homeworkAssigned' | 'nextSessionTopics' | 'duration' | 'topicTags'

interface AssistantSave {
  field: AssistantField
  /** The session the page knew before this save, if it had loaded one. */
  before: SessionLog | undefined
  updated: SessionLog
  savedAt: number
}

/** Time for the page to show a value the assistant saved. Until then its form still holds the old one. */
const SHOWN_AFTER_MS = 1000

interface SessionSaves {
  tail: Promise<unknown>
  byAssistant: AssistantSave[]
}

const savesByClient = new WeakMap<QueryClient, Map<string, SessionSaves>>()

function savesOf(client: QueryClient, sessionId: string): SessionSaves {
  const sessions = savesByClient.get(client) ?? new Map<string, SessionSaves>()
  savesByClient.set(client, sessions)
  const saves = sessions.get(sessionId) ?? { tail: Promise.resolve(), byAssistant: [] }
  sessions.set(sessionId, saves)
  return saves
}

function enqueue<T>(saves: SessionSaves, save: () => Promise<T>): Promise<T> {
  const result = saves.tail.then(save)
  saves.tail = result.catch(() => { /* reported to the caller; the next save still runs */ })
  return result
}

/** Saves one field for the assistant and puts the result in the cache the session page reads. */
export function saveAssistantField(
  client: QueryClient,
  sessionId: string,
  queryKey: string[],
  field: string,
  patch: () => Promise<SessionLog>,
): Promise<void> {
  const saves = savesOf(client, sessionId)
  return enqueue(saves, async () => {
    const before = client.getQueryData<SessionLog>(queryKey)
    const updated = await patch()
    // A reload still in flight is older than this response
    await client.cancelQueries({ queryKey })
    saves.byAssistant.push({ field: field as AssistantField, before, updated, savedAt: Date.now() })
    client.setQueryData<SessionLog>(queryKey, updated)
  })
}

/** How many assistant saves a form read now is sure to show; pass it to `savePageForm`. */
export function assistantSaveCount(client: QueryClient, sessionId: string): number {
  const shownBefore = Date.now() - SHOWN_AFTER_MS
  return savesOf(client, sessionId).byAssistant.filter(s => s.savedAt <= shownBefore).length
}

/** Saves a page's whole form, as it was when `assistantSaveCount` returned `readAt`. */
export function savePageForm(
  client: QueryClient,
  sessionId: string,
  form: CreateSessionLogRequest,
  readAt: number,
  put: (form: CreateSessionLogRequest) => Promise<SessionLog>,
): Promise<SessionLog> {
  const saves = savesOf(client, sessionId)
  return enqueue(saves, () => put(saves.byAssistant.slice(readAt).reduce(takeOver, form)))
}

function comparable(field: AssistantField, value: unknown): unknown {
  return field === 'topicTags' ? serializeTopicTags(parseTopicTags((value as string) || '[]')) : value || null
}

/** Same rule as the form (useAssistantFieldSync): what the teacher changed wins. */
function takeOver(form: CreateSessionLogRequest, { field, before, updated }: AssistantSave): CreateSessionLogRequest {
  const changedByTeacher = !before || comparable(field, form[field]) !== comparable(field, before[field])
  return form.isCancelled || changedByTeacher ? form : { ...form, [field]: updated[field] }
}
