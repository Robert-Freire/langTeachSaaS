import { parseTopicTags, type SessionLog } from '../api/sessionLogs'
import { formatDateShort } from '../utils/formatDate'

/** The student or group whose page is open. At most one of the two is set. */
export interface SessionOwner {
  studentId?: string | null
  groupId?: string | null
}

/** The cache entry the session's own page reads, so both always show the same version. */
export function sessionQueryKey({ studentId, groupId }: SessionOwner, sessionId: string): string[] {
  return studentId ? ['session', studentId, sessionId] : ['group-session', groupId ?? '', sessionId]
}

export function sessionListQueryKey({ studentId, groupId }: SessionOwner): string[] {
  return studentId ? ['sessions', studentId] : ['group-sessions', groupId ?? '']
}

/** Calendar day (YYYY-MM-DD) of a session. */
export function sessionDay(session: SessionLog): string {
  return (session.sessionDate ?? session.createdAt).slice(0, 10)
}

export function formatSessionDay(date: string): string {
  return formatDateShort(`${date.slice(0, 10)}T00:00:00`)
}

/** The sessions the notes most likely belong to: closest day first, and the past one on a tie. */
export function closestSessions(sessions: SessionLog[], date: string, count = 3): SessionLog[] {
  const target = Date.parse(date.slice(0, 10))
  const away = (s: SessionLog) => Date.parse(sessionDay(s)) - target
  return sessions
    .filter(s => !s.isCancelled)
    .sort((a, b) => Math.abs(away(a)) - Math.abs(away(b)) || away(a) - away(b))
    .slice(0, count)
}

/** 'Session' is what a session is called until it gets a title. */
const isUntitled = (title: string | null) => !title?.trim() || title.trim() === 'Session'

export function sessionLabel(session: SessionLog): string {
  return `${formatSessionDay(sessionDay(session))} · ${isUntitled(session.title) ? 'Untitled session' : session.title!.trim()}`
}

/** A proposal value as the teacher should read it. Topic tags travel as JSON. */
export function readableFieldValue(field: string, value: string): string {
  if (field !== 'topicTags') return value
  return parseTopicTags(value).map(t => t.tag).join(', ') || value
}

/** What a session has saved in a field the assistant can change, or null when it is empty. */
export function savedFieldValue(session: SessionLog, field: string): string | null {
  if (field === 'title' && isUntitled(session.title)) return null
  const value = session[field as keyof SessionLog]
  if (value === null || value === undefined) return null
  if (field === 'topicTags' && parseTopicTags(String(value)).length === 0) return null
  return String(value).trim() ? String(value) : null
}
