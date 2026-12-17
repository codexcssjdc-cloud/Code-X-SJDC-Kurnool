/* CODE-X Management Portal - Supabase JS v2 */

const cfg = window.CODEX_CONFIG || {};

if (!window.supabase) {
    throw new Error('Supabase library did not load.');
}

const sb = window.supabase.createClient(
    cfg.SUPABASE_URL || '',
    cfg.SUPABASE_ANON_KEY || ''
);

let user = null;
let profile = null;
let student = null;

let examQuestions = [];
let currentExam = null;
let questionIndex = 0;
let answers = {};
let timerHandle = null;
let deadline = 0;

let attendanceRows = [];
let attendanceHistoryRows = [];
let excelRows = [];
let activeAssignment = null;

const $ = id => document.getElementById(id);
const today = () => new Date().toISOString().slice(0, 10);
const BUCKET = 'codex-learning';

function safe(value) {
    return String(value ?? '').replace(/[&<>"']/g, c => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    }[c]));
}

function toast(message) {
    const el = $('toast');

    if (!el) {
        alert(message);
        return;
    }

    el.textContent = message;
    el.classList.add('show');

    setTimeout(() => el.classList.remove('show'), 3200);
}

function err(error) {
    console.error(error);
    toast(error?.message || String(error));
}

function isAdmin() {
    return profile?.role === 'admin';
}

function isTrainer() {
    return profile?.role === 'trainer';
}

function isStaff() {
    return isAdmin() || isTrainer();
}

function setMessage(message) {
    if ($('authMessage')) {
        $('authMessage').textContent = message;
    }
}

function setOptions(id, rows, labelFn, placeholder = 'Select Batch') {
    const el = $(id);

    if (!el) return;

    const old = el.value;

    el.innerHTML = '';

    const first = document.createElement('option');
    first.value = '';
    first.textContent = placeholder;

    el.appendChild(first);

    rows.forEach(row => {
        const option = document.createElement('option');

        option.value = row.id;
        option.textContent = labelFn(row);

        el.appendChild(option);
    });

    if (rows.some(r => r.id === old)) {
        el.value = old;
    }
}

function renderTable(headers, rows) {
    return `
        <table>
            <thead>
                <tr>
                    ${headers.map(h => `<th>${safe(h)}</th>`).join('')}
                </tr>
            </thead>

            <tbody>
                ${
                    rows.length
                        ? rows.map(r => `
                            <tr>
                                ${r.map(v => `<td>${v ?? ''}</td>`).join('')}
                            </tr>
                        `).join('')
                        : `
                            <tr>
                                <td colspan="${headers.length}" class="muted">
                                    No records found.
                                </td>
                            </tr>
                        `
                }
            </tbody>
        </table>
    `;
}

function csvDownload(filename, rows) {
    if (!rows?.length) {
        return toast('No records to export.');
    }

    const keys = Object.keys(rows[0]);

    const csv = [
        keys.join(','),
        ...rows.map(r =>
            keys.map(k =>
                '"' + String(r[k] ?? '').replace(/"/g, '""') + '"'
            ).join(',')
        )
    ].join('\r\n');

    const url = URL.createObjectURL(
        new Blob([csv], { type: 'text/csv;charset=utf-8' })
    );

    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();

    URL.revokeObjectURL(url);
}

async function uploadFile(file, folder) {
    if (!file) return null;

    const clean = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');

    const path =
        `${folder}/${user.id}/${Date.now()}-${clean}`;

    const { error } = await sb.storage
        .from(BUCKET)
        .upload(path, file, { upsert: false });

    if (error) throw error;

    return path;
}

async function downloadLink(path) {
    const { data, error } = await sb.storage
        .from(BUCKET)
        .createSignedUrl(path, 3600);

    if (error) throw error;

    window.open(data.signedUrl, '_blank', 'noopener');
}

/* AUTHENTICATION */

let authMode = 'login';

function setAuthMode(mode) {
    authMode = mode;

    document.querySelectorAll('[data-auth]').forEach(b => {
        b.classList.toggle('active', b.dataset.auth === mode);
    });

    if ($('authName')) {
        $('authName').parentElement.classList.toggle(
            'hidden',
            mode === 'login'
        );
    }

    if ($('authSubmit')) {
        $('authSubmit').textContent =
            mode === 'login'
                ? 'Sign in'
                : 'Create student account';
    }
}

document.querySelectorAll('[data-auth]').forEach(b => {
    b.addEventListener('click', () => setAuthMode(b.dataset.auth));
});

if ($('authForm')) {
    $('authForm').addEventListener('submit', async e => {
        e.preventDefault();

        setMessage('Please wait…');

        try {
            const email = $('authEmail').value.trim().toLowerCase();
            const password = $('authPassword').value;

            if (authMode === 'signup') {
                const fullName = $('authName').value.trim();

                if (!fullName) {
                    throw new Error('Enter your full name.');
                }

                const { data: allowed, error: lookupError } = await sb
                    .from('students')
                    .select('id,email,user_id,full_name')
                    .ilike('email', email)
                    .maybeSingle();

                if (lookupError) throw lookupError;

                if (!allowed) {
                    throw new Error(
                        'This email is not in the approved student list.'
                    );
                }

                if (allowed.user_id) {
                    throw new Error(
                        'An account is already linked. Please sign in.'
                    );
                }

                const { data, error } = await sb.auth.signUp({
                    email,
                    password,
                    options: {
                        data: { full_name: fullName }
                    }
                });

                if (error) throw error;

                if (data.user && data.session) {
                    const { error: linkError } = await sb
                        .from('students')
                        .update({ user_id: data.user.id })
                        .eq('id', allowed.id);

                    if (linkError) {
                        console.warn('Student linking error:', linkError);
                    }

                    await boot();
                } else {
                    setMessage(
                        'Account created. Confirm your email if required, then sign in.'
                    );
                }

            } else {
                const { error } = await sb.auth.signInWithPassword({
                    email,
                    password
                });

                if (error) throw error;

                await boot();
            }

        } catch (error) {
            setMessage(error.message || 'Authentication failed.');
        }
    });
}

if ($('logoutBtn')) {
    $('logoutBtn').addEventListener('click', async () => {
        await sb.auth.signOut();
        location.reload();
    });
}

/* NAVIGATION */

async function showPage(name) {
    document.querySelectorAll('.page').forEach(p => {
        p.classList.add('hidden');
    });

    $('page-' + name)?.classList.remove('hidden');

    document.querySelectorAll('.nav-item').forEach(b => {
        b.classList.toggle('active', b.dataset.page === name);
    });

    if ($('pageTitle')) {
        $('pageTitle').textContent =
            name.charAt(0).toUpperCase() + name.slice(1);
    }

    if ([
        'assignments',
        'resources',
        'batches',
        'students',
        'attendance',
        'exams'
    ].includes(name)) {
        await loadBatches();
    }

    await loadPage(name);
}

document.querySelectorAll('.nav-item').forEach(b => {
    b.addEventListener('click', () => {
        showPage(b.dataset.page).catch(err);
    });
});

document.querySelectorAll('[data-goto]').forEach(b => {
    b.addEventListener('click', () => {
        showPage(b.dataset.goto).catch(err);
    });
});

/* LOGIN BOOT */

async function boot() {
    const {
        data: { user: u },
        error
    } = await sb.auth.getUser();

    if (error) throw error;
    if (!u) return;

    user = u;

    const { data: p, error: pe } = await sb
        .from('profiles')
        .select('*')
        .eq('id', u.id)
        .single();

    if (pe) throw pe;

    profile = p;

    const { data: s, error: se } = await sb
        .from('students')
        .select('*,batches(name,academic_year)')
        .eq('user_id', u.id)
        .maybeSingle();

    if (se) throw se;

    student = s;

    $('authView')?.classList.add('hidden');
    $('appView')?.classList.remove('hidden');

    if ($('sideName')) {
        $('sideName').textContent = profile.full_name || u.email;
    }

    if ($('welcomeName')) {
        $('welcomeName').textContent =
            (profile.full_name || 'there').split(' ')[0];
    }

    if ($('sideRole')) {
        $('sideRole').textContent =
            isAdmin() ? 'Administrator' :
            isTrainer() ? 'Trainer' : 'Student';
    }

    if ($('topRole')) {
        $('topRole').textContent =
            isAdmin() ? 'Admin Portal' :
            isTrainer() ? 'Trainer Portal' : 'Student Portal';
    }

    if ($('avatar')) {
        $('avatar').textContent =
            (profile.full_name || 'C')[0].toUpperCase();
    }

    if ($('myProfile')) {
        $('myProfile').innerHTML = [
            ['Name', profile.full_name],
            ['Email', u.email],
            ['Role', profile.role],
            ['Student ID', student?.student_code || 'Not linked'],
            ['Batch', student?.batches?.name || 'Not assigned']
        ].map(([a, b]) => `
            <div>
                <small>${safe(a)}</small>
                <b>${safe(b || '—')}</b>
            </div>
        `).join('');
    }

    document.querySelectorAll('.admin-only').forEach(el => {
        el.classList.toggle('hidden', !isAdmin());
    });

    document.querySelectorAll('.staff-only').forEach(el => {
        el.classList.toggle('hidden', !isStaff());
    });

    document.querySelectorAll('.trainer-hide').forEach(el => {
        el.classList.toggle('hidden', isTrainer());
    });

    document.querySelectorAll('.student-only').forEach(el => {
        el.classList.toggle('hidden', isStaff());
    });

    document.querySelectorAll('.trainer-only').forEach(el => {
        el.classList.toggle('hidden', !isTrainer());
    });

    if ($('attendanceDate')) $('attendanceDate').value = today();
    if ($('historyDate')) $('historyDate').value = today();

    await loadBatches();

    try {
        await refreshStats();
    } catch (e) {
        console.warn(e);
    }

    await showPage('overview');
}

/* BATCHES */

async function loadBatches() {
    const ids = [
        'studentBatch',
        'attendanceBatch',
        'examBatch',
        'importBatch',
        'assignmentBatch',
        'resourceBatch',
        'historyBatch',
        'exportBatchSelect',
        'studentBatchFilter'
    ];

    const previous = {};

    ids.forEach(id => {
        if ($(id)) {
            previous[id] = $(id).value;
            $(id).innerHTML = '<option value="">Loading batches…</option>';
            $(id).disabled = true;
        }
    });

    if (!user || !isStaff()) return;

    const { data, error } = await sb
        .from('batches')
        .select('id,name,academic_year')
        .order('name', { ascending: true });

    if (error) {
        console.error(error);
        toast('Batch loading failed: ' + error.message);
        return;
    }

    if (!data?.length) {
        ids.forEach(id => {
            if ($(id)) {
                $(id).innerHTML = '<option value="">No batches found</option>';
                $(id).disabled = false;
            }
        });

        return;
    }

    ids.forEach(id => {
        const el = $(id);

        if (!el) return;

        const old = previous[id] || '';

        el.innerHTML = '';

        const first = document.createElement('option');
        first.value = '';

        first.textContent =
            id === 'studentBatchFilter'
                ? 'All Batches'
                : '-- Select Batch --';

        el.appendChild(first);

        data.forEach(batch => {
            const option = document.createElement('option');

            option.value = batch.id;
            option.textContent =
                batch.name +
                (batch.academic_year
                    ? ` (${batch.academic_year})`
                    : '');

            el.appendChild(option);
        });

        if (data.some(b => b.id === old)) {
            el.value = old;
        }

        el.disabled = false;
    });
}

async function refreshStats() {
    if (!isAdmin()) return;

    for (const [table, id] of [
        ['students', 'statStudents'],
        ['batches', 'statBatches'],
        ['attendance', 'statAttendance'],
        ['exams', 'statExams']
    ]) {
        const { count, error } = await sb
            .from(table)
            .select('*', { count: 'exact', head: true });

        if (!error && $(id)) {
            $(id).textContent = count ?? 0;
        }
    }
}

async function loadPage(name) {
    try {
        if (name === 'overview') await loadMySummary();
        if (name === 'batches') await renderBatches();
        if (name === 'students') await renderStudents();

        if (name === 'attendance') {
            if (isStaff()) {
                if ($('attendanceList')?.innerHTML === '') {
                    $('attendanceList').innerHTML =
                        'Select a batch and load students.';
                }
            } else {
                await renderMyAttendance();
            }
        }

        if (name === 'marks') await renderMarks();
        if (name === 'assignments') await renderAssignments();
        if (name === 'resources') await renderResources();
        if (name === 'exams') await renderExams();

    } catch (e) {
        err(e);
    }
}

async function loadMySummary() {
    if (isStaff() || !student) return;

    const { data, error } = await sb
        .from('attendance')
        .select('status')
        .eq('student_id', student.id);

    if (error) throw error;

    const rows = data || [];
    const present = rows.filter(x => x.status === 'present').length;

    if ($('myAttendanceCount')) {
        $('myAttendanceCount').textContent = rows.length;
    }

    if ($('myPresentCount')) {
        $('myPresentCount').textContent = present;
    }

    if ($('myAttendancePercent')) {
        $('myAttendancePercent').textContent =
            (rows.length ? Math.round(present / rows.length * 100) : 0) + '%';
    }

    const { count } = await sb
        .from('exam_submissions')
        .select('*', { count: 'exact', head: true })
        .eq('student_id', student.id);

    if ($('myResultCount')) {
        $('myResultCount').textContent = count ?? 0;
    }
}

/* BATCH MANAGEMENT */

async function renderBatches() {
    const { data, error } = await sb
        .from('batches')
        .select('id,name,academic_year,created_at,students(count)')
        .order('created_at', { ascending: false });

    if (error) throw error;

    $('batchList').innerHTML = renderTable(
        ['Batch', 'Academic year', 'Students', 'Created'],
        (data || []).map(x => [
            safe(x.name),
            safe(x.academic_year || '—'),
            x.students?.[0]?.count || 0,
            x.created_at
                ? new Date(x.created_at).toLocaleDateString()
                : '—'
        ])
    );
}

if ($('batchForm')) {
    $('batchForm').addEventListener('submit', async e => {
        e.preventDefault();

        try {
            const { error } = await sb.from('batches').insert({
                name: $('batchName').value.trim(),
                academic_year: $('batchYear').value.trim() || null
            });

            if (error) throw error;

            $('batchForm').reset();

            await loadBatches();
            await renderBatches();
            await refreshStats();

            toast('Batch created.');

        } catch (e) {
            err(e);
        }
    });
}

if ($('importBatchesBtn')) {
    $('importBatchesBtn').addEventListener('click', async () => {
        try {
            const file = $('batchCsvFile').files[0];

            if (!file) throw new Error('Choose a CSV file.');

            const text = await file.text();
            const lines = text.split(/\r?\n/).filter(Boolean);

            const heads = lines.shift().split(',').map(x =>
                x.trim().toLowerCase()
            );

            const rows = lines.map(line => {
                const vals = line.split(',');

                const o = Object.fromEntries(
                    heads.map((h, i) => [h, vals[i]?.trim()])
                );

                return {
                    name: o.name || o.batch_name,
                    academic_year: o.academic_year || o.year || null
                };
            }).filter(x => x.name);

            if (!rows.length) {
                throw new Error('No valid batch rows found.');
            }

            const { error } = await sb.from('batches').insert(rows);

            if (error) throw error;

            await loadBatches();
            await renderBatches();

            toast(`${rows.length} batches imported.`);

        } catch (e) {
            err(e);
        }
    });
}

/* STUDENT DIRECTORY - BATCH WISE */

async function renderStudents() {
    const list = $('studentList');
    const filter = $('studentBatchFilter');

    if (!list) return;

    try {
        const selectedBatch = filter?.value || '';

        let query = sb
            .from('students')
            .select(`
                id,
                student_code,
                full_name,
                email,
                phone,
                batch_id,
                batches(name)
            `)
            .order('full_name', { ascending: true });

        if (selectedBatch) {
            query = query.eq('batch_id', selectedBatch);
        }

        const { data, error } = await query;

        if (error) throw error;

        const students = data || [];

        const selectedName = filter?.selectedOptions?.[0]?.textContent;

        list.innerHTML = `
            <div class="directory-summary">
                <p class="muted">
                    ${selectedBatch
                        ? `Batch: ${safe(selectedName)}`
                        : 'All Batches'}
                </p>
                <h3>Total Students: ${students.length}</h3>
            </div>

            ${renderTable(
                [
                    'S.No',
                    'Student ID',
                    'Student Name',
                    'Email',
                    'Phone',
                    'Batch'
                ],
                students.map((s, index) => [
                    index + 1,
                    safe(s.student_code || '—'),
                    safe(s.full_name || '—'),
                    safe(s.email || '—'),
                    safe(s.phone || '—'),
                    safe(s.batches?.name || 'Not Assigned')
                ])
            )}
        `;

    } catch (error) {
        console.error('Student directory error:', error);

        list.innerHTML = `
            <p class="message">
                ${safe(error.message)}
            </p>
        `;
    }
}

if ($('studentBatchFilter')) {
    $('studentBatchFilter').addEventListener('change', () => {
        renderStudents().catch(err);
    });
}

/* ADD STUDENT */

if ($('studentForm')) {
    $('studentForm').addEventListener('submit', async e => {
        e.preventDefault();

        try {
            const row = {
                student_code: $('studentCode').value.trim(),
                full_name: $('studentName').value.trim(),
                email: $('studentEmail').value.trim().toLowerCase(),
                phone: $('studentPhone').value.trim() || null,
                batch_id: $('studentBatch').value
            };

            if (!row.batch_id) {
                throw new Error('Select a batch.');
            }

            const { error } = await sb.from('students').insert(row);

            if (error) throw error;

            $('studentForm').reset();

            await renderStudents();
            await refreshStats();

            toast('Student record saved.');

        } catch (e) {
            err(e);
        }
    });
}

/* EXCEL IMPORT */

if ($('previewExcel')) {
    $('previewExcel').addEventListener('click', async () => {
        try {
            const file = $('studentExcel').files[0];

            if (!file) throw new Error('Choose an Excel file.');
            if (!window.XLSX) throw new Error('Excel library did not load.');

            const wb = XLSX.read(await file.arrayBuffer(), {
                type: 'array'
            });

            const sheet = wb.Sheets[wb.SheetNames[0]];

            excelRows = XLSX.utils.sheet_to_json(sheet, {
                defval: ''
            });

            if (!excelRows.length) {
                throw new Error('The Excel sheet is empty.');
            }

            $('excelPreview').innerHTML = renderTable(
                Object.keys(excelRows[0]),
                excelRows.slice(0, 10).map(r =>
                    Object.values(r).map(safe)
                )
            );

            $('importExcel').disabled = false;

            toast(`${excelRows.length} rows ready to import.`);

        } catch (e) {
            err(e);
        }
    });
}

if ($('importExcel')) {
    $('importExcel').addEventListener('click', async () => {
        try {
            const batchId = $('importBatch').value;

            if (!batchId) {
                throw new Error('Select a batch for imported students.');
            }

            if (!excelRows.length) {
                throw new Error('Preview the Excel file first.');
            }

            const rows = excelRows.map(r => ({
                student_code: String(
                    r.student_code || r.StudentID || r['Student ID'] || ''
                ).trim(),

                full_name: String(
                    r.full_name || r.name || r.Name || ''
                ).trim(),

                email: String(
                    r.email || r.Email || ''
                ).trim().toLowerCase(),

                phone: String(
                    r.phone || r.Phone || ''
                ).trim() || null,

                batch_id: batchId

            })).filter(r =>
                r.student_code && r.full_name && r.email
            );

            if (!rows.length) {
                throw new Error(
                    'Required columns: student_code, full_name, email.'
                );
            }

            const { error } = await sb.from('students').insert(rows);

            if (error) throw error;

            excelRows = [];

            $('studentExcel').value = '';
            $('importExcel').disabled = true;
            $('excelPreview').innerHTML = '';

            await renderStudents();
            await refreshStats();

            toast(`${rows.length} students imported.`);

        } catch (e) {
            err(e);
        }
    });
}

/* EXPORT SELECTED BATCH */

if ($('exportSelectedBatch')) {
    $('exportSelectedBatch').addEventListener('click', async () => {
        try {
            const id = $('exportBatchSelect').value;

            if (!id) throw new Error('Select a batch.');

            const { data, error } = await sb
                .from('students')
                .select('student_code,full_name,email,phone')
                .eq('batch_id', id)
                .order('full_name');

            if (error) throw error;

            csvDownload('codex-batch-students.csv', data);

        } catch (e) {
            err(e);
        }
    });
}

/* ATTENDANCE */

if ($('loadAttendance')) {
    $('loadAttendance').addEventListener('click', async () => {
        try {
            const batchId = $('attendanceBatch').value;
            const date = $('attendanceDate').value;

            if (!batchId || !date) {
                throw new Error('Select a batch and date.');
            }

            const { data: students, error } = await sb
                .from('students')
                .select('id,student_code,full_name')
                .eq('batch_id', batchId)
                .order('full_name');

            if (error) throw error;

            const { data: existing, error: ae } = await sb
                .from('attendance')
                .select('student_id,status')
                .eq('date', date);

            if (ae) throw ae;

            const map = Object.fromEntries(
                (existing || []).map(x => [x.student_id, x.status])
            );

            attendanceRows = students || [];

            $('attendanceList').innerHTML = `
                <table>
                    <thead>
                        <tr>
                            <th>Student</th>
                            <th>Student ID</th>
                            <th>Status</th>
                        </tr>
                    </thead>

                    <tbody>
                        ${attendanceRows.map(s => `
                            <tr data-student="${safe(s.id)}">
                                <td>${safe(s.full_name)}</td>
                                <td>${safe(s.student_code)}</td>
                                <td>
                                    <select class="att-status">
                                        <option value="present"
                                            ${map[s.id] === 'present' ? 'selected' : ''}>
                                            Present
                                        </option>

                                        <option value="absent"
                                            ${map[s.id] === 'absent' ? 'selected' : ''}>
                                            Absent
                                        </option>

                                        <option value="leave"
                                            ${map[s.id] === 'leave' ? 'selected' : ''}>
                                            Leave
                                        </option>
                                    </select>
                                </td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            `;

            $('saveAttendance').classList.remove('hidden');

        } catch (e) {
            err(e);
        }
    });
}

if ($('saveAttendance')) {
    $('saveAttendance').addEventListener('click', async () => {
        try {
            const date = $('attendanceDate').value;

            if (!date) throw new Error('Choose a date.');

            for (const s of attendanceRows) {
                const status = document.querySelector(
                    `tr[data-student="${s.id}"] .att-status`
                )?.value || 'absent';

                const { data: found, error: fe } = await sb
                    .from('attendance')
                    .select('id')
                    .eq('student_id', s.id)
                    .eq('date', date)
                    .maybeSingle();

                if (fe) throw fe;

                if (found) {
                    const { error } = await sb
                        .from('attendance')
                        .update({
                            status,
                            marked_by: user.id
                        })
                        .eq('id', found.id);

                    if (error) throw error;

                } else {
                    const { error } = await sb
                        .from('attendance')
                        .insert({
                            student_id: s.id,
                            date,
                            status,
                            marked_by: user.id
                        });

                    if (error) throw error;
                }
            }

            toast('Attendance saved.');

            await refreshStats();

        } catch (e) {
            err(e);
        }
    });
}

async function renderMyAttendance() {
    if (!student) {
        $('myAttendance').textContent =
            'No student record is linked to this account.';
        return;
    }

    const { data, error } = await sb
        .from('attendance')
        .select('date,status')
        .eq('student_id', student.id)
        .order('date', { ascending: false });

    if (error) throw error;

    $('myAttendance').innerHTML = renderTable(
        ['Date', 'Status'],
        (data || []).map(x => [
            safe(x.date),
            safe(x.status)
        ])
    );

    await loadMySummary();
}

/* ATTENDANCE HISTORY */

if ($('loadHistory')) {
    $('loadHistory').addEventListener('click', async () => {
        try {
            const batch = $('historyBatch').value;
            const date = $('historyDate').value;

            if (!batch || !date) {
                throw new Error('Select a batch and date.');
            }

            const { data: students, error: se } = await sb
                .from('students')
                .select('id,student_code,full_name')
                .eq('batch_id', batch)
                .order('full_name');

            if (se) throw se;

            const { data: att, error } = await sb
                .from('attendance')
                .select('student_id,status,date')
                .eq('date', date);

            if (error) throw error;

            const map = Object.fromEntries(
                (att || []).map(a => [a.student_id, a.status])
            );

            attendanceHistoryRows = (students || []).map(s => ({
                student_code: s.student_code,
                full_name: s.full_name,
                date,
                status: map[s.id] || 'Not marked'
            }));

            $('attendanceHistory').innerHTML = renderTable(
                ['Student ID', 'Student', 'Date', 'Status'],
                attendanceHistoryRows.map(x => [
                    safe(x.student_code),
                    safe(x.full_name),
                    safe(x.date),
                    safe(x.status)
                ])
            );

        } catch (e) {
            err(e);
        }
    });
}

if ($('exportAttendanceHistory')) {
    $('exportAttendanceHistory').addEventListener('click', () => {
        csvDownload(
            'codex-attendance-history.csv',
            attendanceHistoryRows
        );
    });
}

/* MARKS */

async function renderMarks() {
    if (isStaff()) {
        const { data, error } = await sb
            .from('exam_submissions')
            .select(`
                score,
                max_score,
                submitted_at,
                students(full_name,student_code),
                exams(title)
            `)
            .order('submitted_at', { ascending: false });

        if (error) throw error;

        $('marksDescription').textContent =
            'Results from all students.';

        $('marksList').innerHTML = renderTable(
            [
                'Student',
                'Student ID',
                'Exam',
                'Score',
                'Maximum',
                'Submitted'
            ],
            (data || []).map(r => [
                safe(r.students?.full_name || '—'),
                safe(r.students?.student_code || '—'),
                safe(r.exams?.title || '—'),
                safe(r.score),
                safe(r.max_score),
                r.submitted_at
                    ? new Date(r.submitted_at).toLocaleString()
                    : '—'
            ])
        );

    } else {
        if (!student) {
            $('marksList').textContent =
                'No student record is linked to this account.';
            return;
        }

        const { data, error } = await sb
            .from('exam_submissions')
            .select('score,max_score,submitted_at,exams(title)')
            .eq('student_id', student.id)
            .order('submitted_at', { ascending: false });

        if (error) throw error;

        $('marksDescription').textContent =
            'Only your personal test results are shown.';

        $('marksList').innerHTML = renderTable(
            ['Exam', 'Score', 'Maximum', 'Submitted'],
            (data || []).map(r => [
                safe(r.exams?.title || '—'),
                safe(r.score),
                safe(r.max_score),
                r.submitted_at
                    ? new Date(r.submitted_at).toLocaleString()
                    : '—'
            ])
        );
    }
}

/* ASSIGNMENTS */

if ($('assignmentForm')) {
    $('assignmentForm').addEventListener('submit', async e => {
        e.preventDefault();

        try {
            const batch_id = $('assignmentBatch').value;

            if (!batch_id) throw new Error('Select a batch.');

            const file = $('assignmentFile').files[0];

            const attachment_path = file
                ? await uploadFile(file, 'assignments')
                : null;

            const { error } = await sb.from('assignments').insert({
                title: $('assignmentTitle').value.trim(),
                description: $('assignmentDescription').value.trim(),
                batch_id,
                due_date: $('assignmentDue').value || null,
                attachment_path,
                created_by: user.id,
                is_active: false
            });

            if (error) throw error;

            $('assignmentForm').reset();

            await renderAssignments();

            toast('Assignment created. Start it when ready.');

        } catch (e) {
            err(e);
        }
    });
}

async function renderAssignments() {
    let q = sb
        .from('assignments')
        .select(`
            id,
            title,
            description,
            batch_id,
            due_date,
            attachment_path,
            is_active,
            created_at,
            batches(name)
        `)
        .order('created_at', { ascending: false });

    if (!isStaff()) {
        if (!student?.batch_id) {
            $('assignmentList').textContent =
                'Your account is not linked to a batch.';
            return;
        }

        q = q
            .eq('batch_id', student.batch_id)
            .eq('is_active', true);
    }

    const { data, error } = await q;

    if (error) throw error;

    $('assignmentList').innerHTML = (data || []).map(a => `
        <article class="panel">
            <h3>${safe(a.title)}</h3>

            <p>${safe(a.description || '')}</p>

            <small>
                ${safe(a.batches?.name || '')}
                ${a.due_date ? ' • Due: ' + safe(a.due_date) : ''}
            </small>

            <p>
                Status:
                <b>${a.is_active ? 'Active' : 'Stopped'}</b>
            </p>

            <div class="toolbar">

                ${a.attachment_path ? `
                    <button type="button"
                        class="secondary"
                        data-assignment-file="${safe(a.attachment_path)}">
                        Open attachment
                    </button>
                ` : ''}

                ${isStaff() ? `
                    <button type="button"
                        class="secondary"
                        data-toggle-assignment="${safe(a.id)}"
                        data-active="${a.is_active}">
                        ${a.is_active ? 'Stop' : 'Start'}
                    </button>

                    <button type="button"
                        class="secondary"
                        data-view-submissions="${safe(a.id)}">
                        View submissions
                    </button>

                    ${isAdmin() ? `
                        <button type="button"
                            class="secondary"
                            data-delete-assignment="${safe(a.id)}">
                            Delete
                        </button>
                    ` : ''}
                ` : `
                    <button type="button"
                        class="primary"
                        data-submit-assignment="${safe(a.id)}">
                        Submit work
                    </button>
                `}

            </div>
        </article>
    `).join('') || '<p class="muted">No assignments available.</p>';

    $('assignmentList').querySelectorAll('[data-assignment-file]')
        .forEach(b => {
            b.onclick = () =>
                downloadLink(b.dataset.assignmentFile).catch(err);
        });

    $('assignmentList').querySelectorAll('[data-submit-assignment]')
        .forEach(b => {
            b.onclick = () =>
                openAssignment(data.find(a => a.id === b.dataset.submitAssignment));
        });

    $('assignmentList').querySelectorAll('[data-view-submissions]')
        .forEach(b => {
            b.onclick = () =>
                viewSubmissions(b.dataset.viewSubmissions);
        });

    $('assignmentList').querySelectorAll('[data-toggle-assignment]')
        .forEach(b => {
            b.onclick = async () => {
                try {
                    const active = b.dataset.active === 'true';

                    const { error } = await sb
                        .from('assignments')
                        .update({ is_active: !active })
                        .eq('id', b.dataset.toggleAssignment);

                    if (error) throw error;

                    await renderAssignments();

                    toast('Assignment status updated.');

                } catch (e) {
                    err(e);
                }
            };
        });

    $('assignmentList').querySelectorAll('[data-delete-assignment]')
        .forEach(b => {
            b.onclick = async () => {
                if (!confirm('Delete this assignment?')) return;

                try {
                    const { error } = await sb
                        .from('assignments')
                        .delete()
                        .eq('id', b.dataset.deleteAssignment);

                    if (error) throw error;

                    await renderAssignments();

                    toast('Assignment deleted.');

                } catch (e) {
                    err(e);
                }
            };
        });
}

function openAssignment(a) {
    activeAssignment = a;

    $('submitAssignmentTitle').textContent = a.title;

    $('submitAssignmentDue').textContent =
        a.due_date ? 'Due: ' + a.due_date : '';

    $('assignmentAnswer').value = '';

    $('assignmentSubmissionForm').reset();

    $('assignmentSubmitPanel').classList.remove('hidden');

    $('assignmentSubmitPanel').scrollIntoView({
        behavior: 'smooth',
        block: 'center'
    });
}

if ($('cancelAssignmentSubmit')) {
    $('cancelAssignmentSubmit').onclick = () => {
        $('assignmentSubmitPanel').classList.add('hidden');
        activeAssignment = null;
    };
}

if ($('assignmentSubmissionForm')) {
    $('assignmentSubmissionForm').addEventListener('submit', async e => {
        e.preventDefault();

        try {
            if (!student) {
                throw new Error('Student account is not linked.');
            }

            if (!activeAssignment) {
                throw new Error('Choose an assignment first.');
            }

            const file = $('submissionFile').files[0];

            const attachment_path = file
                ? await uploadFile(file, 'assignment-submissions')
                : null;

            const { error } = await sb
                .from('assignment_submissions')
                .insert({
                    assignment_id: activeAssignment.id,
                    student_id: student.id,
                    answer: $('assignmentAnswer').value.trim(),
                    attachment_path
                });

            if (error) throw error;

            $('assignmentSubmissionForm').reset();

            $('assignmentSubmitPanel').classList.add('hidden');

            activeAssignment = null;

            toast('Assignment submitted.');

        } catch (e) {
            err(e);
        }
    });
}

async function viewSubmissions(assignmentId) {
    try {
        const { data, error } = await sb
            .from('assignment_submissions')
            .select(`
                answer,
                attachment_path,
                submitted_at,
                students(full_name,student_code)
            `)
            .eq('assignment_id', assignmentId)
            .order('submitted_at', { ascending: false });

        if (error) throw error;

        $('assignmentSubmissions').innerHTML = renderTable(
            ['Student', 'Student ID', 'Answer', 'File', 'Submitted'],
            (data || []).map(s => [
                safe(s.students?.full_name || '—'),
                safe(s.students?.student_code || '—'),
                safe(s.answer || ''),
                s.attachment_path
                    ? `<button type="button"
                        class="secondary"
                        data-subfile="${safe(s.attachment_path)}">
                        Open
                       </button>`
                    : '—',
                s.submitted_at
                    ? new Date(s.submitted_at).toLocaleString()
                    : '—'
            ])
        );

        $('assignmentSubmissions').querySelectorAll('[data-subfile]')
            .forEach(b => {
                b.onclick = () =>
                    downloadLink(b.dataset.subfile).catch(err);
            });

        $('assignmentSubmissions').scrollIntoView({
            behavior: 'smooth'
        });

    } catch (e) {
        err(e);
    }
}

if ($('refreshAssignments')) {
    $('refreshAssignments').onclick = () =>
        renderAssignments().catch(err);
}

/* SYLLABUS AND NOTES */

if ($('resourceForm')) {
    $('resourceForm').addEventListener('submit', async e => {
        e.preventDefault();

        try {
            const batch_id = $('resourceBatch').value;

            if (!batch_id) throw new Error('Select a batch.');

            const file = $('resourceFile').files[0];

            if (!file) throw new Error('Choose a file.');

            const file_path = await uploadFile(
                file,
                'learning-resources'
            );

            const { error } = await sb
                .from('learning_resources')
                .insert({
                    title: $('resourceTitle').value.trim(),
                    description: $('resourceDescription').value.trim(),
                    resource_type: $('resourceType').value,
                    batch_id,
                    academic_year: $('resourceYear').value.trim(),
                    file_path,
                    uploaded_by: user.id
                });

            if (error) throw error;

            $('resourceForm').reset();

            await renderResources();

            toast('Resource uploaded.');

        } catch (e) {
            err(e);
        }
    });
}

async function renderResources() {
    let q = sb
        .from('learning_resources')
        .select(`
            id,
            title,
            description,
            resource_type,
            batch_id,
            academic_year,
            file_path,
            created_at,
            batches(name)
        `)
        .order('created_at', { ascending: false });

    if (!isStaff()) {
        if (!student?.batch_id) {
            $('resourceList').textContent =
                'Your account is not linked to a batch.';
            return;
        }

        q = q.eq('batch_id', student.batch_id);
    }

    const filter = $('resourceFilter')?.value || 'all';

    if (filter !== 'all') {
        q = q.eq('resource_type', filter);
    }

    const { data, error } = await q;

    if (error) throw error;

    $('resourceList').innerHTML = (data || []).map(r => `
        <article class="panel">
            <h3>${safe(r.title)}</h3>

            <p>${safe(r.description || '')}</p>

            <small>
                ${safe(r.resource_type)}
                • ${safe(r.batches?.name || '')}
                • ${safe(r.academic_year || '')}
            </small>

            <div class="toolbar">
                <button type="button"
                    class="primary"
                    data-resource-file="${safe(r.file_path)}">
                    Open / Download
                </button>
            </div>
        </article>
    `).join('') || '<p class="muted">No learning materials available.</p>';

    $('resourceList').querySelectorAll('[data-resource-file]')
        .forEach(b => {
            b.onclick = () =>
                downloadLink(b.dataset.resourceFile).catch(err);
        });
}

if ($('refreshResources')) {
    $('refreshResources').onclick = () =>
        renderResources().catch(err);
}

if ($('resourceFilter')) {
    $('resourceFilter').onchange = () =>
        renderResources().catch(err);
}

/* EXAMINATIONS */

if ($('examForm')) {
    $('examForm').addEventListener('submit', async e => {
        e.preventDefault();

        try {
            const { data, error } = await sb
                .from('exams')
                .insert({
                    title: $('examTitle').value.trim(),
                    type: $('examType').value,
                    duration_minutes:
                        Number($('examDuration').value) || 30,
                    batch_id: $('examBatch').value || null,
                    instructions: $('examInstructions').value.trim(),
                    is_published: false,
                    created_by: user.id
                })
                .select()
                .single();

            if (error) throw error;

            $('examForm').reset();

            await renderExams();
            await populateQuestionExams();

            toast('Test created. Add questions, then publish it.');

        } catch (e) {
            err(e);
        }
    });
}

async function populateQuestionExams() {
    if (!$('questionExam')) return;

    const { data, error } = await sb
        .from('exams')
        .select('id,title')
        .order('created_at', { ascending: false });

    if (error) throw error;

    setOptions(
        'questionExam',
        data || [],
        x => x.title,
        'Select Exam'
    );
}

if ($('questionType')) {
    $('questionType').onchange = () => {
        $('mcqFields')?.classList.toggle(
            'hidden',
            $('questionType').value !== 'mcq'
        );
    };
}

if ($('questionForm')) {
    $('questionForm').addEventListener('submit', async e => {
        e.preventDefault();

        try {
            const exam_id = $('questionExam').value;

            if (!exam_id) throw new Error('Select an exam.');

            const type = $('questionType').value;

            const options = type === 'mcq' ? {
                A: $('optA').value.trim(),
                B: $('optB').value.trim(),
                C: $('optC').value.trim(),
                D: $('optD').value.trim()
            } : {};

            if (type === 'mcq' && Object.values(options).some(x => !x)) {
                throw new Error('Fill all four MCQ options.');
            }

            const { error } = await sb.from('questions').insert({
                exam_id,
                type,
                prompt: $('questionText').value.trim(),
                options,
                correct_answer:
                    type === 'mcq' ? $('correct').value : null,
                marks: Number($('questionMarks').value) || 1
            });

            if (error) throw error;

            $('questionForm').reset();

            toast('Question added.');

        } catch (e) {
            err(e);
        }
    });
}

async function renderExams() {
    let q = sb
        .from('exams')
        .select(`
            id,
            title,
            type,
            duration_minutes,
            batch_id,
            instructions,
            is_published,
            created_at,
            batches(name)
        `)
        .order('created_at', { ascending: false });

    if (!isAdmin()) {
        if (!student?.batch_id) {
            $('examList').textContent =
                'Your account is not linked to a batch.';
            return;
        }

        q = q
            .eq('batch_id', student.batch_id)
            .eq('is_published', true);
    }

    const { data, error } = await q;

    if (error) throw error;

    $('examList').innerHTML = (data || []).map(x => `
        <article class="panel">
            <h3>${safe(x.title)}</h3>

            <p>
                ${safe(x.type)}
                • ${safe(x.duration_minutes)} minutes
                • ${safe(x.batches?.name || 'All batches')}
            </p>

            ${isAdmin() ? `
                <p>Status: ${x.is_published ? 'Published' : 'Draft'}</p>

                <div class="toolbar">
                    <button type="button"
                        class="secondary"
                        data-toggle-exam="${x.id}"
                        data-published="${x.is_published}">
                        ${x.is_published ? 'Unpublish' : 'Publish'}
                    </button>

                    <button type="button"
                        class="secondary"
                        data-delete-exam="${x.id}">
                        Delete
                    </button>
                </div>
            ` : `
                <button type="button"
                    class="primary"
                    data-start-exam="${x.id}">
                    Start test
                </button>
            `}
        </article>
    `).join('') || '<p class="muted">No examinations available.</p>';

    $('examList').querySelectorAll('[data-toggle-exam]')
        .forEach(b => {
            b.onclick = async () => {
                try {
                    const { error } = await sb
                        .from('exams')
                        .update({
                            is_published: b.dataset.published !== 'true'
                        })
                        .eq('id', b.dataset.toggleExam);

                    if (error) throw error;

                    await renderExams();

                    toast('Exam publication updated.');

                } catch (e) {
                    err(e);
                }
            };
        });

    $('examList').querySelectorAll('[data-delete-exam]')
        .forEach(b => {
            b.onclick = async () => {
                if (!confirm('Delete this exam?')) return;

                try {
                    const { error } = await sb
                        .from('exams')
                        .delete()
                        .eq('id', b.dataset.deleteExam);

                    if (error) throw error;

                    await renderExams();

                    toast('Exam deleted.');

                } catch (e) {
                    err(e);
                }
            };
        });

    $('examList').querySelectorAll('[data-start-exam]')
        .forEach(b => {
            b.onclick = () =>
                startExam(b.dataset.startExam).catch(err);
        });

    if (isAdmin()) {
        await populateQuestionExams();
    }
}

async function startExam(examId) {
    if (!student) {
        throw new Error('Student account is not linked.');
    }

    const { data: exam, error: ee } = await sb
        .from('exams')
        .select('*')
        .eq('id', examId)
        .single();

    if (ee) throw ee;

    const { data: qs, error: qe } = await sb
        .from('questions')
        .select('*')
        .eq('exam_id', examId)
        .order('created_at');

    if (qe) throw qe;

    if (!qs?.length) {
        throw new Error('This exam has no questions yet.');
    }

    const { data: prior, error: pe } = await sb
        .from('exam_submissions')
        .select('id')
        .eq('exam_id', examId)
        .eq('student_id', student.id)
        .maybeSingle();

    if (pe) throw pe;

    if (prior) {
        throw new Error('You have already submitted this test.');
    }

    currentExam = exam;
    examQuestions = qs;
    answers = {};
    questionIndex = 0;

    deadline =
        Date.now() + (Number(exam.duration_minutes) || 30) * 60000;

    $('takeExamTitle').textContent = exam.title;

    $('takeExamPanel').classList.remove('hidden');

    $('takeExamPanel').scrollIntoView({
        behavior: 'smooth'
    });

    renderQuestion();

    clearInterval(timerHandle);

    timerHandle = setInterval(() => {
        const left = Math.max(
            0,
            Math.ceil((deadline - Date.now()) / 1000)
        );

        $('examTimer').textContent =
            `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;

        if (left <= 0) {
            submitExamNow().catch(err);
        }
    }, 1000);
}

function renderQuestion() {
    const q = examQuestions[questionIndex];

    if (!q) return;

    $('examQuestion').innerHTML = `
        <p class="eyebrow">
            Question ${questionIndex + 1}
            of ${examQuestions.length}
            • ${safe(q.marks)} marks
        </p>

        <h3>${safe(q.prompt)}</h3>

        ${
            q.type === 'mcq'
                ? Object.entries(q.options || {}).map(([k, v]) => `
                    <label class="question-option">
                        <input
                            type="radio"
                            name="examAnswer"
                            value="${safe(k)}"
                            ${answers[q.id] === k ? 'checked' : ''}
                        >
                        <b>${safe(k)}.</b> ${safe(v)}
                    </label>
                `).join('')
                : `
                    <textarea id="programAnswer"
                        rows="10"
                        placeholder="Write your program here...">${safe(answers[q.id] || '')}</textarea>
                `
        }
    `;

    $('nextQuestion').classList.toggle(
        'hidden',
        questionIndex === examQuestions.length - 1
    );

    $('submitExam').classList.toggle(
        'hidden',
        questionIndex !== examQuestions.length - 1
    );
}

function saveCurrentAnswer() {
    const q = examQuestions[questionIndex];

    if (!q) return;

    if (q.type === 'mcq') {
        answers[q.id] =
            document.querySelector('input[name="examAnswer"]:checked')
                ?.value || '';
    } else {
        answers[q.id] = $('programAnswer')?.value || '';
    }
}

if ($('nextQuestion')) {
    $('nextQuestion').onclick = () => {
        saveCurrentAnswer();

        if (questionIndex < examQuestions.length - 1) {
            questionIndex++;
            renderQuestion();
        }
    };
}

if ($('submitExam')) {
    $('submitExam').onclick = () =>
        submitExamNow().catch(err);
}

async function submitExamNow() {
    if (!currentExam) return;

    saveCurrentAnswer();

    clearInterval(timerHandle);

    const total = examQuestions.reduce(
        (s, q) => s + (Number(q.marks) || 0),
        0
    );

    let score = 0;

    examQuestions.forEach(q => {
        if (
            q.type === 'mcq' &&
            String(answers[q.id] || '').toUpperCase() ===
            String(q.correct_answer || '').toUpperCase()
        ) {
            score += Number(q.marks) || 0;
        }
    });

    const { error } = await sb.from('exam_submissions').insert({
        exam_id: currentExam.id,
        student_id: student.id,
        answers,
        score,
        max_score: total
    });

    if (error) throw error;

    $('takeExamPanel').classList.add('hidden');

    currentExam = null;

    toast(`Test submitted. Your auto-graded score: ${score}/${total}`);

    await renderMarks();
}

/* INITIAL SESSION */

(async () => {
    try {
        const {
            data: { session }
        } = await sb.auth.getSession();

        if (session) {
            await boot();
        }

    } catch (e) {
        err(e);
    }
})();
