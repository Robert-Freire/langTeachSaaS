import { renderHook } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { useAssistantFieldSync, type AssistantFields } from './useAssistantFieldSync'
import type { SessionLog } from '../api/sessionLogs'

const EMPTY: AssistantFields = {
  title: '', actualContent: '', generalNotes: '', homeworkAssigned: '', nextSessionTopics: '', duration: null, topicTags: [],
}
const SERVER_EMPTY = {
  id: 's1', updatedAt: 't0', title: null, actualContent: null, generalNotes: null, homeworkAssigned: null,
  nextSessionTopics: null, duration: null, topicTags: '[]',
} as SessionLog

const set = {
  title: vi.fn(), actualContent: vi.fn(), generalNotes: vi.fn(), homeworkAssigned: vi.fn(),
  nextSessionTopics: vi.fn(), duration: vi.fn(), topicTags: vi.fn(),
}
const setCalls = () => Object.entries(set).filter(([, fn]) => fn.mock.calls.length > 0).map(([key]) => key)

function setup(session: SessionLog, local: AssistantFields, ownSaves: string[] = []) {
  return renderHook(
    (p: { session: SessionLog; local: AssistantFields }) => useAssistantFieldSync(p.session, p.local, set, t => ownSaves.includes(t)),
    { initialProps: { session, local } },
  )
}

describe('useAssistantFieldSync', () => {
  beforeEach(() => vi.clearAllMocks())

  it('takes over all seven fields', () => {
    const { rerender } = setup(SERVER_EMPTY, EMPTY)
    expect(setCalls()).toEqual([])
    rerender({ local: EMPTY, session: {
      ...SERVER_EMPTY, updatedAt: 't1', title: 'T', actualContent: 'A', generalNotes: 'G', homeworkAssigned: 'H',
      nextSessionTopics: 'N', duration: 45, topicTags: '[{"tag":"ser"}]',
    } })
    expect(set.title).toHaveBeenCalledWith('T')
    expect(set.actualContent).toHaveBeenCalledWith('A')
    expect(set.generalNotes).toHaveBeenCalledWith('G')
    expect(set.homeworkAssigned).toHaveBeenCalledWith('H')
    expect(set.nextSessionTopics).toHaveBeenCalledWith('N')
    expect(set.duration).toHaveBeenCalledWith(45)
    expect(set.topicTags).toHaveBeenCalledWith([{ tag: 'ser' }])
  })

  it('keeps what the teacher edited and takes over the rest', () => {
    const { rerender } = setup(SERVER_EMPTY, EMPTY)
    rerender({ local: { ...EMPTY, actualContent: 'typing', duration: 60, topicTags: [{ tag: 'mine' }] }, session: {
      ...SERVER_EMPTY, updatedAt: 't1', actualContent: 'A', homeworkAssigned: 'H', duration: 45, topicTags: '[{"tag":"ser"}]',
    } })
    expect(setCalls()).toEqual(['homeworkAssigned'])
  })

  it('never writes the page\'s own save back, even if the teacher has undone it meanwhile', () => {
    const { rerender } = setup({ ...SERVER_EMPTY, duration: 50 }, { ...EMPTY, duration: 50 }, ['t1'])
    // 50 -> 60 was saved, and the teacher is back on 50 when that save returns
    rerender({ local: { ...EMPTY, duration: 50 }, session: { ...SERVER_EMPTY, updatedAt: 't1', duration: 60 } })
    expect(setCalls()).toEqual([])
  })

  it('keeps saved edits when the assistant applies another field and own saves never reached the query (group page)', () => {
    const { rerender } = setup(SERVER_EMPTY, EMPTY)
    const local = { ...EMPTY, homeworkAssigned: 'teacher homework' }
    rerender({ local, session: { ...SERVER_EMPTY, updatedAt: 't2', homeworkAssigned: 'teacher homework', title: 'T' } })
    expect(setCalls()).toEqual(['title'])
  })

  it('leaves the first version of another session to the page', () => {
    const { rerender } = setup(SERVER_EMPTY, EMPTY)
    rerender({ local: EMPTY, session: { ...SERVER_EMPTY, id: 's2', title: 'Other' } })
    expect(setCalls()).toEqual([])
  })
})
