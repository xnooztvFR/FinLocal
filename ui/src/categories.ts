import type { CategoryRecord, CategorySection } from './types';

/** Correspondances mot-clé → emoji, du plus spécifique au plus général. */
const RULES: [RegExp, string][] = [
  [/loyer|logement|immobili|habitation(?!.*assur)/i, '🏠'],
  [/assur.*hab|habitation/i, '🛡️'],
  [/[ée]lectri|gaz|[ée]nergie|edf|engie/i, '💡'],
  [/\beau\b|veolia/i, '🚰'],
  [/internet|box|fibre|wifi/i, '🌐'],
  [/mobile|forfait|t[ée]l[ée]phone|portable/i, '📱'],
  [/mutuelle|sant[ée]|pharma|m[ée]decin|cpam|ameli|\bij\b|dentist|opticien/i, '🏥'],
  [/assur/i, '🛡️'],
  [/carburant|essence|gasoil|diesel|station/i, '⛽'],
  [/voiture|auto|parking|p[ée]age|garage/i, '🚗'],
  [/transport|train|bus|m[ée]tro|navigo|tram|sncf/i, '🚆'],
  [/course|aliment|supermarch|march[ée]|boulang|[ée]picerie/i, '🛒'],
  [/restau|resto|sortie|bar\b|bars\b|fast/i, '🍽️'],
  [/caf[ée]|starbucks/i, '☕'],
  [/v[êe]tement|habit|mode|chaussure/i, '👕'],
  [/vacance|voyage|h[ôo]tel|avion|airbnb/i, '✈️'],
  [/xbox|playstation|jeu|gaming|console|steam|high.?tech|tech/i, '🎮'],
  [/abonnement|streaming|netflix|spotify|disney|canal|deezer|num[ée]rique/i, '📺'],
  [/loisir|cin[ée]ma|concert|sport|salle/i, '🎬'],
  [/animal|animaux|chat|chien|v[ée]t[ée]rinaire/i, '🐾'],
  [/cadeau|anniversaire|f[êe]te/i, '🎁'],
  [/enfant|[ée]cole|cr[èe]che|scolaire/i, '🎒'],
  [/tabac|cigarette|clope|vape/i, '🚬'],
  [/imp[ôo]t|taxe|amende/i, '🧾'],
  [/cr[ée]dit|pr[êe]t|emprunt|en \d+ fois|plusieurs fois|[ée]ch[ée]ance/i, '💳'],
  [/[ée]pargne|livret|placement/i, '🐷'],
  [/salaire|paie|retraite|revenus? principa/i, '💼'],
  [/allocation|aide|caf\b|prestation/i, '🤝'],
  [/prime|bonus|extra/i, '🎉'],
  [/remboursement/i, '↩️'],
  [/don|association|charit/i, '💝'],
  [/maison|bricolage|meuble|d[ée]co/i, '🛋️'],
  [/beaut[ée]|coiffeur|cosm[ée]t/i, '💇'],
  [/livre|presse|journal/i, '📚'],
];

const FALLBACK: Record<CategorySection, string> = { income: '💰', fixed: '📌', variable: '🛍️' };

export function guessIcon(name: string, section: CategorySection): string {
  for (const [re, emoji] of RULES) if (re.test(name)) return emoji;
  return FALLBACK[section];
}

export function catIcon(cat: Pick<CategoryRecord, 'icon' | 'name' | 'section'> | undefined | null): string {
  if (!cat) return '❔';
  return cat.icon?.trim() || guessIcon(cat.name, cat.section);
}

/** Fond de tuile teinté par la section (couleur à ~16 % d’opacité). */
export function sectionWash(section: CategorySection | undefined): string {
  if (section === 'income') return 'color-mix(in srgb, var(--sec-income) 16%, transparent)';
  if (section === 'fixed') return 'color-mix(in srgb, var(--sec-fixed) 16%, transparent)';
  return 'color-mix(in srgb, var(--sec-variable) 16%, transparent)';
}

/** Emojis proposés dans le sélecteur d’icône. */
export const EMOJI_CHOICES = [
  '🛒', '🍽️', '⛽', '🏠', '💡', '🌐', '📱', '🏥', '🛡️', '🚗',
  '🚆', '☕', '👕', '✈️', '🎮', '📺', '🎬', '🐾', '🎁', '🎒',
  '🧾', '💳', '🐷', '💼', '🤝', '🎉', '💝', '🛋️', '💇', '📚',
  '🏖️', '🛟', '💻', '🚲', '🏋️', '🍷', '🥖', '🧸', '🌱', '📦',
];

/** Couleurs proposées pour catégories et objectifs (jamais d’orange). */
export const COLOR_CHOICES = ['#4F46E5', '#7C3AED', '#C026D3', '#DB2777', '#E11D48', '#0284C7', '#0D9488', '#059669', '#475569'];

const SECTION_ORDER: CategorySection[] = ['variable', 'fixed', 'income'];
const SECTION_NAMES: Record<CategorySection, string> = { income: 'Revenus', fixed: 'Charges fixes', variable: 'Dépenses courantes' };

/** Options de menu déroulant pour choisir une catégorie, groupées par section. */
export function categoryOptions(
  cats: CategoryRecord[],
  opts: { sections?: CategorySection[]; includeArchived?: boolean } = {}
): { value: number; label: string; icon: string; group: string }[] {
  const sections = opts.sections ?? SECTION_ORDER;
  return SECTION_ORDER.filter((s) => sections.includes(s)).flatMap((s) =>
    cats
      .filter((c) => c.section === s && (opts.includeArchived || !c.isArchived))
      .map((c) => ({ value: c.id, label: c.name, icon: catIcon(c), group: SECTION_NAMES[s] }))
  );
}
