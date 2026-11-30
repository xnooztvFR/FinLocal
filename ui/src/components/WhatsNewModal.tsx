import { Sparkles } from 'lucide-react';
import { MiniMarkdown, Modal } from './ui';

export const CURRENT_RELEASE_NOTES = `### FinLocal 1.2 — Qualité, Sécurité & Stabilité

- **Sécurité du Coffre-fort renforcée** : nettoyage immédiat de tout fichier temporaire après chiffrement AES-256, vérification réelle de l’identité Windows pour Windows Hello, et purge complète de la mémoire au verrouillage.
- **Excel 100 % sûr** : importer un classeur Excel depuis les Paramètres préserve désormais vos autres années, comptes, objectifs, récurrences et pièces jointes ; l’export inclut les catégories *Variables* dans les formules de virements calculés.
- **Intégrité comptable** : les règles de virement en pause restent visibles pour être réactivées, les remboursements liés ne disparaissent plus à la suppression d’une dépense, et les virements internes ne faussent plus le graphique journalier ni les totaux d’Opérations.
- **Import bancaire plus fiable** : glisser-déposer sans accents cassés (UTF-8 / Windows-1252), détection intelligente de l’en-tête CSV, et corrections OFX/QIF.
- **Polish UI/UX** : réparation des barres/couleurs manquantes, alignement des cartes statistiques d’Opérations, touche \`Échap\` qui ferme uniquement la liste déroulante ouverte, conversation **Assistant IA** conservée en changeant d’onglet, et anti double-clic sur les modales.`;

export function WhatsNewModal({ version, onClose }: { version: string; onClose: () => void }) {
  return (
    <Modal
      title={`Quoi de neuf dans FinLocal ${version}`}
      wide
      onClose={onClose}
      headExtra={<span className="pill pill-accent"><Sparkles size={12} /> Correctifs</span>}
      footer={
        <>
          <div className="grow" />
          <button className="btn btn-primary" onClick={onClose} autoFocus>
            C’est noté
          </button>
        </>
      }
    >
      <div className="well" style={{ maxHeight: '58vh', overflow: 'auto', fontSize: 14, lineHeight: 1.6 }}>
        <MiniMarkdown text={CURRENT_RELEASE_NOTES} />
      </div>
    </Modal>
  );
}
