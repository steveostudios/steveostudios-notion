(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const state = { action: 'read', view: 'list', books: [], selected: null, saving: false, load: 0, lookup: 0, scanner: null, cameraGeneration: 0 };
  function notice(message, error = false) { $('notice').textContent = message; $('notice').classList.toggle('error', error); $('notice').hidden = !message; }
  function loggedIn(value) {
    $('login-panel').hidden = value; $('library-panel').hidden = !value; $('logout').hidden = !value;
    if (!value) { stopScanner(); state.lookup++; state.load++; state.books = []; state.selected = null; $('book-dialog').close(); $('book-list').replaceChildren(); $('lookup-results').replaceChildren(); }
  }
  async function api(action, data = {}) {
    const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 45000);
    try {
      const response = await fetch('/api/reader', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Reader-Request': '1' }, body: JSON.stringify({ ...data, action }), signal: controller.signal });
      let result;
      try { result = await response.json(); } catch { throw new Error('Reader API is unavailable. Use the Reader dev server or configure its deployed function.'); }
      if (!response.ok) {
        if (response.status === 401 && action !== 'login') loggedIn(false);
        const error = new Error(result.error || 'The request failed.'); error.status = response.status; error.duplicates = result.duplicates; throw error;
      }
      return result;
    } catch (error) {
      if (error.name === 'AbortError' || error instanceof TypeError) throw new Error('Could not confirm the request. Check your connection and refresh before retrying a save.');
      throw error;
    } finally { clearTimeout(timer); }
  }
  async function busy(form, fn) {
    if (state.saving) return;
    state.saving = true;
    const controls = [...form.querySelectorAll('button, input, select')];
    const original = controls.map(c => c.disabled); controls.forEach(c => { c.disabled = true; });
    const submit = form.querySelector('[type="submit"]'); const old = submit?.textContent;
    if (submit) submit.textContent = 'Saving…';
    try { await fn(); } finally { controls.forEach((c, i) => { c.disabled = original[i]; }); if (submit) submit.textContent = old; state.saving = false; }
  }
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  function position(value, audio) {
    value = value.trim();
    if (!value) return '';
    if (audio && /^\d+:\d{2}$/.test(value)) {
      const [h, m] = value.split(':').map(Number);
      if (m >= 60) throw new Error('Use hours:minutes, with minutes below 60.');
      return h * 60 + m;
    }
    if (!/^\d+$/.test(value)) throw new Error(audio ? 'Enter minutes or hours:minutes.' : 'Enter a whole page number.');
    return Number(value);
  }
  function element(tag, className, text) { const e = document.createElement(tag); if (className) e.className = className; if (text != null) e.textContent = text; return e; }
  function renderCover(container, book, options = {}) {
    container.style.setProperty('--sideWidth', `${BookCover.sideWidth(book.pageTotal ?? (book.format === 'AUDIO' ? null : book.total))}px`);
    container.innerHTML = BookCover.box(book, options);
    const img = container.querySelector('img');
    img.addEventListener('error', () => { img.hidden = true; container.querySelector('.book-cover-fallback').hidden = false; }, { once: true });
  }
  function card(book, onClick, detail) {
    const button = element('button', 'book-card'); button.type = 'button';
    const cover = element('div', 'book-cover reader-cover'); renderCover(cover, book); button.append(cover);
    const info = element('div', 'book-info'); info.append(element('h3', '', book.title), element('p', '', Array.isArray(book.authors) ? book.authors.join(', ') : book.authors));
    info.append(element('p', '', detail));
    if (book.start && book.total > 0) { const percent = Math.round(Math.min(100, Math.max(0, book.position / book.total * 100))); info.append(element('p', 'card-percent', `${percent}%`)); const progress = element('progress'); progress.max = book.total; progress.value = book.position; progress.setAttribute('aria-label', 'Reading progress'); progress.setAttribute('aria-valuetext', `${percent}%`); info.append(progress); } else if (book.start) info.append(element('p', 'card-percent', '—%'));
    button.append(info, element('span', 'arrow', '→')); button.addEventListener('click', onClick); return button;
  }
  function renderList() {
    const list = $('book-list'); list.replaceChildren(); list.classList.toggle('grid-view', state.view === 'grid');
    const term = $('filter').value.toLowerCase();
    const books = state.books.filter(b => `${b.title} ${b.authors.join(' ')}`.toLowerCase().includes(term));
    $('list-count').textContent = `${books.length} ${books.length === 1 ? 'book' : 'books'}`;
    for (const book of books) {
      const detail = state.action === 'start' ? `${book.own ? 'On your shelf' : 'Not marked owned'} · ${book.format.toLowerCase()}` : `${book.position}${book.total ? ` of ${book.total}` : ''} ${book.format === 'AUDIO' ? 'minutes' : 'pages'}`;
      list.append(card(book, () => openBook(book), detail));
    }
    if (!books.length) list.append(element('p', 'empty', term ? 'No books match that search.' : state.action === 'start' ? 'No unstarted books. Add a new find to your library.' : 'Nothing in progress. Choose Start to open your next book.'));
  }
  async function loadBooks() {
    const id = ++state.load; state.books = []; $('refresh').disabled = true; $('list-count').textContent = 'Loading from Notion…'; $('book-list').replaceChildren();
    try {
      const result = await api('list', { state: state.action === 'start' ? 'unstarted' : 'reading' });
      if (id !== state.load) return;
      state.books = result.books; renderList();
    } catch (error) { if (id === state.load) { $('list-count').textContent = 'Could not load books. Use Refresh to retry.'; notice(error.message, true); } }
    finally { if (id === state.load) $('refresh').disabled = false; }
  }
  async function navigate(action, force = false) {
    if (state.saving && !force) return;
    stopScanner(); state.lookup++; state.action = action; state.load++; notice('');
    const lookupButton = $('lookup-form').querySelector('[type="submit"]'); lookupButton.disabled = false; lookupButton.textContent = 'Find book';
    document.querySelectorAll('[data-action]').forEach(b => { if (b.dataset.action === action) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    $('new-panel').hidden = action !== 'new'; $('list-panel').hidden = action === 'new'; $('refresh').hidden = action === 'new'; $('filter').value = '';
    if (action === 'new') $('query').focus();
    else await loadBooks();
  }
  function updatePreview() {
    const form = $('new-form'); const container = $('new-cover-container');
    container.hidden = !form.elements.cover.value;
    renderCover(container, { cover: form.elements.cover.value, title: form.elements.title.value, format: form.elements.format.value, pageTotal: form.elements.total.value }, { imageId: 'new-cover-preview' });
    $('new-minutes-label').hidden = form.elements.format.value !== 'AUDIO';
  }
  function saveDraft() {
    const form = $('new-form');
    const draft = Object.fromEntries(new FormData(form)); draft.version = 2; draft.own = form.elements.own.checked; draft.fiction = form.elements.fiction.checked;
    try { localStorage.setItem('reader-new-draft', JSON.stringify(draft)); } catch {}
  }
  function editNew(book = {}) {
    const form = $('new-form'); form.hidden = false; form.reset();
    for (const name of ['title', 'authors', 'publishers', 'isbn', 'total', 'minutesTotal', 'cover', 'format']) form.elements[name].value = book[name] ?? (name === 'format' ? 'PAPERBACK' : '');
    form.elements.own.checked = book.own !== false; form.elements.fiction.checked = book.fiction === true;
    $('lookup-results').replaceChildren(); $('lookup-results').hidden = true;
    updatePreview(); saveDraft(); form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function clearNew() {
    state.lookup++;
    $('lookup-results').replaceChildren(); $('lookup-results').hidden = true;
    $('new-form').hidden = true; $('new-form').reset();
    $('new-cover-container').hidden = true; $('new-cover-container').replaceChildren();
    try { localStorage.removeItem('reader-new-draft'); } catch {}
    const button = $('lookup-form').querySelector('[type="submit"]'); button.disabled = false; button.textContent = 'Find book';
    return state.lookup;
  }
  async function runLookup() {
    if (state.saving) return;
    const query = $('query').value; if (!query.trim()) return;
    const request = clearNew();
    const button = $('lookup-form').querySelector('[type="submit"]'); button.disabled = true; button.textContent = 'Looking up…'; notice('');
    try {
      const result = await api('lookup', { query });
      if (request !== state.lookup) return;
      const messages = [...result.warnings];
      if (result.duplicates.length) messages.push(`Already in your library: ${result.duplicates.map(b => b.title).join(', ')}. Use Start or Read.`);
      if (result.books.length === 1) editNew(result.books[0]);
      else if (result.books.length > 1) {
        const results = $('lookup-results'); results.hidden = false;
        for (const book of result.books) results.append(card(book, () => editNew(book), book.source));
      } else messages.push('No match. Try a title search or add manually.');
      notice(messages.join(' '));
    } catch (error) { if (request === state.lookup) notice(error.message, true); }
    finally { if (request === state.lookup) { button.disabled = false; button.textContent = 'Find book'; } }
  }
  function stopScanner() {
    state.cameraGeneration++; state.scanner?.stop(); state.scanner = null;
    const video = $('camera'); video.srcObject?.getTracks().forEach(t => t.stop()); video.srcObject = null; $('camera-panel').hidden = true;
  }
  async function startScanner() {
    if (state.saving) return;
    clearNew(); stopScanner(); const generation = state.cameraGeneration;
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) { notice('Camera scanning needs HTTPS or localhost. You can scan a photo or type the ISBN instead.', true); return; }
    if (!window.ZXingBrowser) { notice('Scanner could not load. Refresh or type the ISBN.', true); return; }
    $('camera-panel').hidden = false; notice('');
    try {
      const reader = new window.ZXingBrowser.BrowserMultiFormatReader();
      const controls = await reader.decodeFromConstraints({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } } }, $('camera'), (result, error, scanner) => {
        if (generation !== state.cameraGeneration) { scanner?.stop(); return; }
        if (result && /^97[89]\d{10}$/.test(result.getText())) {
          scanner.stop(); stopScanner(); $('query').value = result.getText(); runLookup();
        }
      });
      if (generation !== state.cameraGeneration) controls.stop(); else state.scanner = controls;
    } catch { stopScanner(); notice('Could not open the camera. Allow camera access, try a photo, or enter the ISBN.', true); }
  }
  function currentPosition() {
    const form = $('update-form'); const audio = state.selected.format === 'AUDIO';
    const value = form.elements.position.value.trim();
    const mode = form.elements.progressMode.value;
    const total = position(form.elements.total.value, audio);
    if (mode === 'position') return position(value, audio);
    if (!(total > 0)) throw new Error('Add the total in Read before using percentage or time left.');
    if (mode === 'percent') {
      if (!/^\d+(\.\d+)?$/.test(value) || Number(value) > 100) throw new Error('Enter a percentage from 0 to 100.');
      return Math.round(total * Number(value) / 100);
    }
    const remaining = position(value, true);
    if (remaining === '' || remaining > total) throw new Error('Time left must be between zero and the total duration.');
    return total - remaining;
  }
  function progressModeChanged() {
    const form = $('update-form'); const mode = form.elements.progressMode.value;
    const audio = state.selected.format === 'AUDIO';
    $('position-label').querySelector('span').textContent = mode === 'percent' ? 'Percentage' : mode === 'remaining' ? 'Time left' : audio ? 'Time elapsed' : 'Current page';
    form.elements.position.inputMode = mode === 'percent' ? 'decimal' : audio ? 'text' : 'numeric';
    form.elements.position.placeholder = mode === 'percent' ? '0–100' : audio ? 'Minutes or h:mm' : 'Page';
    updateProgress();
  }
  function updateProgress() {
    const book = state.selected; if (!book) return;
    const form = $('update-form'); const audio = book.format === 'AUDIO';
    let total, current;
    try {
      total = position(form.elements.total.value, audio);
      current = state.action === 'finish' ? total : currentPosition();
    } catch { total = null; current = null; }
    const known = total > 0 && current !== '' && current != null;
    const percent = known ? Math.round(Math.min(100, Math.max(0, current / total * 100))) : null;
    $('progress-label').textContent = state.action === 'finish' ? 'On finish' : 'Progress';
    $('progress-percent').textContent = percent == null ? '—' : `${percent}%`;
    $('book-progress').value = percent ?? 0;
    $('book-progress').setAttribute('aria-valuetext', percent == null ? 'Progress unavailable' : `${percent}%`);
    $('progress-position').textContent = known ? `${current} / ${total} ${audio ? 'minutes' : 'pages'}` : 'Total or position not entered';
    const pages = Number(form.elements.pageTotal.value);
    if (audio && known && pages > 0) $('progress-position').textContent += ` · ${Math.round(pages * current / total)} / ${pages} pages`;
  }
  function openBook(book) {
    if (state.saving) return;
    state.selected = book; const form = $('update-form'); form.reset();
    const action = state.action; const audio = book.format === 'AUDIO';
    $('book-title').textContent = book.title; $('book-author').textContent = book.authors.join(', ');
    $('dialog-action').textContent = { start: 'Start reading', read: 'Reading progress', finish: 'Finish book' }[action];
    renderCover($('modal-cover-container'), book, { imageId: 'book-cover', fallbackId: 'book-cover-fallback' });
    form.elements.date.value = today(); form.elements.position.value = book.position; form.elements.total.value = book.total ?? '';
    $('date-label').hidden = action === 'read'; form.elements.date.required = action !== 'read';
    $('position-label').hidden = action === 'finish'; form.elements.position.required = action !== 'finish';
    $('total-label').querySelector('span').textContent = audio ? 'Total minutes' : 'Total pages';
    form.elements.total.readOnly = action !== 'read' || book.total > 0;
    form.elements.total.required = false;
    $('position-fields').hidden = action === 'finish';
    $('progress-position').hidden = action === 'finish';
    $('progress-mode-label').hidden = action === 'finish';
    form.elements.progressMode.value = 'position';
    form.elements.progressMode.querySelector('[value=position]').textContent = audio ? 'Time elapsed' : 'Current page';
    form.elements.progressMode.querySelector('[value=remaining]').hidden = !audio;
    form.elements.progressMode.querySelector('[value=remaining]').disabled = !audio;
    form.elements.total.inputMode = audio ? 'text' : 'numeric';
    form.elements.rating.required = action === 'finish';
    $('audio-pages-label').hidden = !audio || action === 'finish';
    form.elements.pageTotal.value = book.pageTotal ?? '';
    form.elements.pageTotal.readOnly = action !== 'read';
    form.elements.total.placeholder = form.elements.total.readOnly ? 'Not set' : audio ? 'Minutes or h:mm' : 'Enter total';
    $('rating-label').hidden = action !== 'finish';
    $('save-update').textContent = { start: 'Start reading', read: 'Save progress', finish: 'Finish & save rating' }[action];
    progressModeChanged();
    $('dialog-error').hidden = true; $('reload-book').hidden = true; $('book-dialog').showModal();
  }
  $('login-form').addEventListener('submit', event => {
    event.preventDefault(); const key = $('access-key').value.trim();
    busy(event.currentTarget, async () => {
      try { await api('login', { key }); $('access-key').value = ''; loggedIn(true); await navigate('read', true); }
      catch (error) { notice(error.message, true); }
    });
  });
  $('logout').addEventListener('click', async () => {
    if (state.saving) return;
    try { await api('logout'); try { localStorage.removeItem('reader-new-draft'); } catch {} $('new-form').reset(); $('new-form').hidden = true; loggedIn(false); notice('Signed out.'); }
    catch (error) { notice(error.message, true); }
  });
  document.querySelectorAll('[data-action]').forEach(b => b.addEventListener('click', () => navigate(b.dataset.action)));
  $('refresh').addEventListener('click', () => { notice(''); loadBooks(); });
  $('filter').addEventListener('input', renderList);
  function setView(view) {
    state.view = view === 'grid' ? 'grid' : 'list';
    document.querySelectorAll('[data-view]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.view === state.view)));
    $('book-list').classList.toggle('grid-view', state.view === 'grid');
  }
  try { setView(localStorage.getItem('reader-book-view')); } catch {}
  document.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => {
    setView(button.dataset.view); try { localStorage.setItem('reader-book-view', state.view); } catch {}
  }));
  $('lookup-form').addEventListener('submit', e => { e.preventDefault(); runLookup(); });
  $('manual').addEventListener('click', () => { if (!state.saving) { clearNew(); notice(''); editNew(); } });
  $('new-form').addEventListener('input', () => { updatePreview(); saveDraft(); });
  $('scan').addEventListener('click', startScanner); $('stop-scan').addEventListener('click', stopScanner);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopScanner(); });
  $('barcode-photo').addEventListener('change', async event => {
    const file = event.target.files[0]; if (!file || state.saving) return;
    stopScanner(); const request = clearNew();
    const url = URL.createObjectURL(file);
    try {
      if (!window.ZXingBrowser) throw new Error();
      const result = await new window.ZXingBrowser.BrowserMultiFormatReader().decodeFromImageUrl(url);
      if (request !== state.lookup) return;
      $('query').value = result.getText(); await runLookup();
    } catch { if (request === state.lookup) notice('Could not read the barcode. Try another photo or type the ISBN.', true); }
    finally { URL.revokeObjectURL(url); event.target.value = ''; }
  });
  $('new-form').addEventListener('submit', event => {
    event.preventDefault(); const form = event.currentTarget; let input;
    try { input = { ...Object.fromEntries(new FormData(form)), own: form.elements.own.checked, fiction: form.elements.fiction.checked, total: position(form.elements.format.value === 'AUDIO' ? form.elements.minutesTotal.value : form.elements.total.value, form.elements.format.value === 'AUDIO'), ...(form.elements.format.value === 'AUDIO' ? { pageTotal: position(form.elements.total.value, false) } : {}) }; }
    catch (error) { notice(error.message, true); return; }
    busy(form, async () => {
      try {
        const result = await api('create', input); form.hidden = true; form.reset(); $('lookup-results').replaceChildren(); $('query').value = '';
        try { localStorage.removeItem('reader-new-draft'); } catch {}
        notice(`Added “${result.book.title}”.`); $('query').focus();
      } catch (error) { notice(error.message, true); $('notice').scrollIntoView({ behavior: 'smooth' }); }
    });
  });
  $('update-form').addEventListener('input', updateProgress);
  $('update-form').elements.progressMode.addEventListener('change', () => {
    // Different units must not silently reinterpret the previous number.
    $('update-form').elements.position.value = ''; progressModeChanged();
    $('update-form').elements.position.focus();
  });
  $('close-dialog').addEventListener('click', () => { if (!state.saving) $('book-dialog').close(); });
  let backdropPress = false;
  const outsideDialog = event => { const r = $('book-dialog').getBoundingClientRect(); return event.target === $('book-dialog') && (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom); };
  $('book-dialog').addEventListener('pointerdown', event => { backdropPress = outsideDialog(event); });
  $('book-dialog').addEventListener('click', event => { if (backdropPress && outsideDialog(event) && !state.saving) $('book-dialog').close(); backdropPress = false; });
  $('book-dialog').addEventListener('cancel', e => { if (state.saving) e.preventDefault(); });
  $('update-form').addEventListener('submit', event => {
    event.preventDefault(); const form = event.currentTarget; const book = state.selected; const action = state.action; let input;
    try {
      if (action === 'finish' && !(book.total > 0)) throw new Error('Add the missing total in Read before finishing this book.');
      if (action === 'finish' && (!form.elements.rating.value || !form.elements.date.value)) throw new Error('Choose a rating and finish date.');
      input = { id: book.id, edited: book.edited, date: form.elements.date.value, position: action === 'finish' ? book.total : currentPosition(), rating: form.elements.rating.value };
      if (action === 'read' && book.format === 'AUDIO' && form.elements.pageTotal.value !== String(book.pageTotal ?? '')) input.pageTotal = position(form.elements.pageTotal.value, false);
      if (action === 'read' && !form.elements.total.readOnly) input.total = position(form.elements.total.value, book.format === 'AUDIO');
    } catch (error) { $('dialog-error').textContent = error.message; $('dialog-error').hidden = false; return; }
    busy(form, async () => {
      $('dialog-error').hidden = true;
      try {
        await api(action, input); $('book-dialog').close(); await loadBooks();
        notice(action === 'finish' ? `Finished “${book.title}”.` : action === 'start' ? `Started “${book.title}”.` : `Progress saved for “${book.title}”.`);
      } catch (error) { $('dialog-error').textContent = error.message; $('dialog-error').hidden = false; $('reload-book').hidden = false; }
    });
  });
  $('reload-book').addEventListener('click', async () => {
    const id = state.selected?.id; $('book-dialog').close(); await loadBooks(); const book = state.books.find(b => b.id === id); if (book) openBook(book);
  });
  window.addEventListener('beforeunload', event => { if (state.saving) { event.preventDefault(); event.returnValue = ''; } });
  (async () => {
    try { await api('session'); loggedIn(true); await navigate('read'); }
    catch (error) { if (error.status !== 401) notice(error.message, true); }
    try { const draft = JSON.parse(localStorage.getItem('reader-new-draft') || 'null'); if (draft) { if (draft.format === 'AUDIO' && draft.version !== 2) { draft.minutesTotal = draft.total; draft.total = ''; } const form = $('new-form'); for (const name of ['title','authors','publishers','isbn','total','minutesTotal','cover','format']) if (draft[name] != null) form.elements[name].value = draft[name]; form.elements.own.checked = draft.own !== false; form.elements.fiction.checked = draft.fiction === true; form.hidden = false; updatePreview(); } } catch {}
  })();
})();
