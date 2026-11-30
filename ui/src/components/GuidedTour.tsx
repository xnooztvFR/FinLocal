import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Sparkles, X } from 'lucide-react';
import { useApp, type PageId } from '../store';

interface TourStep {
  id: string;
  page: PageId;
  selector: string | null;
  kicker: string;
  title: string;
  body: string;
  bullets: string[];
  tip: string;
  tryQuickAdd?: boolean;
}

const STEPS: TourStep[] = [
  {
    id: 'welcome',
    page: 'dashboard',
    selector: null,
    kicker: 'Visite guidée · 90 secondes',
    title: 'Bienvenue dans FinLocal — vos finances restent chez vous',
    body: 'Découvrez l’essentiel de FinLocal en 10 étapes rapides. Pas de compte, pas de cloud, pas d’abonnement : tout vit sur votre ordinateur.',
    bullets: [
      'Une seule base SQLite locale sur votre disque, sauvegardable en un clic.',
      'Aucune donnée financière ne quitte votre PC — tout fonctionne hors-ligne.',
      'Vous pouvez fermer ce guide à tout moment et le relancer dans Réglages.',
    ],
    tip: 'Astuce : Ctrl+Maj+L bascule instantanément entre le thème clair et le thème sombre.',
  },
  {
    id: 'rail',
    page: 'dashboard',
    selector: '[data-tour="rail-nav"]',
    kicker: 'Navigation',
    title: 'Tout votre budget et votre patrimoine en 7 vues claires',
    body: 'Le rail à gauche reste toujours à portée de clic — ou de clavier grâce aux raccourcis Alt+1 à Alt+8.',
    bullets: [
      'Synthèse (Alt+1), Année (Alt+2), Opérations (Alt+3), Comptes & Patrimoine (Alt+4).',
      'Objectifs (Alt+5), Règles & Radar (Alt+6), Analyse (Alt+7), Réglages & Coffre-fort (Alt+8).',
      'Appuyez sur Ctrl+H (ou l’icône œil) à tout moment pour flouter tous les montants en mode Discrétion.',
    ],
    tip: 'Tapez > dans Ctrl+K pour ouvrir la palette de commandes universelle.',
  },
  {
    id: 'quick-add',
    page: 'dashboard',
    selector: '[data-tour="quick-add"]',
    kicker: 'Saisie éclair',
    title: 'Ajoutez une dépense en écrivant comme vous parlez',
    body: 'Appuyez sur Ctrl+K n’importe où dans l’app (ou cliquez sur « + ») pour noter une dépense en français naturel.',
    bullets: [
      'Exemples reconnus hors-ligne : « courses 42,50 hier », « resto 28 samedi », « +2400 salaire ».',
      'Le montant, la date et la catégorie sont devinés automatiquement.',
      'L’impact sur votre enveloppe mensuelle s’affiche en direct avant de valider.',
    ],
    tip: 'Appuyez sur Maj+Entrée dans l’ajout rapide pour enchaîner plusieurs dépenses à la suite.',
    tryQuickAdd: true,
  },
  {
    id: 'dash-hero',
    page: 'dashboard',
    selector: '[data-tour="dash-hero"]',
    kicker: 'Synthèse du mois',
    title: 'D’un coup d’œil : ce qu’il vous reste et votre rythme',
    body: 'Le bloc principal résume votre solde du mois, l’écart avec le mois précédent et l’évolution jour par jour.',
    bullets: [
      'La courbe pleine trace le cumul du mois ; la courbe pointillée montre votre rythme habituel sur 3 mois.',
      'Survolez un jour pour voir le détail des dépenses de cette journée.',
      'À droite, « À faire » remonte les points d’attention (plafonds, relevé à importer…).',
    ],
    tip: 'Utilisez Page préc. et Page suiv. pour passer d’un mois à l’autre sans quitter le clavier.',
  },
  {
    id: 'dash-envelopes',
    page: 'dashboard',
    selector: '[data-tour="dash-envelopes"]',
    kicker: 'Maîtrise du budget',
    title: 'Vos enveloppes se vident au fil du mois',
    body: 'Donnez un plafond à vos dépenses courantes (courses, sorties, achats…) pour garder le cap sans effort.',
    bullets: [
      'Le petit repère vertical sur la barre indique où vous devriez en être aujourd’hui.',
      'Les pastilles Large / OK / Serré / Dépassé vous préviennent avant la fin du mois.',
      'Cliquez sur une enveloppe pour afficher directement ses opérations.',
    ],
    tip: 'Commencez simplement par 3 ou 4 plafonds clés plutôt que sur toutes vos catégories.',
  },
  {
    id: 'year',
    page: 'year',
    selector: '[data-tour="year-board"]',
    kicker: 'Vue Année',
    title: 'Votre tableau Excel, sans jamais compter deux fois',
    body: 'Basculez entre la vue « Par catégorie » (tendances et comparaison N−1) et la « Grille de 12 mois » façon tableur.',
    bullets: [
      'Cliquez une cellule pour saisir un montant ou un calcul (ex. 30+12,5 ou 3*19,90).',
      'Modifier un total n’écrase jamais vos opérations datées : seule la part « montant libre » s’ajuste.',
      'Importez votre Budget.xlsx existant ou ré-exportez l’année complète avec ses formules Excel.',
    ],
    tip: 'Dans la grille 12 mois, Tab passe au mois suivant et Entrée à la ligne suivante.',
  },
  {
    id: 'operations',
    page: 'operations',
    selector: '[data-tour="ops-import"]',
    kicker: 'Opérations & CSV',
    title: 'Importez votre relevé bancaire en 3 étapes',
    body: 'Retrouvez ici chaque opération datée, avec recherche instantanée, filtres et panneau d’édition sur place.',
    bullets: [
      'Cliquez « Importer un relevé » : FinLocal lit les CSV bancaires et ignore les opérations déjà importées.',
      'Attribuer une catégorie à un marchand l’applique automatiquement aux libellés proches du relevé.',
      'Dans le détail d’une opération, « Répéter chaque mois » la convertit en récurrence en un clic.',
    ],
    tip: 'Raccourcis sur cette page : / pour chercher, ↑ ↓ pour parcourir, Ctrl+S pour enregistrer, Suppr pour effacer.',
  },
  {
    id: 'goals',
    page: 'goals',
    selector: '[data-tour="goals-recurring"]',
    kicker: 'Projets & Automatismes',
    title: 'Objectifs d’épargne et récurrences automatiques',
    body: 'Suivez vos projets d’un côté, et automatisez vos revenus et prélèvements fixes de l’autre.',
    bullets: [
      'Ajoutez une date cible à un objectif : FinLocal calcule la somme à mettre de côté chaque mois.',
      'Déclarez salaire, loyer et abonnements une seule fois : ils s’ajoutent seuls à la bonne date, sans doublon.',
      'Un simple interrupteur met une récurrence en pause sans perdre son historique.',
    ],
    tip: 'Les récurrences des 7 prochains jours apparaissent automatiquement sur votre Synthèse.',
  },
  {
    id: 'rules',
    page: 'rules',
    selector: '[data-tour="rules-section"]',
    kicker: 'Règles & Échéances',
    title: 'Virements calculés et paiements en plusieurs fois',
    body: 'Automatisez le partage d’un compte commun et les achats étalés sur 3, 4 ou 10 mois.',
    bullets: [
      'Virements calculés : créez des formules visuelles (ex. 50 % de Loyer + Électricité + Internet) recalculées chaque mois.',
      'Paiements en N fois : visualisez votre charge sur 12 mois — chaque achat s’arrête tout seul à la dernière échéance.',
      'Définissez également tous vos plafonds d’enveloppes en bas de cette page.',
    ],
    tip: 'Vos virements calculés s’affichent aussi dans la page Année et dans vos exports Excel.',
  },
  {
    id: 'analysis',
    page: 'analysis',
    selector: '[data-tour="analysis-board"]',
    kicker: 'Bilan & Sécurité',
    title: 'Bilan local, IA facultative et sauvegardes',
    body: 'Votre bilan mensuel est calculé 100 % sur votre ordinateur. Et vos données restent sauvegardables en un clic.',
    bullets: [
      'Taux d’épargne, plafonds dépassés, plus forte hausse, poids des charges fixes et projection de fin d’année : tout marche sans IA.',
      'Si vous installez Ollama (facultatif), vous pouvez discuter de votre budget avec une IA strictement locale.',
      'Dans Réglages › Données et sauvegardes, exportez une copie complète (.db) quand vous le souhaitez.',
    ],
    tip: 'Vous êtes prêt ! Vous pourrez relancer ce tutoriel à tout moment depuis Réglages › Général.',
  },
];

interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export function GuidedTour({ onClose }: { onClose: () => void }) {
  const { navigate, saveSettings, openQuickAdd, toast } = useApp();
  const [idx, setIdx] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const [popPos, setPopPos] = useState<{ top: number; left: number; centered: boolean }>({ top: 0, left: 0, centered: true });
  const popRef = useRef<HTMLDivElement>(null);
  const step = STEPS[idx];
  const isLast = idx === STEPS.length - 1;

  const finish = useCallback(
    async (completed: boolean) => {
      await saveSettings({ tourCompleted: true });
      onClose();
      if (completed) {
        navigate('dashboard');
        toast('Visite terminée ! Appuyez sur Ctrl+K pour votre première opération.');
      }
    },
    [saveSettings, onClose, navigate, toast]
  );

  // Naviguer automatiquement vers la bonne page à chaque étape
  useEffect(() => {
    navigate(step.page);
  }, [step.page, navigate]);

  // Mesurer la cible [data-tour="..."] (avec attente pour le lazy-loading de page)
  useEffect(() => {
    if (!step.selector) {
      setRect(null);
      return;
    }

    let cancelled = false;
    let ro: ResizeObserver | null = null;
    let attempts = 0;

    const measure = (el: HTMLElement) => {
      if (cancelled) return;
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) {
        setRect(null);
        return;
      }
      const pad = 8;
      setRect({
        top: Math.max(6, r.top - pad),
        left: Math.max(6, r.left - pad),
        width: Math.min(window.innerWidth - 12, r.width + pad * 2),
        height: Math.min(window.innerHeight - 12, r.height + pad * 2),
      });
    };

    const locate = () => {
      if (cancelled) return;
      const el = document.querySelector<HTMLElement>(step.selector!);
      if (!el) {
        if (attempts++ < 25) window.setTimeout(locate, 40);
        else setRect(null);
        return;
      }
      el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
      window.setTimeout(() => {
        if (cancelled) return;
        measure(el);
        ro = new ResizeObserver(() => measure(el));
        ro.observe(el);
      }, 180);
    };

    locate();
    const onResize = () => {
      const el = step.selector ? document.querySelector<HTMLElement>(step.selector) : null;
      if (el) measure(el);
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onResize, true);

    return () => {
      cancelled = true;
      ro?.disconnect();
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onResize, true);
    };
  }, [step.selector, idx]);

  // Positionner le popover sans jamais déborder de la fenêtre
  useLayoutEffect(() => {
    const pop = popRef.current;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pw = pop?.offsetWidth || 430;
    const ph = pop?.offsetHeight || 340;
    const margin = 18;

    if (!rect) {
      setPopPos({ top: Math.max(margin, (vh - ph) / 2), left: Math.max(margin, (vw - pw) / 2), centered: true });
      return;
    }

    const gap = 16;
    const candidates = [
      // À droite de la cible (idéal pour le Rail)
      { left: rect.left + rect.width + gap, top: rect.top + rect.height / 2 - ph / 2, ok: rect.left + rect.width + gap + pw + margin <= vw },
      // En dessous de la cible
      { left: rect.left + rect.width / 2 - pw / 2, top: rect.top + rect.height + gap, ok: rect.top + rect.height + gap + ph + margin <= vh },
      // Au-dessus de la cible
      { left: rect.left + rect.width / 2 - pw / 2, top: rect.top - ph - gap, ok: rect.top - ph - gap >= margin },
      // À gauche de la cible
      { left: rect.left - pw - gap, top: rect.top + rect.height / 2 - ph / 2, ok: rect.left - pw - gap >= margin },
    ];

    const chosen = candidates.find((c) => c.ok) ?? { left: (vw - pw) / 2, top: vh - ph - margin };
    setPopPos({
      left: Math.max(margin, Math.min(vw - pw - margin, chosen.left)),
      top: Math.max(margin, Math.min(vh - ph - margin, chosen.top)),
      centered: false,
    });
  }, [rect, idx]);

  // Raccourcis clavier (←, →, Échap)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        finish(false);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (isLast) finish(true);
        else setIdx((i) => Math.min(STEPS.length - 1, i + 1));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setIdx((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [isLast, finish]);

  const pct = Math.round(((idx + 1) / STEPS.length) * 100);

  return (
    <div className="tour-layer" role="dialog" aria-modal="true" aria-label={`Visite guidée : ${step.title}`}>
      {/* Masque sombre avec découpe Spotlight arrondie */}
      <svg className="tour-mask" aria-hidden="true">
        <defs>
          <mask id="finlocal-tour-mask">
            <rect width="100%" height="100%" fill="white" />
            {rect && <rect x={rect.left} y={rect.top} width={rect.width} height={rect.height} rx={16} ry={16} fill="black" />}
          </mask>
        </defs>
        <rect width="100%" height="100%" fill="rgba(10, 10, 20, 0.56)" mask="url(#finlocal-tour-mask)" />
      </svg>

      {rect && (
        <div
          className="tour-ring"
          aria-hidden="true"
          style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height }}
        />
      )}

      <div
        ref={popRef}
        className={`tour-card ${popPos.centered ? 'centered' : ''}`}
        style={{ top: popPos.top, left: popPos.left }}
      >
        <div className="row" style={{ gap: 10 }}>
          <span className="pill pill-accent num" style={{ fontSize: 12 }}>
            <Sparkles size={12} /> {idx + 1} / {STEPS.length}
          </span>
          <span className="faint" style={{ fontSize: 12.5, fontWeight: 600 }}>{step.kicker}</span>
          <span className="grow" />
          <button className="icon-btn" style={{ width: 32, height: 32 }} onClick={() => finish(false)} aria-label="Fermer le tutoriel" title="Passer le guide (Échap)">
            <X size={16} />
          </button>
        </div>

        <div className="tour-bar" aria-hidden="true">
          <span style={{ width: `${pct}%` }} />
        </div>

        <h2 className="tour-title">{step.title}</h2>
        <p className="muted" style={{ fontSize: 14, lineHeight: 1.5 }}>{step.body}</p>

        <ul className="tour-list">
          {step.bullets.map((b, i) => (
            <li key={i}>{b}</li>
          ))}
        </ul>

        <div className="tour-tip">{step.tip}</div>

        {step.tryQuickAdd && (
          <button
            className="btn btn-soft btn-sm"
            style={{ alignSelf: 'flex-start' }}
            onClick={() => {
              finish(false);
              openQuickAdd({ text: 'courses 42,50 hier' });
            }}
          >
            <Sparkles size={14} /> Essayer l’ajout rapide maintenant
          </button>
        )}

        <div className="row" style={{ marginTop: 4, gap: 8 }}>
          <button className="btn btn-ghost btn-sm" onClick={() => finish(false)}>
            Passer
          </button>
          <span className="grow" />
          {idx > 0 && (
            <button className="btn btn-sm" onClick={() => setIdx((i) => Math.max(0, i - 1))}>
              <ArrowLeft size={14} /> Précédent
            </button>
          )}
          <button
            className="btn btn-primary btn-sm"
            autoFocus
            onClick={() => (isLast ? finish(true) : setIdx((i) => Math.min(STEPS.length - 1, i + 1)))}
          >
            {isLast ? (
              <>
                <Check size={14} /> Terminer
              </>
            ) : (
              <>
                Suivant <ArrowRight size={14} />
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
