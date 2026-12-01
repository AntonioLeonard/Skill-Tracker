# Skill Tracker — Individual Skill Learning Tracker

A full-stack, framework-free **Individual Skill Learning Tracker** web application built with **HTML5**, **CSS3**, **Vanilla JavaScript (ES Modules)**, and **Supabase** (PostgreSQL, Authentication, Row Level Security, and Realtime).

---

## Project Introduction

**Skill Tracker** helps individual learners turn broad career or study goals into structured, measurable 12-week roadmaps. Users can register securely, define target skills, organize a 12-week curriculum with weekly objectives, topics, and deadlines, record daily study progress with resource and GitHub evidence links, and monitor live analytics synchronized across devices in real time.

---

## Project Objectives

- Provide a distraction-free, responsive workspace built strictly with native web standards (**HTML5**, **CSS3**, **Vanilla JavaScript**) and zero frontend frameworks.
- Enforce strict per-user data isolation using **Supabase Authentication** and PostgreSQL **Row Level Security (RLS)**.
- Give learners structured **12-week roadmaps** with user-controlled task completion (never auto-completing tasks by date).
- Automate **skill and overall progress calculations** from actual task completion records (`completed tasks / total tasks × 100`).
- Synchronize dashboard metrics, charts, tasks, and daily study records across devices in real time using **Supabase Realtime**.

---

## Features

- **User Authentication & Profile Management**
  - Registration (name, email, password), Sign in, Forgot/Reset Password recovery, Password visibility toggle, Session persistence, Route protection, and Profile editing (`full_name`, `learning_focus`, `weekly_goal_hours`).
- **Skill Management (`#/skills`, `#/skills/:id`)**
  - Full CRUD for skills with category, current & target proficiency levels, start & target dates, status, progress percentage, starter chips (`HTML & CSS`, `JavaScript`, `Python`, `React.js`, `SQL`, `Communication Skills`), search & filtering, and dedicated Skill Detail pages.
- **12-Week Learning Planner (`#/planner`)**
  - Week 1–12 timeline navigation, weekly learning objectives, study topic tags, task CRUD with deadlines & priorities (`Low`, `Medium`, `High`), manual status control (`Not Started`, `In Progress`, `Completed`), and Upcoming Deadlines panel.
- **Daily Learning Progress Tracker (`#/practice`)**
  - Log daily sessions (date, skill, task, topic, duration, summary, difficulties, resource URL, project/GitHub evidence URL), prevent duplicate logs on the same date, browse a monthly Calendar Activity View + chronological feed, and automatically recalculate skill progress.
- **Live Dashboard (`#/`) & History/Analytics (`#/analytics`)**
  - Real-time KPI cards, Weekly & Monthly SVG charts, Skill-wise progress, Task completion donut, 30-day Learning Consistency heatmap & streaks, Completed vs. Pending tasks, Completed 12-week plans, filterable history, and milestone Achievements computed strictly from database records.

---

## Technologies Used

- **Frontend:** HTML5, CSS3 (`DM Sans` via Google Fonts, custom design tokens), Vanilla JavaScript (ES2020+ Modules, SVG charts)
- **Backend & Database:** Supabase (PostgreSQL, Supabase Auth, Row Level Security, Supabase Realtime)
- **SDK Loading:** `@supabase/supabase-js` v2 via jsDelivr ESM CDN (zero bundler required)
- **Testing & CI/CD:** Node.js native test runner (`node --test`), GitHub Actions, GitHub Pages (HTTPS static hosting)

---

## Folder Structure

```text
Skill Tracker/
├── .github/
│   └── workflows/
│       └── deploy-pages.yml          # CI tests + GitHub Pages HTTPS deployment
├── .gitignore
├── .nojekyll                         # Ensures clean static file serving on GitHub Pages
├── index.html                        # Application shell & all views
├── README.md
├── assets/
│   └── icons/
│       └── favicon.svg
├── css/
│   ├── reset.css
│   ├── variables.css                 # DM Sans + Sage/Cream/Gold design tokens
│   ├── layout.css                    # Sidebar, topbar, responsive breakpoints
│   └── components.css                # Cards, modals, charts, tables, calendar, badges
├── js/
│   ├── main.js                       # App bootstrap, route guard, Realtime wiring
│   ├── config/
│   │   ├── supabaseConfig.example.js # Tracked Supabase config template
│   │   └── supabaseConfig.js         # Local credentials (gitignored)
│   ├── modules/
│   │   ├── analyticsController.js
│   │   ├── analyticsMetrics.js
│   │   ├── authController.js
│   │   ├── authGuard.js
│   │   ├── dailyProgressController.js
│   │   ├── dashboardController.js
│   │   ├── dashboardMetrics.js
│   │   ├── dom.js
│   │   ├── navigation.js
│   │   ├── plannerController.js
│   │   ├── profileController.js
│   │   ├── router.js
│   │   ├── skillsController.js
│   │   └── state.js
│   ├── services/
│   │   ├── authService.js
│   │   ├── dailyLogService.js
│   │   ├── plannerService.js
│   │   ├── profileService.js
│   │   ├── realtimeService.js
│   │   ├── skillService.js
│   │   └── supabaseClient.js
│   └── utils/
│       ├── logger.js
│       └── validators.js
├── supabase/
│   ├── schema.sql                    # Consolidated SQL schema (001–005)
│   └── migrations/
│       ├── 001_create_profiles.sql
│       ├── 002_create_skills.sql
│       ├── 003_create_learning_planner.sql
│       ├── 004_create_daily_logs.sql
│       └── 005_enable_realtime.sql
└── tests/
    ├── analytics.test.js
    ├── auth.test.js
    ├── dailyLogs.test.js
    ├── dashboardRealtime.test.js
    ├── e2eFlow.test.js
    ├── planner.test.js
    └── skills.test.js
```

---

## Installation Instructions

1. **Clone the repository:**
   ```bash
   git clone https://github.com/<your-username>/<your-repo-name>.git
   cd <your-repo-name>
   ```
2. **Create local Supabase configuration:**
   ```bash
   cp js/config/supabaseConfig.example.js js/config/supabaseConfig.js
   ```
   Fill in your Supabase **Project URL** and **Anon/Public Key** (never use the `service_role` key in frontend code).
3. **Serve locally over HTTP** (required for native ES modules):
   ```bash
   python -m http.server 5500
   ```
   Open `http://localhost:5500` in your browser.
4. **Run automated tests** (requires Node.js 20+):
   ```bash
   node --test tests/*.test.js
   ```

---

## Supabase Setup

1. Create a new project in [Supabase](https://supabase.com/).
2. Navigate to **Project Settings -> API** and copy:
   - **Project URL** (`https://<project-ref>.supabase.co`)
   - **anon / public** key (**never** expose the `service_role` key on the frontend)
3. Navigate to **Authentication -> URL Configuration** and set:
   - **Site URL:** `https://<your-username>.github.io/<your-repo-name>/`
   - **Additional Redirect URLs:**
     - `https://<your-username>.github.io/<your-repo-name>/**`
     - `http://localhost:5500/**`
     - `http://127.0.0.1:5500/**`
4. Under **Authentication -> Providers -> Email**, verify email/password sign-in is enabled (configure email confirmations as desired for production).

---

## Database Schema

All database tables use **Row Level Security (RLS)** so authenticated users can read, insert, update, and delete **only their own rows** (`auth.uid()`).

1. Open **Supabase Dashboard -> SQL Editor**.
2. Paste and run [`supabase/schema.sql`](supabase/schema.sql) (or run `supabase/migrations/001` through `005` in numeric order).

Tables created:
- `public.profiles` — User display name, email, learning focus, weekly goal hours (auto-populated via `on_auth_user_created` trigger).
- `public.skills` — User-tracked skills, proficiency levels, dates, objective, status, and auto-calculated `progress_percentage`.
- `public.learning_plans` — One 12-week roadmap per `(user_id, skill_id)`.
- `public.plan_weeks` — Weeks `1–12` objectives and `topics` (`jsonb`).
- `public.learning_tasks` — Weekly tasks with `planned_date`, `deadline`, `priority` (`Low`/`Medium`/`High`), and user-controlled `status` (`Not Started`/`In Progress`/`Completed`).
- `public.daily_learning_logs` — Daily study records with duplicate-prevention partial unique indexes (`uq_daily_logs_user_date_task` and `uq_daily_logs_user_date_topic`).
- **Realtime:** `supabase_realtime` publication + `REPLICA IDENTITY FULL` enabled for `skills`, `learning_plans`, `plan_weeks`, `learning_tasks`, and `daily_learning_logs`.

---

## Deployment Instructions (GitHub Pages over HTTPS)

1. **Create a GitHub repository** and push your local `main` branch:
   ```bash
   git remote add origin https://github.com/<your-username>/<your-repo-name>.git
   git push -u origin main
   ```
2. **Add Supabase public variables in GitHub** (keeps `js/config/supabaseConfig.js` out of Git):
   - Go to **Repository Settings -> Secrets and variables -> Actions -> Variables**.
   - Create two **Repository Variables**:
     - `SUPABASE_URL` = `https://<project-ref>.supabase.co`
     - `SUPABASE_ANON_KEY` = `<your-supabase-anon-key>`
3. **Enable GitHub Pages:**
   - Go to **Repository Settings -> Pages**.
   - Under **Build and deployment -> Source**, select **GitHub Actions**.
4. **Trigger Deployment & Verify HTTPS:**
   - Pushing to `main` runs `.github/workflows/deploy-pages.yml` (runs `node --test tests/*.test.js`, builds `_site/`, injects `SUPABASE_URL` and `SUPABASE_ANON_KEY`, and deploys via HTTPS).
   - Open `https://<your-username>.github.io/<your-repo-name>/` and verify:
     - Registration, Login, Logout, and Session Persistence
     - Skill CRUD, 12-Week Planner, Daily Learning Logs, and Analytics
     - Live Realtime synchronization across two browser windows/devices

---

## Screenshots

> Add screenshots of your live HTTPS deployment in `docs/screenshots/` after completing your live verification:

- **Login & Authentication:** `![Login Page](docs/screenshots/login.png)`
- **Live Dashboard:** `![Dashboard Overview](docs/screenshots/dashboard.png)`
- **12-Week Learning Planner:** `![12-Week Planner](docs/screenshots/planner.png)`
- **Daily Learning Progress & Calendar:** `![Daily Progress](docs/screenshots/daily-progress.png)`
- **History & Analytics:** `![Analytics](docs/screenshots/analytics.png)`
