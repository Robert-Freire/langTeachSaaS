import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { assistantSaveCount, saveAssistantField, savePageForm } from './sessionSaves'
import type { CreateSessionLogRequest, SessionLog } from '../api/sessionLogs'

const KEY = ['session', 'student-1', 's1']
const BEFORE = { id: 's1', homeworkAssigned: 'old', topicTags: '[]', duration: 50, title: null } as SessionLog
const FORM: CreateSessionLogRequest = {
  previousHomeworkStatus: 'NotApplicable', homeworkAssigned: 'old', topicTags: null, duration: 50, title: null,
}

describe('sessionSaves', () => {
  let client: QueryClient
  const put = vi.fn(async (form: CreateSessionLogRequest) => form as unknown as SessionLog)
  /** Starts an assistant save that finishes when the returned function is called. */
  function startAssistantSave(field: string, updated: Partial<SessionLog>, sessionId = 's1') {
    let finish!: () => void
    const answered = new Promise<void>(r => { finish = r })
    const saved = saveAssistantField(client, sessionId, KEY, field, async () => { await answered; return { ...BEFORE, ...updated } })
    return { finish, saved }
  }

  beforeEach(() => {
    vi.clearAllMocks()
    client = new QueryClient()
    client.setQueryData(KEY, BEFORE)
  })

  it.each([
    ['homeworkAssigned', { homeworkAssigned: 'applied' }],
    ['duration', { duration: 45 }],
    ['topicTags', { topicTags: '[{"tag":"ser"}]' }],
    ['title', { title: 'applied' }],
  ])('a page save that waited for the assistant keeps the applied %s', async (field, updated) => {
    const assistant = startAssistantSave(field, updated)
    const page = savePageForm(client, 's1', FORM, assistantSaveCount(client, 's1'), put)
    await Promise.resolve()
    expect(put).not.toHaveBeenCalled()
    assistant.finish()
    await page
    expect(put).toHaveBeenCalledWith({ ...FORM, ...updated })
  })

  it('what the teacher changed wins', async () => {
    const assistant = startAssistantSave('homeworkAssigned', { homeworkAssigned: 'applied' })
    const form = { ...FORM, homeworkAssigned: 'teacher' }
    const page = savePageForm(client, 's1', form, assistantSaveCount(client, 's1'), put)
    assistant.finish()
    await page
    expect(put).toHaveBeenCalledWith(form)
  })

  it('a form read before the page has shown the applied value does not undo it', async () => {
    const assistant = startAssistantSave('homeworkAssigned', { homeworkAssigned: 'applied' })
    assistant.finish()
    await assistant.saved
    await savePageForm(client, 's1', FORM, assistantSaveCount(client, 's1'), put)
    expect(put).toHaveBeenCalledWith({ ...FORM, homeworkAssigned: 'applied' })
  })

  it('a form read after the assistant saved is sent as it is, so the teacher can change it back', async () => {
    const assistant = startAssistantSave('homeworkAssigned', { homeworkAssigned: 'applied' })
    assistant.finish()
    await assistant.saved
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 1000)
    await savePageForm(client, 's1', FORM, assistantSaveCount(client, 's1'), put)
    expect(put).toHaveBeenCalledWith(FORM)
    vi.mocked(Date.now).mockRestore()
  })

  it('the assistant waits for a page save, and a failed save does not block the next', async () => {
    let fail!: (e: Error) => void
    const page = savePageForm(client, 's1', FORM, 0, () => new Promise((_, reject) => { fail = reject }))
    const patch = vi.fn(async () => BEFORE)
    const assistant = saveAssistantField(client, 's1', KEY, 'title', patch)
    await Promise.resolve()
    expect(patch).not.toHaveBeenCalled()
    fail(new Error('Network error'))
    await expect(page).rejects.toThrow('Network error')
    await assistant
    expect(patch).toHaveBeenCalledOnce()
  })

  it('a slow save does not hold up another session', async () => {
    startAssistantSave('title', { title: 'never finishes' })
    await savePageForm(client, 's2', FORM, 0, put)
    expect(put).toHaveBeenCalledOnce()
  })
})
