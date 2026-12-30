const COPY = {
  title: { en: 'Wall of Fame', es: 'Muro de la Fama' },
  member: { en: 'member', es: 'miembro' },
  members: { en: 'members', es: 'miembros' },
  results: { en: 'found', es: 'encontrados' },
  newest: { en: 'Newest', es: 'Recientes' },
  oldest: { en: 'Oldest', es: 'Antiguos' },
  sort: { en: 'Sort members', es: 'Ordenar miembros' },
  search: { en: 'Search the wall', es: 'Buscar en el muro' },
  clear: { en: 'Clear search', es: 'Borrar búsqueda' },
  findMe: { en: 'Find me', es: 'Mi lugar' },
  findNotYet: { en: 'Your jersey goes up when your Bank reaches $1B.', es: 'Tu camiseta sube cuando tu Banco llegue a $1B.' },
  findGuest: { en: 'Create an account to earn your place on the wall.', es: 'Crea una cuenta para ganar tu lugar en el muro.' },
  progress: { en: '{bank} of $1B Bank Money', es: '{bank} de $1B de Banco' },
  makeYours: { en: 'Make your jersey', es: 'Crea tu camiseta' },
  createAccount: { en: 'Create account', es: 'Crear cuenta' },
  none: { en: 'No jersey matches “{q}”.', es: 'Ninguna camiseta coincide con “{q}”.' },
  first: { en: 'The first jersey is still up for grabs.', es: 'La primera camiseta sigue libre.' },
  error: { en: 'The wall didn’t load.', es: 'El muro no cargó.' },
  retry: { en: 'Try again', es: 'Reintentar' },
  close: { en: 'Close', es: 'Cerrar' },
  inducted: { en: 'Inducted {date}', es: 'Ingresó el {date}' },
  games: { en: 'Games', es: 'Partidas' },
  wins: { en: '$1B wins', es: 'Victorias $1B' },
  rate: { en: 'Win rate', es: '% victorias' },
  best: { en: 'Best run', es: 'Mejor partida' },
  edit: { en: 'Edit jersey', es: 'Editar camiseta' },
  makeTitle: { en: 'Make your jersey', es: 'Crea tu camiseta' },
  name: { en: 'Name', es: 'Nombre' },
  number: { en: 'Number', es: 'Número' },
  lower: { en: 'Lower number', es: 'Número menor' },
  higher: { en: 'Higher number', es: 'Número mayor' },
  team: { en: 'Team', es: 'Equipo' },
  join: { en: 'Join Wall of Fame', es: 'Unirme al Muro de la Fama' },
  save: { en: 'Save jersey', es: 'Guardar camiseta' },
  saving: { en: 'Saving', es: 'Guardando' },
  blocked: { en: 'That name isn’t allowed. Try another.', es: 'Ese nombre no está permitido. Prueba otro.' },
  badName: { en: 'Add a name with letters or numbers.', es: 'Agrega un nombre con letras o números.' },
  badNumber: { en: 'Pick a number from 00 to 99.', es: 'Elige un número del 00 al 99.' },
  account: { en: 'Sign in again to save your jersey.', es: 'Inicia sesión de nuevo para guardar.' },
  offline: { en: 'Your jersey didn’t save. Check your connection and try again.', es: 'No se guardó. Revisa tu conexión e intenta de nuevo.' },
} as const;

export type WallCopy = keyof typeof COPY;

export function wallText(locale: string, key: WallCopy, vars: Record<string, string> = {}): string {
  const text: string = COPY[key][locale === 'es' ? 'es' : 'en'];
  return Object.entries(vars).reduce((out, [k, v]) => out.replace(`{${k}}`, () => v), text);
}

export function wallDate(iso: string, locale: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(locale === 'es' ? 'es-US' : 'en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}
