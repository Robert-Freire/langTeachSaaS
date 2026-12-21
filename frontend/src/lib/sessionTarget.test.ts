import { describe, expect, it } from 'vitest'
import type { SessionLog } from '../api/sessionLogs'
import { closestSessions, formatSessionDay, readableFieldValue, savedFieldValue, sessionLabel } from './sessionTarget'

const session = (id: string, sessionDate: string | null, more: Partial<SessionLog> = {}) =>
  ({ id, sessionDate, createdAt: '2026-01-01T00:00:00Z', title: null, topicTags: '[]', isCancelled: false, ...more }) as SessionLog

describe('closestSessions', () => {
  const ids = (sessions: SessionLog[], date: string) => closestSessions(sessions, date).map(s => s.id)

  it('puts today before several future sessions', () => {
    expect(ids([
      session('jan12', '2027-01-12T00:00:00Z'), session('jan5', '2027-01-05T00:00:00Z'), session('dec28', '2026-12-28T00:00:00Z'),
      session('today', '2026-12-21T23:30:00Z'), session('dec17', '2026-12-17T00:00:00Z'),
    ], '2026-12-21')).toEqual(['today', 'dec17', 'dec28'])
  })

  it('goes by the date in the note, prefers the past on a tie, and leaves out cancelled sessions', () => {
    expect(ids([
      session('after', '2026-12-18'), session('cancelled', '2026-12-17', { isCancelled: true }), session('before', '2026-12-16'),
    ], '2026-12-17T10:00')).toEqual(['before', 'after'])
  })

  it('uses the creation day of a session without a date', () => {
    expect(ids([session('far', '2026-03-01'), session('undated', null)], '2026-01-02')).toEqual(['undated', 'far'])
  })
})

it.each([null, '', '  ', 'Session'])('sessionLabel tells untitled sessions apart by day (title %j)', title => {
  expect(sessionLabel(session('a', '2026-12-17T00:00:00Z', { title }))).toBe(`${formatSessionDay('2026-12-17')} · Untitled session`)
})

it.each([
  ['homeworkAssigned', { homeworkAssigned: 'Leer' }, 'Leer'],
  ['homeworkAssigned', { homeworkAssigned: ' ' }, null],
  ['title', { title: 'Session' }, null],
  ['title', { title: 'Subjuntivo' }, 'Subjuntivo'],
  ['duration', { duration: 50 }, '50'],
  ['duration', { duration: null }, null],
  ['topicTags', { topicTags: '[]' }, null],
])('savedFieldValue %s %j', (field, fields, expected) => {
  expect(savedFieldValue(session('a', null, fields as Partial<SessionLog>), field)).toBe(expected)
})

it('readableFieldValue turns tags into text and leaves the rest alone', () => {
  expect(readableFieldValue('topicTags', '[{"tag":"ser"},{"tag":"estar","category":"grammar"}]')).toBe('ser, estar')
  expect(readableFieldValue('topicTags', 'not json')).toBe('not json')
  expect(readableFieldValue('homeworkAssigned', '[1]')).toBe('[1]')
})
