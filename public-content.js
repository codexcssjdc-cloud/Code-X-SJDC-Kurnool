(() => {
  const cfg = window.CODEX_CONFIG || {};
  if (!window.supabase || !cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY) { console.error('Supabase configuration missing'); return; }
  const db = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const page = location.pathname.split('/').pop();
  const grid = document.getElementById('contentGrid');
  const cfgPage = { 'events.html': { table: 'events', order: 'event_date' }, 'gallery.html': { table: 'gallery_images', order: 'created_at' } }[page];
  if (!cfgPage) return;
  const card = (r) => { const title = r.title || r.caption || 'CODE-X'; const date = r.event_date ? new Date(r.event_date + 'T00:00:00').toLocaleDateString() : ''; const pdf = r.pdf_url ? esc(r.pdf_url) : ''; const image = r.image_url ? `<img src="${esc(r.image_url)}" alt="${esc(title)}" loading="lazy">` : ''; const linkedImage = image && pdf ? `<a class="event-open-link event-image-link" href="${pdf}" target="_blank" rel="noopener" aria-label="Open PDF for ${esc(title)}">${image}</a>` : image; const heading = pdf ? `<h2><a class="event-open-link" href="${pdf}" target="_blank" rel="noopener">${esc(title)}</a></h2>` : `<h2>${esc(title)}</h2>`; return `<article class="content-card">${linkedImage}<div class="content-body">${date ? `<div class="content-meta">${esc(date)}</div>` : ''}${heading}${r.location ? `<div class="content-meta">${esc(r.location)}</div>` : ''}${r.album_name ? `<div class="content-meta">${esc(r.album_name)}</div>` : ''}<p>${esc(r.description || '')}</p></div></article>`; };
  const render = (target, rows, label) => { const el = document.getElementById(target); if (!el) return; el.innerHTML = rows.length ? rows.map(card).join('') : `<div class="empty-state">No ${label.toLowerCase()} yet. Please check back soon.</div>`; };
  (async () => {
    let query = db.from(cfgPage.table).select('*').eq('is_published', true);
    if (page === 'events.html') {
      const { data, error } = await query.order('event_date', { ascending: true, nullsFirst: false });
      if (error) { render('upcomingEventsGrid', [], 'Upcoming events'); render('completedEventsGrid', [], 'Completed events'); console.error(error); return; }
      const rows = data || [];
      render('upcomingEventsGrid', rows.filter(r => (r.event_status || 'upcoming') === 'upcoming'), 'Upcoming events');
      render('completedEventsGrid', rows.filter(r => r.event_status === 'completed').sort((a, b) => String(b.event_date || '').localeCompare(String(a.event_date || ''))), 'Completed events');
      return;
    }
    const { data, error } = await query.order(cfgPage.order, { ascending: false });
    if (error) { grid.innerHTML = '<div class="empty-state">Could not load content. Run the supplied Supabase SQL and check table permissions.</div>'; console.error(error); return; }
    if (!data?.length) { grid.innerHTML = '<div class="empty-state">No published content yet. Please check back soon.</div>'; return; }
    grid.innerHTML = data.map(card).join('');
  })();
})();
