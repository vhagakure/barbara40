import template from './print-assets/segnaposto.pdf';
import name from './print-assets/Nominativo.ttf';
import details from './print-assets/Indicazioni.ttf';
import labels from './print-assets/Etichette.ttf';
import sphere from './print-assets/sfera-dorata.png';
import { makePlacecards } from './placecards.js';
import { makeTableau } from './tableau-pdf.js';

async function readData(path) {
  const response = await fetch(path, { cache: 'no-store' });
  if (!response.ok) throw new Error('Aggiorna la dashboard e riprova.');
  return response.json();
}

function attachDownload(button, status, prepare) {
  button?.addEventListener('click', async () => {
    button.disabled = true;
    status.textContent = 'Sto preparando il PDF…';
    let download;
    try {
      const { bytes, filename } = await prepare();
      download = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      const link = document.createElement('a');
      link.href = download;
      link.download = filename;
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
}

attachDownload(document.querySelector('[data-placecards-download]'), document.querySelector('[data-placecards-status]'), async () => {
  const { cards, review } = await readData('/organizzazione?export=segnaposto-dati');
  if (!cards.length) throw new Error('Non risultano ospiti confermati.');
  const result = await makePlacecards(cards, { template, name, details, labels });
  if (result.overflows) {
    const ids = new Set(result.overflows);
    const names = cards.filter(card => ids.has(card.id)).map(card => card.name);
    throw new Error('Verifica i nomi o la lunghezza delle indicazioni per ' + names.join(', ') + '.');
  }
  return {
    bytes: result.bytes,
    filename: review ? 'Barbara40-Segnaposto-da-verificare.pdf' : 'Barbara40-Segnaposto-Tipografia.pdf'
  };
});

const tableauDecoration = document.querySelector('[data-tableau-sphere]');
if (tableauDecoration) {
  const imageUrl = URL.createObjectURL(new Blob([sphere], { type: 'image/png' }));
  tableauDecoration.addEventListener('load', () => {
    tableauDecoration.hidden = false;
    URL.revokeObjectURL(imageUrl);
  }, { once: true });
  tableauDecoration.src = imageUrl;
}

attachDownload(document.querySelector('[data-tableau-download]'), document.querySelector('[data-tableau-status]'), async () => {
  const roster = await readData('/organizzazione/tavoli/tableau-dati');
  const { bytes } = await makeTableau(roster, { sphere, name, details, labels });
  return {
    bytes,
    filename: roster.unassigned.length ? 'Barbara40-Tableau-A3-da-verificare.pdf' : 'Barbara40-Tableau-A3-Tipografia.pdf'
  };
});
