import { contestConfig, type ContestConfig } from './contest.ts'

export const COOLDOWN_MS = 24 * 60 * 60 * 1000
export const STREAK_GAP_MS = 48 * 60 * 60 * 1000
export const REPEAT_MS = 90 * 60 * 1000

export type RepeatClock = {
  optedIn: boolean
  authorizedAt: number | null
  lastVoteAt: number | null
  lastNotifiedAt: number | null
  now: number
  ended: boolean
}

export function repeatCycleStart(clock: RepeatClock): number | null {
  if (!clock.optedIn || clock.ended || clock.authorizedAt === null) return null
  if (clock.lastVoteAt === null) return clock.authorizedAt
  const eligibleAt = clock.lastVoteAt + COOLDOWN_MS
  if (clock.now < eligibleAt) return null
  return Math.max(clock.authorizedAt, eligibleAt)
}

function repeatAnchor(clock: RepeatClock, start: number): number {
  if (clock.lastNotifiedAt !== null && clock.lastNotifiedAt >= start) return clock.lastNotifiedAt
  return start
}

/** Un seul créneau dû : le plus récent, jamais une rafale. */
export function dueRepeat(clock: RepeatClock): number | null {
  const start = repeatCycleStart(clock)
  if (start === null) return null
  const anchor = repeatAnchor(clock, start)
  const elapsed = clock.now - anchor
  if (elapsed < REPEAT_MS) return null
  const latest = anchor + Math.floor(elapsed / REPEAT_MS) * REPEAT_MS
  if (clock.lastNotifiedAt !== null && clock.lastNotifiedAt >= latest) return null
  return latest
}

export function nextRepeatAt(clock: RepeatClock): number | null {
  const start = repeatCycleStart(clock)
  if (start === null) return null
  const due = dueRepeat(clock)
  if (due !== null) return due
  return repeatAnchor(clock, start) + REPEAT_MS
}

export type ConfirmStatus = 'saved' | 'too-soon' | 'ended'

export type ConfirmResult = {
  status: ConfirmStatus
  votes: string[]
  nextAt: Date | null
}

export function contestEndsAt(config: ContestConfig = contestConfig): Date | null {
  const date = new Date(config.endsAt)
  return Number.isNaN(date.getTime()) ? null : date
}

export function isVoteEnded(now: Date, endsAt: Date | null = contestEndsAt()): boolean {
  return endsAt !== null && now.getTime() >= endsAt.getTime()
}

export function daysRemaining(now: Date, endsAt: Date | null = contestEndsAt()): number {
  if (!endsAt || isVoteEnded(now, endsAt)) return 0
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const end = new Date(endsAt.getFullYear(), endsAt.getMonth(), endsAt.getDate())
  const days = Math.round((end.getTime() - start.getTime()) / 86_400_000)
  return Math.max(days, 0)
}

export function isSafeVoteUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

export function shareMessage(config: ContestConfig = contestConfig): string {
  return `Je soutiens ${config.candidateName} sur ${config.contestName}. Le vote se fait sur le site officiel : ${config.voteUrl}`
}

export function parseClock(value: string): { hours: number; minutes: number } | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value)
  if (!match) return null
  return { hours: Number(match[1]), minutes: Number(match[2]) }
}

export function voteInstants(votes: readonly string[]): number[] {
  const times = votes
    .map((value) => new Date(value).getTime())
    .filter((time) => !Number.isNaN(time))
  times.sort((left, right) => left - right)
  return times.filter((time, index) => index === 0 || time !== times[index - 1])
}

export function lastVoteAt(votes: readonly string[]): Date | null {
  const times = voteInstants(votes)
  const last = times.at(-1)
  return last === undefined ? null : new Date(last)
}

function clockOnDay(day: Date, hours: number, minutes: number): Date {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), hours, minutes, 0, 0)
}

export function nextReminderAt(reminderTime: string, votes: readonly string[], now: Date): Date | null {
  const clock = parseClock(reminderTime)
  if (!clock) return null
  const last = lastVoteAt(votes)
  const eligibleAt = last ? last.getTime() + COOLDOWN_MS : now.getTime()
  const floor = new Date(Math.max(eligibleAt, now.getTime()))
  const sameDay = clockOnDay(floor, clock.hours, clock.minutes)
  if (sameDay.getTime() >= floor.getTime()) return sameDay
  return new Date(floor.getFullYear(), floor.getMonth(), floor.getDate() + 1, clock.hours, clock.minutes, 0, 0)
}

export function notificationSlot(
  reminderTime: string,
  votes: readonly string[],
  now: Date,
  graceMs = 120_000,
): Date | null {
  const clock = parseClock(reminderTime)
  if (!clock) return null
  const last = lastVoteAt(votes)
  const eligibleAt = last ? last.getTime() + COOLDOWN_MS : 0
  const probe = new Date(Math.max(eligibleAt, now.getTime() - graceMs))
  const sameDay = clockOnDay(probe, clock.hours, clock.minutes)
  const slot = sameDay.getTime() >= probe.getTime()
    ? sameDay
    : new Date(probe.getFullYear(), probe.getMonth(), probe.getDate() + 1, clock.hours, clock.minutes, 0, 0)
  if (slot.getTime() > now.getTime()) return null
  if (now.getTime() - slot.getTime() > graceMs) return null
  return slot
}

export function formatWhen(date: Date): string {
  return new Intl.DateTimeFormat('fr-FR', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date)
}

export function confirmVote(votes: readonly string[], now: Date, endsAt: Date | null = contestEndsAt()): ConfirmResult {
  if (isVoteEnded(now, endsAt)) {
    return { status: 'ended', votes: [...voteInstants(votes).map((time) => new Date(time).toISOString())], nextAt: null }
  }
  const existing = voteInstants(votes)
  const last = existing.at(-1)
  if (last !== undefined && now.getTime() - last < COOLDOWN_MS) {
    return {
      status: 'too-soon',
      votes: existing.map((time) => new Date(time).toISOString()),
      nextAt: new Date(last + COOLDOWN_MS),
    }
  }
  const saved = [...existing, now.getTime()]
  return { status: 'saved', votes: saved.map((time) => new Date(time).toISOString()), nextAt: new Date(now.getTime() + COOLDOWN_MS) }
}

export function currentStreak(votes: readonly string[]): number {
  const times = voteInstants(votes)
  if (times.length === 0) return 0
  let streak = 1
  for (let index = times.length - 1; index > 0; index -= 1) {
    if (times[index] - times[index - 1] <= STREAK_GAP_MS) streak += 1
    else break
  }
  return streak
}

export type DayMark = {
  start: Date
  confirmed: boolean
  label: string
}

export function lastSevenDays(votes: readonly string[], now: Date): DayMark[] {
  const times = voteInstants(votes)
  const formatter = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'long' })
  const marks: DayMark[] = []
  for (let offset = 6; offset >= 0; offset -= 1) {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset)
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset + 1)
    marks.push({
      start,
      confirmed: times.some((time) => time >= start.getTime() && time < end.getTime()),
      label: formatter.format(start),
    })
  }
  return marks
}

function icsEscape(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;')
}

function icsLocal(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}T${pad(date.getHours())}${pad(date.getMinutes())}00`
}

function icsUtc(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
}

export function buildCalendarEvent(
  config: ContestConfig,
  reminderTime: string,
  votes: readonly string[],
  now: Date,
): string | null {
  const start = nextReminderAt(reminderTime, votes, now)
  if (!start || isVoteEnded(now, contestEndsAt(config))) return null
  const description = `Ouvre la page officielle et vote toi-même. Le concours limite le vote à une fois toutes les 24 heures.\n${config.voteUrl}`
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//VoteAssist//Rappel//FR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:vote-assist-${config.candidateName.toLowerCase().replace(/[^a-z0-9]+/g, '-') }@local`,
    `DTSTAMP:${icsUtc(now)}`,
    `DTSTART:${icsLocal(start)}`,
    'RRULE:FREQ=DAILY',
    `SUMMARY:${icsEscape(`Voter pour ${config.candidateName}`)}`,
    `DESCRIPTION:${icsEscape(description)}`,
    `URL:${config.voteUrl}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n')
}
