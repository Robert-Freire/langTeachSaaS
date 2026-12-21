import { test, expect, type Page } from '@playwright/test'
import { createMockAuthContext } from '../helpers/auth-helper'
import { setupMockTeacher } from '../helpers/mock-teacher-helper'
import { NAV_TIMEOUT, UI_TIMEOUT } from '../helpers/timeouts'

// Everything the assistant applies to a session must survive the session page's own saves (#1419).
// Only the AI proposals are mocked; sessions are created, patched and saved by the real API.

const API_BASE = process.env.VITE_API_BASE_URL ?? 'http://localhost:5178'
const AUTH_HEADER = { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' }

const NOTE = 'En la clase de hoy, de cuarenta y cinco minutos, hemos repasado el presente de subjuntivo con ojalá y '
  + 'espero que, y después hemos corregido juntos la redacción que tenía pendiente. Sigue confundiendo ser y estar '
  + 'cuando describe estados de ánimo. Como deberes tiene que escribir diez deseos para el año nuevo. Para la próxima '
  + 'clase quiero empezar el subjuntivo con expresiones de duda.'

const APPLIED = {
  title: 'Subjuntivo con expresiones de deseo',
  actualContent: 'Repasamos el presente de subjuntivo con ojalá y espero que, y corregimos la redacción.',
  generalNotes: 'Confunde ser y estar al describir estados de ánimo.',
  homeworkAssigned: 'Escribir diez deseos para el año nuevo.',
  nextSessionTopics: 'Subjuntivo con expresiones de duda.',
  duration: '45',
  topicTags: JSON.stringify([{ tag: 'subjuntivo', category: 'grammar' }]),
}

const proposals = Object.entries(APPLIED).map(([field, newValue], i) => ({
  id: `p${i}`, type: 'session', field, label: field, oldValue: null, newValue, payload: null,
}))

interface Target { page: string; api: string }

/** With a delay, PATCHes take as long as on a normal connection, so the page can load between them. */
async function mockAssistant(page: Page, patchDelayMs: number, only?: string) {
  await page.route('**/api/assistant/propose', route => route.fulfill({
    json: { proposals: proposals.filter(p => !only || p.field === only) },
  }))
  await page.route(/\/api\/(students|groups)\/[^/]+\/sessions\/[^/]+$/, async route => {
    if (route.request().method() === 'PATCH') await new Promise(r => setTimeout(r, patchDelayMs))
    await route.continue()
  })
}

async function post(page: Page, path: string, data: unknown) {
  const res = await page.request.post(`${API_BASE}${path}`, { headers: AUTH_HEADER, data })
  expect(res.ok(), `POST ${path} failed`).toBeTruthy()
  return (await res.json()).id as string
}

async function readSession(page: Page, api: string) {
  const res = await page.request.get(`${API_BASE}${api}`, { headers: AUTH_HEADER })
  expect(res.ok()).toBeTruthy()
  const s = await res.json()
  return Object.fromEntries(Object.keys(APPLIED).map(k => [k, String(s[k])]))
}

/** Types a note into the assistant, picks the session if asked to, and applies everything. */
async function applyAll(page: Page, pick?: string) {
  const patches: string[] = []
  page.on('response', r => { if (r.request().method() === 'PATCH' && r.ok()) patches.push(r.url()) })
  await page.getByTestId('open-assistant-btn').click({ timeout: NAV_TIMEOUT })
  await page.getByTestId('assistant-input').fill(NOTE)
  await page.getByTestId('assistant-input').press('Enter')
  if (pick) await page.getByTestId(pick).click({ timeout: UI_TIMEOUT })
  const cards = page.locator('[data-testid^="proposal-card-"]')
  await expect(cards.first()).toBeVisible({ timeout: UI_TIMEOUT })
  const count = await cards.count()
  await page.getByTestId('apply-all-btn').click({ timeout: UI_TIMEOUT })
  await expect.poll(() => patches.length, { timeout: 20000 }).toBe(count)
}

async function expectFormShowsApplied(page: Page) {
  await expect(page.getByTestId('log-session-title-input')).toHaveValue(APPLIED.title, { timeout: NAV_TIMEOUT })
  await expect(page.getByTestId('actual-content')).toHaveValue(APPLIED.actualContent)
  await expect(page.getByTestId('homework-assigned')).toHaveValue(APPLIED.homeworkAssigned)
  await expect(page.getByTestId('next-session-topics')).toHaveValue(APPLIED.nextSessionTopics)
  await expect(page.getByTestId('duration-select')).toContainText(APPLIED.duration)
  await expect(page.getByTestId('topic-tags-highlight-wrapper').first()).toContainText('subjuntivo')
  if (!(await page.getByTestId('general-notes').isVisible())) await page.getByTestId('toggle-secondary').click()
  await expect(page.getByTestId('general-notes')).toHaveValue(APPLIED.generalNotes)
}

async function closeAssistant(page: Page) {
  await page.getByRole('button', { name: 'Close Assistant' }).first().click()
  await expect(page.getByTestId('assistant-panel')).toBeHidden()
}

/** Any edit makes the page save its whole form; so does Done after it. */
async function editTimeAndFinish(page: Page) {
  await page.getByTestId('session-time').fill('17:15')
  await page.getByTestId('done-btn').click()
  await expect(page).not.toHaveURL(/\/edit$/, { timeout: NAV_TIMEOUT })
}

async function expectAllKept(page: Page, target: Target) {
  await closeAssistant(page)
  await expectFormShowsApplied(page)
  await editTimeAndFinish(page)
  expect(await readSession(page, target.api), 'saved after an edit and Done').toEqual(APPLIED)
  await page.goto(target.page)
  await expectFormShowsApplied(page)
}

const newStudent = (page: Page) => post(page, '/api/students', {
  name: `Apply All ${Date.now()}`, learningLanguage: 'Spanish', cefrLevel: 'B1',
  interests: [], learningGoals: [], weaknesses: [], difficulties: [],
})
const newGroup = (page: Page) => post(page, '/api/groups', {
  name: `Apply All ${Date.now()}`, cefrLevel: 'B1', description: '', isActive: true,
})

async function openSession(page: Page, home: string): Promise<Target & { id: string }> {
  const id = await post(page, `/api${home}/sessions`, {
    title: 'Session', sessionDate: '2026-01-15T10:00:00', previousHomeworkStatus: 'NotApplicable',
  })
  await page.goto(`${home}/sessions/${id}/edit`)
  await expect(page.getByTestId('actual-content')).toBeEnabled({ timeout: NAV_TIMEOUT })
  return { id, page: `${home}/sessions/${id}/edit`, api: `/api${home}/sessions/${id}` }
}

test.describe('Apply all', () => {
  let page: Page

  test.beforeEach(async ({ browser }) => {
    const context = await createMockAuthContext(browser)
    page = await context.newPage()
    await setupMockTeacher(page)
  })
  test.afterEach(() => page.context().close())

  for (const patchDelayMs of [0, 400]) {
    test(`new session keeps every applied field (each save ${patchDelayMs} ms)`, async () => {
      const home = `/students/${await newStudent(page)}`
      await mockAssistant(page, patchDelayMs)
      await page.goto(home)
      await applyAll(page, 'session-picker-new')
      await expect(page).toHaveURL(/\/sessions\/[^/]+\/edit$/, { timeout: NAV_TIMEOUT })
      const { pathname } = new URL(page.url())
      await expectAllKept(page, { page: pathname, api: `/api${pathname.replace(/\/edit$/, '')}` })
      const sessions = await page.request.get(`${API_BASE}/api${home}/sessions`, { headers: AUTH_HEADER })
      expect(await sessions.json()).toHaveLength(1)
    })
  }

  test('open student session keeps every applied field', async () => {
    const target = await openSession(page, `/students/${await newStudent(page)}`)
    await mockAssistant(page, 400)
    await applyAll(page)
    await expectAllKept(page, target)
  })

  test('open group session keeps every applied field', async () => {
    const target = await openSession(page, `/groups/${await newGroup(page)}`)
    await mockAssistant(page, 400)
    await applyAll(page, `session-picker-row-${target.id}`)
    await expectAllKept(page, target)
  })

  test('open group session: an applied value replaces one the teacher had already saved', async () => {
    const target = await openSession(page, `/groups/${await newGroup(page)}`)
    await mockAssistant(page, 400)
    const saved = page.waitForResponse(r => r.request().method() === 'PUT' && r.ok())
    await page.getByTestId('homework-assigned').fill('Deberes anteriores.')
    await saved
    await applyAll(page, `session-picker-row-${target.id}`)
    await expectAllKept(page, target)
  })

  for (const pageSave of ['already running', 'still to start'] as const) {
    test(`a slow page save (${pageSave}) does not overwrite an applied field`, async () => {
      const target = await openSession(page, `/students/${await newStudent(page)}`)
      await mockAssistant(page, 0)
      // Registered last, so it sees the page's save first
      await page.route(/\/api\/students\/[^/]+\/sessions\/[^/]+$/, async route => {
        if (route.request().method() === 'PUT') await new Promise(r => setTimeout(r, 3000))
        await route.fallback()
      })
      const saved = page.waitForResponse(r => r.request().method() === 'PUT' && r.ok())
      const started = page.waitForRequest(r => r.method() === 'PUT')
      await page.getByTestId('session-time').fill('17:15')
      if (pageSave === 'already running') await started
      await applyAll(page)
      await saved
      expect(await readSession(page, target.api)).toEqual(APPLIED)
      await closeAssistant(page)
      await expectFormShowsApplied(page)
    })
  }

  test('what the teacher typed is kept next to an applied field', async () => {
    const target = await openSession(page, `/students/${await newStudent(page)}`)
    await mockAssistant(page, 400, 'homeworkAssigned')
    await page.getByTestId('actual-content').fill('Escrito por el profesor.')
    await applyAll(page)
    await closeAssistant(page)
    await expect(page.getByTestId('homework-assigned')).toHaveValue(APPLIED.homeworkAssigned)
    await editTimeAndFinish(page)
    expect(await readSession(page, target.api)).toMatchObject({
      actualContent: 'Escrito por el profesor.', homeworkAssigned: APPLIED.homeworkAssigned,
    })
  })
})
