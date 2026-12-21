const PRESET_MINUTES = [25, 30, 45, 50, 60, 90]

/** Splits a duration into the session form's select value and its "Other (min)" text. */
export function durationToForm(minutes: number | null | undefined): { choice: string; other: string } {
  if (minutes === null || minutes === undefined) return { choice: 'other', other: '' }
  return PRESET_MINUTES.includes(minutes)
    ? { choice: String(minutes), other: '' }
    : { choice: 'other', other: String(minutes) }
}

export function durationFromForm(choice: string, other: string): number | null {
  return choice === 'other' ? (parseInt(other, 10) || null) : parseInt(choice, 10)
}
