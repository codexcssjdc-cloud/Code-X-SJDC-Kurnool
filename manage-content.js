(() => {
  const cfg = window.CODEX_CONFIG || {};
  if (!window.supabase || !cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY) { document.getElementById('accessNotice').textContent = 'Supabase configuration is missing. Check config.js.'; return; }
  const db = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  const $ = id => document.getElementById(id); let isAdmin = false;
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const notice = t => $('accessNotice').textContent = t;
  async function check() {
    const { data: { user }, error: authError } = await db.auth.getUser();
    if (authError || !user) { notice('Please sign in to the existing CODE-X portal as Admin, then open Website Management.'); return; }
    const { data, error } = await db.from('profiles').select('role').eq('id', user.id).single();
    if (error || data?.role !== 'admin') { notice('Access denied. Website Management is available only to an Admin account.'); return; }
    isAdmin = true; $('manager').hidden = false; notice('Admin verified. You can add, edit, publish, unpublish and delete website content.'); await refresh();
  }
  async function upload(file, folder, kind = 'image') { if (!file) return null; const isPdf = kind === 'pdf'; if (isPdf && file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) throw new Error('Please select a PDF file.'); if (!isPdf && !file.type.startsWith('image/')) throw new Error('Please select an image file.'); const limit = isPdf ? 25 * 1024 * 1024 : 10 * 1024 * 1024; if (file.size > limit) throw new Error(isPdf ? 'PDF files must be 25 MB or smaller.' : 'Images must be 10 MB or smaller.'); const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, '_'); const path = `${folder}/${crypto.randomUUID()}-${safe}`; const { error } = await db.storage.from('codex-website').upload(path, file, { upsert: false, contentType: isPdf ? 'application/pdf' : file.type }); if (error) throw error; return db.storage.from('codex-website').getPublicUrl(path).data.publicUrl; }
  function formValues(form) { const f = new FormData(form); return f; }
  async function saveSingle(form, table, folder, build) { form.addEventListener('submit', async e => { e.preventDefault(); if (!isAdmin) return; const fd = formValues(form), id = fd.get('id'); try { const file = fd.get('image'); const url = file && file.size ? await upload(file, folder) : null; const row = build(fd, url); let q = id ? db.from(table).update(row).eq('id', id) : db.from(table).insert(row); const { error } = await q; if (error) throw error; form.reset(); form.elements.id.value = ''; if (form.elements.is_published) form.elements.is_published.checked = true; notice('Saved successfully.'); await refresh(); } catch (err) { notice('Could not save: ' + err.message); } }); }
  $('eventForm').addEventListener('submit', async e => { e.preventDefault(); if (!isAdmin) return; const form = e.currentTarget, fd = new FormData(form), id = fd.get('id'); try { const imageFile = fd.get('image'), pdfFile = fd.get('pdf'); const imageUrl = imageFile && imageFile.size ? await upload(imageFile, 'events', 'image') : null; const pdfUrl = pdfFile && pdfFile.size ? await upload(pdfFile, 'event-pdfs', 'pdf') : null; const row = { title: fd.get('title').trim(), description: fd.get('description'), event_date: fd.get('event_date') || null, event_status: fd.get('event_status') || 'upcoming', location: fd.get('location'), is_published: fd.get('is_published') === 'on', ...(imageUrl ? { image_url: imageUrl } : {}), ...(pdfUrl ? { pdf_url: pdfUrl, pdf_name: pdfFile.name } : {}) }; const { error } = id ? await db.from('events').update(row).eq('id', id) : await db.from('events').insert(row); if (error) throw error; form.reset(); form.elements.id.value = ''; form.elements.is_published.checked = true; notice('Event saved successfully.'); await refresh(); } catch (err) { notice('Could not save event: ' + err.message); } });
  $('importProvidedEvents')?.addEventListener('click', async () => { if (!isAdmin) return; const items = [{ file: 'peer-learning-c-programming.pdf', title: 'Peer Learning Session on C Programming', date: null, description: 'CODE-X Activity 1: Peer learning session on C Programming. The report includes objectives, student participation, outcomes and activity photographs.' }, { file: 'entrance-test-batch-2.pdf', title: 'CODE-X Batch 2 Entrance Test', date: '2026-04-25', description: 'Online entrance test conducted for selection of students into CODE-X Batch 2. The report includes test details, structure, guidelines and photographs.' }, { file: 'official-launch-code-x-2025.pdf', title: 'Official Launch of CODE-X Club – 2025', date: '2025-08-05', description: 'Official launch of CODE-X Club at St. Joseph’s Degree College, Kurnool. The report includes the launch objectives, mission, vision, committee and programme schedule.' }]; const btn = $('importProvidedEvents'); btn.disabled = true; try { let added = 0; for (const item of items) { const { data: existing, error: findError } = await db.from('events').select('id').eq('title', item.title).limit(1); if (findError) throw findError; if (existing?.length) continue; const response = await fetch(`assets/events/${item.file}`); if (!response.ok) throw new Error(`Could not read ${item.file}. Make sure the assets folder is deployed with the website.`); const blob = await response.blob(); const file = new File([blob], item.file, { type: 'application/pdf' }); const pdfUrl = await upload(file, 'event-pdfs', 'pdf'); const { error } = await db.from('events').insert({ title: item.title, description: item.description, event_date: item.date, event_status: 'completed', pdf_url: pdfUrl, pdf_name: item.file, is_published: true }); if (error) throw error; added++; } notice(`${added} supplied PDF event(s) added. Existing matching events were skipped.`); await refresh(); } catch (err) { notice('Could not add supplied PDFs: ' + err.message); } finally { btn.disabled = false; } });
  $('galleryForm').addEventListener('submit', async e => { e.preventDefault(); if (!isAdmin) return; const f = new FormData(e.currentTarget), files = Array.from($('galleryForm').elements.images.files || []); if (!files.length) { notice('Select at least one photo.'); return; } try { for (const file of files) { const url = await upload(file, 'gallery'); const { error } = await db.from('gallery_images').insert({ caption: f.get('caption').trim(), album_name: f.get('album_name'), image_url: url, is_published: f.get('is_published') === 'on' }); if (error) throw error; } e.currentTarget.reset(); $('galleryForm').elements.is_published.checked = true; notice(`${files.length} gallery photo(s) uploaded successfully.`); await refresh(); } catch (err) { notice('Gallery upload failed: ' + err.message); } });
  function fill(form, row) { form.reset(); for (const [k, v] of Object.entries(row)) { if (!form.elements[k]) continue; if (form.elements[k].type === 'checkbox') form.elements[k].checked = !!v; else form.elements[k].value = v ?? ''; } form.elements.id.value = row.id; form.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  async function remove(table, id) { if (!confirm('Permanently delete this content record?')) return; const { error } = await db.from(table).delete().eq('id', id); if (error) notice('Delete failed: ' + error.message); else { notice('Content deleted.'); await refresh(); } }
  async function toggle(table, row) { const { error } = await db.from(table).update({ is_published: !row.is_published }).eq('id', row.id); if (error) notice('Update failed: ' + error.message); else await refresh(); }
  async function list(table, target, titleField, formId) { const { data, error } = await db.from(table).select('*').order('created_at', { ascending: false }).limit(100); if (error) { $(target).textContent = error.message; return; } $(target).innerHTML = (data || []).map(r => `<div class="manage-row"><div><b>${esc(r[titleField] || 'Untitled')}</b><small>${table === 'events' ? (r.event_status === 'completed' ? 'Completed Event' : 'Upcoming Event') + ' · ' : ''}${r.is_published ? 'Published' : 'Draft'}${r.event_date ? ' · ' + esc(r.event_date) : ''}</small></div><div class="manage-actions"><button type="button" data-edit="${esc(r.id)}">Edit</button><button type="button" data-pub="${esc(r.id)}">${r.is_published ? 'Unpublish' : 'Publish'}</button><button type="button" class="danger-action" data-del="${esc(r.id)}">Delete</button></div></div>`).join('') || 'No records yet.'; $(target).querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => { const row = data.find(x => x.id === b.dataset.edit); fill($(formId), row); })); $(target).querySelectorAll('[data-pub]').forEach(b => b.addEventListener('click', () => toggle(table, data.find(x => x.id === b.dataset.pub)))); $(target).querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => remove(table, b.dataset.del))); }
  async function refresh() { await list('events', 'eventList', 'title', 'eventForm'); await list('gallery_images', 'galleryList', 'caption', 'galleryForm'); }
  document.querySelectorAll('[data-reset]').forEach(b => b.addEventListener('click', () => $(b.dataset.reset).reset()));
  function previewFiles(input, target, multiple = false) {
    const form = $(input), holder = $(target);
    const picker = form?.querySelector('input[type=\"file\"]');
    if (!picker || !holder) return;
    picker.addEventListener('change', () => {
      holder.replaceChildren();
      const files = Array.from(picker.files || []);
      files.slice(0, multiple ? 24 : 1).forEach(file => {
        if (!file.type.startsWith('image/')) return;
        const img = document.createElement('img');
        img.alt = file.name;
        img.title = file.name;
        img.src = URL.createObjectURL(file);
        img.onload = () => URL.revokeObjectURL(img.src);
        holder.appendChild(img);
      });
      if (files.length) {
        const note = document.createElement('span');
        note.textContent = `${files.length} image${files.length === 1 ? '' : 's'} selected`;
        holder.appendChild(note);
      }
    });
  }
  previewFiles('eventForm', 'eventImagePreview');
  previewFiles('galleryForm', 'galleryImagePreview', true);
  check();
})();
