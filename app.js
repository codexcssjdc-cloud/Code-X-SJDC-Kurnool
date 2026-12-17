/* =========================================================
   CODE-X MANAGEMENT PORTAL
   Supabase JS v2
   Admin / Trainer / Student
========================================================= */

const cfg = window.CODEX_CONFIG || {};

if (!window.supabase) {
    throw new Error('Supabase library did not load.');
}

if (!cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY) {
    throw new Error('Configure Supabase URL and Anon Key in config.js');
}

const sb = window.supabase.createClient(
    cfg.SUPABASE_URL,
    cfg.SUPABASE_ANON_KEY
);

const $ = id => document.getElementById(id);
const BUCKET = 'codex-learning';

let user = null;
let profile = null;
let student = null;

let attendanceRows = [];
let attendanceHistoryRows = [];
let excelRows = [];

let activeAssignment = null;

let examQuestions = [];
let currentExam = null;
let questionIndex = 0;
let answers = {};
let timerHandle = null;
let examDeadline = 0;
let examSubmitting = false;

let authMode = 'login';
let initialized = false;

/* =========================================================
   COMMON FUNCTIONS
========================================================= */

function safe(value) {
    return String(value ?? '').replace(/[&<>"']/g, c => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    }[c]));
}

function escapeHTML(value) {
    return safe(value);
}

function today() {
    return new Date().toISOString().slice(0, 10);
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

function setOptions(id, rows, labelFn, placeholder = 'Select Batch') {
    const el = $(id);
    if (!el) return;

    const oldValue = el.value;

    el.innerHTML = '';

    const first = document.createElement('option');
    first.value = '';
    first.textContent = placeholder;
    el.appendChild(first);

    (rows || []).forEach(row => {
        const option = document.createElement('option');
        option.value = row.id;
        option.textContent = labelFn(row);
        el.appendChild(option);
    });

    if ((rows || []).some(row => row.id === oldValue)) {
        el.value = oldValue;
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
                ${rows.length ? rows.map(row => `
                    <tr>${row.map(value => `<td>${value ?? ''}</td>`).join('')}</tr>
                `).join('') : `
                    <tr>
                        <td colspan="${headers.length}" class="muted">
                            No records found.
                        </td>
                    </tr>
                `}
            </tbody>
        </table>
    `;
}

function csvDownload(filename, rows) {
    if (!rows?.length) {
        toast('No records to export.');
        return;
    }

    const keys = Object.keys(rows[0]);

    const csv = [
        keys.join(','),
        ...rows.map(row =>
            keys.map(key =>
                '"' + String(row[key] ?? '').replace(/"/g, '""') + '"'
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
    const path = `${folder}/${user.id}/${Date.now()}-${clean}`;

    const { error } = await sb.storage
        .from(BUCKET)
        .upload(path, file);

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

/* =========================================================
   AUTHENTICATION
========================================================= */

function setAuthMode(mode) {
    authMode = mode;

    document.querySelectorAll('[data-auth]').forEach(button => {
        button.classList.toggle('active', button.dataset.auth === mode);
    });

    if ($('authName')) {
        $('authName').parentElement.classList.toggle(
            'hidden',
            mode === 'login'
        );
    }

    if ($('authSubmit')) {
        $('authSubmit').textContent =
            mode === 'login' ? 'Sign in' : 'Create student account';
    }
}

function setMessage(message) {
    if ($('authMessage')) {
        $('authMessage').textContent = message;
    }
}

document.querySelectorAll('[data-auth]').forEach(button => {
    button.addEventListener('click', () => {
        setAuthMode(button.dataset.auth);
    });
});

if ($('authForm')) {
    $('authForm').addEventListener('submit', async event => {
        event.preventDefault();

        setMessage('Please wait...');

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

                    if (linkError) throw linkError;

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
            }

        } catch (error) {
            setMessage(error.message || 'Authentication failed.');
        }
    });
}

if ($('logoutBtn')) {
    $('logoutBtn').addEventListener('click', async () => {
        const { error } = await sb.auth.signOut();

        if (error) {
            err(error);
            return;
        }

        location.reload();
    });
}

/* =========================================================
   APPLICATION BOOT
========================================================= */

async function boot() {
    const {
        data: { user: currentUser },
        error
    } = await sb.auth.getUser();

    if (error) throw error;
    if (!currentUser) return;

    user = currentUser;

    const { data: p, error: profileError } = await sb
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .single();

    if (profileError) throw profileError;

    profile = p;

    const { data: s, error: studentError } = await sb
        .from('students')
        .select('*,batches(name,academic_year)')
        .eq('user_id', user.id)
        .maybeSingle();

    if (studentError) throw studentError;

    student = s;

    $('authView')?.classList.add('hidden');
    $('appView')?.classList.remove('hidden');

    if ($('sideName')) {
        $('sideName').textContent = profile.full_name || user.email;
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
            ['Email', user.email],
            ['Role', profile.role],
            ['Student ID', student?.student_code || 'Not linked'],
            ['Batch', student?.batches?.name || 'Not assigned']
        ].map(([label, value]) => `
            <div>
                <small>${safe(label)}</small>
                <b>${safe(value || '—')}</b>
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
    } catch (error) {
        console.warn(error);
    }

    await showPage('overview');
}

/* =========================================================
   NAVIGATION
========================================================= */

async function showPage(name) {
    document.querySelectorAll('.page').forEach(page => {
        page.classList.add('hidden');
    });

    $('page-' + name)?.classList.remove('hidden');

    document.querySelectorAll('.nav-item').forEach(button => {
        button.classList.toggle('active', button.dataset.page === name);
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

document.querySelectorAll('.nav-item').forEach(button => {
    button.addEventListener('click', () => {
        showPage(button.dataset.page).catch(err);
    });
});

document.querySelectorAll('[data-goto]').forEach(button => {
    button.addEventListener('click', () => {
        showPage(button.dataset.goto).catch(err);
    });
});

/* =========================================================
   BATCH MANAGEMENT
========================================================= */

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

    if (!user) return;

    const { data, error } = await sb
        .from('batches')
        .select('id,name,academic_year')
        .order('name');

    if (error) {
        console.error('Batch loading error:', error);
        toast('Cannot load batches: ' + error.message);
        return;
    }

    ids.forEach(id => {
        const el = $(id);
        if (!el) return;

        setOptions(
            id,
            data || [],
            batch => batch.name +
                (batch.academic_year ? ` (${batch.academic_year})` : ''),
            '-- Select Batch --'
        );
    });
}

async function renderBatches() {
    const { data, error } = await sb
        .from('batches')
        .select('id,name,academic_year,created_at,students(count)')
        .order('created_at', { ascending: false });

    if (error) throw error;

    if ($('batchList')) {
        $('batchList').innerHTML = renderTable(
            ['Batch', 'Academic year', 'Students', 'Created'],
            (data || []).map(row => [
                safe(row.name),
                safe(row.academic_year || '—'),
                row.students?.[0]?.count || 0,
                row.created_at
                    ? new Date(row.created_at).toLocaleDateString()
                    : '—'
            ])
        );
    }
}

if ($('batchForm')) {
    $('batchForm').addEventListener('submit', async event => {
        event.preventDefault();

        try {
            if (!isAdmin()) {
                throw new Error('Only Admin can create batches.');
            }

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

        } catch (error) {
            err(error);
        }
    });
}

if ($('importBatchesBtn')) {
    $('importBatchesBtn').addEventListener('click', async () => {
        try {
            if (!isAdmin()) {
                throw new Error('Only Admin can import batches.');
            }

            const file = $('batchCsvFile').files[0];

            if (!file) throw new Error('Choose a CSV file.');

            const lines = (await file.text())
                .split(/\r?\n/)
                .filter(Boolean);

            const headers = lines.shift()
                .split(',')
                .map(x => x.trim().toLowerCase());

            const rows = lines.map(line => {
                const values = line.split(',');

                const obj = Object.fromEntries(
                    headers.map((header, index) => [
                        header,
                        values[index]?.trim()
                    ])
                );

                return {
                    name: obj.name || obj.batch_name,
                    academic_year: obj.academic_year || obj.year || null
                };
            }).filter(row => row.name);

            if (!rows.length) {
                throw new Error('No valid batch rows found.');
            }

            const { error } = await sb.from('batches').insert(rows);

            if (error) throw error;

            await loadBatches();
            await renderBatches();

            toast(`${rows.length} batches imported.`);

        } catch (error) {
            err(error);
        }
    });
}

/* =========================================================
   STUDENT MANAGEMENT
========================================================= */

async function renderStudents() {
    const { data, error } = await sb
        .from('students')
        .select('id,student_code,full_name,email,phone,batch_id,batches(name)')
        .order('full_name');

    if (error) throw error;

    if ($('studentList')) {
        $('studentList').innerHTML = renderTable(
            ['Student ID', 'Name', 'Email', 'Phone', 'Batch'],
            (data || []).map(row => [
                safe(row.student_code),
                safe(row.full_name),
                safe(row.email),
                safe(row.phone || '—'),
                safe(row.batches?.name || '—')
            ])
        );
    }
}

if ($('studentForm')) {
    $('studentForm').addEventListener('submit', async event => {
        event.preventDefault();

        try {
            if (!isAdmin()) {
                throw new Error('Only Admin can add student records.');
            }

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

        } catch (error) {
            err(error);
        }
    });
}

/* =========================================================
   EXCEL IMPORT AND EXPORT
========================================================= */

if ($('previewExcel')) {
    $('previewExcel').addEventListener('click', async () => {
        try {
            const file = $('studentExcel').files[0];

            if (!file) throw new Error('Choose an Excel file.');
            if (!window.XLSX) throw new Error('Excel library did not load.');

            const workbook = XLSX.read(
                await file.arrayBuffer(),
                { type: 'array' }
            );

            const sheet = workbook.Sheets[workbook.SheetNames[0]];

            excelRows = XLSX.utils.sheet_to_json(sheet, { defval: '' });

            if (!excelRows.length) {
                throw new Error('The Excel sheet is empty.');
            }

            $('excelPreview').innerHTML = renderTable(
                Object.keys(excelRows[0]),
                excelRows.slice(0, 10).map(row =>
                    Object.values(row).map(safe)
                )
            );

            $('importExcel').disabled = false;

            toast(`${excelRows.length} rows ready to import.`);

        } catch (error) {
            err(error);
        }
    });
}

if ($('importExcel')) {
    $('importExcel').addEventListener('click', async () => {
        try {
            if (!isAdmin()) {
                throw new Error('Only Admin can import students.');
            }

            const batchId = $('importBatch').value;

            if (!batchId) throw new Error('Select a batch.');
            if (!excelRows.length) throw new Error('Preview Excel first.');

            const rows = excelRows.map(row => ({
                student_code: String(
                    row.student_code || row.StudentID || row['Student ID'] || ''
                ).trim(),

                full_name: String(
                    row.full_name || row.name || row.Name || ''
                ).trim(),

                email: String(
                    row.email || row.Email || ''
                ).trim().toLowerCase(),

                phone: String(
                    row.phone || row.Phone || ''
                ).trim() || null,

                batch_id: batchId
            })).filter(row =>
                row.student_code && row.full_name && row.email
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

        } catch (error) {
            err(error);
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

        } catch (error) {
            err(error);
        }
    });
}

/* =========================================================
   ATTENDANCE MANAGEMENT
========================================================= */

if ($('loadAttendance')) {
    $('loadAttendance').addEventListener('click', async () => {
        try {
            if (!isStaff()) {
                throw new Error('Only Admin and Trainer can mark attendance.');
            }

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

            const { data: existing, error: attendanceError } = await sb
                .from('attendance')
                .select('student_id,status')
                .eq('date', date);

            if (attendanceError) throw attendanceError;

            const statusMap = Object.fromEntries(
                (existing || []).map(row => [
                    row.student_id,
                    row.status
                ])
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
                        ${attendanceRows.map(row => `
                            <tr data-student="${safe(row.id)}">
                                <td>${safe(row.full_name)}</td>
                                <td>${safe(row.student_code)}</td>
                                <td>
                                    <select class="att-status">
                                        <option value="present"
                                            ${statusMap[row.id] === 'present' ? 'selected' : ''}>
                                            Present
                                        </option>
                                        <option value="absent"
                                            ${statusMap[row.id] === 'absent' ? 'selected' : ''}>
                                            Absent
                                        </option>
                                        <option value="leave"
                                            ${statusMap[row.id] === 'leave' ? 'selected' : ''}>
                                            Leave
                                        </option>
                                    </select>
                                </td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            `;

            $('saveAttendance')?.classList.remove('hidden');

        } catch (error) {
            err(error);
        }
    });
}

if ($('saveAttendance')) {
    $('saveAttendance').addEventListener('click', async () => {
        try {
            if (!isStaff()) {
                throw new Error('Permission denied.');
            }

            const date = $('attendanceDate').value;

            if (!date) throw new Error('Choose a date.');

            for (const row of attendanceRows) {
                const status = document.querySelector(
                    `tr[data-student="${row.id}"] .att-status`
                )?.value || 'absent';

                const { data: found, error: findError } = await sb
                    .from('attendance')
                    .select('id')
                    .eq('student_id', row.id)
                    .eq('date', date)
                    .maybeSingle();

                if (findError) throw findError;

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
                            student_id: row.id,
                            date,
                            status,
                            marked_by: user.id
                        });

                    if (error) throw error;
                }
            }

            toast('Attendance saved.');

            await refreshStats();

        } catch (error) {
            err(error);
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
        (data || []).map(row => [
            safe(row.date),
            safe(row.status)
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

            const { data: students, error: studentError } = await sb
                .from('students')
                .select('id,student_code,full_name')
                .eq('batch_id', batch)
                .order('full_name');

            if (studentError) throw studentError;

            const { data: attendance, error } = await sb
                .from('attendance')
                .select('student_id,status')
                .eq('date', date);

            if (error) throw error;

            const map = Object.fromEntries(
                (attendance || []).map(row => [
                    row.student_id,
                    row.status
                ])
            );

            attendanceHistoryRows = (students || []).map(row => ({
                student_code: row.student_code,
                full_name: row.full_name,
                date,
                status: map[row.id] || 'Not marked'
            }));

            $('attendanceHistory').innerHTML = renderTable(
                ['Student ID', 'Student', 'Date', 'Status'],
                attendanceHistoryRows.map(row => [
                    safe(row.student_code),
                    safe(row.full_name),
                    safe(row.date),
                    safe(row.status)
                ])
            );

        } catch (error) {
            err(error);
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

/* =========================================================
   ASSIGNMENT MANAGEMENT
========================================================= */

async function renderAssignments() {
    const list = $('assignmentList');
    if (!list) return;

    list.innerHTML = '<p>Loading assignments...</p>';

    let query = sb
        .from('assignments')
        .select('*,batches(name)')
        .order('created_at', { ascending: false });

    if (!isStaff()) {
        if (!student?.batch_id) {
            list.innerHTML = '<p>Your account is not linked to a batch.</p>';
            return;
        }

        query = query
            .eq('status', 'active')
            .eq('batch_id', student.batch_id);
    }

    const { data, error } = await query;

    if (error) throw error;

    if (!data?.length) {
        list.innerHTML = '<p>No assignments available.</p>';
        return;
    }

    list.innerHTML = data.map(a => `
        <div class="data-card">
            <h3>${safe(a.title)}</h3>

            <p>${safe(a.description || '')}</p>

            <p>
                <strong>Batch:</strong>
                ${safe(a.batches?.name || '—')}
            </p>

            <p>
                <strong>Due date:</strong>
                ${safe(a.due_date || 'Not specified')}
            </p>

            ${isStaff() ? `
                <p>
                    <strong>Status:</strong>
                    ${a.status === 'active' ? 'Started' : 'Stopped'}
                </p>

                ${a.attachment_path ? `
                    <button type="button"
                        onclick="openAssignmentFile('${a.id}')">
                        Download Attachment
                    </button>
                ` : ''}

                <button type="button"
                    class="primary"
                    onclick="toggleAssignment('${a.id}','${a.status === 'active' ? 'stopped' : 'active'}')">
                    ${a.status === 'active' ? 'Stop Assignment' : 'Start Assignment'}
                </button>

                <button type="button"
                    onclick="viewAssignmentSubmissions('${a.id}')">
                    View Submissions
                </button>

                ${isAdmin() ? `
                    <button type="button"
                        class="danger"
                        onclick="deleteAssignment('${a.id}')">
                        Delete
                    </button>
                ` : ''}
            ` : `
                ${a.attachment_path ? `
                    <button type="button"
                        onclick="openAssignmentFile('${a.id}')">
                        Download Assignment
                    </button>
                ` : ''}

                <button type="button"
                    class="primary"
                    onclick="openAssignmentSubmit('${a.id}')">
                    Submit Assignment
                </button>
            `}
        </div>
    `).join('');
}

if ($('assignmentForm')) {
    $('assignmentForm').addEventListener('submit', async event => {
        event.preventDefault();

        try {
            if (!isStaff()) {
                throw new Error('Only Admin and Trainer can post assignments.');
            }

            const title = $('assignmentTitle').value.trim();
            const batchId = $('assignmentBatch').value;
            const dueDate = $('assignmentDue').value || null;
            const description = $('assignmentDescription').value.trim();
            const file = $('assignmentFile')?.files[0];

            if (!title || !batchId || !description) {
                throw new Error('Complete all required fields.');
            }

            let attachmentPath = null;

            if (file) {
                attachmentPath = await uploadFile(file, 'assignments');
            }

            const { error } = await sb.from('assignments').insert({
                title,
                batch_id: batchId,
                due_date: dueDate,
                description,
                attachment_path: attachmentPath,
                created_by: user.id,
                status: 'stopped'
            });

            if (error) throw error;

            $('assignmentForm').reset();

            await loadBatches();
            await renderAssignments();

            toast('Assignment created. Start it when ready.');

        } catch (error) {
            err(error);
        }
    });
}

async function toggleAssignment(id, newStatus) {
    try {
        if (!isStaff()) {
            throw new Error('Permission denied.');
        }

        if (!['active', 'stopped'].includes(newStatus)) {
            throw new Error('Invalid assignment status.');
        }

        const { error } = await sb
            .from('assignments')
            .update({ status: newStatus })
            .eq('id', id);

        if (error) throw error;

        toast(
            newStatus === 'active'
                ? 'Assignment started.'
                : 'Assignment stopped.'
        );

        await renderAssignments();

    } catch (error) {
        err(error);
    }
}

async function deleteAssignment(id) {
    try {
        if (!isAdmin()) {
            throw new Error('Only Admin can delete assignments.');
        }

        if (!confirm(
            'Delete this assignment and all its submissions?'
        )) return;

        const { error: submissionError } = await sb
            .from('assignment_submissions')
            .delete()
            .eq('assignment_id', id);

        if (submissionError) throw submissionError;

        const { error } = await sb
            .from('assignments')
            .delete()
            .eq('id', id);

        if (error) throw error;

        toast('Assignment deleted.');

        await renderAssignments();

        if ($('assignmentSubmissions')) {
            $('assignmentSubmissions').innerHTML = '';
        }

    } catch (error) {
        err(error);
    }
}

async function openAssignmentFile(id) {
    try {
        const { data, error } = await sb
            .from('assignments')
            .select('attachment_path')
            .eq('id', id)
            .single();

        if (error) throw error;
        if (!data.attachment_path) throw new Error('No attachment found.');

        await downloadLink(data.attachment_path);

    } catch (error) {
        err(error);
    }
}

async function openAssignmentSubmit(id) {
    try {
        if (isStaff() || !student) {
            throw new Error('Student account required.');
        }

        const { data, error } = await sb
            .from('assignments')
            .select('*')
            .eq('id', id)
            .eq('status', 'active')
            .eq('batch_id', student.batch_id)
            .single();

        if (error) throw error;

        const { data: previous, error: previousError } = await sb
            .from('assignment_submissions')
            .select('id')
            .eq('assignment_id', id)
            .eq('student_id', student.id)
            .maybeSingle();

        if (previousError) throw previousError;

        if (previous) {
            throw new Error('You have already submitted this assignment.');
        }

        activeAssignment = data;

        $('assignmentSubmitPanel')?.classList.remove('hidden');

        if ($('submitAssignmentTitle')) {
            $('submitAssignmentTitle').textContent = data.title;
        }

        if ($('submitAssignmentDue')) {
            $('submitAssignmentDue').textContent =
                data.due_date || 'No due date';
        }

        $('assignmentSubmitPanel')?.scrollIntoView({
            behavior: 'smooth'
        });

    } catch (error) {
        err(error);
    }
}

if ($('assignmentSubmissionForm')) {
    $('assignmentSubmissionForm').addEventListener('submit', async event => {
        event.preventDefault();

        try {
            if (!activeAssignment || !student) {
                throw new Error('Select an assignment first.');
            }

            const answer = $('assignmentAnswer').value.trim();
            const file = $('submissionFile')?.files[0];

            if (!answer && !file) {
                throw new Error('Enter an answer or attach a file.');
            }

            const { data: assignment, error: checkError } = await sb
                .from('assignments')
                .select('id,status,batch_id')
                .eq('id', activeAssignment.id)
                .single();

            if (checkError) throw checkError;

            if (
                assignment.status !== 'active' ||
                assignment.batch_id !== student.batch_id
            ) {
                throw new Error('This assignment is no longer available.');
            }

            let attachmentPath = null;

            if (file) {
                attachmentPath = await uploadFile(file, 'submissions');
            }

            const { error } = await sb
                .from('assignment_submissions')
                .insert({
                    assignment_id: activeAssignment.id,
                    student_id: student.id,
                    answer,
                    attachment_path: attachmentPath,
                    submitted_at: new Date().toISOString()
                });

            if (error) throw error;

            $('assignmentSubmissionForm').reset();
            $('assignmentSubmitPanel')?.classList.add('hidden');

            activeAssignment = null;

            toast('Assignment submitted successfully.');

            await renderAssignments();

        } catch (error) {
            err(error);
        }
    });
}

if ($('cancelAssignmentSubmit')) {
    $('cancelAssignmentSubmit').addEventListener('click', () => {
        activeAssignment = null;
        $('assignmentSubmitPanel')?.classList.add('hidden');
        $('assignmentSubmissionForm')?.reset();
    });
}

async function viewAssignmentSubmissions(id) {
    try {
        if (!isStaff()) throw new Error('Permission denied.');

        const container = $('assignmentSubmissions');
        if (!container) return;

        container.innerHTML = '<p>Loading submissions...</p>';

        const { data, error } = await sb
            .from('assignment_submissions')
            .select(`
                id,
                answer,
                attachment_path,
                submitted_at,
                students(full_name,student_code,email)
            `)
            .eq('assignment_id', id)
            .order('submitted_at', { ascending: false });

        if (error) throw error;

        if (!data?.length) {
            container.innerHTML = '<p>No submissions yet.</p>';
            return;
        }

        container.innerHTML = `
            <table>
                <thead>
                    <tr>
                        <th>Student</th>
                        <th>Student ID</th>
                        <th>Answer</th>
                        <th>Submitted</th>
                        <th>File</th>
                    </tr>
                </thead>
                <tbody>
                    ${data.map(row => `
                        <tr>
                            <td>${safe(row.students?.full_name || '—')}</td>
                            <td>${safe(row.students?.student_code || '—')}</td>
                            <td>${safe(row.answer || '—')}</td>
                            <td>
                                ${row.submitted_at
                                    ? new Date(row.submitted_at).toLocaleString()
                                    : '—'}
                            </td>
                            <td>
                                ${row.attachment_path ? `
                                    <button type="button"
                                        onclick="openSubmissionFile('${row.id}')">
                                        Download
                                    </button>
                                ` : '—'}
                            </td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        `;

        container.scrollIntoView({ behavior: 'smooth' });

    } catch (error) {
        err(error);
    }
}

async function openSubmissionFile(id) {
    try {
        if (!isStaff()) throw new Error('Permission denied.');

        const { data, error } = await sb
            .from('assignment_submissions')
            .select('attachment_path')
            .eq('id', id)
            .single();

        if (error) throw error;
        if (!data.attachment_path) throw new Error('No file attached.');

        await downloadLink(data.attachment_path);

    } catch (error) {
        err(error);
    }
}

if ($('refreshAssignments')) {
    $('refreshAssignments').addEventListener('click', () => {
        renderAssignments().catch(err);
    });
}

/* =========================================================
   SYLLABUS AND NOTES / LEARNING RESOURCES
========================================================= */

async function renderResources() {
    const container = $('resourceList');
    if (!container) return;

    container.innerHTML = '<p>Loading resources...</p>';

    let query = sb
        .from('learning_resources')
        .select('*,batches(name)')
        .order('created_at', { ascending: false });

    if (!isStaff()) {
        if (!student?.batch_id) {
            container.innerHTML = '<p>No batch linked to your account.</p>';
            return;
        }

        query = query.eq('batch_id', student.batch_id);
    }

    const filter = $('resourceFilter')?.value;

    if (filter && filter !== 'all') {
        query = query.eq('resource_type', filter);
    }

    const { data, error } = await query;

    if (error) throw error;

    if (!data?.length) {
        container.innerHTML = '<p>No resources available.</p>';
        return;
    }

    container.innerHTML = data.map(row => `
        <div class="data-card">
            <h3>${safe(row.title)}</h3>
            <p>${safe(row.description || '')}</p>
            <p><strong>Type:</strong> ${safe(row.resource_type)}</p>
            <p><strong>Batch:</strong> ${safe(row.batches?.name || '—')}</p>

            <button type="button"
                onclick="openResource('${row.id}')">
                Open / Download
            </button>

            ${isAdmin() ? `
                <button type="button"
                    class="danger"
                    onclick="deleteResource('${row.id}')">
                    Delete
                </button>
            ` : ''}
        </div>
    `).join('');
}

if ($('resourceForm')) {
    $('resourceForm').addEventListener('submit', async event => {
        event.preventDefault();

        try {
            if (!isStaff()) {
                throw new Error('Only Admin and Trainer can upload resources.');
            }

            const title = $('resourceTitle').value.trim();
            const description = $('resourceDescription')?.value.trim() || '';
            const batchId = $('resourceBatch').value;
            const type = $('resourceType').value;
            const file = $('resourceFile')?.files[0];

            if (!title || !batchId || !type || !file) {
                throw new Error('Complete all required fields.');
            }

            const filePath = await uploadFile(file, 'resources');

            const { error } = await sb.from('learning_resources').insert({
                title,
                description,
                resource_type: type,
                batch_id: batchId,
                file_path: filePath,
                uploaded_by: user.id
            });

            if (error) throw error;

            $('resourceForm').reset();

            await renderResources();

            toast('Resource uploaded.');

        } catch (error) {
            err(error);
        }
    });
}

async function openResource(id) {
    try {
        const { data, error } = await sb
            .from('learning_resources')
            .select('file_path')
            .eq('id', id)
            .single();

        if (error) throw error;
        if (!data.file_path) throw new Error('File not found.');

        await downloadLink(data.file_path);

    } catch (error) {
        err(error);
    }
}

async function deleteResource(id) {
    try {
        if (!isAdmin()) {
            throw new Error('Only Admin can delete resources.');
        }

        if (!confirm('Delete this resource?')) return;

        const { error } = await sb
            .from('learning_resources')
            .delete()
            .eq('id', id);

        if (error) throw error;

        toast('Resource deleted.');

        await renderResources();

    } catch (error) {
        err(error);
    }
}

if ($('resourceFilter')) {
    $('resourceFilter').addEventListener('change', () => {
        renderResources().catch(err);
    });
}

/* =========================================================
   EXAMS
========================================================= */

async function renderExams() {
    const list = $('examList');
    if (!list) return;

    list.innerHTML = '<p>Loading exams...</p>';

    let query = sb
        .from('exams')
        .select('*,batches(name)')
        .order('created_at', { ascending: false });

    if (!isStaff()) {
        if (!student?.batch_id) {
            list.innerHTML = '<p>No batch linked to your account.</p>';
            return;
        }

        query = query
            .eq('is_published', true)
            .eq('batch_id', student.batch_id);
    }

    const { data, error } = await query;

    if (error) throw error;

    if (!data?.length) {
        list.innerHTML = '<p>No exams available.</p>';
        return;
    }

    list.innerHTML = data.map(exam => `
        <div class="data-card">
            <h3>${safe(exam.title)}</h3>
            <p>Type: ${safe(exam.type || 'MCQ')}</p>
            <p>Batch: ${safe(exam.batches?.name || '—')}</p>
            <p>Duration: ${Number(exam.duration_minutes)} minutes</p>

            ${isStaff() ? `
                <p>Status: ${exam.is_published ? 'Started' : 'Stopped'}</p>

                <button type="button"
                    class="primary"
                    onclick="toggleExam('${exam.id}',${!exam.is_published})">
                    ${exam.is_published ? 'Stop Exam' : 'Start Exam'}
                </button>

                ${isAdmin() ? `
                    <button type="button"
                        class="danger"
                        onclick="deleteExam('${exam.id}')">
                        Delete
                    </button>
                ` : ''}
            ` : `
                <button type="button"
                    class="primary"
                    onclick="startExam('${exam.id}')">
                    Start Exam
                </button>
            `}
        </div>
    `).join('');
}

async function createExam(event) {
    event.preventDefault();

    if (!isStaff()) throw new Error('Permission denied.');

    const title = $('examTitle').value.trim();
    const type = $('examType').value;
    const duration = Number($('examDuration').value);
    const batchId = $('examBatch').value;
    const instructions = $('examInstructions').value.trim();

    if (!title || !duration || !batchId) {
        throw new Error('Complete all exam fields.');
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

    if (error) throw error;

    $('examForm').reset();

    await renderExams();

    toast('Exam created.');
}

async function toggleExam(id, publish) {
    try {
        if (!isStaff()) throw new Error('Permission denied.');

        const { error } = await sb
            .from('exams')
            .update({ is_published: publish })
            .eq('id', id);

        if (error) throw error;

        toast(publish ? 'Exam started.' : 'Exam stopped.');

        await renderExams();

    } catch (error) {
        err(error);
    }
}

async function deleteExam(id) {
    try {
        if (!isAdmin()) throw new Error('Only Admin can delete exams.');

        if (!confirm('Delete this exam and all its questions and submissions?')) {
            return;
        }

        const { error: submissionError } = await sb
            .from('exam_submissions')
            .delete()
            .eq('exam_id', id);

        if (submissionError) throw submissionError;

        const { error: questionError } = await sb
            .from('questions')
            .delete()
            .eq('exam_id', id);

        if (questionError) throw questionError;

        const { error } = await sb
            .from('exams')
            .delete()
            .eq('id', id);

        if (error) throw error;

        toast('Exam deleted.');

        await renderExams();

    } catch (error) {
        err(error);
    }
}

/* =========================================================
   EXAM QUESTIONS
========================================================= */

async function addQuestion(event) {
    event.preventDefault();

    if (!isStaff()) throw new Error('Permission denied.');

    const examId = $('questionExam').value;
    const type = $('questionType').value;
    const prompt = $('questionText').value.trim();
    const marks = Number($('questionMarks').value || 1);

    if (!examId || !prompt) {
        throw new Error('Select an exam and enter a question.');
    }

    let options = null;
    let correctAnswer = $('correct').value;

    if (type === 'mcq') {
        options = {
            A: $('optA').value.trim(),
            B: $('optB').value.trim(),
            C: $('optC').value.trim(),
            D: $('optD').value.trim()
        };

        if (!options.A || !options.B || !options.C || !options.D) {
            throw new Error('Enter all four options.');
        }

        if (!['A', 'B', 'C', 'D'].includes(correctAnswer)) {
            throw new Error('Select the correct answer.');
        }
    }

    const { error } = await sb.from('questions').insert({
        exam_id: examId,
        type,
        prompt,
        options,
        correct_answer: correctAnswer || null,
        marks
    });

    if (error) throw error;

    $('questionForm').reset();

    toast('Question added.');
}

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

/* =========================================================
   STUDENT TAKING EXAM
========================================================= */

async function startExam(examId) {
    try {
        if (!student) {
            throw new Error('Student profile not found.');
        }

        const { data: exam, error: examError } = await sb
            .from('exams')
            .select('*')
            .eq('id', examId)
            .eq('is_published', true)
            .single();

        if (examError) throw examError;

        if (exam.batch_id !== student.batch_id) {
            throw new Error('This exam is not assigned to your batch.');
        }

        const { data: previous, error: previousError } = await sb
            .from('exam_submissions')
            .select('id')
            .eq('exam_id', examId)
            .eq('student_id', student.id)
            .limit(1);

        if (previousError) throw previousError;

        if (previous?.length) {
            throw new Error('You have already submitted this exam.');
        }

        const { data: questions, error } = await sb
            .from('questions')
            .select('*')
            .eq('exam_id', examId)
            .order('created_at');

        if (error) throw error;

        if (!questions?.length) {
            throw new Error('No questions available.');
        }

        currentExam = exam;
        examQuestions = questions;
        questionIndex = 0;
        answers = {};

        $('takeExamPanel')?.classList.remove('hidden');

        if ($('takeExamTitle')) {
            $('takeExamTitle').textContent = exam.title;
        }

        examDeadline = Date.now() +
            Number(exam.duration_minutes) * 60000;

        renderExamQuestion();
        startExamTimer();

        $('takeExamPanel')?.scrollIntoView({ behavior: 'smooth' });

    } catch (error) {
        err(error);
    }
}

function renderExamQuestion() {
    const question = examQuestions[questionIndex];
    const container = $('examQuestion');

    if (!question || !container) return;

    let html = `
        <h3>Question ${questionIndex + 1} of ${examQuestions.length}</h3>
        <p>${safe(question.prompt)}</p>
        <p>Marks: ${Number(question.marks || 1)}</p>
    `;

    if (question.type === 'mcq') {
        const options = question.options || {};

        html += Object.entries(options).map(([key, value]) => `
            <label class="exam-option">
                <input type="radio"
                    name="examAnswer"
                    value="${safe(key)}"
                    ${answers[question.id] === key ? 'checked' : ''}>
                ${safe(key)}. ${safe(value)}
            </label>
        `).join('');

    } else {
        html += `
            <textarea id="writtenAnswer"
                rows="5"
                placeholder="Enter your answer...">${safe(answers[question.id] || '')}</textarea>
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
    if (!currentExam) return;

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
            submitExam();
        }
    }, 1000);
}

async function submitExam() {
    if (!currentExam || !student || examSubmitting) return;

    examSubmitting = true;
    clearInterval(timerHandle);

    try {
        let score = 0;
        let maxScore = 0;

        examQuestions.forEach(question => {
            const marks = Number(question.marks || 1);
            maxScore += marks;

            if (
                question.type === 'mcq' &&
                answers[question.id] === question.correct_answer
            ) {
                score += marks;
            }
        });

        const { error } = await sb.from('exam_submissions').insert({
            exam_id: currentExam.id,
            student_id: student.id,
            answers,
            score,
            max_score: maxScore,
            submitted_at: new Date().toISOString()
        });

        if (error) throw error;

        toast(`Exam submitted. MCQ score: ${score}/${maxScore}`);

        currentExam = null;
        examQuestions = [];
        answers = {};

        $('takeExamPanel')?.classList.add('hidden');

        await renderExams();

    } catch (error) {
        err(error);

    } finally {
        examSubmitting = false;
    }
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
        renderExams().catch(err);
    });
}

/* =========================================================
   MARKS AND RESULTS
========================================================= */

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

        if ($('marksDescription')) {
            $('marksDescription').textContent =
                'Results from all students.';
        }

        $('marksList').innerHTML = renderTable(
            ['Student', 'Student ID', 'Exam', 'Score', 'Maximum', 'Submitted'],
            (data || []).map(row => [
                safe(row.students?.full_name || '—'),
                safe(row.students?.student_code || '—'),
                safe(row.exams?.title || '—'),
                safe(row.score),
                safe(row.max_score),
                row.submitted_at
                    ? new Date(row.submitted_at).toLocaleString()
                    : '—'
            ])
        );

    } else {
        if (!student) {
            $('marksList').textContent = 'No student record linked.';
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
                'Only your personal results are shown.';
        }

        $('marksList').innerHTML = renderTable(
            ['Exam', 'Score', 'Maximum', 'Submitted'],
            (data || []).map(row => [
                safe(row.exams?.title || '—'),
                safe(row.score),
                safe(row.max_score),
                row.submitted_at
                    ? new Date(row.submitted_at).toLocaleString()
                    : '—'
            ])
        );
    }
}

/* =========================================================
   DASHBOARD AND STATISTICS
========================================================= */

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

async function loadMySummary() {
    if (isStaff() || !student) return;

    const { data, error } = await sb
        .from('attendance')
        .select('status')
        .eq('student_id', student.id);

    if (error) throw error;

    const rows = data || [];
    const present = rows.filter(row => row.status === 'present').length;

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

    const { count, error: countError } = await sb
        .from('exam_submissions')
        .select('*', { count: 'exact', head: true })
        .eq('student_id', student.id);

    if (countError) throw countError;

    if ($('myResultCount')) {
        $('myResultCount').textContent = count ?? 0;
    }
}

/* =========================================================
   PAGE LOADER
========================================================= */

async function loadPage(name) {
    try {
        if (name === 'overview') {
            await loadMySummary();
        }

        if (name === 'batches') {
            await renderBatches();
        }

        if (name === 'students') {
            await renderStudents();
        }

        if (name === 'attendance') {
            if (isStaff()) {
                if ($('attendanceList') &&
                    !$('attendanceList').innerHTML.trim()) {
                    $('attendanceList').innerHTML =
                        'Select a batch and load students.';
                }
            } else {
                await renderMyAttendance();
            }
        }

        if (name === 'marks') {
            await renderMarks();
        }

        if (name === 'assignments') {
            await renderAssignments();
        }

        if (name === 'resources') {
            await renderResources();
        }

        if (name === 'exams') {
            await renderExams();
        }

    } catch (error) {
        err(error);
    }
}

/* =========================================================
   APPLICATION INITIALIZATION
========================================================= */

async function initializeApp() {
    if (initialized) return;

    initialized = true;

    try {
        const { data, error } = await sb.auth.getSession();

        if (error) throw error;

        if (data?.session) {
            await boot();
        } else {
            $('authView')?.classList.remove('hidden');
            $('appView')?.classList.add('hidden');
        }

    } catch (error) {
        console.error('Initialization error:', error);
        toast(error.message || 'Unable to initialize application.');
    }
}

sb.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT') {
        user = null;
        profile = null;
        student = null;

        $('appView')?.classList.add('hidden');
        $('authView')?.classList.remove('hidden');
    }
});

initializeApp();
