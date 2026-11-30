import { Sparkles } from 'lucide-react';
import { MiniMarkdown, Modal } from './ui';

export const CURRENT_RELEASE_NOTES = `### Nouveautés de FinLocal 1.0

- **Multi-comptes & Patrimoine net** : ajoutez vos comptes (courant, commun, Livret A, PEA, espèces, crédits), faites des virements internes neutres dans le budget et suivez l’évolution de votre patrimoine net.
- **Coffre-fort chiffré SQLCipher (AES-256)** : chiffrez votre base locale avec code PIN / mot de passe, **Windows Hello** et verrouillage automatique après inactivité (Réglages › Sécurité).
- **Prévision de trésorerie 30 / 90 jours** : anticipez votre solde jour par jour sur la Synthèse avec alerte sous seuil.
- **Radar d’abonnements & Smart Rules** : détection automatique de vos abonnements et des hausses de prix, plus apprentissage automatique de vos catégories lors des imports.
- **Opérations ventilées (Split), Remboursements liés, #tags & Pièces jointes** : découpez une opération, liez un remboursement pour le coût net réel, suivez vos projets par #tag et joignez vos tickets/factures (avec OCR Ollama Vision).
- **Import bancaire universel (CSV, OFX, QFX, QIF)** : glisser-déposer direct dans l’app et mapping de colonnes CSV manuel.
- **Visualisations avancées & Export PDF** : diagramme **Sankey**, heatmap calendrier annuelle, comparateur multi-années et export PDF natif.
- **Assistant IA local Ollama v2** : streaming temps réel et consultation directe de vos opérations, comptes et abonnements.
- **Confort au quotidien** : mode Discrétion (**Ctrl+H**), palette de commandes (**Ctrl+K** avec \`>\`), sélection multiple par lot, enveloppes reportables (**Rollover**), Drag & Drop + Réel vs Budget + Copier/Coller dans l’Année, et synthèse modulable.`;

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
