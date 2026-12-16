
/* =========================================================
   CODE-X MANAGEMENT PORTAL
   Configure public/config.js before use.
   ========================================================= */

const cfg = window.CODEX_CONFIG || {};

const sb = window.supabase.createClient(
    cfg.SUPABASE_URL || "",
    cfg.SUPABASE_ANON_KEY || ""
);

let user = null;
let profile = null;
let student = null;
let authMode = "login";

let currentExam = null;
let examQuestions = [];
let answers = {};
let questionIndex = 0;
let timerHandle = null;
let deadline = 0;

let excelRows = [];

const $ = id => document.getElementById(id);

const today = () => new Date().toISOString().slice(0, 10);


/* =========================================================
   COMMON FUNCTIONS
   ========================================================= */

function toast(msg) {
    const t = $("toast");

    if (!t) {
        alert(msg);
        return;
    }

    t.textContent = msg;
    t.classList.add("show");

    setTimeout(() => {
        t.classList.remove("show");
    }, 2800);
}

function notice(msg) {
    if (!$("notice")) return;

    $("notice").textContent = msg;
    $("notice").classList.remove("hidden");
}

function err(e) {
    console.error(e);
    toast(e.message || String(e));
}

function isAdmin() {
    return profile?.role === "admin";
}

function isTrainer() {
    return profile?.role === "trainer";
}

function canManageAttendance() {
    return isAdmin() || isTrainer();
}

function canViewAllResults() {
    return isAdmin() || isTrainer();
}

function safe(v) {
    return String(v ?? "").replace(/[&<>"']/g, c => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    }[c]));
}


/* =========================================================
   AUTHENTICATION
   ========================================================= */

function setAuthMode(mode) {
    authMode = mode;

    document.querySelectorAll(".tab").forEach(b => {
        b.classList.toggle("active", b.dataset.auth === mode);
    });

    if ($("authName")) {
        $("authName").parentElement.classList.toggle(
            "hidden",
            mode === "login"
        );
    }

    if ($("authSubmit")) {
        $("authSubmit").textContent =
            mode === "login"
                ? "Sign in"
                : "Create student account";
    }
}

document.querySelectorAll("[data-auth]").forEach(b => {
    b.addEventListener("click", () => {
        setAuthMode(b.dataset.auth);
    });
});

$("authForm").addEventListener("submit", async e => {
    e.preventDefault();

    $("authMessage").textContent = "Please wait…";

    try {
        const email = $("authEmail").value.trim();
        const password = $("authPassword").value;

        let result;

        if (authMode === "signup") {

            result = await sb.auth.signUp({
                email,
                password,
                options: {
                    data: {
                        full_name: $("authName").value.trim()
                    }
                }
            });

            if (result.error) throw result.error;

            $("authMessage").textContent =
                "Account created. If email confirmation is enabled, confirm your email and then sign in.";

            if (result.data.session) {
                await boot();
            }

        } else {

            result = await sb.auth.signInWithPassword({
                email,
                password
            });

            if (result.error) throw result.error;

            await boot();
        }

    } catch (e) {
        $("authMessage").textContent = e.message;
    }
});


$("logoutBtn").onclick = async () => {
    await sb.auth.signOut();
    location.reload();
};


/* =========================================================
   PAGE NAVIGATION
   ========================================================= */

function showPage(name) {

    document.querySelectorAll(".page").forEach(p => {
        p.classList.add("hidden");
    });

    $("page-" + name)?.classList.remove("hidden");

    document.querySelectorAll(".nav-item").forEach(b => {
        b.classList.toggle(
            "active",
            b.dataset.page === name
        );
    });

    if ($("pageTitle")) {
        $("pageTitle").textContent =
            name.charAt(0).toUpperCase() + name.slice(1);
    }

    /*
       Refresh batch dropdowns whenever the user opens
       Assignments, Syllabus, Notes or Resources.
    */

    const batchPages = [
        "assignments",
        "assignment",
        "resources",
        "resource",
        "syllabus",
        "notes"
    ];

    if (batchPages.includes(name)) {
        loadBatches();
    }

    loadPage(name);
}

document.querySelectorAll(".nav-item").forEach(b => {
    b.onclick = () => showPage(b.dataset.page);
});

document.querySelectorAll("[data-goto]").forEach(b => {
    b.onclick = () => showPage(b.dataset.goto);
});


/* =========================================================
   LOGIN SESSION / PORTAL INITIALIZATION
   ========================================================= */

async function boot() {

    const {
        data: { user: u },
        error
    } = await sb.auth.getUser();

    if (error || !u) return;

    user = u;

    const r = await sb
        .from("profiles")
        .select("*")
        .eq("id", user.id)
        .single();

    if (r.error) throw r.error;

    profile = r.data;

    const s = await sb
        .from("students")
        .select("*,batches(name)")
        .eq("user_id", user.id)
        .maybeSingle();

    if (s.error) throw s.error;

    student = s.data;

    $("authView").classList.add("hidden");
    $("appView").classList.remove("hidden");

    $("sideName").textContent =
        profile.full_name || user.email;

    $("welcomeName").textContent =
        (profile.full_name || "there").split(" ")[0];

    $("sideRole").textContent =
        isAdmin()
            ? "Administrator"
            : isTrainer()
                ? "Trainer"
                : "Student";

    $("topRole").textContent =
        isAdmin()
            ? "Admin Portal"
            : isTrainer()
                ? "Trainer Portal"
                : "Student Portal";

    $("avatar").textContent =
        (profile.full_name || "C")[0].toUpperCase();

    $("myProfile").innerHTML = [
        ["Name", profile.full_name],
        ["Email", user.email],
        ["Role", profile.role],
        ["Student ID", student?.student_code || "Not linked"],
        ["Batch", student?.batches?.name || "Not assigned"]
    ].map(([a, b]) => `
        <div>
            <small>${safe(a)}</small>
            <b>${safe(b || "—")}</b>
        </div>
    `).join("");

    document.querySelectorAll(".admin-only").forEach(el => {
        el.classList.toggle("hidden", !isAdmin());
    });

    document.querySelectorAll(".staff-only").forEach(el => {
        el.classList.toggle("hidden", !canManageAttendance());
    });

    document.querySelectorAll(".trainer-hide").forEach(el => {
        el.classList.toggle("hidden", isTrainer());
    });

    if ($("attendanceDate")) {
        $("attendanceDate").value = today();
    }

    /*
       Load batches even if the statistics request fails.
    */

    try {
        await refreshStats();
    } catch (e) {
        console.error("Statistics loading failed:", e);
    }

    await loadBatches();

    showPage("overview");
}


/* =========================================================
   DASHBOARD STATISTICS
   ========================================================= */

async function refreshStats() {

    const tables = [
        "students",
        "batches",
        "attendance",
        "exams"
    ];

    for (const t of tables) {

        let q = sb
            .from(t)
            .select("*", {
                count: "exact",
                head: true
            });

        if (!isAdmin() && t !== "exams") {

            if (t === "students") {
                q = q.eq("user_id", user.id);
            }

            else if (t === "attendance") {
                q = q.eq(
                    "student_id",
                    student?.id ||
                    "00000000-0000-0000-0000-000000000000"
                );
            }
        }

        const { count, error } = await q;

        if (error) {
            console.error("Statistics error:", error);
            continue;
        }

        const statId = "stat" + ({
            students: "Students",
            batches: "Batches",
            attendance: "Attendance",
            exams: "Exams"
        }[t]);

        if ($(statId)) {
            $(statId).textContent = count ?? 0;
        }
    }
}


/* =========================================================
   PAGE DATA LOADER
   ========================================================= */

async function loadPage(name) {

    try {

        if (name === "batches") {
            await renderBatches();
        }

        if (name === "students") {
            await renderStudents();
        }

        if (name === "attendance") {
            await renderMyAttendance();
        }

        if (name === "marks") {
            await renderMarks();
        }

        if (name === "exams") {
            await renderExams();
        }

    } catch (e) {
        err(e);
    }
}


/* =========================================================
   UPDATED BATCH DROPDOWN LOADER
   ========================================================= */

async function loadBatches() {

    const batchSelectIds = [
        "studentBatch",
        "attendanceBatch",
        "examBatch",
        "importBatch",
        "assignmentBatch",
        "resourceBatch",
        "historyBatch",
        "exportBatchSelect"
    ];

    /*
       Remember previous selections.
    */

    const previousValues = {};

    batchSelectIds.forEach(id => {

        const el = $(id);

        if (el) {
            previousValues[id] = el.value;

            el.innerHTML =
                '<option value="">Loading batches...</option>';
        }
    });

    try {

        if (!user) {
            throw new Error("Please sign in before loading batches.");
        }

        const { data, error } = await sb
            .from("batches")
            .select("id,name,academic_year")
            .order("name", {
                ascending: true
            });

        if (error) throw error;

        if (!data || data.length === 0) {

            batchSelectIds.forEach(id => {

                const el = $(id);

                if (el) {
                    el.innerHTML =
                        '<option value="">No batches found</option>';
                }
            });

            console.warn("No batches returned from Supabase.");

            return;
        }

        batchSelectIds.forEach(id => {

            const el = $(id);

            if (!el) return;

            const oldValue = previousValues[id];

            el.innerHTML = "";

            const defaultOption =
                document.createElement("option");

            defaultOption.value = "";
            defaultOption.textContent = "Select Batch";

            el.appendChild(defaultOption);

            data.forEach(batch => {

                const option =
                    document.createElement("option");

                option.value = batch.id;

                option.textContent =
                    batch.name +
                    (
                        batch.academic_year
                            ? " (" + batch.academic_year + ")"
                            : ""
                    );

                el.appendChild(option);
            });

            /*
               Restore selection if the batch still exists.
            */

            if (
                oldValue &&
                data.some(batch => batch.id === oldValue)
            ) {
                el.value = oldValue;
            }
        });

        console.log(
            "CODE-X batches loaded:",
            data.length
        );

    } catch (error) {

        console.error(
            "Unable to load batches:",
            error
        );

        batchSelectIds.forEach(id => {

            const el = $(id);

            if (el) {
                el.innerHTML =
                    '<option value="">Failed to load batches</option>';
            }
        });

        toast(
            "Unable to load batches: " +
            (error.message || "Unknown error")
        );
    }
}


/* =========================================================
   BATCH MANAGEMENT
   ========================================================= */

async function renderBatches() {

    const { data, error } = await sb
        .from("batches")
        .select("*,students(count)")
        .order("created_at", {
            ascending: false
        });

    if (error) throw error;

    $("batchList").innerHTML = table(
        [
            "Batch",
            "Academic year",
            "Students",
            "Created"
        ],

        (data || []).map(x => [
            safe(x.name),
            safe(x.academic_year || "—"),
            x.students?.[0]?.count || 0,
            new Date(x.created_at).toLocaleDateString()
        ])
    );
}

$("batchForm").onsubmit = async e => {

    e.preventDefault();

    try {

        const { error } = await sb
            .from("batches")
            .insert({
                name: $("batchName").value.trim(),
                academic_year: $("batchYear").value.trim()
            });

        if (error) throw error;

        $("batchForm").reset();

        await loadBatches();
        await renderBatches();
        await refreshStats();

        toast("Batch created");

    } catch (e) {
        err(e);
    }
};


/* =========================================================
   TABLE BUILDER
   ========================================================= */

function table(headers, rows) {

    return `
        <table>
            <thead>
                <tr>
                    ${headers.map(x => `<th>${x}</th>`).join("")}
                </tr>
            </thead>

            <tbody>
                ${
                    rows.length
                        ? rows.map(r => `
                            <tr>
                                ${r.map(x => `<td>${x ?? ""}</td>`).join("")}
                            </tr>
                        `).join("")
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


/* =========================================================
   STUDENT MANAGEMENT
   ========================================================= */

$("studentForm").onsubmit = async e => {

    e.preventDefault();

    try {

        const { error } = await sb
            .from("students")
            .insert({
                student_code: $("studentCode").value.trim(),
                full_name: $("studentName").value.trim(),
                email: $("studentEmail").value.trim().toLowerCase(),
                phone: $("studentPhone").value.trim(),
                batch_id: $("studentBatch").value
            });

        if (error) throw error;

        $("studentForm").reset();

        await renderStudents();
        await refreshStats();

        toast("Student record saved");

    } catch (e) {
        err(e);
    }
};


async function renderStudents() {

    const { data, error } = await sb
        .from("students")
        .select("*,batches(name)")
        .order("full_name");

    if (error) throw error;

    $("studentList").innerHTML = table(
        [
            "Student ID",
            "Name",
            "Email",
            "Batch"
        ],

        (data || []).map(s => [
            safe(s.student_code),
            safe(s.full_name),
            safe(s.email),
            safe(s.batches?.name || "—")
        ])
    );
}


$("exportStudents").onclick = async () => {

    const { data, error } = await sb
        .from("students")
        .select("student_code,full_name,email,phone")
        .order("full_name");

    if (error) return err(error);

    downloadCSV("codex-students.csv", data);
};


function downloadCSV(name, rows) {

    if (!rows?.length) {
        return toast("No data to export");
    }

    const keys = Object.keys(rows[0]);

    const csv = [
        keys.join(","),

        ...rows.map(r =>
            keys.map(k =>
                '"' +
                String(r[k] ?? "").replace(/"/g, '""') +
                '"'
            ).join(",")
        )

    ].join("\n");

    const a = document.createElement("a");

    a.href = URL.createObjectURL(
        new Blob([csv], {
            type: "text/csv"
        })
    );

    a.download = name;
    a.click();

    URL.revokeObjectURL(a.href);
}


/* =========================================================
   ATTENDANCE MANAGEMENT
   ========================================================= */

$("loadAttendance").onclick = async () => {

    try {

        const batchId = $("attendanceBatch").value;

        if (!batchId) {
            throw new Error("Please select a batch.");
        }

        const { data, error } = await sb
            .from("students")
            .select("id,student_code,full_name")
            .eq("batch_id", batchId)
            .order("full_name");

        if (error) throw error;

        const { data: existing, error: attendanceError } =
            await sb
                .from("attendance")
                .select("student_id,status")
                .eq("date", $("attendanceDate").value);

        if (attendanceError) throw attendanceError;

        const map = Object.fromEntries(
            (existing || []).map(x => [
                x.student_id,
                x.status
            ])
        );

        $("attendanceList").innerHTML = `
            <table>
                <thead>
                    <tr>
                        <th>Student</th>
                        <th>Student ID</th>
                        <th>Attendance</th>
                    </tr>
                </thead>

                <tbody>
                    ${(data || []).map(s => `
                        <tr data-student="${safe(s.id)}">
                            <td>${safe(s.full_name)}</td>

                            <td>${safe(s.student_code)}</td>

                            <td>
                                <select class="att-status">
                                    <option
                                        value="present"
                                        ${map[s.id] === "present" ? "selected" : ""}
                                    >
                                        Present
                                    </option>

                                    <option
                                        value="absent"
                                        ${map[s.id] === "absent" ? "selected" : ""}
                                    >
                                        Absent
                                    </option>

                                    <option
                                        value="leave"
                                        ${map[s.id] === "leave" ? "selected" : ""}
                                    >
                                        Leave
                                    </option>
                                </select>
                            </td>
                        </tr>
                    `).join("")}
                </tbody>
            </table>
        `;

        $("saveAttendance").classList.remove("hidden");

    } catch (e) {
        err(e