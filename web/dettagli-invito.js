const giftReference = document.querySelector('#gift-reference');
let giftTemplate = '';
let savedRsvp;

function showStatus(target, message, error = false) {
  target.textContent = message;
  target.hidden = !message;
  target.toggleAttribute('data-error', error);
}

async function getJson(response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok || response.redirected) {
    throw new Error(data.error || 'La richiesta non è andata a buon fine. Riprova.');
  }
  return data;
}

function updateGiftReference() {
  const response = savedRsvp;
  const givenName = response?.attendance === 'yes' ? response.givenName?.trim() : '';
  const companion = Number(response?.companions) === 1 ? response.companionGivenName?.trim() : '';
  const names = givenName ? [givenName, companion].filter(Boolean).join(' e ') : '(NOME)';
  giftReference.textContent = giftTemplate.replace(/\{nome\}/gi, () => names);
}

for (const button of document.querySelectorAll('[data-copy]')) {
  button.addEventListener('click', async () => {
    if (button.dataset.copy === 'reference') updateGiftReference();
    const text = button.parentElement.querySelector('span').textContent;
    const iban = button.dataset.copy === 'iban';
    const value = iban ? text.replace(/\s/g, '') : text;
    const label = iban && !document.querySelector('#gift-example').hidden
      ? 'IBAN di esempio' : button.closest('dl div').querySelector('dt').textContent;
    try {
      await navigator.clipboard.writeText(value);
      showStatus(document.querySelector('#copy-status'), label + ' · copiato');
    } catch {
      showStatus(document.querySelector('#copy-status'), 'Seleziona e copia il testo.', true);
    }
  });
}

async function loadInvitation() {
  try {
    const invitation = await fetch('/api/invito');
    const response = invitation.ok && !invitation.redirected ? invitation : await fetch('/api/regalo');
    const { organizer, gift, rsvp, contactUrl } = await getJson(response);
    savedRsvp = rsvp;
    const organizerLink = document.querySelector('#organizer-link');
    if (organizerLink) organizerLink.hidden = !organizer;
    if (contactUrl) {
      for (const link of document.querySelectorAll('[data-whatsapp-contact]')) {
        link.href = contactUrl;
        link.hidden = false;
      }
      for (const fallback of document.querySelectorAll('[data-whatsapp-fallback]')) fallback.hidden = true;
    }
    if (gift) {
      document.querySelector('#gift-example').hidden = !gift.example;
      document.querySelector('#gift-card').hidden = false;
      for (const key of ['recipient', 'iban']) {
        const row = document.querySelector('#gift-' + key);
        row.querySelector('span').textContent = key === 'iban'
          ? (gift.iban.replace(/\s/g, '').match(/.{1,4}/g) ?? []).join(' ') : gift[key];
        row.hidden = false;
      }
      giftTemplate = gift.reference;
      updateGiftReference();
    }
  } catch {
    // The invitation remains readable while its personalized details are unavailable.
  }
}

loadInvitation();
