import template from './print-assets/segnaposto.pdf';
import name from './print-assets/Nominativo.ttf';
import details from './print-assets/Indicazioni.ttf';
import labels from './print-assets/Etichette.ttf';
import { makePlacecards } from './placecards.js';

const button = document.querySelector('[data-placecards-download]');
const status = document.querySelector('[data-placecards-status]');

button?.addEventListener('click', async () => {
  button.disabled = true;
  status.textContent = 'Sto preparando il PDF…';
  let download;
  try {
    const response = await fetch('/organizzazione?export=segnaposto-dati', { cache: 'no-store' });
    if (!response.ok) throw new Error('Aggiorna la dashboard e riprova.');
    const { cards, review } = await response.json();
    if (!cards.length) throw new Error('Non risultano ospiti confermati.');
    const result = await makePlacecards(cards, { template, name, details, labels });
    if (result.overflows) {
      const ids = new Set(result.overflows);
      const names = cards.filter(card => ids.has(card.id)).map(card => card.name);
      throw new Error('Verifica i nomi o la lunghezza delle indicazioni per ' + names.join(', ') + '.');
    }
    download = URL.createObjectURL(new Blob([result.bytes], { type: 'application/pdf' }));
    const link = document.createElement('a');
    link.href = download;
    link.download = review ? 'Barbara40-Segnaposto-da-verificare.pdf' : 'Barbara40-Segnaposto-Tipografia.pdf';
    document.body.append(link);
    link.click();
    link.remove();
    status.textContent = 'PDF pronto. Se il download non parte, riprova da un computer.';
  } catch (error) {
    status.textContent = error.message || 'PDF momentaneamente non disponibile.';
  } finally {
    button.disabled = false;
    if (download) window.setTimeout(() => URL.revokeObjectURL(download), 60000);
  }
});
