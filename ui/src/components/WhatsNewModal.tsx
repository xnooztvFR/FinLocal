import { Sparkles } from 'lucide-react';
import { MiniMarkdown, Modal } from './ui';

export const CURRENT_RELEASE_NOTES = `### FinLocal 1.3 — Nouveau design « Verre »

- **Une interface en verre** : un fond d’ambiance aux halos indigo, ciel, émeraude et violet dérive lentement derrière l’application ; le rail et les cartes deviennent des vitres dépolies, en clair comme en sombre.
- **Des contrôles vivants** : le bouton **+** est un bouton de verre, et les sélecteurs (période, fréquence, thème, vues) déplacent leur sélection comme une lentille de verre — on peut même la faire glisser.
- **Notifications repensées** : elles arrivent en douceur, s’empilent et s’ouvrent en liste d’un clic ; balayez-les pour les fermer ou atteignez-les au clavier avec \`F6\`. Le bouton **Annuler** est toujours là.
- **Rien ne change sous le capot** : vos données, vos règles et vos réglages restent exactement les mêmes.`;

export function WhatsNewModal({ version, onClose }: { version: string; onClose: () => void }) {
  return (
    <Modal
      title={`Quoi de neuf dans FinLocal ${version}`}
      wide
      onClose={onClose}
      headExtra={<span className="pill pill-accent"><Sparkles size={12} /> Nouveau design</span>}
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
