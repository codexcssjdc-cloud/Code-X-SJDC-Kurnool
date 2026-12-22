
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
const isStaff = () => isAdmin() || isTrainer();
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
    const authView = $("authView");
    const appView = $("appView");

    if (authView) {
        authView.hidden = false;
        authView.style.display = "block";
    }

    if (appView) {
        appView.hidden = true;
        appView.style.display = "none";
    }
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

    appView.hidden = false;
    appView.style.display = "block";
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
    const normalizedEmail = email.trim().toLowerCase();

    const { data: approved, error: lookupError } = await sb
        .from("students")
        .select("id,email,user_id")
        .ilike("email", normalizedEmail)
        .maybeSingle();

    if (lookupError) throw lookupError;

    if (!approved) {
        throw new Error(
            "Your email is not registered in the approved student list."
        );
    }

    if (approved.user_id) {
        throw new Error(
            "An account is already linked to this student record."
        );
    }

    const { data, error } = await sb.auth.signUp({
        email: normalizedEmail,
        password,
        options: {
            data: {
                full_name: fullName.trim()
            }
        }
    });

    if (error) throw error;

    if (data.user && data.session) {
        const { error: linkError } = await sb
            .from("students")
            .update({
                user_id: data.user.id,
                full_name: fullName.trim()
            })
            .eq("id", approved.id);

        if (linkError) throw linkError;

        user = data.user;
        await loadProfile();
    } else {
        message(
            "authMessage",
            "Account created. Complete email verification if enabled."
        );
    }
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

    if (!["admin", "trainer", "student"].includes(data.role)) {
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
    document.querySelectorAll(".admin-only").forEach(el => {
        el.hidden = !isAdmin();
    });

    document.querySelectorAll(".staff-only").forEach(el => {
        el.hidden = !isStaff();
    });

    document.querySelectorAll(".trainer-only").forEach(el => {
        el.hidden = !isTrainer();
    });

    document.querySelectorAll(".trainer-hide").forEach(el => {
        el.hidden = isTrainer();
    });

    document.querySelectorAll(".student-only").forEach(el => {
        el.hidden = !isStudent();
    });

    if ($("profileName")) {
        $("profileName").textContent =
            profile.full_name || user.email;
    }

    if ($("profileRole")) {
        $("profileRole").textContent = profile.role;
    }
}

/* ================= DASHBOARD ================= */

async function loadDashboard() {
    await loadBatches();

    if (isStaff()) {
        await Promise.all([
            loadStudents(),
            loadAssignments(),
            loadResources(),
            loadExams()
        ]);
    }

    if (isStudent()) {
        await Promise.all([
            loadStudentAssignments(),
            loadStudentResources(),
            loadStudentExams()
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

        sb.from("assignments").select("id", {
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
        "totalStudents",
        "totalBatches",
        "totalAssignments",
        "totalExams"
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
        "assignmentBatch",
        "resourceBatch",
        "examBatch"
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

    const container = $("studentAssignmentList");

    if (!container) return;

    container.innerHTML = (data || []).map(a => `
        <div class="assignment-card">

            <h3>${escapeHTML(a.title)}</h3>

            <p>${escapeHTML(a.description)}</p>

            <p>
                Due: ${escapeHTML(a.due_date || "Not specified")}
            </p>

        </div>
    `).join("");
}

/* ================= ASSIGNMENT SUBMISSIONS ================= */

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

    const container = $("studentResourceList");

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
    instructions
) {
    if (!isStaff()) {
        throw new Error("Permission denied.");
    }

    const { error } = await sb
        .from("exams")
        .insert({
            title,
            type,
            duration_minutes: Number(duration),
            batch_id: batchId,
            instructions,
            is_published: false,
            created_by: user.id
        });

    if (error) throw error;

    await loadExams();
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
    if (!isAdmin()) {
        return alert("Admin permission required.");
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
        .select("*")
        .eq("batch_id", student.batch_id)
        .eq("is_published", true)
        .order("created_at", {
            ascending: false
        });

    if (error) {
        console.error(error);
        return;
    }

    const container = $("studentExamList");

    if (!container) return;

    container.innerHTML = (data || []).map(exam => `
        <div class="exam-card">

            <h3>${escapeHTML(exam.title)}</h3>

            <p>${escapeHTML(exam.type)}</p>

            <p>
                ${escapeHTML(exam.duration_minutes)} minutes
            </p>

            <button onclick="startExam('${exam.id}')">
                Start Exam
            </button>

        </div>
    `).join("");
}

/* ================= EXAM ATTEMPT ================= */

async function startExam(examId) {
    if (!isStudent()) return;

    const { data: exam, error: examError } = await sb
        .from("exams")
        .select("*")
        .eq("id", examId)
        .eq("batch_id", student.batch_id)
        .eq("is_published", true)
        .maybeSingle();

    if (examError || !exam) {
        alert(examError?.message || "Exam not available.");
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

    const panel = $("examAttempt");

    if (panel) {
        panel.hidden = false;
    }

    showQuestion();
    startExamTimer();
}

function showQuestion() {
    const question = examQuestions[questionIndex];
    const container = $("questionContainer");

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

    if (next) {
        next.textContent =
            questionIndex === examQuestions.length - 1
                ? "Submit Exam"
                : "Next";
    }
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

    if ($("examAttempt")) {
        $("examAttempt").hidden = true;
    }

    await loadStudentExams();
}

/* ================= EVENT LISTENERS ================= */

function setupEventListeners() {

    // Login form
    $("authForm")?.addEventListener("submit", async event => {
        event.preventDefault();

        const button = $("authSubmit");

        if (button) button.disabled = true;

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
            if (button) button.disabled = false;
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

    // Exam next button
    $("nextQuestion")?.addEventListener(
        "click",
        nextQuestion
    );

    // Add batch form
    $("addBatchForm")?.addEventListener(
        "submit",
        async event => {
            event.preventDefault();

            try {
                await addBatch(
                    $("batchName").value,
                    $("academicYear").value
                );

                event.target.reset();

            } catch (error) {
                alert(error.message);
            }
        }
    );
}

/* ================= NAVIGATION ================= */

function setupNavigation() {
    document.querySelectorAll("[data-page]").forEach(button => {

        button.addEventListener("click", () => {

            const page = button.dataset.page;

            document.querySelectorAll(".page").forEach(section => {
                section.hidden = section.id !== page;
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

    setupNavigation();

    initApp().catch(error => {
        console.error("Application initialization error:", error);
        showLogin();
        alert(error.message);
    });

});
