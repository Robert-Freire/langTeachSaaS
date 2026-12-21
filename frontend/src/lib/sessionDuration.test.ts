import { describe, it, expect } from 'vitest'
import { durationFromForm, durationToForm } from './sessionDuration'

describe('session duration form values', () => {
  it.each([
    [45, { choice: '45', other: '' }],
    [75, { choice: 'other', other: '75' }],
    [null, { choice: 'other', other: '' }],
  ])('%s minutes', (minutes, form) => {
    expect(durationToForm(minutes)).toEqual(form)
    expect(durationFromForm(form.choice, form.other)).toBe(minutes)
  })
})
