/* CODE-X portal. Configure public/config.js before use. */
const cfg = window.CODEX_CONFIG || {};
const sb = window.supabase.createClient(cfg.SUPABASE_URL || "", cfg.SUPABASE_ANON_KEY || "");
let user = null, profile = null, student = null, authMode = "login", currentExam = null, examQuestions = [], answers = {}, questionIndex = 0, timerHandle = null, deadline = 0;
let studentRealtimeChannel = null, studentRefreshTimer = null;
const $ = id => document.getElementById(id);
const today = () => new Date().toISOString().slice(0, 10);
function toast(msg) { const t = $("toast"); t.textContent = msg; t.classList.add("show"); setTimeout(() => t.classList.remove("show"), 2800) }
function notice(msg) { $("notice").textContent = msg; $("notice").classList.remove("hidden") }
function err(e) { console.error(e); toast(e.message || String(e)) }
function isAdmin() { return profile?.role === "admin" }
function safe(v) { return String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])) }
function setAuthMode(mode) { authMode = mode; document.querySelectorAll(".tab").forEach(b => b.classList.toggle("active", b.dataset.auth === mode)); $("authName").parentElement.classList.toggle("hidden", mode === "login"); $("authSubmit").textContent = mode === "login" ? "Sign in" : "Create student account" }
document.querySelectorAll("[data-auth]").forEach(b => b.addEventListener("click", () => setAuthMode(b.dataset.auth)));
$("authForm").addEventListener("submit", async e => { e.preventDefault(); $("authMessage").textContent = "Please wait…"; try { const email = $("authEmail").value.trim(), password = $("authPassword").value; let result; if (authMode === "signup") { result = await sb.auth.signUp({ email, password, options: { data: { full_name: $("authName").value.trim() } } }); if (result.error) throw result.error; $("authMessage").textContent = "Account created. If email confirmation is enabled, confirm your email and then sign in."; if (result.data.session) await boot(); } else { result = await sb.auth.signInWithPassword({ email, password }); if (result.error) throw result.error; await boot(); } } catch (e) { $("authMessage").textContent = e.message } });
$("logoutBtn").onclick = async () => { stopStudentLiveUpdates(); await sb.auth.signOut(); location.reload() };
function showPage(name) { document.querySelectorAll(".page").forEach(p => p.classList.add("hidden")); $("page-" + name)?.classList.remove("hidden"); document.querySelectorAll(".nav-item").forEach(b => b.classList.toggle("active", b.dataset.page === name)); $("pageTitle").textContent = name[0].toUpperCase() + name.slice(1); if (name === "overview" && !isAdmin()) refreshStudentSummary().catch(err); loadPage(name) }
document.querySelectorAll(".nav-item").forEach(b => b.onclick = () => showPage(b.dataset.page));
document.querySelectorAll("[data-goto]").forEach(b => b.onclick = () => showPage(b.dataset.goto));
async function boot() {
  const { data: { user: u }, error } = await sb.auth.getUser(); if (error || !u) return; user = u; let r = await sb.from("profiles").select("*").eq("id", user.id).single(); if (r.error) throw r.error; profile = r.data; let s = await sb.from("students").select("*,batches(name)").eq("user_id", user.id).maybeSingle(); if (s.error) throw s.error; student = s.data; if (!student) { const byEmail = await sb.from("students").select("*,batches(name)").ilike("email", user.email).maybeSingle(); if (byEmail.error) throw byEmail.error; student = byEmail.data; }
  $("authView").classList.add("hidden"); $("appView").classList.remove("hidden"); $("sideName").textContent = profile.full_name || user.email; $("welcomeName").textContent = (profile.full_name || "there").split(" ")[0]; $("sideRole").textContent = isAdmin() ? "Administrator" : "Student"; $("topRole").textContent = isAdmin() ? "Admin Portal" : "Student Portal"; $("avatar").textContent = (profile.full_name || "C")[0].toUpperCase(); $("myProfile").innerHTML = [["Name", profile.full_name], ["Email", user.email], ["Role", profile.role], ["Student ID", student?.student_code || "Not linked"], ["Batch", student?.batches?.name || "Not assigned"]].map(([a, b]) => `<div><small>${a}</small><b>${safe(b || "—")}</b></div>`).join("");
  document.querySelectorAll(".admin-only").forEach(el => el.classList.toggle("hidden", !isAdmin())); document.querySelectorAll(".student-only").forEach(el => el.classList.toggle("hidden", isAdmin())); if (!isAdmin()) { $("welcomeDescription").textContent = "View your own attendance, test marks, examinations."; $("pageTitle").textContent = "My Overview"; $("marksDescription").textContent = "Your personal test scores and results."; } else { $("welcomeDescription").textContent = "Manage CODE-X students, batches, attendance, tests."; } $("attendanceDate").value = today(); await refreshStats(); if (isAdmin()) await loadBatches(); showPage("overview"); if (!isAdmin()) startStudentLiveUpdates();
}
async function refreshStats() {
  const tables = ["students", "batches", "attendance", "exams"];
  for (const t of tables) { let q = sb.from(t).select("*", { count: "exact", head: true }); if (!isAdmin() && t !== "exams") { if (t === "students") q = q.eq("user_id", user.id); else if (t === "attendance") q = q.eq("student_id", student?.id || "00000000-0000-0000-0000-000000000000"); } const { count } = await q; const el = $("stat" + ({ students: "Students", batches: "Batches", attendance: "Attendance", exams: "Exams" }[t])); if (el) el.textContent = count ?? 0; }
  if (!isAdmin()) await refreshStudentSummary();
}

// Refresh the student's overview totals using only that student's linked record.
async function refreshStudentSummary() {
  if (isAdmin() || !student) return;
  const sid = student.id;
  const [a, m] = await Promise.all([
    sb.from("attendance").select("id,status,date").eq("student_id", sid),
    sb.from("exam_submissions").select("id,score,max_score").eq("student_id", sid)
  ]);
  if (a.error) throw a.error; if (m.error) throw m.error;
  const attendance = a.data || [], marks = m.data || [];
  const present = attendance.filter(x => String(x.status || "").toLowerCase() === "present").length;
  const percentage = attendance.length ? (present / attendance.length * 100) : 0;
  if ($("myAttendancePercent")) $("myAttendancePercent").textContent = percentage.toFixed(1) + "%";
  if ($("myPresentCount")) $("myPresentCount").textContent = present;
  if ($("myAttendanceCount")) $("myAttendanceCount").textContent = attendance.length;
  if ($("myResultCount")) $("myResultCount").textContent = marks.length;
}

// Supabase Realtime refreshes the dashboard when an administrator saves attendance/results.
// The 20-second polling fallback also refreshes data if Realtime is not enabled.
function startStudentLiveUpdates() {
  if (isAdmin() || !student) return; stopStudentLiveUpdates(); const sid = student.id;
  studentRealtimeChannel = sb.channel("student-dashboard-" + sid)
    .on("postgres_changes", { event: "*", schema: "public", table: "attendance", filter: "student_id=eq." + sid }, async () => { try { await refreshStudentSummary(); if (!$("page-attendance").classList.contains("hidden")) await renderMyAttendance(); } catch (e) { console.error("Attendance live refresh", e) } })
    .on("postgres_changes", { event: "*", schema: "public", table: "exam_submissions", filter: "student_id=eq." + sid }, async () => { try { await refreshStudentSummary(); if (!$("page-marks").classList.contains("hidden")) await renderMarks(); } catch (e) { console.error("Marks live refresh", e) } })
    .subscribe();
  studentRefreshTimer = window.setInterval(async () => { try { await refreshStudentSummary(); if (!$("page-attendance").classList.contains("hidden")) await renderMyAttendance(); if (!$("page-marks").classList.contains("hidden")) await renderMarks(); } catch (e) { console.error("Student overview refresh", e) } }, 20000);
}
function stopStudentLiveUpdates() { if (studentRealtimeChannel) { sb.removeChannel(studentRealtimeChannel); studentRealtimeChannel = null; } if (studentRefreshTimer) { clearInterval(studentRefreshTimer); studentRefreshTimer = null; } }

async function loadPage(name) { try { if (name === "batches") await renderBatches(); if (name === "students") await renderStudents(); if (name === "attendance") await renderMyAttendance(); if (name === "marks") await renderMarks(); if (name === "exams") await renderExams(); } catch (e) { err(e) } }
async function loadBatches() { const { data, error } = await sb.from("batches").select("id,name").order("created_at", { ascending: false }); if (error) throw error; const opts = (data || []).map(x => `<option value="${x.id}">${safe(x.name)}</option>`).join("");["studentBatch", "attendanceBatch", "examBatch"].forEach(id => { if ($(id)) $(id).innerHTML = opts }); }
async function renderBatches() { const { data, error } = await sb.from("batches").select("*,students(count)").order("created_at", { ascending: false }); if (error) throw error; $("batchList").innerHTML = table(["Batch", "Academic year", "Students", "Created"], (data || []).map(x => [safe(x.name), safe(x.academic_year || "—"), x.students?.[0]?.count || 0, new Date(x.created_at).toLocaleDateString()])); }
$("batchForm").onsubmit = async e => { e.preventDefault(); try { const { error } = await sb.from("batches").insert({ name: $("batchName").value.trim(), academic_year: $("batchYear").value.trim() }); if (error) throw error; $("batchForm").reset(); await loadBatches(); await renderBatches(); toast("Batch created"); } catch (e) { err(e) } };
// Import batches from CSV. Accepted headers: name or batch_name; academic_year or year.
$("importBatchesBtn").onclick = async () => {
  const file = $("batchCsvFile")?.files?.[0];
  if (!file) return toast("Choose a CSV file first");
  try {
    const textData = await file.text();
    const lines = textData.replace(/^\\uFEFF/, "").split(/\\r?\\n/).filter(x => x.trim());
    if (lines.length < 2) throw Error("CSV must contain a header row and at least one batch row.");
    const parseRow = line => { const out = []; let value = "", quoted = false; for (let i = 0; i < line.length; i++) { const c = line[i]; if (c === '"' && line[i + 1] === '"') { value += '"'; i++; } else if (c === '"') quoted = !quoted; else if (c === "," && !quoted) { out.push(value.trim()); value = ""; } else value += c; } out.push(value.trim()); return out; };
    const headers = parseRow(lines[0]).map(x => x.toLowerCase().replace(/[\\s-]+/g, "_"));
    const nameIndex = headers.findIndex(x => ["name", "batch_name", "batch"].includes(x));
    const yearIndex = headers.findIndex(x => ["academic_year", "year", "academic_session"].includes(x));
    if (nameIndex < 0) throw Error("CSV needs a name or batch_name column.");
    const rows = lines.slice(1).map(parseRow).filter(r => r[nameIndex]).map(r => ({ name: r[nameIndex], academic_year: yearIndex >= 0 ? (r[yearIndex] || null) : null }));
    if (!rows.length) throw Error("No valid batch rows found in the CSV.");
    const { error } = await sb.from("batches").insert(rows); if (error) throw error;
    $("batchCsvFile").value = ""; await loadBatches(); await renderBatches(); toast(`${rows.length} batch record(s) imported`);
  } catch (e) { err(e) }
};
function table(headers, rows) { return `<table><thead><tr>${headers.map(x => `<th>${x}</th>`).join("")}</tr></thead><tbody>${rows.length ? rows.map(r => `<tr>${r.map(x => `<td>${x ?? ""}</td>`).join("")}</tr>`).join("") : `<tr><td colspan="${headers.length}" class="muted">No records found.</td></tr>`}</tbody></table>` }
$("studentForm").onsubmit = async e => { e.preventDefault(); try { const { error } = await sb.from("students").insert({ student_code: $("studentCode").value.trim(), full_name: $("studentName").value.trim(), email: $("studentEmail").value.trim().toLowerCase(), phone: $("studentPhone").value.trim(), batch_id: $("studentBatch").value }); if (error) throw error; $("studentForm").reset(); await renderStudents(); await refreshStats(); toast("Student record saved"); } catch (e) { err(e) } };
async function renderStudents() { const { data, error } = await sb.from("students").select("*,batches(name)").order("full_name"); if (error) throw error; $("studentList").innerHTML = table(["Student ID", "Name", "Email", "Batch"], (data || []).map(s => [safe(s.student_code), safe(s.full_name), safe(s.email), safe(s.batches?.name || "—")])); }
$("exportStudents").onclick = async () => { const { data, error } = await sb.from("students").select("student_code,full_name,email,phone").order("full_name"); if (error) return err(error); downloadCSV("codex-students.csv", data) };
function downloadCSV(name, rows) { if (!rows?.length) return toast("No data to export"); const keys = Object.keys(rows[0]); const csv = [keys.join(","), ...rows.map(r => keys.map(k => '"' + String(r[k] ?? "").replace(/"/g, '""') + '"').join(","))].join("\n"); const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a.download = name; a.click(); URL.revokeObjectURL(a.href) }
$("loadAttendance").onclick = async () => { try { const { data, error } = await sb.from("students").select("id,student_code,full_name").eq("batch_id", $("attendanceBatch").value).order("full_name"); if (error) throw error; const { data: existing } = await sb.from("attendance").select("student_id,status").eq("date", $("attendanceDate").value); const map = Object.fromEntries((existing || []).map(x => [x.student_id, x.status])); $("attendanceList").innerHTML = `<table><thead><tr><th>Student</th><th>Student ID</th><th>Attendance</th></tr></thead><tbody>${(data || []).map(s => `<tr data-student="${s.id}"><td>${safe(s.full_name)}</td><td>${safe(s.student_code)}</td><td><select class="att-status"><option ${map[s.id] === "present" ? "selected" : ""} value="present">Present</option><option ${map[s.id] === "absent" ? "selected" : ""} value="absent">Absent</option><option ${map[s.id] === "leave" ? "selected" : ""} value="leave">Leave</option></select></td></tr>`).join("")}</tbody></table>`; $("saveAttendance").classList.remove("hidden"); } catch (e) { err(e) } };
$("saveAttendance").onclick = async () => { try { const rows = [...$("attendanceList").querySelectorAll("tr[data-student]")].map(r => ({ student_id: r.dataset.student, date: $("attendanceDate").value, status: r.querySelector("select").value, marked_by: user.id })); if (!rows.length) return; const { error } = await sb.from("attendance").upsert(rows, { onConflict: "student_id,date" }); if (error) throw error; toast("Attendance saved"); await refreshStats(); } catch (e) { err(e) } };
async function renderMyAttendance() { if (isAdmin()) return; if (!student) { $("myAttendance").innerHTML = "<p class='muted'>Your student record is not linked yet. Ask an administrator to add your email address and link your account.</p>"; return } const { data, error } = await sb.from("attendance").select("date,status").eq("student_id", student.id).order("date", { ascending: false }).limit(100); if (error) throw error; const records = data || [], present = records.filter(x => String(x.status).toLowerCase() === "present").length; $("myAttendance").innerHTML = `<p class="muted">Attendance: ${records.length ? (present / records.length * 100).toFixed(1) : 0}% (${present} present out of ${records.length} marked classes)</p>` + table(["Date", "Status"], records.map(a => [safe(a.date), `<span class="pill ${safe(a.status)}">${safe(a.status)}</span>`])); await refreshStudentSummary(); }
async function renderMarks() { let q = sb.from("exam_submissions").select("*,exams(title),students(full_name,student_code)").order("submitted_at", { ascending: false }); if (!isAdmin()) q = q.eq("student_id", student?.id || "00000000-0000-0000-0000-000000000000"); const { data, error } = await q; if (error) throw error; const rows = data || []; $("marksList").innerHTML = isAdmin() ? table(["Student", "Exam", "Score", "Submitted"], rows.map(x => [safe(x.students?.full_name || "—"), safe(x.exams?.title || "—"), `${x.score ?? 0} / ${x.max_score ?? 0}`, x.submitted_at ? new Date(x.submitted_at).toLocaleString() : "—"])) : table(["Test", "Your marks", "Total marks", "Submitted"], rows.map(x => [safe(x.exams?.title || "—"), `${x.score ?? 0}`, `${x.max_score ?? 0}`, x.submitted_at ? new Date(x.submitted_at).toLocaleString() : "—"])); if (!isAdmin()) await refreshStudentSummary(); }
$("examForm").onsubmit = async e => { e.preventDefault(); try { const { data, error } = await sb.from("exams").insert({ title: $("examTitle").value.trim(), type: $("examType").value, duration_minutes: +$("examDuration").value, batch_id: $("examBatch").value || null, instructions: $("examInstructions").value.trim(), created_by: user.id, is_published: false }).select().single(); if (error) throw error; await renderExams(); toast("Exam created"); } catch (e) { err(e) } };
$("questionType").onchange = () => $("mcqFields").classList.toggle("hidden", $("questionType").value !== "mcq");
async function renderExams() {
  let q = sb.from("exams").select("*,questions(count)").order("created_at", { ascending: false });
  if (!isAdmin()) q = q.eq("is_published", true);
  const { data, error } = await q; if (error) throw error;
  const exams = data || [];
  $("examList").innerHTML = exams.map(x => `<article class="exam-card">
   <span class="pill">${safe(x.type.toUpperCase())}</span>
   <span class="exam-status ${x.is_published ? "active" : "stopped"}">${x.is_published ? "STARTED / LIVE" : "STOPPED"}</span>
   <h4>${safe(x.title)}</h4>
   <p>${x.duration_minutes} minutes • ${x.questions?.[0]?.count || 0} questions</p>
   ${isAdmin()
      ? `<div class="exam-actions"><button class="secondary" data-toggle-exam="${x.id}" data-published="${x.is_published}">${x.is_published ? "Stop test" : "Start test"}</button><button class="danger" data-delete-exam="${x.id}">Delete</button></div>`
      : `<button class="secondary" data-start="${x.id}">Start test</button>`}
 </article>`).join("") || "<p class='muted'>No examinations available.</p>";
  if ($("questionExam")) $("questionExam").innerHTML = exams.map(x => `<option value="${x.id}">${safe(x.title)}</option>`).join("");
  document.querySelectorAll("[data-start]").forEach(b => b.onclick = () => startExam(b.dataset.start));
  document.querySelectorAll("[data-toggle-exam]").forEach(b => b.onclick = () => toggleExam(b.dataset.toggleExam, b.dataset.published === "true"));
  document.querySelectorAll("[data-delete-exam]").forEach(b => b.onclick = () => deleteExam(b.dataset.deleteExam));
}
async function toggleExam(id, isPublished) {
  if (!isAdmin()) return toast("Administrator access required");
  const action = isPublished ? "stop" : "start";
  if (!confirm(`${action === "stop" ? "Stop" : "Start"} this test? ${action === "stop" ? "Students will no longer be able to see or start it." : "Students in the assigned batch will be able to see and start it."}`)) return;
  try {
    const { error } = await sb.from("exams").update({ is_published: !isPublished }).eq("id", id);
    if (error) throw error;
    toast(`Test ${action === "stop" ? "stopped" : "started"}`);
    await renderExams(); await refreshStats();
  } catch (e) { err(e) }
}
async function deleteExam(id) {
  if (!isAdmin()) return toast("Administrator access required");
  if (!confirm("Delete this test permanently? Its questions and submitted results will also be deleted. This cannot be undone.")) return;
  try {
    // Remove dependent records first so deletion works even when foreign keys do not cascade.
    const { error: subError } = await sb.from("exam_submissions").delete().eq("exam_id", id);
    if (subError) throw subError;
    const { error: qError } = await sb.from("questions").delete().eq("exam_id", id);
    if (qError) throw qError;
    const { error: eError } = await sb.from("exams").delete().eq("id", id);
    if (eError) throw eError;
    toast("Test and its related questions/results deleted");
    await renderExams(); await refreshStats();
  } catch (e) { err(e) }
}
$("questionForm").onsubmit = async e => { e.preventDefault(); try { const type = $("questionType").value, opts = type === "mcq" ? { A: $("optA").value, B: $("optB").value, C: $("optC").value, D: $("optD").value } : null; const { error } = await sb.from("questions").insert({ exam_id: $("questionExam").value, type, prompt: $("questionText").value.trim(), options: opts, correct_answer: type === "mcq" ? $("correct").value : null, marks: +$("questionMarks").value }); if (error) throw error; $("questionForm").reset(); toast("Question added"); await renderExams() } catch (e) { err(e) } };
async function startExam(id) { try { const { data: ex, error: e } = await sb.from("exams").select("*").eq("id", id).single(); if (e) throw e; const { data: qs, error } = await sb.from("questions").select("*").eq("exam_id", id).order("created_at"); if (error) throw error; if (!qs.length) throw Error("This exam has no questions yet."); currentExam = ex; examQuestions = qs; answers = {}; questionIndex = 0; deadline = Date.now() + ex.duration_minutes * 60000; $("takeExamPanel").classList.remove("hidden"); $("takeExamTitle").textContent = ex.title; $("takeExamPanel").scrollIntoView({ behavior: "smooth" }); renderQuestion(); clearInterval(timerHandle); timerHandle = setInterval(() => { let sec = Math.max(0, Math.ceil((deadline - Date.now()) / 1000)); $("examTimer").textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`; if (!sec) submitExam() }, 500); } catch (e) { err(e) } }
function renderQuestion() { const q = examQuestions[questionIndex]; $("examQuestion").innerHTML = `<div class="question"><p class="eyebrow">QUESTION ${questionIndex + 1} OF ${examQuestions.length} • ${q.marks} MARKS</p><h3>${safe(q.prompt)}</h3>${q.type === "mcq" ? Object.entries(q.options || {}).map(([k, v]) => `<label class="option"><input type="radio" name="answer" value="${k}" ${answers[q.id] === k ? "checked" : ""}>${k}. ${safe(v)}</label>`).join("") : `<label>Language<select id="codeLanguage"><option value="python">Python 3</option><option value="c">C (GCC)</option><option value="cpp">C++ (G++)</option><option value="javascript">JavaScript</option></select></label><label>Your code<textarea id="codeAnswer" rows="9" placeholder="Write your solution here…">${safe(answers[q.id] || "")}</textarea></label><p class="muted">Programming answers are saved as source code. This demo does not securely auto-grade code.</p>`}</div>`; $("nextQuestion").classList.toggle("hidden", questionIndex === examQuestions.length - 1); $("submitExam").classList.toggle("hidden", questionIndex !== examQuestions.length - 1); }
function saveCurrentAnswer() { const q = examQuestions[questionIndex]; if (q.type === "mcq") answers[q.id] = $("examQuestion").querySelector('input[name="answer"]:checked')?.value || ""; else answers[q.id] = $("codeAnswer")?.value || "" }
$("nextQuestion").onclick = () => { saveCurrentAnswer(); questionIndex++; renderQuestion() }; $("submitExam").onclick = submitExam;
async function submitExam() { if (!currentExam) return; saveCurrentAnswer(); clearInterval(timerHandle); try { let score = 0, max = 0; const response = examQuestions.map(q => { max += q.marks; const a = answers[q.id] || ""; if (q.type === "mcq" && a === q.correct_answer) score += q.marks; return { question_id: q.id, answer: a, type: q.type } }); const { error } = await sb.from("exam_submissions").insert({ exam_id: currentExam.id, student_id: student?.id, answers: response, score, max_score: max }); if (error) throw error; toast(`Test submitted. MCQ score: ${score}/${max}. Programming answers await manual review.`); $("takeExamPanel").classList.add("hidden"); currentExam = null; await renderMarks() } catch (e) { err(e) } }
sb.auth.getSession().then(({ data }) => { if (data.session) boot().catch(err) }); sb.auth.onAuthStateChange((_event, session) => { if (session && !user) boot().catch(err) });
