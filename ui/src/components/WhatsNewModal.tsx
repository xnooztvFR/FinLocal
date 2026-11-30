import { Sparkles } from 'lucide-react';
import { MiniMarkdown, Modal } from './ui';

export const CURRENT_RELEASE_NOTES = `### Nouveautés de FinLocal 1.1 — Refonte Ergonomie & UX

- **Rail affiné & densité équilibrée** : barre latérale compacte avec outils rapides regroupés en bas (\`Discret\`, \`Thème\`, \`Verrou\`, \`Réglages\`), titres et cartes resserrés façon app desktop moderne pour voir plus de données sans scroller.
- **Bouton « Aujourd’hui »** : revenez instantanément au mois courant depuis l’en-tête de mois.
- **Saisie rapide \`Ctrl+K\` repensée** : onglets **Opération · Virement interne · Commandes**, puces \`Aujourd’hui / Hier\`, accès en 1 clic à vos **catégories fréquentes** et mémorisation du dernier compte utilisé.
- **Opérations plus fluides** : bouton **+ Ajouter**, vue **Ce mois / Toute l’année**, filtre par **Compte**, tri (date, montant, libellé), cases à cocher discrètes au survol, et panneau détail à **3 onglets** (\`Général · Split · Reçus\`) avec pied de page fixe et protection contre la perte de modifications.
- **Règles & Analyse en onglets** : fini le défilement vertical infini — chaque outil dispose de son propre onglet avec compteurs et alertes en direct.
- **Grille Année façon tableur** : colonnes *Catégorie* et *Total* figées, navigation au clavier par flèches (\`← ↑ ↓ →\`).
- **Glisser-déposer global** : glissez un fichier \`CSV / OFX / QFX / QIF\` n’importe où dans la fenêtre pour l’importer directement.`;

export function WhatsNewModal({ version, onClose }: { version: string; onClose: () => void }) {
  return (
    <Modal
      title={`Quoi de neuf dans FinLocal ${version}`}
      wide
      onClose={onClose}
      headExtra={<span className="pill pill-accent"><Sparkles size={12} /> Nouveautés</span>}
      footer={
        <>
          <div className="grow" />
          <button className="btn btn-primary" onClick={onClose} autoFocus>
            C’est noté, découvrir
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
