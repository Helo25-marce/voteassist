export const STORE_VERSION = 1
const STORAGE_KEY = 'vote-assist.v1'
const LEGACY_CONTEST_KEY = 'vote-assist.contest'
const LEGACY_DATES_KEY = 'vote-assist.confirmed-dates'
const LEGACY_NOTIFIED_KEY = 'vote-assist.notified-date'

export const READ_ERROR = 'Impossible de lire les données de ce navigateur. Rien n’a été modifié.'
export const WRITE_ERROR = 'Impossible d’enregistrer. Les données déjà présentes n’ont pas été écrasées.'

export type PersistedState = {
  version: number
  reminderTime: string
  votes: string[]
  notifiedFor: string
  browserReminders: 'yes' | 'no' | ''
  authorizedAt: string
}

export type LegacySnapshot = {
  contest: string | null
  dates: string | null
  notified: string | null
}

export type StorageView = {
  state: PersistedState
  persist: boolean
  blocked: boolean
}

export function defaultState(): PersistedState {
  return {
    version: STORE_VERSION,
    reminderTime: '08:00',
    votes: [],
    notifiedFor: '',
    browserReminders: '',
    authorizedAt: '',
  }
}

function isReminderTime(value: unknown): value is string {
  return typeof value === 'string' && /^([01]\d|2[0-3]):([0-5]\d)$/.test(value)
}

function legacyDayToIso(value: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return null
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0, 0)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

function reminderChoice(value: unknown): PersistedState['browserReminders'] {
  return value === 'yes' || value === 'no' ? value : ''
}

function isoOrEmpty(value: unknown): string {
  return typeof value === 'string' && value !== '' && !Number.isNaN(new Date(value).getTime()) ? value : ''
}

function votesFromUnknown(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string' && !Number.isNaN(new Date(item).getTime()))
}

export function interpretStorage(raw: string | null, legacy: LegacySnapshot | null): StorageView {
  if (raw !== null) {
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      return { state: defaultState(), persist: false, blocked: true }
    }
    if (!parsed || typeof parsed !== 'object') return { state: defaultState(), persist: false, blocked: true }
    const record = parsed as Partial<PersistedState>
    if (record.version !== STORE_VERSION) return { state: defaultState(), persist: false, blocked: true }
    return {
      state: {
        version: STORE_VERSION,
        reminderTime: isReminderTime(record.reminderTime) ? record.reminderTime : '08:00',
        votes: votesFromUnknown(record.votes),
        notifiedFor: typeof record.notifiedFor === 'string' ? record.notifiedFor : '',
        browserReminders: reminderChoice(record.browserReminders),
        authorizedAt: isoOrEmpty(record.authorizedAt),
      },
      persist: false,
      blocked: false,
    }
  }

  if (!legacy) return { state: defaultState(), persist: false, blocked: false }

  let reminderTime = '08:00'
  if (legacy.contest) {
    try {
      const contest = JSON.parse(legacy.contest) as { reminderTime?: unknown }
      if (isReminderTime(contest.reminderTime)) reminderTime = contest.reminderTime
    } catch {
      reminderTime = '08:00'
    }
  }

  let votes: string[] = []
  if (legacy.dates) {
    try {
      const dates = JSON.parse(legacy.dates) as unknown
      if (Array.isArray(dates)) {
        votes = dates
          .filter((item): item is string => typeof item === 'string')
          .map(legacyDayToIso)
          .filter((item): item is string => item !== null)
      }
    } catch {
      votes = []
    }
  }

  const hasLegacy = legacy.contest !== null || legacy.dates !== null || legacy.notified !== null
  return {
    state: {
      version: STORE_VERSION,
      reminderTime,
      votes,
      notifiedFor: '',
      browserReminders: '',
      authorizedAt: '',
    },
    persist: hasLegacy,
    blocked: false,
  }
}

export type LoadResult = {
  ok: boolean
  state: PersistedState
  writable: boolean
  message: string
}

function readLegacy(): LegacySnapshot {
  return {
    contest: localStorage.getItem(LEGACY_CONTEST_KEY),
    dates: localStorage.getItem(LEGACY_DATES_KEY),
    notified: localStorage.getItem(LEGACY_NOTIFIED_KEY),
  }
}

export function loadState(): LoadResult {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const view = interpretStorage(raw, raw === null ? readLegacy() : null)
    if (view.blocked) {
      return { ok: false, state: defaultState(), writable: false, message: READ_ERROR }
    }
    if (view.persist && !saveState(view.state)) {
      return {
        ok: true,
        state: view.state,
        writable: false,
        message: WRITE_ERROR,
      }
    }
    if (view.persist) {
      try {
        localStorage.removeItem(LEGACY_CONTEST_KEY)
        localStorage.removeItem(LEGACY_DATES_KEY)
        localStorage.removeItem(LEGACY_NOTIFIED_KEY)
      } catch {
        return { ok: true, state: view.state, writable: true, message: '' }
      }
    }
    return { ok: true, state: view.state, writable: true, message: '' }
  } catch {
    return { ok: false, state: defaultState(), writable: false, message: READ_ERROR }
  }
}

export function saveState(state: PersistedState): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...state, version: STORE_VERSION }))
    return true
  } catch {
    return false
  }
}

export function resetState(): boolean {
  try {
    localStorage.removeItem(STORAGE_KEY)
    localStorage.removeItem(LEGACY_CONTEST_KEY)
    localStorage.removeItem(LEGACY_DATES_KEY)
    localStorage.removeItem(LEGACY_NOTIFIED_KEY)
    return true
  } catch {
    return false
  }
}

export function exportPayload(state: PersistedState): string {
  return JSON.stringify({ ...state, version: STORE_VERSION }, null, 2)
}
