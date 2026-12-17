
/* =========================================================
   CODE-X MANAGEMENT PORTAL
   Supabase JS v2
   Admin / Trainer / Student
   ========================================================= */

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

/* ================= COMMON FUNCTIONS ================= */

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
    return String(profile?.role || '').trim().toLowerCase() === 'admin';
}

function isTrainer() {
    return String(profile?.role || '').trim().toLowerCase() === 'trainer';
}

function isStaff() {
    return isAdmin() || isTrainer();
}

function setMessage(message) {
    if ($('authMessage')) {
        $('authMessage').textContent = message;
    }
}

function setOptions(
    id,
    rows,
    labelFn,
    placeholder = 'Select Batch',
    keep = true
) {
    const el = $(id);

    if (!el) return;

    const old = keep ? el.value : '';

    el.innerHTML = '';

    const first = document.createElement('option');
    first.value = '';
    first.textContent = placeholder;

    el.appendChild(first);

    rows.forEach(row => {
        const op = document.createElement('option');

        op.value = row.id;
        op.textContent = labelFn(row);

        el.appendChild(op);
    });

    if (rows.some(r => r.id === old)) {
        el.value = old;
    }

    el.disabled = false;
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

/* ================= AUTHENTICATION ================= */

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

                const {
                    data: allowed,
                    error: lookupError
                } = await sb.from('students')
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
                        'Account created. Confirm your email, then sign in.'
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

/* ================= NAVIGATION ================= */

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
    b.addEventListener('click', () => showPage(b.dataset.page));
});

document.querySelectorAll('[data-goto]').forEach(b => {
    b.addEventListener('click', () => showPage(b.dataset.goto));
});

/* ================= APPLICATION START ================= */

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

/* ================= BATCHES ================= */

async function loadBatches() {
    const ids = [
        'studentBatch',
        'attendanceBatch',
        'examBatch',
        'importBatch',
        'assignmentBatch',
        'resourceBatch',
        'historyBatch',
        'exportBatchSelect'
    ];

    ids.forEach(id => {
        const el = $(id);

        if (el) {
            el.innerHTML = '<option value="">Loading batches...</option>';
            el.disabled = true;
        }
    });

    if (!user) return;

    const { data, error } = await sb
        .from('batches')
        .select('id,name,academic_year')
        .order('name', { ascending: true });

    if (error) {
        console.error('BATCH ERROR:', error);

        ids.forEach(id => {
            const el = $(id);

            if (el) {
                el.innerHTML =
                    '<option value="">Batch loading failed</option>';
                el.disabled = false;
            }
        });

        toast('Cannot load batches: ' + error.message);
        return;
    }

    if (!data || !data.length) {
        ids.forEach(id => {
            const el = $(id);

            if (el) {
                el.innerHTML =
                    '<option value="">No batches found</option>';
                el.disabled = false;
            }
        });

        return;
    }

    ids.forEach(id => {
        const el = $(id);

        if (!el) return;

        const previousValue = el.value;

        el.innerHTML = '<option value="">-- Select Batch --</option>';

        data.forEach(batch => {
            const option = document.createElement('option');

            option.value = batch.id;

            option.textContent =
                batch.name +
                (batch.academic_year
                    ? ' (' + batch.academic_year + ')'
                    : '');

            el.appendChild(option);
        });

        if (data.some(batch => batch.id === previousValue)) {
            el.value = previousValue;
        }

        el.disabled = false;
    });
}

async function refreshStats() {
    if (!isAdmin()) return;

    const tables = [
        ['students', 'statStudents'],
        ['batches', 'statBatches'],
        ['attendance', 'statAttendance'],
        ['exams', 'statExams']
    ];

    for (const [table, id] of tables) {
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
            (rows.length
                ? Math.round(present / rows.length * 100)
                : 0) + '%';
    }

    const { count } = await sb
        .from('exam_submissions')
        .select('*', { count: 'exact', head: true })
        .eq('student_id', student.id);

    if ($('myResultCount')) {
        $('myResultCount').textContent = count ?? 0;
    }
}

/* ================= BATCH MANAGEMENT ================= */

async function renderBatches() {
    const { data, error } = await sb
        .from('batches')
        .select('id,name,academic_year,created_at,students(count)')
        .order('created_at', { ascending: false });

    if (error) throw error;

    if ($('batchList')) {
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

        } catch (x) {
            err(x);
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

            const heads = lines.shift()
                .split(',')
                .map(x => x.trim().toLowerCase());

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

/* ================= STUDENT MANAGEMENT ================= */

async function renderStudents() {
    const { data, error } = await sb
        .from('students')
        .select('id,student_code,full_name,email,phone,batch_id,batches(name)')
        .order('full_name');

    if (error) throw error;

    if ($('studentList')) {
        $('studentList').innerHTML = renderTable(
            ['Student ID', 'Name', 'Email', 'Phone', 'Batch'],
            (data || []).map(s => [
                safe(s.student_code),
                safe(s.full_name),
                safe(s.email),
                safe(s.phone || '—'),
                safe(s.batches?.name || '—')
            ])
        );
    }
}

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

            const { error } = await sb.from('students').insert(row);

            if (error) throw error;

            $('studentForm').reset();

            await renderStudents();

            toast('Student record saved.');

        } catch (e) {
            err(e);
        }
    });
}

/* ================= EXCEL IMPORT ================= */

if ($('previewExcel')) {
    $('previewExcel').addEventListener('click', async () => {
        try {
            const file = $('studentExcel').files[0];

            if (!file) throw new Error('Choose an Excel file.');

            if (!window.XLSX) {
                throw new Error('Excel library did not load.');
            }

            const wb = XLSX.read(
                await file.arrayBuffer(),
                { type: 'array' }
            );

            const sheet = wb.Sheets[wb.SheetNames[0]];

            excelRows = XLSX.utils.sheet_to_json(
                sheet,
                { defval: '' }
            );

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

            toast(`${rows.length} students imported.`);

        } catch (e) {
            err(e);
        }
    });
}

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

/* ================= ATTENDANCE ================= */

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

/* ================= MARKS ================= */

async function renderMarks() {
    if (isStaff()) {
        const { data, error } = await sb
            .from('exam_submissions')
            .select('score,max_score,submitted_at,students(full_name,student_code),exams(title)')
            .order('submitted_at', { ascending: false });

        if (error) throw error;

        if ($('marksDescription')) {
            $('marksDescription').textContent =
                'Results from all students.';
        }

        $('marksList').innerHTML = renderTable(
            ['Student', 'Student ID', 'Exam', 'Score', 'Maximum', 'Submitted'],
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

        if ($('marksDescription')) {
            $('marksDescription').textContent =
                'Only your personal test results are shown.';
        }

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



if ($('resourceFilter'))
    $('resourceFilter').onchange = () => renderResources().catch(err);
/* =========================
   EXAM MANAGEMENT
========================= */

async function loadExams() {
    const list = $('examList');
    if (!list) return;

    list.innerHTML = '<p>Loading exams...</p>';

    let query = sb
        .from('exams')
        .select('*, batches(name)')
        .order('created_at', { ascending: false });

    if (!isStaff()) {
        query = query.eq('is_published', true);
    }

    const { data, error } = await query;

    if (error) throw error;

    if (!data || !data.length) {
        list.innerHTML = '<p>No exams available.</p>';
        return;
    }

    list.innerHTML = data.map(exam => {
        const status = exam.is_published ? 'Active' : 'Stopped';

        return `
        <div class="data-card">
            <h3>${escapeHTML(exam.title)}</h3>
            <p>Type: ${escapeHTML(exam.type || 'MCQ')}</p>
            <p>Batch: ${escapeHTML(exam.batches?.name || 'N/A')}</p>
            <p>Duration: ${Number(exam.duration_minutes || 0)} minutes</p>
            <p>Status: <strong>${status}</strong></p>

            ${isStaff() ? `
                <button class="primary"
                    onclick="toggleExam('${exam.id}', ${!exam.is_published})">
                    ${exam.is_published ? 'Stop Exam' : 'Start Exam'}
                </button>

                <button class="danger"
                    onclick="deleteExam('${exam.id}')">
                    Delete
                </button>
            ` : `
                <button class="primary"
                    ${!exam.is_published ? 'disabled' : ''}
                    onclick="startExam('${exam.id}')">
                    Start Exam
                </button>
            `}
        </div>`;
    }).join('');
}

async function createExam(event) {
    event.preventDefault();

    if (!isStaff()) {
        alert('Only Admin and Trainer can create exams.');
        return;
    }

    const title = $('examTitle')?.value.trim();
    const type = $('examType')?.value;
    const duration = Number($('examDuration')?.value);
    const batchId = $('examBatch')?.value;
    const instructions = $('examInstructions')?.value.trim();

    if (!title || !batchId || !duration) {
        alert('Please fill all required fields.');
        return;
    }

    const { error } = await sb.from('exams').insert({
        title,
        type,
        duration_minutes: duration,
        batch_id: batchId,
        instructions,
        is_published: false,
        created_by: user.id
    });

    if (error) {
        alert(error.message);
        return;
    }

    $('examForm').reset();
    alert('Exam created successfully.');
    await loadExams();
}

async function toggleExam(id, publish) {
    if (!isStaff()) return;

    const { error } = await sb
        .from('exams')
        .update({ is_published: publish })
        .eq('id', id);

    if (error) {
        alert(error.message);
        return;
    }

    alert(publish ? 'Exam started.' : 'Exam stopped.');
    await loadExams();
}

async function deleteExam(id) {
    if (!isAdmin()) {
        alert('Only Admin can delete exams.');
        return;
    }

    if (!confirm('Delete this exam and its questions and submissions?')) {
        return;
    }

    const { error: submissionError } = await sb
        .from('exam_submissions')
        .delete()
        .eq('exam_id', id);

    if (submissionError) {
        alert(submissionError.message);
        return;
    }

    const { error: questionError } = await sb
        .from('questions')
        .delete()
        .eq('exam_id', id);

    if (questionError) {
        alert(questionError.message);
        return;
    }

    const { error } = await sb
        .from('exams')
        .delete()
        .eq('id', id);

    if (error) {
        alert(error.message);
        return;
    }

    alert('Exam deleted successfully.');
    await loadExams();
}
/* =========================
   TAKE EXAM
========================= */

let examDeadline = 0;

async function startExam(examId) {
    if (!student) {
        alert('Student profile not found.');
        return;
    }

    const { data: exam, error: examError } = await sb
        .from('exams')
        .select('*')
        .eq('id', examId)
        .eq('is_published', true)
        .single();

    if (examError || !exam) {
        alert('Exam is unavailable.');
        return;
    }

    if (student.batch_id !== exam.batch_id) {
        alert('This exam is not assigned to your batch.');
        return;
    }

    const { data: previous } = await sb
        .from('exam_submissions')
        .select('id')
        .eq('exam_id', examId)
        .eq('student_id', student.id)
        .limit(1);

    if (previous?.length) {
        alert('You have already submitted this exam.');
        return;
    }

    const { data: questions, error } = await sb
        .from('questions')
        .select('*')
        .eq('exam_id', examId)
        .order('created_at');

    if (error) {
        alert(error.message);
        return;
    }

    if (!questions?.length) {
        alert('No questions are available.');
        return;
    }

    currentExam = exam;
    examQuestions = questions;
    questionIndex = 0;
    answers = {};

    const panel = $('takeExamPanel');
    if (panel) panel.classList.remove('hidden');

    if ($('takeExamTitle')) {
        $('takeExamTitle').textContent = exam.title;
    }

    if ($('examInstructions')) {
        // Do not overwrite the instructions input in the create form.
    }

    examDeadline = Date.now() + Number(exam.duration_minutes) * 60000;

    renderExamQuestion();
    startExamTimer();

    panel?.scrollIntoView({ behavior: 'smooth' });
}

function renderExamQuestion() {
    const question = examQuestions[questionIndex];
    const container = $('examQuestion');

    if (!question || !container) return;

    let html = `
        <h3>Question ${questionIndex + 1} of ${examQuestions.length}</h3>
        <p>${escapeHTML(question.prompt)}</p>
        <p>Marks: ${Number(question.marks || 1)}</p>
    `;

    if (question.type === 'mcq') {
        const options = question.options || {};

        html += Object.entries(options).map(([key, value]) => `
            <label class="exam-option">
                <input type="radio"
                    name="examAnswer"
                    value="${key}"
                    ${answers[question.id] === key ? 'checked' : ''}>
                ${key}. ${escapeHTML(value)}
            </label>
        `).join('');
    } else {
        html += `
            <textarea id="writtenAnswer"
                rows="5"
                placeholder="Enter your answer..."
            >${escapeHTML(answers[question.id] || '')}</textarea>
        `;
    }

    container.innerHTML = html;

    container.querySelectorAll('input[name="examAnswer"]').forEach(input => {
        input.addEventListener('change', () => {
            answers[question.id] = input.value;
        });
    });

    const written = $('writtenAnswer');

    if (written) {
        written.addEventListener('input', () => {
            answers[question.id] = written.value;
        });
    }

    if ($('nextQuestion')) {
        $('nextQuestion').textContent =
            questionIndex === examQuestions.length - 1
                ? 'Submit Exam'
                : 'Next Question';
    }
}

function nextExamQuestion() {
    const question = examQuestions[questionIndex];

    if (question.type !== 'mcq' && $('writtenAnswer')) {
        answers[question.id] = $('writtenAnswer').value;
    }

    if (questionIndex < examQuestions.length - 1) {
        questionIndex++;
        renderExamQuestion();
    } else {
        submitExam();
    }
}
/* =========================
   EXAM TIMER AND SUBMISSION
========================= */

function startExamTimer() {
    clearInterval(timerHandle);

    timerHandle = setInterval(() => {
        const remaining = Math.max(0, examDeadline - Date.now());

        const minutes = Math.floor(remaining / 60000);
        const seconds = Math.floor((remaining % 60000) / 1000);

        if ($('examTimer')) {
            $('examTimer').textContent =
                `${String(minutes).padStart(2, '0')}:` +
                `${String(seconds).padStart(2, '0')}`;
        }

        if (remaining <= 0) {
            clearInterval(timerHandle);
            alert('Time is over. Your exam is being submitted.');
            submitExam();
        }
    }, 1000);
}

async function submitExam() {
    if (!currentExam || !student) return;

    if (window.examSubmitting) return;
    window.examSubmitting = true;

    clearInterval(timerHandle);

    let score = 0;
    let maxScore = 0;

    examQuestions.forEach(question => {
        const marks = Number(question.marks || 1);
        maxScore += marks;

        if (question.type === 'mcq') {
            if (answers[question.id] === question.correct_answer) {
                score += marks;
            }
        }
    });

    const { error } = await sb
        .from('exam_submissions')
        .insert({
            exam_id: currentExam.id,
            student_id: student.id,
            answers,
            score,
            max_score: maxScore,
            submitted_at: new Date().toISOString()
        });

    window.examSubmitting = false;

    if (error) {
        alert('Submission failed: ' + error.message);
        return;
    }

    alert(
        `Exam submitted successfully!\n` +
        `Your MCQ score: ${score} / ${maxScore}\n` +
        `Written answers may require manual evaluation.`
    );

    currentExam = null;
    examQuestions = [];
    answers = {};

    if ($('takeExamPanel')) {
        $('takeExamPanel').classList.add('hidden');
    }

    await loadExams();
}
/* =========================
   EVENT LISTENERS
========================= */

if ($('examForm')) {
    $('examForm').addEventListener('submit', event => {
        createExam(event).catch(err);
    });
}

if ($('questionForm')) {
    $('questionForm').addEventListener('submit', event => {
        addQuestion(event).catch(err);
    });
}

if ($('nextQuestion')) {
    $('nextQuestion').addEventListener('click', nextExamQuestion);
}

if ($('submitExam')) {
    $('submitExam').addEventListener('click', () => {
        if (confirm('Are you sure you want to submit the exam?')) {
            submitExam();
        }
    });
}

if ($('refreshExams')) {
    $('refreshExams').addEventListener('click', () => {
        loadExams().catch(err);
    });
}

/* =========================
   APPLICATION STARTUP
========================= */

async function initializeApp() {
    try {
        const { data, error } = await sb.auth.getSession();

        if (error) throw error;

        if (data?.session) {
            user = data.session.user;
            await boot();
        } else {
            $('authScreen')?.classList.remove('hidden');
            $('app')?.classList.add('hidden');
        }
    } catch (error) {
        console.error('Initialization error:', error);
        alert(error.message || 'Unable to initialize the application.');
    }
}

sb.auth.onAuthStateChange(async (event, session) => {
    if (event === 'SIGNED_IN' && session) {
        user = session.user;

        try {
            await boot();
        } catch (error) {
            console.error(error);
        }
    }

    if (event === 'SIGNED_OUT') {
        user = null;
        profile = null;
        student = null;

        $('app')?.classList.add('hidden');
        $('authScreen')?.classList.remove('hidden');
    }
});

initializeApp();
