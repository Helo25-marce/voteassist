import assert from 'node:assert/strict'
import {
  buildCalendarEvent,
  confirmVote,
  currentStreak,
  daysRemaining,
  formatWhen,
  isVoteEnded,
  nextReminderAt,
  dueRepeat,
  nextRepeatAt,
  notificationSlot,
  REPEAT_MS,
} from './src/logic.ts'
import { contestConfig } from './src/contest.ts'
import { interpretStorage } from './src/storage.ts'

const ends = new Date('2026-12-31T23:59:59-05:00')
const voteAtNine = new Date(2026, 11, 9, 9, 0, 0, 0)
const justAfter = new Date(2026, 11, 9, 9, 5, 0, 0)

const shifted = nextReminderAt('08:00', [voteAtNine.toISOString()], justAfter)
assert.ok(shifted)
assert.equal(shifted.getFullYear(), 2026)
assert.equal(shifted.getMonth(), 11)
assert.equal(shifted.getDate(), 11)
assert.equal(shifted.getHours(), 8)
assert.equal(shifted.getMinutes(), 0)

const sameMorning = nextReminderAt('10:00', [voteAtNine.toISOString()], justAfter)
assert.equal(sameMorning.getDate(), 10)
assert.equal(sameMorning.getHours(), 10)

const first = confirmVote([], voteAtNine, ends)
assert.equal(first.status, 'saved')
assert.equal(first.votes.length, 1)
const rapid = confirmVote(first.votes, new Date(voteAtNine.getTime() + 500), ends)
assert.equal(rapid.status, 'too-soon')
assert.equal(rapid.votes.length, 1)
const again = confirmVote(rapid.votes, new Date(voteAtNine.getTime() + 2_000), ends)
assert.equal(again.status, 'too-soon')

const allowed = confirmVote(first.votes, new Date(voteAtNine.getTime() + 24 * 60 * 60 * 1000), ends)
assert.equal(allowed.status, 'saved')
assert.equal(allowed.votes.length, 2)

const beforeDst = new Date('2026-03-28T08:00:00+01:00')
const afterDst = new Date('2026-03-29T08:00:00+02:00')
assert.equal(afterDst.getTime() - beforeDst.getTime(), 23 * 60 * 60 * 1000)
assert.equal(currentStreak([afterDst.toISOString(), beforeDst.toISOString()]), 2)

const start = new Date('2026-01-01T10:00:00Z')
const exactGap = new Date(start.getTime() + 48 * 60 * 60 * 1000)
const brokenGap = new Date(start.getTime() + 48 * 60 * 60 * 1000 + 1)
assert.equal(currentStreak([start.toISOString(), exactGap.toISOString()]), 2)
assert.equal(currentStreak([start.toISOString(), brokenGap.toISOString()]), 1)
assert.equal(currentStreak([]), 0)
assert.equal(currentStreak(['', 'pas-une-date']), 0)
assert.equal(nextReminderAt('08:00', [], new Date(2026, 11, 9, 7, 0, 0)).getHours(), 8)

const closed = new Date('2027-01-01T05:00:00Z')
assert.equal(isVoteEnded(closed, ends), true)
assert.equal(confirmVote([], closed, ends).status, 'ended')
assert.equal(daysRemaining(new Date('2026-12-30T18:00:00-05:00'), ends) > 0, true)
assert.equal(buildCalendarEvent(contestConfig, '08:00', [], closed), null)

const early = new Date(2026, 11, 9, 7, 0, 0, 0)
const ics = buildCalendarEvent(contestConfig, '08:00', [], early)
assert.match(ics, /RRULE:FREQ=DAILY/)
assert.match(ics, /SUMMARY:Voter pour Ayden Amir/)
assert.match(ics, /DTSTART:20261209T080000/)
assert.match(ics, /https:\/\/www\.concoursbb\.com\/concours-vote\//)
const delayed = buildCalendarEvent(contestConfig, '08:00', [voteAtNine.toISOString()], justAfter)
assert.match(delayed, /DTSTART:20261211T080000/)

const label = formatWhen(new Date(2026, 11, 11, 8, 0, 0))
assert.match(label, /08:00|08 h 00/)
assert.doesNotMatch(label, /AM|PM/)

const slot = notificationSlot('08:00', [voteAtNine.toISOString()], new Date(2026, 11, 11, 8, 0, 30))
assert.equal(slot?.getDate(), 11)
assert.equal(notificationSlot('08:00', [voteAtNine.toISOString()], new Date(2026, 11, 10, 8, 0, 30)), null)

const fresh = interpretStorage(null, null)
assert.equal(fresh.blocked, false)
assert.equal(fresh.persist, false)
assert.deepEqual(fresh.state.votes, [])

const migrated = interpretStorage(null, {
  contest: JSON.stringify({ reminderTime: '07:30' }),
  dates: JSON.stringify(['2026-12-01']),
  notified: '2026-12-01',
})
assert.equal(migrated.persist, true)
assert.equal(migrated.state.version, 1)
assert.equal(migrated.state.reminderTime, '07:30')
assert.equal(migrated.state.votes.length, 1)
const migratedAt = new Date(migrated.state.votes[0])
assert.equal(migratedAt.getHours(), 12)

const kept = interpretStorage(JSON.stringify({
  version: 1,
  reminderTime: '18:00',
  votes: [voteAtNine.toISOString()],
  notifiedFor: 'x',
}), null)
assert.equal(kept.persist, false)
assert.equal(kept.state.reminderTime, '18:00')

assert.equal(interpretStorage('{', null).blocked, true)
assert.equal(interpretStorage(JSON.stringify({ version: 99, votes: [] }), null).blocked, true)
assert.equal(interpretStorage(null, null).state.reminderTime, '08:00')

const authorized = Date.parse('2026-12-09T10:00:00Z')
const repeatBase = {
  optedIn: true,
  authorizedAt: authorized,
  lastVoteAt: null,
  lastNotifiedAt: null,
  now: authorized,
  ended: false,
}
assert.equal(dueRepeat(repeatBase), null)
assert.equal(nextRepeatAt(repeatBase), authorized + REPEAT_MS)
assert.equal(dueRepeat({ ...repeatBase, now: authorized + REPEAT_MS - 1 }), null)
const firstPing = authorized + REPEAT_MS
assert.equal(dueRepeat({ ...repeatBase, now: firstPing }), firstPing)

const declaredAt = authorized
const duringCooldown = {
  ...repeatBase,
  lastVoteAt: declaredAt,
  now: declaredAt + 60 * 60 * 1000,
}
assert.equal(dueRepeat(duringCooldown), null)
const windowOpens = declaredAt + 24 * 60 * 60 * 1000
assert.equal(dueRepeat({ ...duringCooldown, now: windowOpens + 60_000 }), null)
assert.equal(dueRepeat({ ...duringCooldown, now: windowOpens + REPEAT_MS }), windowOpens + REPEAT_MS)

const late = authorized + 5 * 60 * 60 * 1000
const caughtUp = dueRepeat({ ...repeatBase, now: late })
assert.equal(caughtUp, authorized + 3 * REPEAT_MS)
assert.equal(dueRepeat({ ...repeatBase, now: late, lastNotifiedAt: caughtUp }), null)
assert.equal(nextRepeatAt({ ...repeatBase, now: late, lastNotifiedAt: caughtUp }), caughtUp + REPEAT_MS)
assert.equal(dueRepeat({ ...repeatBase, optedIn: false, now: late }), null)
assert.equal(dueRepeat({ ...repeatBase, ended: true, now: late }), null)

console.log('logic.check: ok')
