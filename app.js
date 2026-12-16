
/* CODE-X portal. Configure public/config.js before use. */
const cfg=window.CODEX_CONFIG||{};
const sb=window.supabase.createClient(cfg.SUPABASE_URL||"",cfg.SUPABASE_ANON_KEY||"");
let user=null, profile=null, student=null, authMode="login", currentExam=null, examQuestions=[], answers={}, questionIndex=0, timerHandle=null, deadline=0;
const $=id=>document.getElementById(id);
const today=()=>new Date().toISOString().slice(0,10);
function toast(msg){const t=$("toast");t.textContent=msg;t.classList.add("show");setTimeout(()=>t.classList.remove("show"),2800)}
function notice(msg){$("notice").textContent=msg;$("notice").classList.remove("hidden")}
function err(e){console.error(e);toast(e.message||String(e))}
function isAdmin(){return profile?.role==="admin"}
function isTrainer(){return profile?.role==="trainer"}
function canManageAttendance(){return isAdmin()||isTrainer()}
function canViewAllResults(){return isAdmin()||isTrainer()}
function safe(v){return String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function setAuthMode(mode){authMode=mode;document.querySelectorAll(".tab").forEach(b=>b.classList.toggle("active",b.dataset.auth===mode));$("authName").parentElement.classList.toggle("hidden",mode==="login");$("authSubmit").textContent=mode==="login"?"Sign in":"Create student account"}
document.querySelectorAll("[data-auth]").forEach(b=>b.addEventListener("click",()=>setAuthMode(b.dataset.auth)));
$("authForm").addEventListener("submit",async e=>{e.preventDefault();$("authMessage").textContent="Please wait…";try{const email=$("authEmail").value.trim(),password=$("authPassword").value;let result;if(authMode==="signup"){result=await sb.auth.signUp({email,password,options:{data:{full_name:$("authName").value.trim()}}});if(result.error)throw result.error;$("authMessage").textContent="Account created. If email confirmation is enabled, confirm your email and then sign in.";if(result.data.session)await boot();}else{result=await sb.auth.signInWithPassword({email,password});if(result.error)throw result.error;await boot();}}catch(e){$("authMessage").textContent=e.message}});
$("logoutBtn").onclick=async()=>{await sb.auth.signOut();location.reload()};
function showPage(name){document.querySelectorAll(".page").forEach(p=>p.classList.add("hidden"));$("page-"+name)?.classList.remove("hidden");document.querySelectorAll(".nav-item").forEach(b=>b.classList.toggle("active",b.dataset.page===name));$("pageTitle").textContent=name[0].toUpperCase()+name.slice(1);loadPage(name)}
document.querySelectorAll(".nav-item").forEach(b=>b.onclick=()=>showPage(b.dataset.page));
document.querySelectorAll("[data-goto]").forEach(b=>b.onclick=()=>showPage(b.dataset.goto));

async function boot(){
 const {data:{user:u},error}=await sb.auth.getUser();
 if(error||!u)return;
 user=u;
 let r=await sb.from("profiles").select("*").eq("id",user.id).single();
 if(r.error)throw r.error;
 profile=r.data;
 let s=await sb.from("students").select("*,batches(name)").eq("user_id",user.id).maybeSingle();
 student=s.data;
 $("authView").classList.add("hidden");
 $("appView").classList.remove("hidden");
 $("sideName").textContent=profile.full_name||user.email;
 $("welcomeName").textContent=(profile.full_name||"there").split(" ")[0];
 $("sideRole").textContent=isAdmin()?"Administrator":isTrainer()?"Trainer":"Student";
 $("topRole").textContent=isAdmin()?"Admin Portal":isTrainer()?"Trainer Portal":"Student Portal";
 $("avatar").textContent=(profile.full_name||"C")[0].toUpperCase();
 $("myProfile").innerHTML=[["Name",profile.full_name],["Email",user.email],["Role",profile.role],["Student ID",student?.student_code||"Not linked"],["Batch",student?.batches?.name||"Not assigned"]].map(([a,b])=>`<div><small>${a}</small><b>${safe(b||"—")}</b></div>`).join("");
 document.querySelectorAll(".admin-only").forEach(el=>el.classList.toggle("hidden",!isAdmin()));
 document.querySelectorAll(".staff-only").forEach(el=>el.classList.toggle("hidden",!canManageAttendance()));
 document.querySelectorAll(".trainer-hide").forEach(el=>el.classList.toggle("hidden",isTrainer()));
 $("attendanceDate").value=today();
 await refreshStats();
 await loadBatches();
 showPage("overview");
}

async function refreshStats(){
 const tables=["students","batches","attendance","exams"];
 for(const t of tables){
  let q=sb.from(t).select("*",{count:"exact",head:true});
  if(!isAdmin()&&t!=="exams"){
   if(t==="students")q=q.eq("user_id",user.id);
   else if(t==="attendance")q=q.eq("student_id",student?.id||"00000000-0000-0000-0000-000000000000");
  }
  const {count}=await q;
  $("stat"+({students:"Students",batches:"Batches",attendance:"Attendance",exams:"Exams"}[t])).textContent=count??0;
 }
}

async function loadPage(name){
 try{
  if(name==="batches")await renderBatches();
  if(name==="students")await renderStudents();
  if(name==="attendance")await renderMyAttendance();
  if(name==="marks")await renderMarks();
  if(name==="exams")await renderExams();
 }catch(e){err(e)}
}

async function loadBatches(){
 const {data,error}=await sb.from("batches").select("id,name").order("created_at",{ascending:false});
 if(error)throw error;
 const opts=(data||[]).map(x=>`<option value="${x.id}">${safe(x.name)}</option>`).join("");
 ["studentBatch","attendanceBatch","examBatch","importBatch"].forEach(id=>{if($(id))$(id).innerHTML=opts});
 
if ($("exportBatchSelect")) {
  $("exportBatchSelect").innerHTML =
    '<option value="">Select Batch</option>' +
    (data || []).map(b =>
      `<option value="${b.id}">${safe(b.name)}</option>`
    ).join("");
}
}

async function renderBatches(){
 const {data,error}=await sb.from("batches").select("*,students(count)").order("created_at",{ascending:false});
 if(error)throw error;
 $("batchList").innerHTML=table(["Batch","Academic year","Students","Created"],(data||[]).map(x=>[safe(x.name),safe(x.academic_year||"—"),x.students?.[0]?.count||0,new Date(x.created_at).toLocaleDateString()]));
}

$("batchForm").onsubmit=async e=>{
 e.preventDefault();
 try{
  const {error}=await sb.from("batches").insert({name:$("batchName").value.trim(),academic_year:$("batchYear").value.trim()});
  if(error)throw error;
  $("batchForm").reset();
  await loadBatches();
  await renderBatches();
  toast("Batch created");
 }catch(e){err(e)}
};

function table(headers,rows){
 return `<table><thead><tr>${headers.map(x=>`<th>${x}</th>`).join("")}</tr></thead><tbody>${rows.length?rows.map(r=>`<tr>${r.map(x=>`<td>${x??""}</td>`).join("")}</tr>`).join(""):`<tr><td colspan="${headers.length}" class="muted">No records found.</td></tr>`}</tbody></table>`;
}

$("studentForm").onsubmit=async e=>{
 e.preventDefault();
 try{
  const {error}=await sb.from("students").insert({
   student_code:$("studentCode").value.trim(),
   full_name:$("studentName").value.trim(),
   email:$("studentEmail").value.trim().toLowerCase(),
   phone:$("studentPhone").value.trim(),
   batch_id:$("studentBatch").value
  });
  if(error)throw error;
  $("studentForm").reset();
  await renderStudents();
  await refreshStats();
  toast("Student record saved");
 }catch(e){err(e)}
};

async function renderStudents(){
 const {data,error}=await sb.from("students").select("*,batches(name)").order("full_name");
 if(error)throw error;
 $("studentList").innerHTML=table(["Student ID","Name","Email","Batch"],(data||[]).map(s=>[safe(s.student_code),safe(s.full_name),safe(s.email),safe(s.batches?.name||"—")]));
}


$("exportSelectedBatch").onclick = async () => {
  try {
    const batchId = $("exportBatchSelect").value;

    if (!batchId) {
      return toast("Please select a batch first.");
    }

    const { data: batch, error: batchError } = await sb
      .from("batches")
      .select("name")
      .eq("id", batchId)
      .single();

    if (batchError) throw batchError;

    const { data, error } = await sb
      .from("students")
      .select("student_code,full_name,email,phone")
      .eq("batch_id", batchId)
      .order("full_name");

    if (error) throw error;

    if (!data || !data.length) {
      return toast("No students found in this batch.");
    }

    downloadCSV(
      batch.name.replace(/[^a-z0-9]/gi, "_") + "_Students.csv",
      data
    );

    toast("Selected batch exported successfully.");
  } catch (e) {
    err(e);
  }
};


function downloadCSV(name,rows){
 if(!rows?.length)return toast("No data to export");
 const keys=Object.keys(rows[0]);
 const csv=[keys.join(","),...rows.map(r=>keys.map(k=>'"'+String(r[k]??"").replace(/"/g,'""')+'"').join(","))].join("\n");
 const a=document.createElement("a");
 a.href=URL.createObjectURL(new Blob([csv],{type:"text/csv"}));
 a.download=name;
 a.click();
 URL.revokeObjectURL(a.href);
}

// Attendance register: admin and trainer can mark attendance.
$("loadAttendance").onclick=async()=>{
 try{
  if(!canManageAttendance())throw Error("You are not allowed to mark attendance.");
  const {data,error}=await sb.from("students").select("id,student_code,full_name").eq("batch_id",$("attendanceBatch").value).order("full_name");
  if(error)throw error;
  const {data:existing,error:attError}=await sb.from("attendance").select("student_id,status").eq("date",$("attendanceDate").value);
  if(attError)throw attError;
  const map=Object.fromEntries((existing||[]).map(x=>[x.student_id,x.status]));
  $("attendanceList").innerHTML=`<table><thead><tr><th>Student</th><th>Student ID</th><th>Attendance</th></tr></thead><tbody>${(data||[]).map(s=>`<tr data-student="${s.id}"><td>${safe(s.full_name)}</td><td>${safe(s.student_code)}</td><td><select class="att-status"><option ${map[s.id]==="present"?"selected":""} value="present">Present</option><option ${map[s.id]==="absent"?"selected":""} value="absent">Absent</option><option ${map[s.id]==="leave"?"selected":""} value="leave">Leave</option></select></td></tr>`).join("")}</tbody></table>`;
  $("saveAttendance").classList.remove("hidden");
 }catch(e){err(e)}
};

$("saveAttendance").onclick=async()=>{
 try{
  if(!canManageAttendance())throw Error("You are not allowed to mark attendance.");
  const rows=[...$("attendanceList").querySelectorAll("tr[data-student]")].map(r=>({
   student_id:r.dataset.student,
   date:$("attendanceDate").value,
   status:r.querySelector("select").value,
   marked_by:user.id
  }));
  if(!rows.length)return;
  const {error}=await sb.from("attendance").upsert(rows,{onConflict:"student_id,date"});
  if(error)throw error;
  toast("Attendance saved");
  await refreshStats();
 }catch(e){err(e)}
};

async function renderMyAttendance(){
 if(canManageAttendance()){
  $("myAttendance").innerHTML="<p class='muted'>Use the Attendance Register above to mark and review attendance.</p>";
  return;
 }
 if(!student){
  $("myAttendance").innerHTML="<p class='muted'>Your student record is not linked yet. Ask an administrator to add your email address.</p>";
  return;
 }
 const {data,error}=await sb.from("attendance").select("date,status").eq("student_id",student.id).order("date",{ascending:false}).limit(100);
 if(error)throw error;
 $("myAttendance").innerHTML=table(["Date","Status"],(data||[]).map(a=>[a.date,`<span class="pill ${a.status}">${a.status}</span>`]));
}

// Trainer sees the test results view.
async function renderMarks(){
 if(isTrainer()){
  const {data,error}=await sb.from("trainer_exam_results").select("student_name,student_code,exam_title,score,max_score,submitted_at").order("submitted_at",{ascending:false});
  if(error)throw error;
  $("marksList").innerHTML=table(["Student","Student ID","Exam","Score","Submitted"],(data||[]).map(x=>[
   safe(x.student_name),safe(x.student_code),safe(x.exam_title),
   `${x.score??0} / ${x.max_score??0}`,new Date(x.submitted_at).toLocaleString()
  ]));
  return;
 }
 let q=sb.from("exam_submissions").select("*,exams(title),students(full_name,student_code)").order("submitted_at",{ascending:false});
 if(!isAdmin())q=q.eq("student_id",student?.id||"00000000-0000-0000-0000-000000000000");
 const {data,error}=await q;
 if(error)throw error;
 $("marksList").innerHTML=table(["Student","Exam","Score","Submitted"],(data||[]).map(x=>[
  safe(x.students?.full_name||"You"),safe(x.exams?.title),
  `${x.score??0} / ${x.max_score??0}`,new Date(x.submitted_at).toLocaleString()
 ]));
}

// Admin creates tests. New tests are stopped by default.
$("examForm").onsubmit=async e=>{
 e.preventDefault();
 try{
  if(!isAdmin())throw Error("Only administrators can create tests.");
  const {data,error}=await sb.from("exams").insert({
   title:$("examTitle").value.trim(),
   type:$("examType").value,
   duration_minutes:+$("examDuration").value,
   batch_id:$("examBatch").value||null,
   instructions:$("examInstructions").value.trim(),
   created_by:user.id,
   is_published:false
  }).select().single();
  if(error)throw error;
  await renderExams();
  toast("Exam created");
 }catch(e){err(e)}
};

$("questionType").onchange=()=> $("mcqFields").classList.toggle("hidden",$("questionType").value!=="mcq");

async function renderExams(){
 if(isTrainer()){
  $("examList").innerHTML="<p class='muted'>Online tests are not available in the Trainer Portal.</p>";
  return;
 }
 let q=sb.from("exams").select("*,questions(count)").order("created_at",{ascending:false});
 if(!isAdmin())q=q.eq("is_published",true);
 const {data,error}=await q;
 if(error)throw error;
 const exams=data||[];
 $("examList").innerHTML=exams.map(x=>`<article class="exam-card"><span class="pill ${x.is_published?"present":"absent"}">${x.is_published?"LIVE":"STOPPED"}</span><h4>${safe(x.title)}</h4><p>${x.duration_minutes} minutes • ${x.questions?.[0]?.count||0} questions</p>${isAdmin()?`<div class="exam-actions"><button class="primary" data-toggle-exam="${x.id}" data-published="${x.is_published}">${x.is_published?"Stop":"Start"}</button><button class="danger" data-delete-exam="${x.id}">Delete</button></div>`:`<button class="secondary" data-start="${x.id}" ${!x.is_published?"disabled":""}>Start test</button>`}</article>`).join("")||"<p class='muted'>No examinations available.</p>";
 $("questionExam").innerHTML=exams.map(x=>`<option value="${x.id}">${safe(x.title)}</option>`).join("");
 document.querySelectorAll("[data-start]").forEach(b=>b.onclick=()=>startExam(b.dataset.start));
 document.querySelectorAll("[data-toggle-exam]").forEach(b=>b.onclick=()=>setExamStatus(b.dataset.toggleExam,b.dataset.published!=="true"));
 document.querySelectorAll("[data-delete-exam]").forEach(b=>b.onclick=()=>deleteExam(b.dataset.deleteExam));
}

async function setExamStatus(id,makeLive){
 try{
  if(!isAdmin())throw Error("Only administrators can start or stop tests.");
  const {error}=await sb.from("exams").update({is_published:makeLive}).eq("id",id);
  if(error)throw error;
  toast(makeLive?"Test started and published":"Test stopped");
  await renderExams();
  await refreshStats();
 }catch(e){err(e)}
}

async function deleteExam(id){
 if(!isAdmin())return toast("Only administrators can delete tests.");
 if(!confirm("Delete this test permanently? Its questions and submitted results may also be deleted because they are linked to this test."))return;
 try{
  const {error}=await sb.from("exams").delete().eq("id",id);
  if(error)throw error;
  toast("Test deleted");
  await renderExams();
  await refreshStats();
  await renderMarks();
 }catch(e){err(e)}
}

$("questionForm").onsubmit=async e=>{
 e.preventDefault();
 try{
  if(!isAdmin())throw Error("Only administrators can add questions.");
  const type=$("questionType").value;
  const opts=type==="mcq"?{A:$("optA").value,B:$("optB").value,C:$("optC").value,D:$("optD").value}:null;
  const {error}=await sb.from("questions").insert({
   exam_id:$("questionExam").value,
   type,
   prompt:$("questionText").value.trim(),
   options:opts,
   correct_answer:type==="mcq"?$("correct").value:null,
   marks:+$("questionMarks").value
  });
  if(error)throw error;
  $("questionForm").reset();
  toast("Question added");
  await renderExams();
 }catch(e){err(e)}
};

async function startExam(id){
 try{
  const {data:ex,error:e}=await sb.from("exams").select("*").eq("id",id).single();
  if(e)throw e;
  const {data:qs,error}=await sb.from("questions").select("*").eq("exam_id",id).order("created_at");
  if(error)throw error;
  if(!qs.length)throw Error("This exam has no questions yet.");
  currentExam=ex;
  examQuestions=qs;
  answers={};
  questionIndex=0;
  deadline=Date.now()+ex.duration_minutes*60000;
  $("takeExamPanel").classList.remove("hidden");
  $("takeExamTitle").textContent=ex.title;
  $("takeExamPanel").scrollIntoView({behavior:"smooth"});
  renderQuestion();
  clearInterval(timerHandle);
  timerHandle=setInterval(()=>{
   let sec=Math.max(0,Math.ceil((deadline-Date.now())/1000));
   $("examTimer").textContent=`${Math.floor(sec/60)}:${String(sec%60).padStart(2,"0")}`;
   if(!sec)submitExam();
  },500);
 }catch(e){err(e)}
}

function renderQuestion(){
 const q=examQuestions[questionIndex];
 $("examQuestion").innerHTML=`<div class="question"><p class="eyebrow">QUESTION ${questionIndex+1} OF ${examQuestions.length} • ${q.marks} MARKS</p><h3>${safe(q.prompt)}</h3>${q.type==="mcq"?Object.entries(q.options||{}).map(([k,v])=>`<label class="option"><input type="radio" name="answer" value="${k}" ${answers[q.id]===k?"checked":""}>${k}. ${safe(v)}</label>`).join(""):`<label>Language<select id="codeLanguage"><option value="python">Python 3</option><option value="c">C (GCC)</option><option value="cpp">C++ (G++)</option><option value="javascript">JavaScript</option></select></label><label>Your code<textarea id="codeAnswer" rows="9" placeholder="Write your solution here…">${safe(answers[q.id]||"")}</textarea></label><p class="muted">Programming answers are saved as source code. This demo does not securely auto-grade code.</p>`}</div>`;
 $("nextQuestion").classList.toggle("hidden",questionIndex===examQuestions.length-1);
 $("submitExam").classList.toggle("hidden",questionIndex!==examQuestions.length-1);
}

function saveCurrentAnswer(){
 const q=examQuestions[questionIndex];
 if(q.type==="mcq")answers[q.id]=$("examQuestion").querySelector('input[name="answer"]:checked')?.value||"";
 else answers[q.id]=$("codeAnswer")?.value||"";
}

$("nextQuestion").onclick=()=>{
 saveCurrentAnswer();
 questionIndex++;
 renderQuestion();
};
$("submitExam").onclick=submitExam;

async function submitExam(){
 if(!currentExam)return;
 saveCurrentAnswer();
 clearInterval(timerHandle);
 try{
  let score=0,max=0;
  const response=examQuestions.map(q=>{
   max+=q.marks;
   const a=answers[q.id]||"";
   if(q.type==="mcq"&&a===q.correct_answer)score+=q.marks;
   return {question_id:q.id,answer:a,type:q.type};
  });
  const {error}=await sb.from("exam_submissions").insert({
   exam_id:currentExam.id,
   student_id:student?.id,
   answers:response,
   score,
   max_score:max
  });
  if(error)throw error;
  toast(`Test submitted. MCQ score: ${score}/${max}. Programming answers await manual review.`);
  $("takeExamPanel").classList.add("hidden");
  currentExam=null;
  await renderMarks();
 }catch(e){err(e)}
}

// Excel import: requires SheetJS loaded in index.html.
// The selected batch is assigned to all imported rows.
let excelRows=[];

$("previewExcel").onclick=()=>{
 try{
  const file=$("studentExcel").files[0];
  if(!file)throw Error("Choose an Excel file first.");
  const reader=new FileReader();
  reader.onload=ev=>{
   try{
    const wb=XLSX.read(ev.target.result,{type:"array"});
    const sheet=wb.Sheets[wb.SheetNames[0]];
    const raw=XLSX.utils.sheet_to_json(sheet,{defval:""});
    if(!raw.length)throw Error("The Excel sheet is empty.");
    const normalise=o=>Object.fromEntries(Object.entries(o).map(([k,v])=>[
     String(k).trim().toLowerCase().replace(/[\s-]+/g,"_"),v
    ]));
    excelRows=raw.map(normalise).map(r=>({
     student_code:String(r.student_code||r.student_id||r.id||"").trim(),
     full_name:String(r.full_name||r.name||"").trim(),
     email:String(r.email||"").trim().toLowerCase(),
     phone:String(r.phone||r.mobile||"").trim(),
     batch_id:$("importBatch").value
    }));
    const bad=excelRows.filter(r=>!r.student_code||!r.full_name||!/^\S+@\S+\.\S+$/.test(r.email));
    $("excelPreview").innerHTML=table(
     ["Student ID","Full name","Email","Phone","Validation"],
     excelRows.slice(0,100).map(r=>[
      safe(r.student_code),safe(r.full_name),safe(r.email),safe(r.phone),
      bad.includes(r)?"Missing/invalid required field":"Ready"
     ])
    );
    if(excelRows.length>100)$("excelPreview").insertAdjacentHTML("beforeend",`<p class="muted">Showing first 100 of ${excelRows.length} rows.</p>`);
    $("importExcel").disabled=bad.length>0||!excelRows.length||!$("importBatch").value;
    if(bad.length)toast(`${bad.length} rows need correction before import.`);
   }catch(e){err(e)}
  };
  reader.readAsArrayBuffer(file);
 }catch(e){err(e)}
};

$("importExcel").onclick=async()=>{
 try{
  if(!isAdmin())throw Error("Only administrators can import students.");
  if(!excelRows.length)throw Error("Preview the Excel file first.");
  if(!$("importBatch").value)throw Error("Select a batch.");
  const seen=new Set();
  for(const r of excelRows){
   if(seen.has(r.student_code.toLowerCase()))throw Error(`Duplicate Student ID in Excel: ${r.student_code}`);
   seen.add(r.student_code.toLowerCase());
   r.batch_id=$("importBatch").value;
  }
  const codes=excelRows.map(r=>r.student_code);
  const {data:existing,error:checkError}=await sb.from("students").select("student_code").in("student_code",codes);
  if(checkError)throw checkError;
  if(existing?.length)throw Error(`These Student IDs already exist: ${existing.map(x=>x.student_code).join(", ")}`);
  const {error}=await sb.from("students").insert(excelRows);
  if(error)throw error;
  toast(`${excelRows.length} students imported successfully.`);
  excelRows=[];
  $("studentExcel").value="";
  $("excelPreview").innerHTML="";
  $("importExcel").disabled=true;
  await renderStudents();
  await refreshStats();
 }catch(e){err(e)}
};


async function renderStudents() {
  const { data, error } = await sb
    .from("students")
    .select("*, batches(name)")
    .order("full_name");

  if (error) throw error;

  const groups = {};

  (data || []).forEach(student => {
    const batchName = student.batches?.name || "Unassigned Batch";

    if (!groups[batchName]) {
      groups[batchName] = [];
    }

    groups[batchName].push(student);
  });

  const batchOrder = Object.keys(groups).sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true })
  );

  $("studentList").innerHTML = batchOrder.map(batchName => `
    <div class="batch-student-section">
      <div class="batch-student-heading">
        <h3>${safe(batchName)}</h3>
        <span>${groups[batchName].length} Students</span>
      </div>

      <div class="table-wrap">
        ${table(
          ["Student ID", "Name", "Email", "Phone"],
          groups[batchName].map(s => [
            safe(s.student_code),
            safe(s.full_name),
            safe(s.email),
            safe(s.phone || "—")
          ])
        )}
      </div>
    </div>
  `).join("") || "<p>No students found.</p>";
}
