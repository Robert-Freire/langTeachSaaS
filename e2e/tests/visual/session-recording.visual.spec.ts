import { test, expect } from '@playwright/test'
import { createMockAuthContext } from '../../helpers/auth-helper'
import { setupMockTeacher } from '../../helpers/mock-teacher-helper'
import { NAV_TIMEOUT, UI_TIMEOUT } from '../../helpers/timeouts'
import * as fs from 'fs'

const API_BASE = process.env.VITE_API_BASE_URL ?? 'http://localhost:5178'
const AUTH_HEADER = { Authorization: 'Bearer test-token' }

test.use({
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
})

for (const [size, viewport] of Object.entries({
  desktop: { width: 1280, height: 800 },
  mobile: { width: 390, height: 844 },
})) {
  test(`@visual session page while recording and after a failed upload (${size})`, async ({ browser }) => {
    fs.mkdirSync('screenshots', { recursive: true })
    const context = await createMockAuthContext(browser)
    const page = await context.newPage()
    await page.setViewportSize(viewport)
    await setupMockTeacher(page)
    const res = await page.request.get(`${API_BASE}/api/students`, { headers: AUTH_HEADER })
    expect(res.ok()).toBeTruthy()
    const body = await res.json()
    const students: Array<{ id: string; name: string }> = Array.isArray(body) ? body : body.items
    const diego = students.find(s => s.name === 'Diego Seed')
    if (!diego) throw new Error('No Diego Seed student found. Run start-visual-stack.sh first.')
    await page.route('**/api/voice-notes', route => route.abort())

    await page.goto(`/students/${diego.id}/log-session`)
    await expect(page.getByTestId('record-button')).toBeVisible({ timeout: NAV_TIMEOUT })
    await page.getByTestId('record-button').click()
    await expect(page.getByTestId('recording-status')).not.toBeEmpty({ timeout: UI_TIMEOUT })
    await page.screenshot({ path: `screenshots/session-recording-${size}.png` })

    if (size === 'mobile') {
      await page.getByTestId('hamburger-btn').click()
      await page.getByRole('dialog').getByRole('link', { name: 'Groups' }).click()
    } else {
      await page.getByTestId('back-button').click()
    }
    await expect(page.getByTestId('recording-leave-dialog')).toBeVisible({ timeout: UI_TIMEOUT })
    await page.screenshot({ path: `screenshots/session-recording-leave-${size}.png` })
    await page.getByTestId('recording-stay-btn').click()

    await page.getByTestId('stop-button').click()
    await expect(page.getByTestId('retry-button')).toBeVisible({ timeout: UI_TIMEOUT })
    await page.screenshot({ path: `screenshots/session-recording-failed-${size}.png` })
    await context.close()
  })
}
