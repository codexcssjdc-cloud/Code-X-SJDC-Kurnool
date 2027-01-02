# CODE-X Management & Test Center

A starter full-stack CODE-X portal built with HTML, CSS, JavaScript and Supabase (Auth + PostgreSQL + Row Level Security). It includes batch/student management, attendance, marks, MCQ and programming tests, certificate PDF generation, and an email-delivery Edge Function.

## Important architecture notes

- **Frontend:** static HTML/CSS/JavaScript (`public/`) — deploy to Netlify or Cloudflare Pages.
- **Authentication/database:** Supabase Auth + PostgreSQL.
- **Certificate email:** Supabase Edge Function + Resend. Add your own Resend API key and verified sending domain.
- **Programming tests:** demo integration with the public Piston API. A public code runner is not suitable for high-stakes exams without a controlled execution service, rate limits and anti-abuse controls.
- **Python:** `python-service/` contains an optional FastAPI health/API starter for future server-side integrations. The core app does not need it to run.

This is a runnable MVP foundation, not a production-certified examination platform. Review security, backups, privacy/consent and exam integrity before using it for official assessments.

## 1. Create Supabase project

1. Create a project at https://supabase.com.
2. Open **SQL Editor** and run `supabase/schema.sql` in full.
3. In **Authentication → Providers**, enable Email. For a simple first test, you may disable email confirmation; enable it before real use.
4. In **Project Settings → API**, copy the Project URL and anon/public key.
5. Open `public/config.js` and paste them into `SUPABASE_URL` and `SUPABASE_ANON_KEY`.

Never put the `service_role` key in frontend files.

## 2. Create the first admin

1. Open the deployed site (or `public/index.html` locally) and choose **Create account**.
2. Register using the email address that should own the portal.
3. In Supabase → Table Editor → `profiles`, find that user's row.
4. Change `role` from `student` to `admin`.
5. Sign out and sign in again. The Admin Portal menu will appear.

All other self-registrations become students. Admin-created student accounts can be handled through the Supabase Auth dashboard initially; a secure invite workflow can be added later.

## 3. Run locally

Because Supabase auth uses browser modules and redirects, serve the folder over HTTP rather than opening the file directly.

```bash
cd codex_management_center/public
python -m http.server 5500
```

Visit http://localhost:5500.

## 4. Deploy free

### Netlify (simple option)
1. Push this project to a GitHub repository.
2. In Netlify choose **Add new site → Import an existing project**.
3. Select the repository.
4. Set **Publish directory** to `public`. No build command is needed.
5. Deploy. Add the deployed URL to Supabase → Authentication → URL Configuration → Site URL and Redirect URLs.

You can also drag the `public` folder into Netlify Drop for a quick preview, but Git-based deployment is easier to maintain.

## 5. Enable certificate email

1. Create a Resend account at https://resend.com and verify a sending domain (or use the provider's permitted test sender for testing).
2. Install Supabase CLI and log in:
   ```bash
   npm install -g supabase
   supabase login
   supabase link --project-ref YOUR_PROJECT_REF
   ```
3. Set secrets:
   ```bash
   supabase secrets set RESEND_API_KEY=re_xxxxxxxxx
   supabase secrets set CERTIFICATE_FROM="CODE-X <certificates@yourdomain.com>"
   ```
4. Deploy:
   ```bash
   supabase functions deploy send-certificate
   ```
5. The Admin dashboard's **Email certificate** action sends the generated PDF to the student's registered email. Delivery depends on Resend/domain verification and its current plan limits.

## 6. Database and access model

- `profiles`: account profile and role.
- `batches`: CODE-X batches.
- `students`: student profile, student ID, batch and email.
- `attendance`: daily Present / Absent / Leave.
- `exams`, `questions`, `exam_submissions`: tests and results.
- `certificates`: generated certificate records and email status.

RLS is enabled. Students can read their own profile/student record, attendance, results and certificates. Admins can manage portal data. The first admin role is assigned manually in Supabase.

## 7. Features in this starter

- Login, registration and role-based navigation.
- Dashboard counts.
- Batch creation.
- Student registration linked to a batch.
- Attendance marking with duplicate-per-day protection.
- Marks and attendance overview.
- MCQ and programming exam creation / attempt interface.
- MCQ automatic grading.
- Programming question submission through Piston demo API.
- PDF certificate generation and email function.
- CSV export of student list.

## Before real-world use

1. Add admin invitation / password reset and audit logs.
2. Configure Supabase backups and database limits.
3. Add exam time windows, server-side grading and controlled code execution.
4. Add certificate templates and verify student identity/email.
5. Publish a privacy notice and obtain appropriate consent for student data.
6. Test RLS with separate student and admin accounts.


## Website content management
After running `supabase/website-content.sql`, sign in to the existing portal using an Admin account. The Admin sidebar contains **Website Management**, which opens `manage-content.html`. Admins can add/edit/publish/unpublish/delete events and upload multiple gallery photos to the `codex-website` Storage bucket. Public pages read only published rows.
