
/* =========================================================
   CODE-X MANAGEMENT PORTAL
   Supabase JavaScript v2
   Roles: ADMIN / TRAINER / STUDENT
   ========================================================= */

const cfg = window.CODEX_CONFIG || {};

if (!window.supabase) {
    throw new Error("Supabase library did not load.");
}

if (!cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY) {
    throw new Error("Please configure SUPABASE_URL and SUPABASE_ANON_KEY in config.js");
}

const sb = window.supabase.createClient(
    cfg.SUPABASE_URL,
    cfg.SUPABASE_ANON_KEY
);

/* ================= GLOBAL VARIABLES ================= */

let user = null;
let profile = null;
let student = null;
let batches = [];
let students = [];
let assignments = [];
let resources = [];
let exams = [];
let currentExam = null;
let examQuestions = [];
let questionIndex = 0;
let answers = {};
let timerHandle = null;
let examDeadline = 0;
let currentAssignmentId = null;

const $ = id => document.getElementById(id);

const escapeHTML = value =>
    String(value ?? "").replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[char]);

const message = (id, text, isError = false) => {
    const element = $(id);
    if (!element) return;

    element.textContent = text;
    element.style.color = isError ? "#dc2626" : "#16a34a";
};

const isAdmin = () => profile?.role === "admin";
const isTrainer = () => profile?.role === "trainer";
const isStaffRole = () => profile?.role === "staff";
const isStaff = () => isAdmin() || isTrainer() || isStaffRole();
const isStudent = () => profile?.role === "student";

/* ================= AUTHENTICATION ================= */

async function initApp() {
    const { data, error } = await sb.auth.getSession();

    if (error) {
        console.error(error);
        showLogin();
        return;
    }

    if (data.session) {
        user = data.session.user;

        try {
            await loadProfile();
        } catch (err) {
            console.error("Initial profile loading error:", err);
            showLogin();
            alert(err.message);
        }
    } else {
        showLogin();
    }

    sb.auth.onAuthStateChange(async (event, session) => {
        if (event === "SIGNED_OUT") {
            user = null;
            profile = null;
            student = null;
            showLogin();
        }
    });
}

/* ================= LOGIN AND APP DISPLAY ================= */

function showLogin() {
    const homeView = $("publicHome");
    const authView = $("authView");
    const appView = $("appView");

    if (homeView) {
        homeView.hidden = false;
        homeView.style.display = "block";
    }
    if (authView) {
        authView.hidden = true;
        authView.style.display = "none";
    }
    if (appView) {
        appView.hidden = true;
        appView.classList.add("hidden");
        appView.style.display = "none";
    }
}

function showAuth() {
    const homeView = $("publicHome");
    const authView = $("authView");
    const appView = $("appView");
    if (homeView) { homeView.hidden = true; homeView.style.display = "none"; }
    if (appView) { appView.hidden = true; appView.classList.add("hidden"); appView.style.display = "none"; }
    if (authView) { authView.hidden = false; authView.style.display = "grid"; authView.classList.remove("auth-enter"); void authView.offsetWidth; authView.classList.add("auth-enter"); }
    window.scrollTo({ top: 0, behavior: "smooth" });
}

function showApp() {
    const authView = $("authView");
    const appView = $("appView");

    if (!appView) {
        throw new Error(
            'HTML element with id="appView" was not found. Check index.html.'
        );
    }

    if (authView) {
        authView.hidden = true;
        authView.style.display = "none";
    }
    const homeView = $("publicHome");
    if (homeView) {
        homeView.hidden = true;
        homeView.style.display = "none";
    }

    // Remove the CSS .hidden class as well as the HTML hidden property.
    // The stylesheet uses display:none !important for .hidden.
    appView.classList.remove("hidden");
    appView.hidden = false;
    appView.style.display = "block";
    appView.classList.remove("dashboard-enter"); void appView.offsetWidth; appView.classList.add("dashboard-enter");

    // Always show the overview when the user first enters the portal.
    document.querySelectorAll(".page").forEach(section => {
        const isOverview = section.id === "page-overview";
        section.classList.toggle("hidden", !isOverview);
        section.hidden = !isOverview;
    });
}

async function login(email, password) {
    const { data, error } = await sb.auth.signInWithPassword({
        email: email.trim(),
        password
    });

    if (error) throw error;

    if (!data.user) {
        throw new Error("Supabase did not return a logged-in user.");
    }

    user = data.user;

    try {
        await loadProfile();
    } catch (profileError) {
        await sb.auth.signOut();

        user = null;
        profile = null;
        student = null;

        showLogin();

        throw profileError;
    }
}

/* ================= SIGNUP ================= */

async function signup(fullName, email, password) {
    const normalizedEmail = String(email || "").trim().toLowerCase();
    const normalizedName = String(fullName || "").trim();

    if (!normalizedName) throw new Error("Please enter your full name.");
    if (!normalizedEmail) throw new Error("Please enter your email address.");
    if (!password || password.length < 6) {
        throw new Error("Password must contain at least 6 characters.");
    }

    // No approved-student-list lookup here. Supabase Auth handles account creation.
    // The database handle_new_user trigger must create/link the profile and student row;
    // see signup-trigger-migration.sql supplied with this update.
    const { data, error } = await sb.auth.signUp({
        email: normalizedEmail,
        password,
        options: {
            data: {
                full_name: normalizedName
            }
        }
    });

    if (error) throw error;

    if (data.user && data.session) {
        user = data.user;
        await loadProfile();
        message("authMessage", "Account created successfully.");
    } else {
        message(
            "authMessage",
            "Account created. Check your email to confirm your address, then sign in."
        );
    }

    return data;
}

async function logout() {
    const { error } = await sb.auth.signOut();

    if (error) {
        alert(error.message);
    }
}

/* ================= PROFILE LOADING ================= */

async function loadProfile() {
    if (!user) {
        throw new Error("User session not found. Please sign in again.");
    }

    const { data, error } = await sb
        .from("profiles")
        .select("*")
        .eq("id", user.id)
        .maybeSingle();

    if (error) {
        console.error("Profile loading error:", error);

        throw new Error(
            "Unable to load your profile: " + error.message
        );
    }

    if (!data) {
        throw new Error(
            "Your profile was not found in public.profiles. Ask the administrator to create or link your profile."
        );
    }

    if (!["admin", "trainer", "staff", "student"].includes(data.role)) {
        throw new Error(
            "Invalid account role in public.profiles: " + data.role
        );
    }

    profile = data;
    student = null;

    if (isStudent()) {
        const { data: studentData, error: studentError } = await sb
            .from("students")
            .select("*")
            .eq("user_id", user.id)
            .maybeSingle();

        if (studentError) {
            console.error("Student record loading error:", studentError);

            throw new Error(
                "Unable to load your student record: " + studentError.message
            );
        }

        if (!studentData) {
            throw new Error(
                "Your account role is student, but no matching students.user_id record was found."
            );
        }

        student = studentData;
    }

    // Show home page immediately after profile verification.
    showApp();

    applyRolePermissions();

    // Secondary dashboard errors should not hide the home page.
    try {
        await loadDashboard();
    } catch (dashboardError) {
        console.error("Dashboard loading error:", dashboardError);

        alert(
            "You are signed in, but some dashboard data could not load: " +
            dashboardError.message
        );
    }

    return true;
}

/* ================= ROLE PERMISSIONS ================= */

function applyRolePermissions() {
    const setVisible = (selector, visible) => {
        document.querySelectorAll(selector).forEach(el => {
            el.hidden = !visible;
            el.classList.toggle("hidden", !visible);
        });
    };

    // Update both the HTML hidden property and the CSS utility class.
    // The .hidden rule uses !important, so changing only `hidden` is insufficient.
    setVisible(".admin-only", isAdmin());
    setVisible(".staff-only", isStaff());
    setVisible(".trainer-only", isTrainer());
    setVisible(".student-only", isStudent());

    if ($("sideName")) $("sideName").textContent = profile.full_name || user.email;
    if ($("sideRole")) $("sideRole").textContent = profile.role;
    if ($("avatar")) $("avatar").textContent = (profile.full_name || user.email || "C").charAt(0).toUpperCase();
    if ($("welcomeName")) $("welcomeName").textContent = profile.full_name || user.email;
    if ($("topRole")) $("topRole").textContent = `${profile.role} portal`;
}

/* ================= DASHBOARD ================= */

async function loadDashboard() {
    await loadBatches();

    if (isStaff()) {
        await Promise.all([
            loadStudents(),
            loadAssignments(),
            loadResources(),
            loadExams(),
            loadMarks()
        ]);
    }

    if (isStudent()) {
        await Promise.all([
            loadStudentAssignments(),
            loadStudentResources(),
            loadStudentExams(),
            loadStudentMarks()
        ]);
    }

    await loadOverview();
}

async function loadOverview() {
    if (!isStaff()) return;

    const queries = [
        sb.from("students").select("id", {
            count: "exact",
            head: true
        }),

        sb.from("batches").select("id", {
            count: "exact",
            head: true
        }),

        sb.from("attendance").select("id", {
            count: "exact",
            head: true
        }),

        sb.from("exams").select("id", {
            count: "exact",
            head: true
        })
    ];

    const results = await Promise.all(queries);

    const ids = [
        "statStudents",
        "statBatches",
        "statAttendance",
        "statExams"
    ];

    results.forEach((result, index) => {
        if (result.error) {
            console.error(result.error);
            return;
        }

        if ($(ids[index])) {
            $(ids[index]).textContent = result.count ?? 0;
        }
    });
}

/* ================= BATCH MANAGEMENT ================= */

async function loadBatches() {
    const { data, error } = await sb
        .from("batches")
        .select("id,name,academic_year,created_at")
        .order("created_at", {
            ascending: false
        });

    if (error) {
        console.error("Batch loading error:", error);
        throw error;
    }

    batches = data || [];

    populateStudentDirectoryBatch(batches);
    populateBatchSelects(batches);
    renderBatches();
}

function populateBatchSelects(list) {
    const ids = [
        "studentBatch",
        "attendanceBatch",
        "historyBatch",
        "assignmentBatch",
        "resourceBatch",
        "examBatch",
        "questionExam"
    ];

    ids.forEach(id => {
        const select = $(id);

        if (!select) return;

        const oldValue = select.value;

        const firstOption =
            select.options[0]?.outerHTML ||
            '<option value="">Select Batch</option>';

        select.innerHTML = firstOption;

        list.forEach(batch => {
            const option = document.createElement("option");

            option.value = batch.id;
            option.textContent = batch.name;

            select.appendChild(option);
        });

        if ([...select.options].some(o => o.value === oldValue)) {
            select.value = oldValue;
        }
    });
}

/* ================= STUDENT DIRECTORY BATCH FILTER ================= */

function populateStudentDirectoryBatch(list) {
    const select = $("studentDirectoryBatch");

    if (!select) return;

    const previousValue = select.value;

    select.innerHTML = '<option value="">All Batches</option>';

    (list || []).forEach(batch => {
        const option = document.createElement("option");

        option.value = batch.id;
        option.textContent = batch.name;

        select.appendChild(option);
    });

    if ([...select.options].some(
        option => option.value === previousValue
    )) {
        select.value = previousValue;
    }
}

/* ================= STUDENT MANAGEMENT ================= */

async function loadStudents() {
    const { data, error } = await sb
        .from("students")
        .select("*")
        .order("full_name");

    if (error) {
        console.error("Student loading error:", error);
        throw error;
    }

    students = data || [];

    await renderStudents();
}

async function renderStudents() {
    const container = $("studentList");

    if (!container) return;

    const selectedBatch =
        $("studentDirectoryBatch")?.value || "";

    let query = sb
        .from("students")
        .select("*")
        .order("full_name");

    if (selectedBatch) {
        query = query.eq("batch_id", selectedBatch);
    }

    const { data, error } = await query;

    if (error) {
        container.innerHTML =
            `<p class="error">${escapeHTML(error.message)}</p>`;

        console.error(error);
        return;
    }

    students = data || [];

    if (!students.length) {
        container.innerHTML =
            "<p>No students found for this batch.</p>";

        return;
    }

    container.innerHTML = `
        <table>
            <thead>
                <tr>
                    <th>Student ID</th>
                    <th>Name</th>
                    <th>Email</th>
                    <th>Phone</th>
                    <th>Batch</th>
                </tr>
            </thead>

            <tbody>
                ${students.map(s => {
        const batch = batches.find(
            b => b.id === s.batch_id
        );

        return `
                        <tr>
                            <td>${escapeHTML(s.student_code)}</td>
                            <td>${escapeHTML(s.full_name)}</td>
                            <td>${escapeHTML(s.email)}</td>
                            <td>${escapeHTML(s.phone)}</td>
                            <td>${escapeHTML(
            batch?.name || "Not assigned"
        )}</td>
                        </tr>
                    `;
    }).join("")}
            </tbody>
        </table>
    `;
}

async function addStudent(formData) {
    const { error } = await sb
        .from("students")
        .insert({
            student_code: formData.student_code,
            full_name: formData.full_name,
            email: formData.email,
            phone: formData.phone,
            batch_id: formData.batch_id
        });

    if (error) throw error;

    await loadStudents();
}

/* ================= BATCH RENDERING ================= */

function renderBatches() {
    const container = $("batchList");

    if (!container) return;

    container.innerHTML = batches.length
        ? batches.map(batch => `
            <div class="batch-card">
                <h3>${escapeHTML(batch.name)}</h3>

                <p>${escapeHTML(batch.academic_year || "")}</p>

                ${isAdmin() ? `
                    <button onclick="deleteBatch('${batch.id}')">
                        Delete
                    </button>
                ` : ""}
            </div>
        `).join("")
        : "<p>No batches available.</p>";
}

async function addBatch(name, academicYear) {
    if (!isAdmin()) {
        throw new Error("Only Admin can create batches.");
    }

    const { error } = await sb
        .from("batches")
        .insert({
            name: name.trim(),
            academic_year: academicYear.trim()
        });

    if (error) throw error;

    await loadBatches();
}

async function deleteBatch(id) {
    if (!isAdmin()) {
        return alert("Admin permission required.");
    }

    if (!confirm("Delete this batch?")) return;

    const { error } = await sb
        .from("batches")
        .delete()
        .eq("id", id);

    if (error) {
        alert(error.message);
        return;
    }

    await loadBatches();
    await loadStudents();
}

/* ================= ATTENDANCE ================= */

async function markAttendance(studentId, status) {
    if (!isStaff()) {
        alert("Permission denied.");
        return;
    }

    const today = new Date().toLocaleDateString("en-CA");

    const { error } = await sb
        .from("attendance")
        .upsert({
            student_id: studentId,
            date: today,
            status,
            marked_by: user.id
        }, {
            onConflict: "student_id,date"
        });

    if (error) {
        alert(error.message);
        return;
    }

    alert("Attendance saved.");
}

async function loadAttendance(batchId, date) {
    if (!isStaff()) return;

    let query = sb
        .from("attendance")
        .select("*,students(full_name,student_code,batch_id)")
        .eq("date", date);

    if (batchId) {
        query = query.eq("students.batch_id", batchId);
    }

    const { data, error } = await query;

    if (error) {
        console.error(error);
        alert(error.message);
        return;
    }

    renderAttendance(data || []);
}

function renderAttendance(records) {
    const container = $("attendanceList");

    if (!container) return;

    container.innerHTML = records.map(record => `
        <tr>
            <td>${escapeHTML(record.students?.student_code)}</td>
            <td>${escapeHTML(record.students?.full_name)}</td>
            <td>${escapeHTML(record.date)}</td>
            <td>${escapeHTML(record.status)}</td>
        </tr>
    `).join("");
}

/* ================= MANUAL MARKS ================= */
async function loadMarks() {
    if (!isStaff()) return;
    const { data, error } = await sb.from("student_marks")
        .select("*,students(full_name,student_code)")
        .order("assessment_date", { ascending: false });
    if (error) throw error;
    renderMarks(data || [], true);
    const select = $("marksStudent");
    if (select) {
        const selected = select.value;
        select.innerHTML = '<option value="">Select student</option>' + students.map(s =>
            `<option value="${escapeHTML(s.id)}">${escapeHTML(s.student_code)} — ${escapeHTML(s.full_name)}</option>`
        ).join("");
        if (students.some(s => s.id === selected)) select.value = selected;
    }
}

async function loadStudentMarks() {
    if (!student?.id) return;
    const { data, error } = await sb.from("student_marks").select("*")
        .eq("student_id", student.id).order("assessment_date", { ascending: false });
    if (error) { console.error("Marks loading error:", error); return; }
    renderMarks(data || [], false);
}

function renderMarks(rows, showStudent) {
    const container = $("marksList");
    if (!container) return;
    if (!rows.length) {
        container.innerHTML = '<p class="muted">No marks have been entered yet.</p>';
        return;
    }
    const canManage = showStudent && isStaff();
    container.innerHTML = `<table><thead><tr>${showStudent ? '<th>Student</th>' : ''}<th>Subject</th><th>Assessment</th><th>Marks</th><th>Percentage</th><th>Date</th>${canManage ? '<th>Actions</th>' : ''}</tr></thead><tbody>` +
        rows.map(r => {
            const pct = Number(r.max_marks) ? (Number(r.marks_obtained) / Number(r.max_marks) * 100).toFixed(1) : '0.0';
            return `<tr>${showStudent ? `<td>${escapeHTML(r.students?.student_code || '')} ${escapeHTML(r.students?.full_name || '')}</td>` : ''}<td>${escapeHTML(r.subject)}</td><td>${escapeHTML(r.assessment_name)}</td><td>${escapeHTML(r.marks_obtained)} / ${escapeHTML(r.max_marks)}</td><td>${pct}%</td><td>${escapeHTML(r.assessment_date)}</td>${canManage ? `<td class="marks-actions"><button type="button" class="secondary marks-action-btn" data-mark-action="edit" data-mark-id="${escapeHTML(r.id)}">Edit</button><button type="button" class="danger marks-action-btn" data-mark-action="delete" data-mark-id="${escapeHTML(r.id)}">Delete</button></td>` : ''}</tr>`;
        }).join("") + '</tbody></table>';
}

function resetMarksEditor() {
    const form = $("marksForm");
    if (!form) return;
    form.reset();
    $("marksRecordId").value = "";
    $("marksMaximum").value = 100;
    $("saveMarksButton").textContent = "Save marks";
    $("cancelMarksEdit")?.classList.add("hidden");
}

async function editStudentMarks(recordId) {
    if (!isStaff()) throw new Error("Staff permission required.");
    const { data, error } = await sb.from("student_marks").select("*").eq("id", recordId).single();
    if (error) throw error;
    $("marksRecordId").value = data.id;
    $("marksStudent").value = data.student_id;
    $("marksSubject").value = data.subject || "";
    $("marksAssessment").value = data.assessment_name || "";
    $("marksObtained").value = data.marks_obtained;
    $("marksMaximum").value = data.max_marks;
    $("marksDate").value = data.assessment_date || "";
    $("saveMarksButton").textContent = "Update marks";
    $("cancelMarksEdit")?.classList.remove("hidden");
    $("marksEntryPanel")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function deleteStudentMarks(recordId) {
    if (!isStaff()) throw new Error("Staff permission required.");
    if (!confirm("Delete this marks record? This action cannot be undone.")) return;
    const { error } = await sb.from("student_marks").delete().eq("id", recordId);
    if (error) throw error;
    if ($("marksRecordId").value === recordId) resetMarksEditor();
    await loadMarks();
    alert("Marks record deleted successfully.");
}

async function saveStudentMarks(form) {
    if (!isStaff()) throw new Error("Staff permission required.");
    const obtained = Number($("marksObtained").value);
    const maximum = Number($("marksMaximum").value);
    if (obtained < 0 || maximum <= 0 || obtained > maximum) throw new Error("Marks must be between 0 and the maximum marks.");
    const payload = {
        student_id: $("marksStudent").value,
        subject: $("marksSubject").value.trim(),
        assessment_name: $("marksAssessment").value.trim(),
        marks_obtained: obtained,
        max_marks: maximum,
        assessment_date: $("marksDate").value
    };
    const recordId = $("marksRecordId").value;
    const query = recordId
        ? sb.from("student_marks").update(payload).eq("id", recordId)
        : sb.from("student_marks").insert({ ...payload, entered_by: user.id });
    const { error } = await query;
    if (error) throw error;
    resetMarksEditor();
    await loadMarks();
}

/* ================= ASSIGNMENTS ================= */

async function loadAssignments() {
    if (!isStaff()) return;

    const { data, error } = await sb
        .from("assignments")
        .select("*")
        .order("created_at", {
            ascending: false
        });

    if (error) {
        console.error(error);
        throw error;
    }

    assignments = data || [];

    renderAssignments();
}

function renderAssignments() {
    const container = $("assignmentList");

    if (!container) return;

    container.innerHTML = assignments.map(a => `
        <div class="assignment-card">

            <h3>${escapeHTML(a.title)}</h3>

            <p>${escapeHTML(a.description)}</p>

            <p>
                Due: ${escapeHTML(a.due_date || "Not specified")}
            </p>

            <p>
                Status: ${a.is_active === false ? "Stopped" : "Active"}
            </p>

            ${isStaff() ? `
                <button onclick="toggleAssignment(
                    '${a.id}',
                    ${a.is_active === false}
                )">
                    ${a.is_active === false ? "Start" : "Stop"}
                </button>

                <button onclick="deleteAssignment('${a.id}')">
                    Delete
                </button>
            ` : ""}

        </div>
    `).join("");
}

async function createAssignment(
    title,
    description,
    batchId,
    dueDate
) {
    if (!isStaff()) {
        throw new Error("Permission denied.");
    }

    const { error } = await sb
        .from("assignments")
        .insert({
            title,
            description,
            batch_id: batchId,
            due_date: dueDate,
            created_by: user.id,
            is_active: true
        });

    if (error) throw error;

    await loadAssignments();
}

async function toggleAssignment(id, active) {
    if (!isStaff()) return;

    const { error } = await sb
        .from("assignments")
        .update({
            is_active: active
        })
        .eq("id", id);

    if (error) {
        alert(error.message);
        return;
    }

    await loadAssignments();
}

async function deleteAssignment(id) {
    if (!isStaff()) return;

    if (!confirm("Delete this assignment?")) return;

    const { error } = await sb
        .from("assignments")
        .delete()
        .eq("id", id);

    if (error) {
        alert(error.message);
        return;
    }

    await loadAssignments();
}

async function loadStudentAssignments() {
    if (!student?.batch_id) return;

    const { data, error } = await sb
        .from("assignments")
        .select("*")
        .eq("batch_id", student.batch_id)
        .eq("is_active", true)
        .order("created_at", {
            ascending: false
        });

    if (error) {
        console.error(error);
        return;
    }

    const container = $("assignmentList");

    if (!container) return;

    container.innerHTML = (data || []).map(a => `
        <div class="assignment-card">

            <h3>${escapeHTML(a.title)}</h3>

            <p>${escapeHTML(a.description)}</p>

            <p>
                Due: ${escapeHTML(a.due_date || "Not specified")}
            </p>
            <button type="button" onclick="openAssignmentSubmission('${a.id}', '${escapeHTML(a.title)}', '${escapeHTML(a.due_date || "")}')">Submit work</button>

        </div>
    `).join("");
}

/* ================= ASSIGNMENT SUBMISSIONS ================= */

function openAssignmentSubmission(id, title, dueDate) {
    currentAssignmentId = id;
    if ($("submitAssignmentTitle")) $("submitAssignmentTitle").textContent = title || "Submit Assignment";
    if ($("submitAssignmentDue")) $("submitAssignmentDue").textContent = dueDate ? `Due: ${dueDate}` : "";
    $("assignmentSubmitPanel")?.classList.remove("hidden");
    $("assignmentSubmitPanel")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function submitAssignment(assignmentId, answer) {
    if (!isStudent() || !student) {
        throw new Error("Student access required.");
    }

    const { error } = await sb
        .from("assignment_submissions")
        .upsert({
            assignment_id: assignmentId,
            student_id: student.id,
            answer
        }, {
            onConflict: "assignment_id,student_id"
        });

    if (error) throw error;

    alert("Assignment submitted.");
}

/* ================= SYLLABUS AND NOTES ================= */

async function loadResources() {
    if (!isStaff()) return;

    const { data, error } = await sb
        .from("learning_resources")
        .select("*")
        .order("created_at", {
            ascending: false
        });

    if (error) {
        console.error(error);
        throw error;
    }

    resources = data || [];

    renderResources();
}

function renderResources() {
    const container = $("resourceList");

    if (!container) return;

    container.innerHTML = resources.map(r => `
        <div class="resource-card">

            <h3>${escapeHTML(r.title)}</h3>

            <p>${escapeHTML(r.resource_type)}</p>

            <p>${escapeHTML(r.description)}</p>

            <p>
                ${escapeHTML(
        batches.find(b => b.id === r.batch_id)?.name || ""
    )}
            </p>

            ${r.file_path ? `
                <button onclick="downloadResource('${r.id}')">
                    Download
                </button>
            ` : ""}

        </div>
    `).join("");
}

async function createResource(
    title,
    description,
    type,
    batchId,
    file
) {
    if (!isStaff()) {
        throw new Error("Permission denied.");
    }

    let filePath = null;

    if (file) {
        const safeName = file.name.replace(
            /[^a-zA-Z0-9._-]/g,
            "_"
        );

        filePath = `${Date.now()}_${safeName}`;

        const { error: uploadError } = await sb.storage
            .from("learning-resources")
            .upload(filePath, file);

        if (uploadError) throw uploadError;
    }

    const { error } = await sb
        .from("learning_resources")
        .insert({
            title,
            description,
            resource_type: type,
            batch_id: batchId,
            file_path: filePath,
            uploaded_by: user.id
        });

    if (error) throw error;

    await loadResources();
}

async function downloadResource(id) {
    const resource = resources.find(r => r.id === id);

    if (!resource?.file_path) return;

    const { data, error } = await sb.storage
        .from("learning-resources")
        .createSignedUrl(resource.file_path, 3600);

    if (error) {
        alert(error.message);
        return;
    }

    window.open(data.signedUrl, "_blank", "noopener");
}

async function loadStudentResources() {
    if (!student?.batch_id) return;

    const { data, error } = await sb
        .from("learning_resources")
        .select("*")
        .eq("batch_id", student.batch_id)
        .order("created_at", {
            ascending: false
        });

    if (error) {
        console.error(error);
        return;
    }

    const container = $("resourceList");

    if (!container) return;

    container.innerHTML = (data || []).map(r => `
        <div class="resource-card">

            <h3>${escapeHTML(r.title)}</h3>

            <p>${escapeHTML(r.resource_type)}</p>

            <p>${escapeHTML(r.description)}</p>

            <button onclick="downloadStudentResource('${r.id}')">
                Download
            </button>

        </div>
    `).join("");
}

async function downloadStudentResource(id) {
    if (!student?.batch_id) return;

    const { data: resource, error: lookupError } = await sb
        .from("learning_resources")
        .select("file_path")
        .eq("id", id)
        .eq("batch_id", student.batch_id)
        .maybeSingle();

    if (lookupError || !resource?.file_path) {
        alert(lookupError?.message || "Resource not found.");
        return;
    }

    const { data, error } = await sb.storage
        .from("learning-resources")
        .createSignedUrl(resource.file_path, 3600);

    if (error) {
        alert(error.message);
        return;
    }

    window.open(data.signedUrl, "_blank", "noopener");
}

/* ================= EXAMS ================= */

async function loadExams() {
    if (!isStaff()) return;

    const { data, error } = await sb
        .from("exams")
        .select("*")
        .order("created_at", {
            ascending: false
        });

    if (error) {
        console.error(error);
        throw error;
    }

    exams = data || [];

    renderExams();
    const questionExam = $("questionExam");
    if (questionExam) {
        const selected = questionExam.value;
        questionExam.innerHTML = '<option value="">Select exam</option>' +
            exams.map(exam => `<option value="${escapeHTML(exam.id)}">${escapeHTML(exam.title)}</option>`).join("");
        if (exams.some(exam => exam.id === selected)) questionExam.value = selected;
    }
}

function renderExams() {
    const container = $("examList");

    if (!container) return;

    container.innerHTML = exams.map(exam => `
        <div class="exam-card">

            <h3>${escapeHTML(exam.title)}</h3>

            <p>${escapeHTML(exam.type)}</p>

            <p>
                ${escapeHTML(exam.duration_minutes)} minutes
            </p>

            <p>
                ${exam.is_published ? "Published" : "Stopped"}
            </p>

            <button onclick="toggleExam(
                '${exam.id}',
                ${!exam.is_published}
            )">
                ${exam.is_published ? "Stop" : "Start"}
            </button>

            <button class="secondary" onclick="setExamPassword('${exam.id}')">
                Set / Change Password
            </button>

            <button onclick="deleteExam('${exam.id}')">
                Delete
            </button>

        </div>
    `).join("");
}

async function createExam(
    title,
    type,
    duration,
    batchId,
    instructions,
    accessPassword
) {
    if (!isStaff()) {
        throw new Error("Permission denied.");
    }

    const { data: createdExam, error } = await sb
        .from("exams")
        .insert({
            title,
            type,
            duration_minutes: Number(duration),
            batch_id: batchId,
            instructions,
            is_published: false,
            created_by: user.id
        })
        .select("id")
        .single();

    if (error) throw error;

    if (String(accessPassword || "").trim()) {
        const { error: passwordError } = await sb.rpc("set_exam_password", {
            p_exam_id: createdExam.id,
            p_password: String(accessPassword).trim()
        });
        if (passwordError) throw passwordError;
    }

    await loadExams();
}

async function setExamPassword(examId) {
    if (!isStaff()) return;
    const password = prompt("Enter a new test password (minimum 4 characters):");
    if (password === null) return;
    if (password.trim().length < 4) return alert("Password must contain at least 4 characters.");
    const { error } = await sb.rpc("set_exam_password", {
        p_exam_id: examId,
        p_password: password.trim()
    });
    if (error) return alert("Could not set test password: " + error.message);
    alert("Test password updated.");
}

async function toggleExam(id, published) {
    if (!isStaff()) return;

    const { error } = await sb
        .from("exams")
        .update({
            is_published: published
        })
        .eq("id", id);

    if (error) {
        alert(error.message);
        return;
    }

    await loadExams();
}

async function deleteExam(id) {
    if (!isStaff()) {
        return alert("Staff permission required.");
    }

    if (!confirm("Delete this exam?")) return;

    const { error } = await sb
        .from("exams")
        .delete()
        .eq("id", id);

    if (error) {
        alert(error.message);
        return;
    }

    await loadExams();
}

async function loadStudentExams() {
    if (!student?.batch_id) return;

    const { data, error } = await sb
        .from("exams")
        .select("id,title,type,duration_minutes,batch_id,instructions,is_published,created_at")
        .eq("batch_id", student.batch_id)
        .eq("is_published", true)
        .order("created_at", {
            ascending: false
        });

    if (error) {
        console.error(error);
        return;
    }

    const container = $("examList");

    if (!container) return;

    container.innerHTML = (data || []).map(exam => `
        <div class="exam-card">

            <h3>${escapeHTML(exam.title)}</h3>

            <p>${escapeHTML(exam.type)}</p>

            <p>
                ${escapeHTML(exam.duration_minutes)} minutes
            </p>

            <button class="primary" onclick="startExam('${exam.id}')">
                Start Test
            </button>

        </div>
    `).join("");
}

/* ================= EXAM ATTEMPT ================= */

async function startExam(examId) {
    if (!isStudent()) return;

    const { data: exam, error: examError } = await sb
        .from("exams")
        .select("id,title,type,duration_minutes,batch_id,instructions,is_published,created_at")
        .eq("id", examId)
        .eq("batch_id", student.batch_id)
        .eq("is_published", true)
        .maybeSingle();

    if (examError || !exam) {
        alert(examError?.message || "Exam not available.");
        return;
    }

    const enteredPassword = prompt("Enter the test password provided by your Admin or Trainer:");
    if (enteredPassword === null) return;

    const { data: passwordOK, error: passwordError } = await sb.rpc("verify_exam_password", {
        p_exam_id: examId,
        p_password: enteredPassword
    });

    if (passwordError) {
        alert("Unable to verify test password. Ask your Admin to run the exam password SQL migration.");
        console.error(passwordError);
        return;
    }
    if (passwordOK !== true) {
        alert("Incorrect test password. Please try again.");
        return;
    }

    const { data: questions, error } = await sb
        .from("questions")
        .select("*")
        .eq("exam_id", examId)
        .order("created_at");

    if (error) {
        alert(error.message);
        return;
    }

    if (!questions?.length) {
        alert("No questions found.");
        return;
    }

    currentExam = exam;
    examQuestions = questions;
    questionIndex = 0;
    answers = {};

    examDeadline =
        Date.now() + Number(exam.duration_minutes) * 60000;

    const panel = $("takeExamPanel");

    if (panel) {
        panel.hidden = false;
        panel.classList.remove("hidden");
    }

    showQuestion();
    startExamTimer();
}

function showQuestion() {
    const question = examQuestions[questionIndex];
    const container = $("examQuestion");

    if (!question || !container) return;

    let answerHTML = "";

    if (question.type === "mcq") {
        let options = question.options || [];

        if (!Array.isArray(options)) {
            options = Object.values(options);
        }

        answerHTML = options.map(option => `
            <label>
                <input
                    type="radio"
                    name="examAnswer"
                    value="${escapeHTML(option)}"
                    ${answers[question.id] === option ? "checked" : ""}
                >
                ${escapeHTML(option)}
            </label>
        `).join("");

    } else {
        answerHTML = `
            <textarea
                id="examAnswerInput"
                rows="5"
                placeholder="Enter your answer"
            >${escapeHTML(answers[question.id] || "")}</textarea>
        `;
    }

    container.innerHTML = `
        <h3>
            Question ${questionIndex + 1}
            of ${examQuestions.length}
        </h3>

        <p>${escapeHTML(question.prompt)}</p>

        ${answerHTML}
    `;

    const next = $("nextQuestion");
    if (next) next.textContent = questionIndex === examQuestions.length - 1 ? "Finish" : "Next";
    if ($("takeExamTitle")) $("takeExamTitle").textContent = currentExam?.title || "Examination";
    if ($("submitExam")) $("submitExam").classList.toggle("hidden", questionIndex !== examQuestions.length - 1);
}

function saveCurrentAnswer() {
    const question = examQuestions[questionIndex];

    if (!question) return;

    if (question.type === "mcq") {
        const selected = document.querySelector(
            'input[name="examAnswer"]:checked'
        );

        if (selected) {
            answers[question.id] = selected.value;
        }

    } else {
        answers[question.id] =
            $("examAnswerInput")?.value || "";
    }
}

function nextQuestion() {
    saveCurrentAnswer();

    if (questionIndex < examQuestions.length - 1) {
        questionIndex++;
        showQuestion();
    } else {
        submitExam();
    }
}

function startExamTimer() {
    clearInterval(timerHandle);

    timerHandle = setInterval(() => {
        const remaining = Math.max(
            0,
            examDeadline - Date.now()
        );

        const seconds = Math.ceil(remaining / 1000);

        const display = $("examTimer");

        if (display) {
            display.textContent =
                `${Math.floor(seconds / 60)}:${String(
                    seconds % 60
                ).padStart(2, "0")}`;
        }

        if (remaining <= 0) {
            clearInterval(timerHandle);
            submitExam();
        }

    }, 1000);
}

async function submitExam() {
    if (!currentExam || !student) return;

    clearInterval(timerHandle);

    saveCurrentAnswer();

    const maxScore = examQuestions.reduce(
        (sum, question) =>
            sum + Number(question.marks || 0),
        0
    );

    let score = 0;

    examQuestions.forEach(question => {
        const answer = String(
            answers[question.id] ?? ""
        ).trim();

        const correct = String(
            question.correct_answer ?? ""
        ).trim();

        if (
            answer &&
            correct &&
            answer.toLowerCase() === correct.toLowerCase()
        ) {
            score += Number(question.marks || 0);
        }
    });

    const { error } = await sb
        .from("exam_submissions")
        .insert({
            exam_id: currentExam.id,
            student_id: student.id,
            answers,
            score,
            max_score: maxScore
        });

    if (error) {
        alert("Submission failed: " + error.message);
        return;
    }

    alert(
        `Exam submitted. Your score: ${score}/${maxScore}`
    );

    currentExam = null;
    examQuestions = [];
    answers = {};

    if ($("takeExamPanel")) $("takeExamPanel").classList.add("hidden");
    await loadStudentExams();
}

/* ================= EVENT LISTENERS ================= */

function setupEventListeners() {

    // Public home page / login navigation
    document.querySelectorAll("[data-open-login]").forEach(button => {
        button.addEventListener("click", showAuth);
    });
    document.querySelectorAll("[data-back-home]").forEach(button => {
        button.addEventListener("click", showLogin);
    });

    // Responsive public-site navigation
    document.querySelectorAll(".public-menu-toggle").forEach(toggle => {
        const nav = toggle.parentElement?.querySelector("nav");
        toggle.addEventListener("click", () => { const open = !nav?.classList.contains("mobile-open"); nav?.classList.toggle("mobile-open", open); toggle.classList.toggle("active", open); toggle.setAttribute("aria-expanded", String(open)); toggle.setAttribute("aria-label", open ? "Close menu" : "Open menu"); });
        nav?.querySelectorAll("a").forEach(link => link.addEventListener("click", () => { nav.classList.remove("mobile-open"); toggle.classList.remove("active"); toggle.setAttribute("aria-expanded", "false"); }));
    });

    // Login form
    $("authForm")?.addEventListener("submit", async event => {
        event.preventDefault();

        const button = $("authSubmit");

        if (button) { button.disabled = true; button.dataset.originalText = button.textContent; button.innerHTML = '<span class="login-spinner" aria-hidden="true"></span> Signing in…'; button.classList.add("is-loading"); }

        try {
            await login(
                $("authEmail").value,
                $("authPassword").value
            );

            message(
                "authMessage",
                "Login successful."
            );

        } catch (error) {
            console.error("Login error:", error);

            message(
                "authMessage",
                error.message,
                true
            );

        } finally {
            if (button) { button.disabled = false; button.textContent = button.dataset.originalText || "Sign In to Your Account"; button.classList.remove("is-loading"); }
        }
    });

    // Signup form
    $("signupForm")?.addEventListener("submit", async event => {
        event.preventDefault();

        try {
            await signup(
                $("authName").value,
                $("authEmail").value,
                $("authPassword").value
            );

        } catch (error) {
            message(
                "authMessage",
                error.message,
                true
            );
        }
    });

    // Logout
    $("logoutBtn")?.addEventListener(
        "click",
        logout
    );

    // Hamburger navigation drawer
    const menuToggle = $("menuToggle");
    const sidebar = $("sidebar");
    const sidebarBackdrop = $("sidebarBackdrop");
    const closeNavigation = () => {
        sidebar?.classList.remove("open");
        sidebarBackdrop?.classList.remove("show");
        menuToggle?.setAttribute("aria-expanded", "false");
        menuToggle?.setAttribute("aria-label", "Open navigation menu");
    };
    menuToggle?.addEventListener("click", () => {
        const opening = !sidebar?.classList.contains("open");
        sidebar?.classList.toggle("open", opening);
        sidebarBackdrop?.classList.toggle("show", opening);
        menuToggle.setAttribute("aria-expanded", String(opening));
        menuToggle.setAttribute("aria-label", opening ? "Close navigation menu" : "Open navigation menu");
    });
    sidebarBackdrop?.addEventListener("click", closeNavigation);
    sidebar?.querySelectorAll("[data-page], .website-management-link").forEach(item => {
        item.addEventListener("click", closeNavigation);
    });
    document.addEventListener("keydown", event => {
        if (event.key === "Escape") closeNavigation();
    });

    // Student directory batch filter
    $("studentDirectoryBatch")?.addEventListener(
        "change",
        () => {
            renderStudents();
        }
    );

    // Refresh student directory
    $("refreshStudentDirectory")?.addEventListener(
        "click",
        async () => {
            try {
                await loadBatches();
                await renderStudents();
            } catch (error) {
                alert(error.message);
            }
        }
    );

    // Exam navigation and final submit
    $("nextQuestion")?.addEventListener("click", nextQuestion);
    $("submitExam")?.addEventListener("click", submitExam);

    // Add batch form
    $("addBatchForm")?.addEventListener(
        "submit",
        async event => {
            event.preventDefault();

            try {
                await addBatch(
                    $("batchName").value,
                    $("batchYear").value
                );

                event.target.reset();

            } catch (error) {
                alert(error.message);
            }
        }
    );

    // Batch form
    $("batchForm")?.addEventListener("submit", async event => {
        event.preventDefault();
        try {
            await addBatch($("batchName").value, $("batchYear").value);
            event.target.reset();
        } catch (error) { alert(error.message); }
    });

    // Student form
    $("studentForm")?.addEventListener("submit", async event => {
        event.preventDefault();
        try {
            await addStudent({
                student_code: $("studentCode").value.trim(),
                full_name: $("studentName").value.trim(),
                email: $("studentEmail").value.trim().toLowerCase(),
                phone: $("studentPhone").value.trim(),
                batch_id: $("studentBatch").value
            });
            event.target.reset();
            alert("Student saved.");
        } catch (error) { alert(error.message); }
    });

    // Staff attendance register: load a batch roster, set each status and save in one operation.
    $("loadAttendance")?.addEventListener("click", async () => {
        if (!isStaff()) return;
        const batchId = $("attendanceBatch").value;
        const date = $("attendanceDate").value || new Date().toLocaleDateString("en-CA");
        if (!batchId) return alert("Select a batch first.");
        const { data: roster, error } = await sb.from("students").select("id,student_code,full_name").eq("batch_id", batchId).order("full_name");
        if (error) return alert(error.message);
        const { data: saved, error: savedError } = await sb.from("attendance").select("student_id,status").eq("date", date);
        if (savedError) return alert(savedError.message);
        const existing = new Map((saved || []).map(x => [x.student_id, x.status]));
        const box = $("attendanceList");
        box.innerHTML = `<table><thead><tr><th>Student ID</th><th>Name</th><th>Status</th></tr></thead><tbody>` + (roster || []).map(s =>
            `<tr><td>${escapeHTML(s.student_code)}</td><td>${escapeHTML(s.full_name)}</td><td><select class="attendance-status" data-student="${s.id}"><option value="present" ${existing.get(s.id) === "present" ? 'selected' : ''}>Present</option><option value="absent" ${existing.get(s.id) === "absent" ? 'selected' : ''}>Absent</option><option value="leave" ${existing.get(s.id) === "leave" ? 'selected' : ''}>Leave</option></select></td></tr>`
        ).join("") + '</tbody></table>';
        $("saveAttendance")?.classList.remove("hidden");
        $("saveAttendance").dataset.date = date;
    });
    $("saveAttendance")?.addEventListener("click", async () => {
        if (!isStaff()) return;
        const date = $("saveAttendance").dataset.date || $("attendanceDate").value;
        const entries = [...document.querySelectorAll(".attendance-status")].map(el => ({ student_id: el.dataset.student, date, status: el.value, marked_by: user.id }));
        if (!entries.length) return alert("Load a batch before saving attendance.");
        const { error } = await sb.from("attendance").upsert(entries, { onConflict: "student_id,date" });
        if (error) return alert(error.message);
        // Refresh the admin/trainer overview count immediately after saving.
        await loadOverview();
        alert("Attendance saved successfully. Dashboard updated.");
    });
    $("loadHistory")?.addEventListener("click", async () => {
        if (!isStaff()) return;
        const date = $("historyDate").value || new Date().toLocaleDateString("en-CA");
        let query = sb.from("attendance").select("date,status,students!inner(student_code,full_name,batch_id)").eq("date", date);
        if ($("historyBatch").value) query = query.eq("students.batch_id", $("historyBatch").value);
        const { data, error } = await query.order("date", { ascending: false });
        if (error) return alert(error.message);
        $("attendanceHistory").innerHTML = `<table><thead><tr><th>Student ID</th><th>Name</th><th>Date</th><th>Status</th></tr></thead><tbody>` + (data || []).map(r => `<tr><td>${escapeHTML(r.students?.student_code)}</td><td>${escapeHTML(r.students?.full_name)}</td><td>${escapeHTML(r.date)}</td><td>${escapeHTML(r.status)}</td></tr>`).join("") + '</tbody></table>';
    });
    $("marksForm")?.addEventListener("submit", async event => {
        event.preventDefault();
        const wasEditing = Boolean($("marksRecordId").value);
        try { await saveStudentMarks(event.target); alert(wasEditing ? "Marks updated successfully." : "Marks saved successfully."); }
        catch (error) { alert(error.message); }
    });
    $("cancelMarksEdit")?.addEventListener("click", resetMarksEditor);
    $("marksList")?.addEventListener("click", async event => {
        const button = event.target.closest("[data-mark-action]");
        if (!button) return;
        const recordId = button.dataset.markId;
        try {
            if (button.dataset.markAction === "edit") await editStudentMarks(recordId);
            if (button.dataset.markAction === "delete") await deleteStudentMarks(recordId);
        } catch (error) { alert(error.message || "Unable to update this marks record."); }
    });

    $("assignmentForm")?.addEventListener("submit", async event => {
        event.preventDefault();
        try {
            await createAssignment($("assignmentTitle").value, $("assignmentDescription").value,
                $("assignmentBatch").value, $("assignmentDue").value || null);
            event.target.reset();
            alert("Assignment posted.");
        } catch (error) { alert(error.message); }
    });

    $("assignmentSubmissionForm")?.addEventListener("submit", async event => {
        event.preventDefault();
        try {
            if (!currentAssignmentId) throw new Error("Choose an assignment first.");
            await submitAssignment(currentAssignmentId, $("assignmentAnswer").value);
            event.target.reset();
            $("assignmentSubmitPanel")?.classList.add("hidden");
            currentAssignmentId = null;
        } catch (error) { alert(error.message); }
    });
    $("cancelAssignmentSubmit")?.addEventListener("click", () => {
        $("assignmentSubmitPanel")?.classList.add("hidden");
        currentAssignmentId = null;
    });

    $("resourceForm")?.addEventListener("submit", async event => {
        event.preventDefault();
        try {
            const file = $("resourceFile").files[0];
            await createResource($("resourceTitle").value, $("resourceDescription").value,
                $("resourceType").value, $("resourceBatch").value, file);
            event.target.reset();
            alert("Resource uploaded.");
        } catch (error) { alert(error.message); }
    });

    $("examForm")?.addEventListener("submit", async event => {
        event.preventDefault();
        try {
            await createExam($("examTitle").value, $("examType").value, $("examDuration").value,
                $("examBatch").value, $("examInstructions").value, $("examPassword").value);
            event.target.reset();
            alert("Exam created.");
        } catch (error) { alert(error.message); }
    });

    $("questionForm")?.addEventListener("submit", async event => {
        event.preventDefault();
        try {
            const type = $("questionType").value;
            const options = type === "mcq" ? [
                $("optA").value, $("optB").value, $("optC").value, $("optD").value
            ].filter(Boolean) : null;
            const correctLetter = $("correct").value;
            const correctAnswer = type === "mcq"
                ? ({ A: $("optA").value, B: $("optB").value, C: $("optC").value, D: $("optD").value })[correctLetter]
                : "";
            const { error } = await sb.from("questions").insert({
                exam_id: $("questionExam").value, type, prompt: $("questionText").value,
                options, correct_answer: correctAnswer, marks: Number($("questionMarks").value || 1)
            });
            if (error) throw error;
            event.target.reset();
            alert("Question added.");
        } catch (error) { alert(error.message); }
    });

    $("questionType")?.addEventListener("change", () => {
        if ($("mcqFields")) $("mcqFields").hidden = $("questionType").value !== "mcq";
    });

    // Login / signup tab state
    document.querySelectorAll("[data-auth]").forEach(tab => tab.addEventListener("click", () => {
        const signupMode = tab.dataset.auth === "signup";
        const name = $("authName")?.closest("label");
        if (name) name.hidden = !signupMode;
        if ($("authSubmit")) $("authSubmit").textContent = signupMode ? "Register New Account" : "Sign In to Your Account";
        document.querySelectorAll("[data-auth]").forEach(t => t.classList.toggle("active", t === tab));
    }));

    // Convert the existing auth form into signup when signup tab is active.
    $("authForm")?.addEventListener("submit", async event => {
        if (document.querySelector('[data-auth="signup"].active')) {
            event.preventDefault();
            event.stopImmediatePropagation();
            try {
                await signup($("authName").value, $("authEmail").value, $("authPassword").value);
                alert("Account request processed. Check your email if verification is enabled.");
            } catch (error) { message("authMessage", error.message, true); }
        }
    }, true);
}

/* ================= NAVIGATION ================= */

function setupNavigation() {
    document.querySelectorAll("[data-page]").forEach(button => {

        button.addEventListener("click", () => {

            const page = button.dataset.page;

            document.querySelectorAll(".page").forEach(section => {
                const isSelected = section.id === `page-${page}`;
                section.classList.toggle("hidden", !isSelected);
                section.hidden = !isSelected;
            });

            document.querySelectorAll("[data-page]").forEach(item => {
                item.classList.toggle(
                    "active",
                    item === button
                );
            });

        });

    });
}

/* ================= START APPLICATION ================= */

document.addEventListener("DOMContentLoaded", () => {

    setupEventListeners();
    const authNameLabel = $("authName")?.closest("label");
    if (authNameLabel) authNameLabel.hidden = true;
    setupNavigation();
    const today = new Date().toLocaleDateString("en-CA");
    if ($("attendanceDate") && !$("attendanceDate").value) $("attendanceDate").value = today;
    if ($("historyDate") && !$("historyDate").value) $("historyDate").value = today;
    if ($("marksDate") && !$("marksDate").value) $("marksDate").value = today;

    initApp().catch(error => {
        console.error("Application initialization error:", error);
        showLogin();
        alert(error.message);
    });

});
