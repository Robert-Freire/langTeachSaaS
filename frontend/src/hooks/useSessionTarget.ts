import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getSession, listSessions, type SessionLog } from '../api/sessionLogs'
import { getGroupSession, listGroupSessions } from '../api/groups'
import { closestSessions, sessionListQueryKey, sessionQueryKey, type SessionOwner } from '../lib/sessionTarget'

interface Options {
  owner: SessionOwner
  /** The chosen session, 'new', or null when nothing is chosen yet. */
  sessionId: string | null
  /** The chosen session is the page the teacher has open. */
  isOpenPage: boolean
  /** The date of the note: the list offers the sessions closest to it. */
  date: string
  enabled: boolean
}

/** The session the assistant's notes go to, or the sessions to choose from. */
export function useSessionTarget({ owner, sessionId, isOpenPage, date, enabled }: Options) {
  const queryClient = useQueryClient()
  const { studentId, groupId } = owner
  const listKey = sessionListQueryKey(owner)
  const hasOwner = !!(studentId || groupId)
  const existingId = sessionId && sessionId !== 'new' ? sessionId : null

  const list = useQuery({
    queryKey: listKey,
    queryFn: () => studentId ? listSessions(studentId) : listGroupSessions(groupId!),
    enabled: enabled && hasOwner && !sessionId,
  })

  const target = useQuery({
    queryKey: sessionQueryKey(owner, existingId ?? ''),
    queryFn: () => studentId ? getSession(studentId, existingId!) : getGroupSession(groupId!, existingId!),
    enabled: enabled && hasOwner && !!existingId,
    // The open page loads and saves this entry itself. A reload from here during one of its saves
    // could bring an older version into its form (#1419).
    staleTime: isOpenPage ? Infinity : 0,
    // A picked session shows what the list knows at once, and is then brought up to date
    initialData: () => isOpenPage
      ? undefined
      : queryClient.getQueryData<SessionLog[]>(listKey)?.find(s => s.id === existingId),
    initialDataUpdatedAt: 0,
  })

  return {
    options: closestSessions(list.data ?? [], date),
    listLoading: list.isLoading,
    listFailed: list.isError && !list.data,
    reloadList: () => { void list.refetch() },
    session: existingId ? target.data : undefined,
    sessionFailed: !!existingId && target.isError && !target.data,
  }
}
