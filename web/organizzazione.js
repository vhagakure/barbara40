(() => {
  function searchKey(value) {
    return value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('it');
  }

  const collator = new Intl.Collator('it', { sensitivity: 'base' });

  for (const section of document.querySelectorAll('[data-admin-list]')) {
    const tools = section.querySelector('.org-tools');
    if (!tools) continue;
    const query = section.querySelector('[data-admin-query]');
    const filters = [...section.querySelectorAll('[data-admin-kind]')];
    const sort = section.querySelector('[data-admin-sort]');
    const count = section.querySelector('[data-admin-count]');
    const entries = [...section.querySelectorAll('[data-admin-item]')].map(item => ({
      item, text: searchKey(item.dataset.search), kinds: item.dataset.kinds.split(' ')
    }));

    function applyFilters() {
      const words = searchKey(query.value).trim().split(/\s+/);
      const selected = filters.map(filter => filter.value).filter(Boolean);
      let shown = 0;
      for (const { item, text, kinds } of entries) {
        item.hidden = !selected.every(kind => kinds.includes(kind)) || !words.every(word => text.includes(word));
        if (!item.hidden) shown++;
      }
      count.textContent = shown ? shown + ' di ' + entries.length + ' risultati' : 'Nessun risultato per la ricerca.';
    }

    if (sort) {
      const list = section.querySelector('.org-guests');
      function applySort() {
        const sortKey = sort.value;
        entries.sort(({ item: a }, { item: b }) => {
          const first = a.dataset;
          const second = b.dataset;
          if (sortKey === 'family' && Boolean(first.family) !== Boolean(second.family)) return first.family ? -1 : 1;
          const order = sortKey === 'updated' ? collator.compare(second.updated, first.updated)
            : collator.compare(first[sortKey], second[sortKey]);
          return order || collator.compare(first.search, second.search);
        });
        list.append(...entries.map(({ item }) => item));
      }
      sort.addEventListener('change', applySort);
      applySort();
    }

    query.addEventListener('input', applyFilters);
    for (const filter of filters) filter.addEventListener('change', applyFilters);
    tools.hidden = count.hidden = false;
    applyFilters();
  }

  const editor = document.querySelector('[data-admin-editor]');
  if (editor) {
    const attendance = editor.querySelector('[data-edit-attendance]');
    const companions = editor.querySelector('[data-edit-companions]');
    const children = editor.querySelector('[data-edit-children]');
    function syncPeople() {
      const attending = attendance.value === 'yes';
      for (const group of editor.querySelectorAll('[data-edit-group]')) group.hidden = !attending;
      for (const field of editor.querySelectorAll('[data-edit-companion]')) field.hidden = Number(companions.value) === 0;
      for (const section of editor.querySelectorAll('[data-edit-person]')) {
        const person = section.dataset.editPerson;
        section.hidden = (person === 'companion' && Number(companions.value) === 0) ||
          (person.startsWith('child-') && Number(person.at(-1)) > Number(children.value));
      }
    }
    editor.addEventListener('change', syncPeople);
    syncPeople();
  }

  document.querySelector('[data-print-seating]')?.addEventListener('click', () => window.print());

  const seatingPlan = document.querySelector('[data-seating-plan]');
  if (seatingPlan) {
    const feedback = seatingPlan.querySelector('[data-seat-feedback]');
    let selected;
    let dragged;
    let dropTarget;
    let saving = false;
    const savedView = history.state?.seatingView;
    if (savedView) {
      const { seatingView, ...previous } = history.state;
      history.replaceState(previous, '');
      requestAnimationFrame(() => {
        for (const map of seatingPlan.querySelectorAll('[data-seat-table]')) {
          map.querySelector('.seat-map-scroll').scrollLeft = seatingView.tables[map.dataset.seatTable] ?? 0;
        }
        window.scrollTo({ top: seatingView.top, behavior: 'instant' });
      });
      feedback.textContent = savedView.message;
    }

    function updateSeatTargets() {
      seatingPlan.toggleAttribute('data-seat-moving', Boolean(selected || dragged));
    }

    function highlightDropTarget(seat) {
      if (seat === dropTarget) return;
      dropTarget?.removeAttribute('data-seat-drop');
      dropTarget = seat;
      dropTarget?.setAttribute('data-seat-drop', '');
    }

    function selectSeat(seat) {
      selected?.setAttribute('aria-pressed', 'false');
      selected = seat;
      selected?.setAttribute('aria-pressed', 'true');
      updateSeatTargets();
    }

    function showName(seat, name) {
      const initials = name.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0] || '').join('').toLocaleUpperCase('it');
      seat.dataset.seatName = name;
      seat.querySelector('.seat-dot').textContent = initials;
      seat.querySelector('.seat-name').textContent = name;
      seat.setAttribute('aria-label', seat.dataset.seatLabel + ' · ' + (name || 'libero'));
      seat.title = name || seat.dataset.seatLabel + ' libero';
      seat.draggable = Boolean(name);
      seat.toggleAttribute('data-occupied', Boolean(name));
    }

    function seatPosition(seat) {
      return seat.hasAttribute('data-head-seat') ? seat.dataset.seat : Number(seat.dataset.seat);
    }

    async function move(from, to) {
      if (saving || from === to) return;
      const source = from.closest('[data-seat-table]');
      const target = to.closest('[data-seat-table]');
      saving = true;
      selectSeat(null);
      feedback.textContent = 'Salvataggio del posto…';
      try {
        const response = await fetch('/organizzazione/tavoli/posti', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fromTable: source.dataset.seatTable, toTable: target.dataset.seatTable,
            from: seatPosition(from), to: seatPosition(to),
            revision: Number(seatingPlan.dataset.revision)
          })
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error);
        const occupant = from.dataset.seatName;
        const message = occupant + ' · ' + to.dataset.seatLabel + ', ' + target.dataset.seatTableName + '.';
        if (result.refresh) {
          const tables = Object.fromEntries([...seatingPlan.querySelectorAll('[data-seat-table]')].map(map =>
            [map.dataset.seatTable, map.querySelector('.seat-map-scroll').scrollLeft]));
          history.replaceState({ ...history.state, seatingView: { top: window.scrollY, tables, message } }, '');
          window.location.reload();
          return;
        }
        showName(from, to.dataset.seatName);
        showName(to, occupant);
        seatingPlan.dataset.revision = result.revision;
        feedback.textContent = message;
      } catch (error) {
        feedback.textContent = error.message || 'Impossibile salvare il posto. Riprova.';
      } finally {
        saving = false;
      }
    }

    seatingPlan.addEventListener('click', event => {
      const seat = event.target.closest('[data-seat]');
      if (!seat || saving) return;
      if (seat === selected) {
        selectSeat(null);
        feedback.textContent = '';
      } else if (selected) {
        move(selected, seat);
      } else if (seat.dataset.seatName) {
        selectSeat(seat);
        feedback.textContent = seat.dataset.seatName + ' · scegli il posto di destinazione.';
      }
    });
    seatingPlan.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      selectSeat(null);
      feedback.textContent = '';
    });
    seatingPlan.addEventListener('selectstart', event => {
      if (event.target.closest('[data-seat]')) event.preventDefault();
    });
    seatingPlan.addEventListener('dragstart', event => {
      const seat = event.target.closest('[data-seat]');
      if (saving || !seat?.dataset.seatName) { event.preventDefault(); return; }
      dragged = seat;
      selectSeat(null);
      event.dataTransfer.setData('text/plain', seat.dataset.seatLabel);
      event.dataTransfer.effectAllowed = 'move';
    });
    seatingPlan.addEventListener('dragover', event => {
      if (!dragged) return;
      const seat = event.target.closest('[data-seat]');
      highlightDropTarget(seat && seat !== dragged ? seat : null);
      if (!dropTarget) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
    });
    seatingPlan.addEventListener('dragleave', event => {
      if (dropTarget && !dropTarget.contains(event.relatedTarget)) highlightDropTarget(null);
    });
    seatingPlan.addEventListener('drop', event => {
      const seat = event.target.closest('[data-seat]');
      if (!dragged || !seat) return;
      event.preventDefault();
      move(dragged, seat);
      dragged = null;
      highlightDropTarget(null);
      updateSeatTargets();
    });
    seatingPlan.addEventListener('dragend', () => {
      dragged = null;
      highlightDropTarget(null);
      updateSeatTargets();
    });
  }
})();
