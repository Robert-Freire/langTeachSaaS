import { useEffect, useRef } from 'react'
import { parseTopicTags, serializeTopicTags, type SessionLog, type TopicTag } from '../api/sessionLogs'

/** The session fields the Atelier assistant can change while the session page is open. */
export interface AssistantFields {
  title: string
  actualContent: string
  generalNotes: string
  homeworkAssigned: string
  nextSessionTopics: string
  duration: number | null
  topicTags: TopicTag[]
}

type FieldSetters = { [K in keyof AssistantFields]: (value: AssistantFields[K]) => void }

function fieldsOf(session: SessionLog): AssistantFields {
  return {
    title: session.title ?? '',
    actualContent: session.actualContent ?? '',
    generalNotes: session.generalNotes ?? '',
    homeworkAssigned: session.homeworkAssigned ?? '',
    nextSessionTopics: session.nextSessionTopics ?? '',
    duration: session.duration ?? null,
    topicTags: parseTopicTags(session.topicTags ?? '[]'),
  }
}

function same<K extends keyof AssistantFields>(key: K, a: AssistantFields, b: AssistantFields): boolean {
  return key === 'topicTags'
    ? serializeTopicTags(a.topicTags) === serializeTopicTags(b.topicTags)
    : a[key] === b[key]
}

/**
 * Brings values the assistant saved into the session form. The page saves the whole form, so any
 * field it does not take over here is wiped by its next save (#1419).
 *
 * A field is only taken over if the teacher has not changed it since the last server version.
 * The page's own saves come back through the same query and are never written to the form: the
 * teacher may have moved on since. The first version of each session is left to the page, which
 * fills in the whole form.
 */
export function useAssistantFieldSync(
  session: SessionLog | undefined,
  local: AssistantFields,
  set: FieldSetters,
  isOwnSave: (updatedAt: string) => boolean,
): void {
  const serverRef = useRef<{ id: string; fields: AssistantFields } | null>(null)

  useEffect(() => {
    if (!session) return
    const prev = serverRef.current
    const next = fieldsOf(session)
    serverRef.current = { id: session.id, fields: next }
    if (!prev || prev.id !== session.id || isOwnSave(session.updatedAt)) return

    const takeOver = <K extends keyof AssistantFields>(key: K) => {
      if (same(key, local, prev.fields) && !same(key, next, prev.fields)) set[key](next[key])
    }
    for (const key of Object.keys(next) as (keyof AssistantFields)[]) takeOver(key)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]) // reads the form as it is when a new server version arrives; must not re-run on typing
}
