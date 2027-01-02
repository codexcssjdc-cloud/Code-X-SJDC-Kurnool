# CODE-X Student & Test Management Portal

Static HTML, CSS and JavaScript application using Supabase Auth, PostgreSQL, Row Level Security and Storage. The project is served from this folder directly; `index.html`, `config.js`, `app.js` and the CSS files are at the project root.

## Included features

- Public CODE-X home page, events and gallery.
- Email/password login and student registration.
- Role-based Admin, Trainer, Staff and Student portal views.
- Batch and student management, attendance and manual marks.
- Assignments and student submissions.
- Learning resources with private storage and signed downloads.
- MCQ and programming tests, exam submissions and password-protected exams.
- Certificates and optional certificate email Edge Function.
- Admin website management for events and gallery content.

## Supabase setup

Run these SQL files in Supabase SQL Editor, in this order:

1. `supabase/schema.sql`
2. `supabase/website-content.sql`
3. `supabase/exam-password-migration.sql`
4. `supabase/complete-feature-migration.sql`

The final migration creates the tables and storage policies required by the Marks, Assignments and Learning Resources screens, enables Trainer/Staff roles, and adds the event attachment fields. Back up an existing database before applying migrations.

## Configure the frontend

Edit `config.js` and set:

- `SUPABASE_URL`: your Supabase project URL.
- `SUPABASE_ANON_KEY`: your public anon or publishable key.

Never put a Supabase `service_role` key or other secret in browser code.

## Run locally

From the extracted project root (the folder containing `index.html`):

```bash
python -m http.server 5500
```

Open `http://localhost:5500/index.html`. Do not open the HTML file directly from the filesystem; Supabase authentication and browser modules should be served over HTTP.

## First administrator and roles

1. Register an account through the portal.
2. In Supabase Table Editor, update that account's `profiles.role` to `admin`.
3. Sign out and sign in again.
4. Admin can assign `trainer` or `staff` roles to other profiles. New self-registered accounts default to `student`.

## Deployment

Deploy the project root as the static-site publish directory. There is no `public/` subfolder and no build command. Set the deployed URL in Supabase Authentication → URL Configuration.

## Important limitations

This is an application starter, not a production-certified examination platform. Review database policies, backups, student-data privacy, exam integrity, file retention and email delivery before official use. The programming-test runner uses a public demo integration and is not suitable for high-stakes assessments without a controlled execution service.
