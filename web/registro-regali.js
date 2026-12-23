(() => {
  function searchTokens(value) {
    return value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('it-IT').match(/[\p{L}\p{N}]+/gu) ?? [];
  }

  for (const section of document.querySelectorAll('[data-gift-filter]')) {
    const controls = section.querySelector('[data-gift-controls]');
    if (!controls) continue;
    const search = controls.querySelector('[data-gift-query]');
    const kind = controls.querySelector('[data-gift-kind-filter]');
    const empty = section.querySelector('[data-gift-no-results]');
    const items = [...section.querySelectorAll('[data-gift-item]')].map(element => ({
      element, tokens: searchTokens(element.dataset.giftSearch),
    }));
    function applyFilter() {
      const terms = searchTokens(search.value);
      let visible = 0;
      for (const { element, tokens } of items) {
        const matchingKind = !kind?.value || element.dataset.giftKind === kind.value;
        element.hidden = !matchingKind || !terms.every(term => tokens.some(token => token.includes(term)));
        if (!element.hidden) visible++;
      }
      empty.hidden = visible > 0;
    }
    search.addEventListener('input', applyFilter);
    kind?.addEventListener('change', applyFilter);
    controls.hidden = false;
    applyFilter();
    window.addEventListener('pageshow', applyFilter);
  }

  const form = document.querySelector('[data-gift-form]');
  if (!form) return;
  const fields = form.querySelectorAll('[data-gift-field]');
  const kind = form.querySelector('[data-gift-kind]');
  function showDetails() {
    for (const field of fields) {
      const active = field.dataset.giftField === kind.value;
      const control = field.querySelector('input, textarea');
      field.hidden = !active;
      control.required = active;
      control.disabled = !active;
    }
  }
  kind.addEventListener('change', showDetails);
  showDetails();

  const choices = [...form.querySelectorAll('input[name="guest"]')];
  const selection = form.querySelector('[data-gift-selection]');
  const status = selection.querySelector('[data-gift-selection-status]');
  const names = selection.querySelector('[data-gift-selection-names]');
  const search = form.querySelector('[data-gift-query]');
  search.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      form.querySelector('[data-gift-item]:not([hidden]) input[name="guest"]')?.focus();
    }
  });
  function showSelection() {
    const selected = choices.filter(choice => choice.checked);
    status.textContent = selected.length ? `${selected.length} ${selected.length === 1 ? 'ospite selezionato' : 'ospiti selezionati'}` : 'Nessun ospite selezionato';
    names.replaceChildren(...selected.map(choice => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = `${choice.dataset.guestName} ×`;
      button.setAttribute('aria-label', `Rimuovi ${choice.dataset.guestName}`);
      button.addEventListener('click', () => {
        choice.checked = false;
        showSelection();
        search.focus();
      });
      item.append(button);
      return item;
    }));
  }
  for (const choice of choices) choice.addEventListener('change', showSelection);
  form.addEventListener('submit', event => {
    if (!choices.some(choice => choice.checked)) {
      event.preventDefault();
      status.textContent = 'Seleziona almeno un ospite per salvare il regalo.';
      search.focus();
    }
  });
  showSelection();
  selection.hidden = false;
  window.addEventListener('pageshow', () => {
    showDetails();
    showSelection();
  });
})();
