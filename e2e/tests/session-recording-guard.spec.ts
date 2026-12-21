import { test, expect, type Page } from '@playwright/test'
import { createMockAuthContext } from '../helpers/auth-helper'
import { setupMockTeacher } from '../helpers/mock-teacher-helper'
import { NAV_TIMEOUT, UI_TIMEOUT } from '../helpers/timeouts'

// A recording must never be lost without the teacher choosing to lose it (#1418).
// The microphone is Chromium's fake device; transcription and extraction are mocked.

const API_BASE = process.env.VITE_API_BASE_URL ?? 'http://localhost:5000'
const AUTH_HEADER = { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' }

test.use({
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
})

const NOTE = {
  id: '00000000-0000-0000-0000-000000001418', originalFileName: 'recording.webm', contentType: 'audio/webm',
  sizeBytes: 1000, durationSeconds: 3, transcription: 'Hoy hemos trabajado el subjuntivo.',
  transcribedAt: '2026-01-15T10:00:00Z', createdAt: '2026-01-15T10:00:00Z',
}

async function create(page: Page, path: string, data: unknown) {
  const res = await page.request.post(`${API_BASE}${path}`, { headers: AUTH_HEADER, data })
  expect(res.ok(), `POST ${path} failed`).toBeTruthy()
  return (await res.json()).id as string
}

const targets = [
  {
    name: 'student',
    seed: (page: Page) => create(page, '/api/students', {
      name: `Recording Guard ${Date.now()}`, learningLanguage: 'Spanish', cefrLevel: 'B1',
      interests: [], learningGoals: [], weaknesses: [], difficulties: [],
    }),
    home: (id: string) => `/students/${id}`,
  },
  {
    name: 'group',
    seed: (page: Page) => create(page, '/api/groups', {
      name: `Recording Guard ${Date.now()}`, cefrLevel: 'B1', description: '', isActive: true,
    }),
    home: (id: string) => `/groups/${id}`,
  },
]

for (const target of targets) {
  test(`${target.name} session: recording locks the page, leaving asks, failed upload keeps the audio`, async ({ browser }) => {
    const context = await createMockAuthContext(browser)
    const page = await context.newPage()
    await setupMockTeacher(page)
    const home = target.home(await target.seed(page))
    const sessionUrl = new RegExp(`${home}/log-session$`)

    const uploads: number[] = []
    let failUpload = true
    await page.route('**/api/voice-notes', async route => {
      uploads.push(route.request().postDataBuffer()?.length ?? 0)
      if (failUpload) await route.abort('internetdisconnected')
      else await route.fulfill({ json: NOTE })
    })
    await page.route('**/sessions/extract', route => route.fulfill({
      json: { whatWasCovered: { value: 'Subjunctive', mode: 'replace' } },
    }))

    const dialog = page.getByTestId('recording-leave-dialog')
    const stay = async () => {
      await expect(dialog).toBeVisible({ timeout: UI_TIMEOUT })
      await page.getByTestId('recording-stay-btn').click()
      await expect(dialog).toBeHidden()
      await expect(page).toHaveURL(sessionUrl)
    }

    // Enter from the student or group page so browser Back has somewhere to go
    await page.goto(home)
    const entry = target.name === 'student'
      ? page.getByTestId('log-session-button')
      : page.locator(`a[href="${home}/log-session"]`).first()
    await entry.click({ timeout: NAV_TIMEOUT })
    await expect(page.getByTestId('actual-content')).toBeEnabled({ timeout: NAV_TIMEOUT })

    await page.getByTestId('record-button').click()
    await expect(page.getByTestId('recording-status')).toHaveText('Stop the recording to continue')
    await expect(page.getByTestId('done-btn')).toBeDisabled()
    await expect(page.getByTestId('actual-content')).toBeDisabled()
    await expect(page.getByTestId('open-assistant-btn')).toHaveAttribute('aria-disabled', 'true')
    await page.keyboard.press('Control+Enter')
    await expect(page).toHaveURL(sessionUrl)

    await page.getByTestId('back-button').click()
    await stay()
    await page.getByRole('link', { name: 'Groups' }).click()
    await stay()
    await page.evaluate(() => window.history.back())
    await stay()
    await expect(page.getByTestId('stop-button')).toBeVisible()

    await page.getByTestId('stop-button').click()
    await expect(page.getByTestId('retry-button')).toBeVisible({ timeout: UI_TIMEOUT })
    await expect(page.getByTestId('actual-content')).toBeEnabled()
    await page.getByTestId('done-btn').click()
    await stay()

    failUpload = false
    await page.getByTestId('retry-button').click()
    await expect(page.getByTestId('actual-content')).toHaveValue('Subjunctive', { timeout: UI_TIMEOUT })
    expect(uploads).toHaveLength(2)
    expect(uploads[0]).toBeGreaterThan(0)
    // Same audio both times; the multipart boundary has a fixed length
    expect(uploads[1]).toBe(uploads[0])

    // A second recording, abandoned on purpose
    await page.getByTestId('record-again-button').click()
    await page.getByTestId('record-button').click()
    await expect(page.getByTestId('stop-button')).toBeVisible()
    await page.getByRole('link', { name: 'Groups' }).click()
    await page.getByTestId('recording-leave-btn').click()
    await expect(page).toHaveURL(/\/groups$/)
    await expect(dialog).toBeHidden()

    await context.close()
  })
}
