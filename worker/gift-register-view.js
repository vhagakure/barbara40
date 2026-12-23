const base = '/organizzazione/regali';
const currency = new Intl.NumberFormat('it-IT');
const dateFormatter = new Intl.DateTimeFormat('it-IT', { dateStyle: 'medium', timeZone: 'Europe/Rome' });
const nameOrder = new Intl.Collator('it-IT', { sensitivity: 'base' });
const submissionPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function escapeHtml(value) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value ?? '').replace(/[&<>"']/g, character => entities[character]);
}

function money(cents, editable = false) {
  const amount = BigInt(cents);
  const euros = amount / 100n;
  const decimals = String(amount % 100n).padStart(2, '0');
  return editable ? `${euros},${decimals}` : `${currency.format(euros)},${decimals} €`;
}

function giftDate(value) {
  if (!value) return '';
  const date = new Date(value.includes(' ') ? value.replace(' ', 'T') + 'Z' : value);
  return Number.isNaN(date.getTime()) ? '' : `<time datetime="${date.toISOString()}">${dateFormatter.format(date)}</time>`;
}

function companionLabel(guest) {
  return guest.companionNames || (typeof guest.companions === 'string' ? guest.companions : '');
}

function searchable(guest) {
  return [guest.name, companionLabel(guest)].filter(Boolean).join(' ');
}

function filterTools(placeholder, options = '') {
  return `<div class="org-tools" data-gift-controls hidden>
    <label>Cerca<input type="search" data-gift-query placeholder="${placeholder}"></label>
    ${options}
  </div>`;
}

function giftForm(guests, { editing, values, message, saved }) {
  const existingGuests = new Set((editing?.guestIds ?? []).map(String));
  const selection = new Set(values ? values.getAll('guest').map(String) : existingGuests);
  const selectable = guests.filter(guest => guest.confirmed !== false || existingGuests.has(String(guest.id)));
  const initialKind = values?.get('kind') ?? editing?.kind;
  const material = initialKind === 'material';
  const amount = values?.get('amount') ?? (editing?.amountCents == null ? '' : money(editing.amountCents, true));
  const description = values?.get('description') ?? editing?.description ?? '';
  const action = editing ? `${base}/${encodeURIComponent(editing.id)}` : base;
  const priorSubmission = values?.get('submission');
  const versionField = editing
    ? `<input type="hidden" name="revision" value="${escapeHtml(editing.revision)}">`
    : `<input type="hidden" name="submission" value="${typeof priorSubmission === 'string' && submissionPattern.test(priorSubmission) ? escapeHtml(priorSubmission) : crypto.randomUUID()}">`;
  const choices = selectable.map(guest => `<label class="choice gift-guest-option" data-gift-item data-gift-search="${escapeHtml(searchable(guest))}">
    <input type="checkbox" name="guest" value="${escapeHtml(guest.id)}" data-guest-name="${escapeHtml(guest.name)}"${selection.has(String(guest.id)) ? ' checked' : ''}>
    <span><strong>${escapeHtml(guest.name)}</strong>${guest.confirmed === false ? '<small>Presenza non confermata</small>' :
      (companionLabel(guest) ? `<small>Con ${escapeHtml(companionLabel(guest))}</small>` : '')}</span>
  </label>`).join('');
  return `<section id="registra" class="org-panel org-edit">
    <header class="org-panel-header"><div><h2>${editing ? 'Modifica regalo' : 'Registra un regalo'}</h2></div></header>
    ${saved ? '<p class="org-saved" role="status">Regalo salvato.</p>' : ''}
    ${message ? `<p class="org-edit-message" role="alert">${escapeHtml(message)}</p>` : ''}
    ${selectable.length ? `<form class="paper-form" method="post" action="${action}" data-gift-form>
    ${versionField}
    <fieldset data-gift-filter>
      <legend>Ospiti associati</legend>
      <p class="input-note gift-help">Cerca uno o più nomi e seleziona chi ha fatto il regalo.</p>
      ${filterTools('Nome o cognome')}
      <div class="gift-selection" data-gift-selection hidden>
        <p data-gift-selection-status aria-live="polite"></p>
        <ul class="gift-selection-names" aria-label="Ospiti selezionati" data-gift-selection-names></ul>
      </div>
      <div class="gift-guest-options" data-gift-guest-options>${choices}</div>
      <p class="org-empty" data-gift-no-results hidden>Nessun ospite corrisponde alla ricerca.</p>
    </fieldset>
    <div class="org-edit-grid gift-details">
      <label>Tipo di regalo<select name="kind" data-gift-kind>
        <option value="monetary"${material ? '' : ' selected'}>In denaro</option>
        <option value="material"${material ? ' selected' : ''}>Materiale</option>
      </select></label>
      <div>
        <label data-gift-field="monetary">Importo in euro<input type="text" inputmode="decimal" name="amount" value="${escapeHtml(amount)}" placeholder="0,00"></label>
        <label data-gift-field="material">Descrizione<textarea name="description" rows="3" maxlength="500">${escapeHtml(description)}</textarea></label>
      </div>
    </div>
    <div class="org-edit-actions">
      <button class="action" type="submit">${editing ? 'Salva modifiche' : 'Salva regalo'}</button>
      ${editing ? `<a class="text-link" href="${base}">Annulla</a>` : ''}
    </div>
  </form>` : '<p class="org-empty">Aggiungi almeno un ospite confermato per registrare un regalo.</p>'}
  </section>`;
}

const styles = `<style>
.gift-register .organizer-stats { grid-template-columns: repeat(5, minmax(0, 1fr)); }
.gift-register .organizer-stats dd { overflow-wrap: anywhere; }
.gift-register .org-edit { margin-top: 0; }
.gift-register .gift-help { margin: 0 0 .65rem; }
.gift-register .gift-details > div { min-width: 0; }
.gift-register .gift-details label + label { margin-top: .65rem; }
.gift-register .gift-guest-options {
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .35rem;
  max-block-size: 15rem; overflow: auto; margin: .55rem 0 0; padding: .3rem;
  border: 1px solid var(--line); border-radius: .6rem; background: #fffdf8;
}
.gift-register .gift-guest-option { padding: .5rem; border-radius: .35rem; cursor: pointer; }
.gift-register .gift-guest-option:has(input:checked) { background: #e6efe4; }
.gift-register .gift-guest-option :is(strong, small) { display: block; overflow-wrap: anywhere; }
.gift-register .gift-guest-option strong { color: var(--dark-wine); }
.gift-register .gift-guest-option small { margin-top: .1rem; }
.gift-selection { margin: .65rem 0 0; min-height: 1.65rem; }
.gift-selection p { margin: 0; color: var(--wine); font-size: .88rem; font-weight: 600; }
.gift-selection-names { display: flex; flex-wrap: wrap; gap: .35rem; margin: .4rem 0 0; padding: 0; list-style: none; }
.gift-selection-names button {
  min-height: 2rem; padding: .32rem .55rem; border: 1px solid #718a72;
  border-radius: 1rem; color: #264b34; background: #e6efe4; text-align: left; font: inherit; cursor: pointer;
}
.gift-selection-names button:hover { background: #d7e7d5; }
.gift-selection-names li { max-width: 100%; overflow-wrap: anywhere; }
.gift-register .org-guests .gift-record-main { min-width: 0; }
.gift-register .gift-record-main > strong { overflow-wrap: anywhere; }
.gift-register .gift-record-main > .gift-description { white-space: pre-wrap; }
.gift-register .gift-record-actions { flex: 0 0 auto; align-items: end; }
.gift-register .gift-record-actions time { color: var(--muted); font-size: .84rem; }
@media (max-width: 860px) {
  .gift-register .organizer-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .gift-register .gift-guest-options { grid-template-columns: minmax(0, 1fr); }
}
</style>`;

export function renderGiftRegister({ guests, gifts }, { assets = '', editing, values, message, saved } = {}) {
  const labels = new Map(guests.map(guest => [String(guest.id), guest]));
  const sortedGuests = [...guests].sort((a, b) => nameOrder.compare(a.name, b.name));
  const confirmedGuests = sortedGuests.filter(guest => guest.confirmed !== false);
  const contributions = new Map();
  let monetary = 0;
  let total = 0n;
  const recordList = gifts.map(gift => {
    const isMonetary = gift.kind === 'monetary';
    const label = isMonetary ? 'In denaro' : 'Materiale';
    const title = isMonetary ? money(gift.amountCents) : label;
    if (isMonetary) {
      monetary++;
      total += BigInt(gift.amountCents);
    }
    const people = gift.guestIds.map(id => {
      const key = String(id);
      contributions.set(key, 1 + (contributions.get(key) ?? 0));
      return labels.get(key) ?? { name: 'Ospite non più disponibile' };
    });
    const contributorNames = people.map(guest => guest.name).join(' · ');
    return `<li data-gift-item data-gift-kind="${gift.kind}" data-gift-search="${escapeHtml(people.map(searchable).join(' ') + ' ' + (gift.description || ''))}">
      <div class="gift-record-main"><strong>${escapeHtml(title)}</strong>
      ${isMonetary ? '' : `<p class="gift-description">${escapeHtml(gift.description)}</p>`}
      <p>${escapeHtml(contributorNames)}</p></div>
      <div class="org-guest-actions gift-record-actions">
        ${giftDate(gift.createdAt)}
        <a class="text-link" href="${base}/${encodeURIComponent(gift.id)}#registra" aria-label="Modifica regalo di ${escapeHtml(contributorNames)}">Modifica</a>
      </div>
    </li>`;
  }).join('');
  const linkedGuests = confirmedGuests.filter(guest => contributions.has(String(guest.id))).length;
  const stats = [
    ['Totale ricevuto in denaro', money(total)], ['Ospiti senza regalo registrato', confirmedGuests.length - linkedGuests],
    ['In denaro', monetary], ['Materiali', gifts.length - monetary],
    ['Ospiti confermati con un regalo', `${linkedGuests} / ${confirmedGuests.length}`]
  ].map(([label, count]) => `<div><dt>${label}</dt><dd>${escapeHtml(count)}</dd></div>`).join('');
  const participationList = confirmedGuests.map(guest => {
    const count = contributions.get(String(guest.id)) ?? 0;
    return `<li data-gift-item data-gift-kind="${count ? 'with' : 'without'}" data-gift-search="${escapeHtml(searchable(guest))}">
      <div><strong>${escapeHtml(guest.name)}</strong>${companionLabel(guest) ? `<p>Con ${escapeHtml(companionLabel(guest))}</p>` : ''}</div>
      <span class="org-status${count ? ' org-yes' : ''}">${count ? `${count} ${count === 1 ? 'regalo' : 'regali'}` : 'Nessun regalo registrato'}</span>
    </li>`;
  }).join('');
  return `<!doctype html>
<html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Registro regali · Barbara 40</title>
<link rel="stylesheet" href="${escapeHtml(assets)}/invito-v5.css">
<link rel="stylesheet" href="${escapeHtml(assets)}/organizzazione.css">
<script defer src="${escapeHtml(assets)}/registro-regali.js"></script>
${styles}</head>
<body><header class="site-header org-header"><a class="brand" href="/organizzazione"><span class="monogram" aria-hidden="true">BR</span>Torna all’organizzazione</a></header>
<main class="page-width organizer-page gift-register">
  <header class="org-overview"><h1>Registro regali</h1><dl class="organizer-stats">${stats}</dl></header>
  <nav aria-label="Sezioni del registro" class="org-navigation"><a href="#registra">${editing ? 'Modifica regalo' : 'Registra regalo'}</a><a href="#registrati">Regali registrati</a><a href="#riepilogo-ospiti">Riepilogo ospiti</a></nav>
  ${giftForm(sortedGuests, { editing, values, message, saved })}
  <section id="registrati" class="org-panel" data-gift-filter>
    <header class="org-panel-header"><div><h2>Regali registrati</h2><p>${gifts.length} ${gifts.length === 1 ? 'regalo' : 'regali'}</p></div></header>
    ${recordList ? `${filterTools('Ospite o descrizione', '<label>Tipo<select data-gift-kind-filter><option value="">Tutti i regali</option><option value="monetary">In denaro</option><option value="material">Materiali</option></select></label>')}
    <ul class="org-guests">${recordList}</ul>
    <p class="org-empty" data-gift-no-results hidden>Nessun regalo corrisponde alla ricerca.</p>` : '<p class="org-empty">Non ci sono ancora regali registrati.</p>'}
  </section>
  <section id="riepilogo-ospiti" class="org-panel" data-gift-filter>
    <header class="org-panel-header"><div><h2>Riepilogo ospiti</h2><p>${confirmedGuests.length - linkedGuests} senza regalo registrato su ${confirmedGuests.length} ospiti confermati.</p></div></header>
    ${participationList ? `${filterTools('Nome o cognome', '<label>Regali<select data-gift-kind-filter><option value="without" selected>Senza regalo registrato</option><option value="with">Con regali registrati</option><option value="">Tutti gli ospiti</option></select></label>')}
    <ul class="org-guests">${participationList}</ul>
    <p class="org-empty" data-gift-no-results hidden>Nessun ospite corrisponde al filtro selezionato.</p>` : '<p class="org-empty">Non ci sono ospiti confermati.</p>'}
  </section>
</main></body></html>`;
}
