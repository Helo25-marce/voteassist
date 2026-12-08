import { useEffect, useRef, useState } from 'react'
import { contestConfig } from './contest'
import {
  COOLDOWN_MS,
  buildCalendarEvent,
  confirmVote,
  contestEndsAt,
  currentStreak,
  daysRemaining,
  dueRepeat,
  formatWhen,
  isSafeVoteUrl,
  isVoteEnded,
  lastSevenDays,
  lastVoteAt,
  nextReminderAt,
  nextRepeatAt,
  shareMessage,
} from './logic'
import {
  WRITE_ERROR,
  defaultState,
  exportPayload,
  loadState,
  resetState,
  saveState,
  type PersistedState,
} from './storage'

const initialLoad = loadState()

function weekdayLetter(date: Date): string {
  return new Intl.DateTimeFormat('fr-FR', { weekday: 'narrow' }).format(date)
}

export function App() {
  const [stored, setStored] = useState<PersistedState>(initialLoad.state)
  const [writable, setWritable] = useState(initialLoad.writable)
  const [storageMessage, setStorageMessage] = useState(initialLoad.message)
  const [now, setNow] = useState(() => new Date())
  const [feedback, setFeedback] = useState('')
  const [linkOpened, setLinkOpened] = useState(false)
  const [photoOk, setPhotoOk] = useState(Boolean(contestConfig.photoUrl))
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(() => {
    if (typeof Notification === 'undefined') return 'unsupported'
    return Notification.permission
  })
  const [askReminders, setAskReminders] = useState(false)
  const notifiedRef = useRef('')

  const endsAt = contestEndsAt()
  const ended = isVoteEnded(now, endsAt)
  const remaining = daysRemaining(now, endsAt)
  const urlOk = isSafeVoteUrl(contestConfig.voteUrl)
  const streak = currentStreak(stored.votes)
  const days = lastSevenDays(stored.votes, now)
  const deadline = nextReminderAt(stored.reminderTime, stored.votes, now)
  const lastVote = lastVoteAt(stored.votes)
  const sinceLast = lastVote ? now.getTime() - lastVote.getTime() : COOLDOWN_MS
  const ringProgress = ended ? 1 : Math.min(1, Math.max(0, sinceLast / COOLDOWN_MS))
  const ringCirc = 2 * Math.PI * 88
  const ringOffset = ringCirc * (1 - ringProgress)
  const waitMs = lastVote ? Math.max(0, COOLDOWN_MS - sinceLast) : 0
  const waitHours = Math.floor(waitMs / 3_600_000)
  const waitMinutes = Math.floor((waitMs % 3_600_000) / 60_000)
  const ringTitle = ended
    ? 'Vote terminé'
    : waitMs > 0
      ? waitHours > 0
        ? `Encore ${waitHours} h ${String(waitMinutes).padStart(2, '0')}`
        : waitMinutes > 0
          ? `Encore ${waitMinutes} min`
          : 'Moins d’une minute'
      : 'C’est le moment de voter'
  const ringDetail = ended
    ? 'Le lien vers le site est désactivé.'
    : waitMs > 0
      ? 'Tu as déjà déclaré un vote il y a moins de 24 h.'
      : lastVote
        ? 'Dernière déclaration il y a 24 h ou plus.'
        : 'Aucune déclaration pour l’instant.'

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    // Ces notifications ne partent que si l'onglet reste ouvert.
    // Web Push (service worker, clé VAPID, backend) n'est pas implémenté.
    if (permission !== 'granted' || stored.browserReminders !== 'yes' || ended) return
    const authorized = stored.authorizedAt ? new Date(stored.authorizedAt).getTime() : null
    const notified = stored.notifiedFor ? new Date(stored.notifiedFor).getTime() : null
    const clock = {
      optedIn: true,
      authorizedAt: authorized !== null && !Number.isNaN(authorized) ? authorized : null,
      lastVoteAt: lastVoteAt(stored.votes)?.getTime() ?? null,
      lastNotifiedAt: notified !== null && !Number.isNaN(notified) ? notified : null,
      now: now.getTime(),
      ended,
    }
    const due = dueRepeat(clock)
    if (due === null) {
      const next = nextRepeatAt(clock)
      if (next === null) return
      const timer = window.setTimeout(() => setNow(new Date()), Math.max(0, next - Date.now()))
      return () => window.clearTimeout(timer)
    }
    const slotId = new Date(due).toISOString()
    if (notifiedRef.current === slotId) return
    notifiedRef.current = slotId
    const nextState = { ...stored, notifiedFor: slotId }
    if (writable && !saveState(nextState)) {
      notifiedRef.current = ''
      setStorageMessage(WRITE_ERROR)
      setWritable(false)
      return
    }
    setStored(nextState)
    new Notification(`Voter pour ${contestConfig.candidateName}`, {
      body: 'Ouvre le site, puis déclare-le ici.',
    })
  }, [permission, ended, stored, now, writable])

  function persist(next: PersistedState, success: string) {
    if (!writable) {
      setStorageMessage(storageMessage || WRITE_ERROR)
      setFeedback(storageMessage || WRITE_ERROR)
      return
    }
    if (!saveState(next)) {
      setWritable(false)
      setStorageMessage(WRITE_ERROR)
      setFeedback(WRITE_ERROR)
      return
    }
    setStored(next)
    setFeedback(success)
  }

  function updateReminder(value: string) {
    persist({ ...stored, reminderTime: value }, '')
  }

  function enableReminders() {
    if (typeof Notification === 'undefined') {
      setPermission('unsupported')
      setFeedback('Calendrier seulement.')
      return
    }
    setAskReminders(true)
  }

  async function acceptReminders() {
    setAskReminders(false)
    const result = await Notification.requestPermission()
    setPermission(result)
    if (result !== 'granted') {
      persist({ ...stored, browserReminders: 'no', authorizedAt: '' }, '')
      return
    }
    const keepClock = stored.browserReminders === 'yes' && stored.authorizedAt
    persist({
      ...stored,
      browserReminders: 'yes',
      authorizedAt: keepClock ? stored.authorizedAt : new Date().toISOString(),
    }, '')
  }

  function declineReminders() {
    setAskReminders(false)
    notifiedRef.current = ''
    persist({ ...stored, browserReminders: 'no', authorizedAt: '' }, '')
  }

  function downloadCalendar() {
    const ics = buildCalendarEvent(contestConfig, stored.reminderTime, stored.votes, now)
    if (!ics) {
      setFeedback('Le calendrier n’est plus proposé : le vote est terminé.')
      return
    }
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'vote-assist.ics'
    link.click()
    URL.revokeObjectURL(url)
    setFeedback('Fichier calendrier téléchargé. L’événement revient chaque jour à l’heure choisie.')
  }

  function declareVote() {
    const result = confirmVote(stored.votes, now, endsAt)
    if (result.status === 'ended') {
      setFeedback('Vote terminé.')
      return
    }
    if (result.status === 'too-soon') {
      const when = result.nextAt ? formatWhen(result.nextAt) : '24 h'
      setFeedback(`Déjà déclaré il y a moins de 24 h. Prochaine déclaration possible : ${when}.`)
      return
    }
    persist({ ...stored, votes: result.votes }, 'Vote confirmé')
  }

  async function copyShare() {
    try {
      await navigator.clipboard.writeText(shareMessage())
      setFeedback('Copié')
    } catch {
      setFeedback('Copie impossible depuis ce navigateur.')
    }
  }

  function downloadExport() {
    const blob = new Blob([exportPayload(stored)], { type: 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'vote-assist-donnees.json'
    link.click()
    URL.revokeObjectURL(url)
    setFeedback('Export téléchargé.')
  }

  function clearData() {
    if (!window.confirm('Effacer les déclarations et l’heure de rappel enregistrées sur cet appareil ?')) return
    if (!resetState()) {
      setWritable(false)
      setStorageMessage(WRITE_ERROR)
      setFeedback(WRITE_ERROR)
      return
    }
    setStored(defaultState())
    setWritable(true)
    setStorageMessage('')
    setFeedback('Données effacées sur cet appareil.')
  }

  const contestLine = ended
    ? `${contestConfig.contestName} · vote terminé`
    : remaining <= 0
      ? `${contestConfig.contestName} · dernier jour`
      : `${contestConfig.contestName} · ${remaining} jour${remaining > 1 ? 's' : ''} restant${remaining > 1 ? 's' : ''}`

  return (
    <main className="shell">
      <header className="brand">
        <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="10" fill="#FFC93C" />
          <path d="M7.5 12.5l3 3 6-7" fill="none" stroke="#1E2A44" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        VoteAssist
      </header>

      {storageMessage ? <p className="banner" role="alert">{storageMessage}</p> : null}

      <section className="identity" aria-labelledby="candidate-title">
        <div className="portrait-wrap">
          {photoOk && contestConfig.photoUrl ? (
            <img
              className="portrait"
              src={contestConfig.photoUrl}
              alt={`Photo de ${contestConfig.candidateName}`}
              onError={() => setPhotoOk(false)}
            />
          ) : (
            <p className="portrait placeholder">Photo de {contestConfig.candidateName.split(' ')[0]}</p>
          )}
        </div>
        <div>
          <h1 id="candidate-title">{contestConfig.candidateName}</h1>
          <p className="meta">{contestLine}</p>
        </div>
      </section>

      <section className="ring-wrap" aria-labelledby="ring-title">
        <svg className="ring" viewBox="0 0 200 200" role="img" aria-label={`${ringTitle}. ${ringDetail}`}>
          <circle cx="100" cy="100" r="88" fill="none" stroke="#E6ECF5" strokeWidth="14" />
          <circle
            cx="100"
            cy="100"
            r="88"
            fill="none"
            stroke={ended ? '#C9D3E3' : '#FFC93C'}
            strokeWidth="14"
            strokeLinecap="round"
            strokeDasharray={ringCirc}
            strokeDashoffset={ringOffset}
            transform="rotate(-90 100 100)"
          />
        </svg>
        <div className="ring-copy">
          <p id="ring-title" className="ring-title">{ringTitle}</p>
          <p className="hint">{ringDetail}</p>
        </div>
      </section>

      <section className="actions">
        {ended || !urlOk ? (
          <button type="button" className="primary" disabled>
            Voter pour {contestConfig.candidateName}
          </button>
        ) : (
          <a
            className="primary"
            href={contestConfig.voteUrl}
            target="_blank"
            rel="noreferrer"
            onClick={() => setLinkOpened(true)}
          >
            Voter pour {contestConfig.candidateName}
          </a>
        )}
        <button
          type="button"
          className={linkOpened && !ended ? 'secondary is-next' : 'secondary'}
          onClick={declareVote}
          disabled={ended}
        >
          J’ai voté aujourd’hui
        </button>
        <p className="hint center">Le vote s’ouvre sur le site du concours. C’est toi qui votes.</p>
      </section>

      <p className="feedback" aria-live="polite">{feedback}</p>

      <article className="card">
        <div className="series-head">
          <h2>Ma série</h2>
          <p className="figure">{streak} <span>jours</span></p>
        </div>
        <ol className="pills" aria-label="Sept derniers jours">
          {days.map((day) => {
            const isToday = day.start.toDateString() === now.toDateString()
            return (
              <li key={day.start.getTime()}>
                <span
                  className={day.confirmed ? 'dot is-on' : isToday ? 'dot is-today' : 'dot'}
                  aria-label={day.confirmed ? `Déclaré le ${day.label}` : `Pas de déclaration le ${day.label}`}
                />
                <span className={isToday ? 'day-letter is-today' : 'day-letter'} aria-hidden="true">
                  {weekdayLetter(day.start)}
                </span>
              </li>
            )
          })}
        </ol>
        <p className="hint">Chaque case verte correspond à un jour où tu as confirmé avoir voté. {stored.votes.length} déclaration{stored.votes.length > 1 ? 's' : ''} au total.</p>
      </article>

      <article className="card">
        <h2>Mon rappel</h2>
        <div className="time-row">
          <label htmlFor="reminder-time">Chaque jour à</label>
          <input
            id="reminder-time"
            type="time"
            lang="fr-FR"
            step={60}
            value={stored.reminderTime}
            onChange={(event) => {
              if (/^([01]\d|2[0-3]):[0-5]\d$/.test(event.target.value)) updateReminder(event.target.value)
            }}
          />
        </div>
        <p className="deadline">
          {ended || !deadline ? 'Vote terminé' : `Prochaine échéance : ${formatWhen(deadline)}`}
        </p>
        <button type="button" className="secondary" onClick={downloadCalendar} disabled={ended}>
          Ajouter à mon calendrier
        </button>
        {askReminders ? (
          <div className="ask" role="group" aria-label="Rappels toutes les 1 h 30 ?">
            <p className="hint">Rappels toutes les 1 h 30 ?</p>
            <div className="ask-actions">
              <button type="button" className="secondary" onClick={acceptReminders}>Oui</button>
              <button type="button" className="secondary" onClick={declineReminders}>Non</button>
            </div>
          </div>
        ) : (
          <button type="button" className="secondary" onClick={enableReminders}>
            Activer le rappel
          </button>
        )}
        <p className="hint">Seulement si cet onglet reste ouvert.</p>
      </article>

      <div className="share">
        <button type="button" className="text-link" onClick={copyShare}>
          Copier un message de partage
        </button>
        <p className="legal">VoteAssist n’envoie aucun vote et ne se connecte à aucun compte.</p>
      </div>

      <details className="card settings">
        <summary>Exporter / Réinitialiser mes données</summary>
        <p className="hint">Le fichier contient tes déclarations et l’heure de rappel. Aucun identifiant, aucun mot de passe.</p>
        <button type="button" className="secondary" onClick={downloadExport}>Exporter mes données</button>
        <button type="button" className="secondary" onClick={clearData}>Réinitialiser mes données</button>
      </details>
    </main>
  )
}
