import { CalendarDays, Plus } from 'lucide-react'
import type { SessionLog } from '@/api/sessionLogs'
import { formatSessionDay, sessionDay, sessionLabel } from '@/lib/sessionTarget'
import { todayLocalDateStr } from '@/utils/formatDate'

interface Props {
  /** The chosen session, 'new', or null when nothing is chosen yet. */
  sessionId: string | null
  session: SessionLog | undefined
  sessionFailed: boolean
  /** False when the page has no student or group, so there is nowhere to save session notes. */
  hasOwner: boolean
  isGroup: boolean
  options: SessionLog[]
  listLoading: boolean
  listFailed: boolean
  onReloadList: () => void
  newSessionDate: string
  canChange: boolean
  onSelect: (sessionId: string | null) => void
}

/** Names the session the notes go to, or asks the teacher to choose one. */
export default function SessionTarget({
  sessionId, session, sessionFailed, hasOwner, isGroup, options, listLoading, listFailed, onReloadList, newSessionDate, canChange, onSelect,
}: Props) {
  const newSessionLabel = `New session · ${formatSessionDay(newSessionDate)}`

  if (!hasOwner) {
    return (
      <p className="px-3 py-2.5 rounded-xl bg-violet-50 text-xs font-inter text-gray-700" data-testid="session-target-no-owner">
        Open a student or a group to apply session notes.
      </p>
    )
  }

  if (sessionFailed) {
    return (
      <p className="px-3 py-2.5 rounded-xl bg-violet-50 text-xs font-inter text-gray-700" role="alert" data-testid="session-target-error">
        This session could not be loaded. Reload the page to apply these notes.
      </p>
    )
  }

  if (sessionId) {
    const label = sessionId === 'new' ? newSessionLabel : session ? sessionLabel(session) : 'This session'
    return (
      <div className="flex items-start gap-2 px-3 py-2.5 rounded-xl bg-violet-50" data-testid="session-target">
        <CalendarDays className="h-3.5 w-3.5 shrink-0 mt-0.5 text-violet-600" aria-hidden="true" />
        <p className="flex-1 min-w-0 text-xs font-inter text-gray-700" role="status">
          Applying to:{' '}
          <span className="font-semibold text-zinc-800 line-clamp-2 break-words" title={label} data-testid="session-target-name">
            {label}
          </span>
        </p>
        {canChange && (
          <button
            onClick={() => onSelect(null)}
            aria-label="Change session"
            className="shrink-0 px-2 py-1 -my-1 rounded-lg text-xs font-inter font-semibold text-indigo-600 hover:bg-indigo-50 transition-colors"
            data-testid="session-target-change"
          >
            Change
          </button>
        )}
      </div>
    )
  }

  const today = todayLocalDateStr()
  return (
    <div className="flex flex-col gap-1.5 px-3 py-2.5 rounded-xl bg-violet-50" data-testid="session-picker-banner">
      <p className="text-xs font-inter text-gray-700 leading-snug mb-1">
        Choose a session to apply these notes to:
      </p>
      <button
        onClick={() => onSelect('new')}
        className="flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-inter font-semibold transition-colors text-left text-indigo-600 hover:bg-indigo-50"
        data-testid="session-picker-new"
      >
        <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        {newSessionLabel}
      </button>
      {options.map(option => (
        <button
          key={option.id}
          onClick={() => onSelect(option.id)}
          title={sessionLabel(option)}
          className="flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-inter text-zinc-600 hover:bg-violet-100 transition-colors text-left"
          data-testid={`session-picker-row-${option.id}`}
        >
          <CalendarDays className="h-3.5 w-3.5 shrink-0 text-zinc-400" aria-hidden="true" />
          <span className="truncate flex-1">{sessionLabel(option)}</span>
          {sessionDay(option) === today && (
            <span className="shrink-0 text-[0.625rem] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full bg-violet-100 text-violet-700">
              Today
            </span>
          )}
        </button>
      ))}
      {listLoading && (
        <p className="text-xs font-inter text-zinc-500 px-2" data-testid="session-picker-loading">Loading sessions…</p>
      )}
      {listFailed && (
        <p className="text-xs font-inter text-zinc-600 px-2" role="alert" data-testid="session-picker-error">
          The sessions could not be loaded.{' '}
          <button onClick={onReloadList} className="font-semibold text-indigo-600 hover:underline" data-testid="session-picker-reload">
            Try again
          </button>
        </p>
      )}
      {!listLoading && !listFailed && options.length === 0 && (
        <p className="text-xs font-inter text-zinc-500 italic px-2" data-testid="session-picker-empty">
          {isGroup ? 'This group has no sessions yet.' : 'This student has no sessions yet.'}
        </p>
      )}
    </div>
  )
}
