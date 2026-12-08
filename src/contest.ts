/**
 * Identité du concours. Pour en changer, modifier uniquement cet objet.
 * endsAt est une date de configuration : la page publique ne publie pas
 * d'instant de fin exploitable. Ici, fin du mois, heure de Montréal.
 */
export const contestConfig = {
  candidateName: 'Ayden Amir',
  contestName: 'ConcoursBB',
  voteUrl: 'https://www.concoursbb.com/concours-vote/bb2ad8fe-85c-ayden-amir',
  endsAt: '2026-12-31T23:59:59-05:00',
  photoUrl:
    'https://static.wixstatic.com/media/563c3c_50e0a76d26d6468b939751e29862a074~mv2.jpeg/v1/fill/w_640,h_800,al_c,q_80/IMG_3577.jpeg',
} as const

export type ContestConfig = {
  candidateName: string
  contestName: string
  voteUrl: string
  endsAt: string
  photoUrl?: string
}
