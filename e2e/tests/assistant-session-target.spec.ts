import { test, expect, type Page } from '@playwright/test'
import { createMockAuthContext } from '../helpers/auth-helper'
import { setupMockTeacher } from '../helpers/mock-teacher-helper'
import { NAV_TIMEOUT, UI_TIMEOUT } from '../helpers/timeouts'

// The teacher sees which session the notes go to, and the text they replace, before applying (#1422).
// Only the AI proposals are mocked; sessions are created, read and patched by the real API.

const API_BASE = process.env.VITE_API_BASE_URL ?? 'http://localhost:5178'
const AUTH_HEADER = { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' }
const SHOTS = 'screenshots/assistant-session-target'

const NEW = {
  title: 'Subjuntivo con expresiones de deseo',
  homeworkAssigned: 'Escribir diez deseos para el año nuevo.',
  duration: '45',
  topicTags: JSON.stringify([{ tag: 'subjuntivo', category: 'grammar' }]),
}
const EDITED_TITLE = 'Subjuntivo, corregido por el profesor'
const LONG_TITLE = 'Pretérito imperfecto e indefinido en narraciones de la infancia, con repaso de marcadores temporales y conectores'
const LONG_HOMEWORK = `Ver https://example.com/${'ejercicios'.repeat(8)} y ${'escribir otra frase con cada verbo, '.repeat(12)}fin.`
const OLD_HOMEWORK = 'Leer el capítulo tres y contestar las preguntas de la página cuarenta y dos.'

function day(offset: number) {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

async function api(page: Page, path: string, data?: unknown) {
  const res = data
    ? await page.request.post(`${API_BASE}${path}`, { headers: AUTH_HEADER, data })
    : await page.request.get(`${API_BASE}${path}`, { headers: AUTH_HEADER })
  expect(res.ok(), path).toBeTruthy()
  return res.json()
}

const newStudent = async (page: Page) => `/students/${(await api(page, '/api/students', {
  name: `Session Target ${Date.now()}`, learningLanguage: 'Spanish', cefrLevel: 'B1',
  interests: [], learningGoals: [], weaknesses: [], difficulties: [],
})).id}`
const newGroup = async (page: Page) => `/groups/${(await api(page, '/api/groups', {
  name: `Session Target ${Date.now()}`, cefrLevel: 'B1', description: '', isActive: true,
})).id}`
const newSession = async (page: Page, home: string, fields: Record<string, unknown>): Promise<string> =>
  (await api(page, `/api${home}/sessions`, { title: 'Session', previousHomeworkStatus: 'NotApplicable', ...fields })).id

async function sendNote(page: Page, path: string, extractedSessionDate?: string) {
  await page.route('**/api/assistant/propose', route => route.fulfill({
    json: {
      extractedSessionDate,
      proposals: Object.entries(NEW).map(([field, newValue]) => (
        { id: field, type: 'session', field, label: field, oldValue: null, newValue, payload: null }
      )),
    },
  }))
  await page.goto(path)
  await page.locator('[data-testid^="open-assistant-"]:visible').click({ timeout: NAV_TIMEOUT })
  await page.getByTestId('assistant-input').fill('Hoy hemos repasado el subjuntivo.')
  await page.getByTestId('assistant-input').press('Enter')
  await expect(page.getByTestId('proposal-card-title')).toBeVisible({ timeout: UI_TIMEOUT })
}

const target = (page: Page) => page.getByTestId('session-target-name')
const value = (page: Page, field: string) => page.getByTestId(`proposal-value-${field}`)

for (const [device, viewport] of [['desktop', { width: 1280, height: 800 }], ['phone', { width: 390, height: 844 }]] as const) {
  test.describe(`Assistant session target (${device})`, () => {
    let page: Page

    test.beforeEach(async ({ browser }) => {
      const context = await createMockAuthContext(browser)
      page = await context.newPage()
      await page.setViewportSize(viewport)
      await setupMockTeacher(page)
    })
    test.afterEach(() => page.context().close())

    const shot = async (name: string) => {
      await page.getByTestId('assistant-panel').evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)))
      await page.screenshot({ path: `${SHOTS}/${device}-${name}.png` })
    }

    test('the old text follows the chosen session, and a dismissed card keeps it', async () => {
      const home = await newStudent(page)
      const today = await newSession(page, home, {
        sessionDate: day(0), homeworkAssigned: OLD_HOMEWORK, duration: 50, topicTags: JSON.stringify([{ tag: 'ser' }, { tag: 'estar' }]),
      })
      const before = await newSession(page, home, { sessionDate: day(-4), title: LONG_TITLE, homeworkAssigned: LONG_HOMEWORK })
      for (const later of [7, 14, 21]) await newSession(page, home, { sessionDate: day(later) })

      await sendNote(page, home)
      const rows = page.locator('[data-testid^="session-picker-row-"]')
      await expect(rows).toHaveCount(3, { timeout: UI_TIMEOUT })
      await expect(rows.first()).toHaveAttribute('data-testid', `session-picker-row-${today}`)
      await expect(rows.first()).toContainText('Untitled session')
      await expect(rows.first()).toContainText('Today')
      await expect(page.getByTestId('apply-all-btn')).toBeDisabled()
      await shot('1-choose')

      await rows.first().click()
      await expect(target(page)).toContainText('Untitled session')
      await expect(value(page, 'homeworkAssigned')).toHaveText(`${OLD_HOMEWORK} → ${NEW.homeworkAssigned}`)
      await expect(value(page, 'duration')).toHaveText('50 → 45')
      await expect(value(page, 'topicTags')).toHaveText('ser, estar → subjuntivo')
      await shot('2-existing')

      await page.getByTestId('modify-btn-title').click()
      await page.getByTestId('modify-input-title').fill(EDITED_TITLE)
      await page.getByTestId('modify-save-btn-title').click()
      await page.getByTestId('session-target-change').click()
      await expect(value(page, 'title')).toHaveText(EDITED_TITLE)
      await page.getByTestId(`session-picker-row-${before}`).click()
      await expect(target(page)).toContainText('Pretérito')
      await expect(value(page, 'homeworkAssigned')).toHaveText(`${LONG_HOMEWORK} → ${NEW.homeworkAssigned}`)
      expect(await page.getByTestId('assistant-transcription-view').evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
      await shot('6-long-texts')

      await page.getByTestId('session-target-change').click()
      await page.getByTestId('session-picker-new').click()
      await expect(value(page, 'homeworkAssigned')).toHaveText(NEW.homeworkAssigned)

      await page.getByTestId('session-target-change').click()
      await page.getByTestId(`session-picker-row-${today}`).click()
      await page.getByTestId('dismiss-btn-homeworkAssigned').click()
      await page.getByTestId('apply-all-btn').click()
      await expect(page).toHaveURL(new RegExp(`/sessions/${today}/edit$`), { timeout: NAV_TIMEOUT })
      // The open page is the target now
      await expect(target(page)).toContainText(EDITED_TITLE, { timeout: UI_TIMEOUT })
      await expect(page.getByTestId('session-target-change')).toHaveCount(0)
      await shot('3-session-page')
      expect(await api(page, `/api${home}/sessions/${today}`))
        .toMatchObject({ title: EDITED_TITLE, duration: 45, homeworkAssigned: OLD_HOMEWORK })
      expect(await api(page, `/api${home}/sessions`)).toHaveLength(5)
    })

    test('group without sessions: New session keeps every field in one session', async () => {
      const home = await newGroup(page)
      await sendNote(page, home, `${day(-2)}T10:00`)
      await expect(page.getByTestId('session-picker-empty')).toBeVisible({ timeout: UI_TIMEOUT })
      await shot('4-group-empty')
      await page.getByTestId('session-picker-new').click()
      const shown = new Date(`${day(-2)}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
      await expect(target(page)).toHaveText(`New session · ${shown}`)
      await page.getByTestId('apply-btn-title').click()
      await expect(target(page)).toContainText(NEW.title, { timeout: UI_TIMEOUT })
      await expect(page.getByTestId('session-target-change')).toHaveCount(0)
      await page.getByTestId('apply-all-btn').click()
      await expect(page.getByTestId('batch-actions')).toBeHidden({ timeout: UI_TIMEOUT })
      await expect(page.getByTestId('proposals-list').getByText('Applied', { exact: true })).toHaveCount(4, { timeout: UI_TIMEOUT })
      await shot('5-group-applied')

      const sessions = await api(page, `/api${home}/sessions`)
      expect(sessions).toHaveLength(1)
      expect(sessions[0]).toMatchObject({ title: NEW.title, homeworkAssigned: NEW.homeworkAssigned, duration: 45, topicTags: NEW.topicTags })
      expect(sessions[0].sessionDate).toContain(day(-2))

      // A second note goes to the same session, and shows what that one has now
      await page.route('**/api/assistant/propose', route => route.fulfill({ json: { proposals: [
        { id: 'homeworkAssigned', type: 'session', field: 'homeworkAssigned', label: 'homeworkAssigned', oldValue: null, newValue: 'Otra tarea.', payload: null },
      ] } }))
      await page.getByTestId('assistant-input').fill('Se me olvidaba otra cosa.')
      await page.getByTestId('assistant-input').press('Enter')
      await expect(page.getByTestId('apply-all-btn')).toBeEnabled({ timeout: UI_TIMEOUT })
      await expect(target(page)).toContainText(NEW.title)
      await expect(value(page, 'homeworkAssigned')).toHaveText(`${NEW.homeworkAssigned} → Otra tarea.`)

      // Opened from its own page, the session is the target from the start
      await sendNote(page, `${home}/sessions/${sessions[0].id}/edit`)
      await expect(target(page)).toContainText(NEW.title, { timeout: UI_TIMEOUT })
      await expect(page.getByTestId('session-target-change')).toHaveCount(0)
      await expect(page.getByTestId('session-picker-banner')).toHaveCount(0)
    })
  })
}
