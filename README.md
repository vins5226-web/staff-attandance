# Staff Attendance (HRMS, version one)

Our own attendance app for about 40 staff. Staff clock in and out on their phones with GPS and a selfie; admins see who is in, fix records, approve leave, plan shifts and export monthly reports for payroll.

It runs on free plans: **Supabase** (database, sign-in, selfie storage) and **Cloudflare Pages** (hosting). Expected running cost: **RM 0 a year** (optionally about RM 50 a year for your own domain name).

## What is in version one

**Staff phone app** (works on Android and iPhone, added to the home screen like an app, no app store)
- Sign up and sign in with a phone number or email. New accounts wait for an admin to approve them.
- One-tap clock in / clock out. Time comes from the server, so changing the phone's clock does nothing.
- Office staff must be inside the office geofence (a circle on the map, e.g. 150 m).
- Sales / field staff can clock in anywhere: the app records GPS, the street address and an optional customer or place name.
- Selfie at every clock-in (front camera, compressed to about 40 KB, deleted automatically after 90 days).
- Own history per month: days worked, late count and minutes, overtime.
- Apply for leave and see leave balances.

**Admin dashboard** (`/admin.html`, on a computer or phone)
- **Today**: who is in, late, absent, on leave or on a rest day, with a map of clock-in locations and selfies.
- **Attendance**: all records with filters. Add a missed clock-in or fix a record; every change needs a reason and is logged.
- **Reports**: monthly summary per person (scheduled days, days worked, absences, leave, unpaid leave, late, early out, overtime hours, hours worked, field check-ins, missing clock-outs). **Export to Excel** for payroll.
- **Leave**: approve or reject, see balances.
- **Roster**: weekly grid. Each person has a usual shift; override any day with another shift or "Off". "Copy last week" button.
- **Staff**: approve sign-ups, set usual shift, field/office, join date, role, leave entitlement overrides, reset passwords.
- **Settings**: company name and colour, work days, office locations (pin on a map + radius), shifts (overnight shifts supported), leave types, selfie retention, weekly **Excel backup**.

**Malaysia rules built in**
- Leave defaults follow the Employment Act 1955: annual leave 8 / 12 / 16 days and sick leave 14 / 18 / 22 days by years of service, hospitalisation 60, maternity 98, paternity 7. Emergency leave is taken from annual leave. All editable.
- Late, early-out and overtime are counted against each person's own shift (with a grace period per shift and a minimum overtime setting).
- PDPA: location is captured only at clock-in and clock-out, never tracked during the day. Staff see a privacy note in the app. Selfies are private (admins only) and auto-deleted.

**Not in version one** (planned): payroll with EPF / SOCSO / EIS / PCB (phase 2), claims, push notifications, public holiday calendar.

---

## Setup (about 30 minutes, no coding)

You do these steps once. You need a computer and a Google or GitHub account.

### 1. Create the database (Supabase, free)

1. Go to <https://supabase.com>, click **Start your project** and sign up (you can sign in with GitHub).
2. Click **New project**. Name: e.g. `attendance`. Set a strong database password and save it somewhere safe. **Region: Southeast Asia (Singapore)**. Plan: **Free**. Click **Create new project** and wait a minute.
3. In the left menu open **SQL Editor** → **New query**. Open the file [`supabase/schema.sql`](supabase/schema.sql) in this repository, click the copy button, paste everything into the editor and click **Run**. You should see "Success. No rows returned".
4. In the left menu open **Authentication** → **Sign In / Providers** (may be called **Providers** → **Email**). Make sure **Email** is enabled and **allow new users to sign up** is on, then turn **OFF "Confirm email"** and save. (Staff sign up with phone numbers, so there is no inbox to confirm.)
5. Open **Project Settings** → **API** (or **Data API** / **API Keys**). Keep this page open: you need the **Project URL** and the **anon public** key (may be called **publishable** key).
   - Never use or share the **service_role** / **secret** key.

### 2. Connect the app to your database

1. On GitHub, open this repository → folder `web/js` → file `config.js` → click the ✏️ pencil (Edit).
2. Replace `https://YOUR-PROJECT-ID.supabase.co` with your Project URL, and `YOUR-ANON-KEY` with your anon / publishable key. Keep the quote marks.
3. Click **Commit changes**.

The anon key is meant to be public (it is visible to every phone that opens the app anyway). The database rules in `schema.sql` make sure staff can only see their own records and only admins can see everything.

### 3. Put the app online (Cloudflare Pages, free)

1. Go to <https://dash.cloudflare.com/sign-up> and create a free account.
2. Open **Workers & Pages** → **Create** → **Pages** tab → **Connect to Git** (or "Import an existing Git repository"). Connect your GitHub account and pick **staff-attandance**.
3. Build settings: Framework preset **None**, Build command **(leave empty)**, Build output directory **`web`**. Click **Save and Deploy**.
4. After a minute you get a link like `https://staff-attandance.pages.dev`. That is your app. Every time this repository changes, Cloudflare updates the site automatically.
5. Optional: under **Custom domains** you can add your own domain (about RM 50 a year from a domain registrar).

### 4. First sign-in (you become the admin)

1. On your computer open `https://<your-link>/admin.html`.
2. Click **New staff? Create an account** and sign up with your email. **The very first account automatically becomes the admin.**
3. Go to **Settings**:
   - Type your **company name** and pick a colour, tick your normal **work days**, click **Save**.
   - **Office locations** → **+ Add location**. Easiest: stand in the office with your phone or laptop, click **📍 My current location**, or tap your office on the map. Set the radius (150 m works for most offices). Save.
   - **Shifts** → **+ Add shift**, e.g. *Office* 09:00 – 18:00 with a 60-minute break and 5 minutes grace. Add every shift you use (a night shift like 22:00 – 06:00 is fine).

### 5. Add your staff

1. Send staff the link (e.g. by WhatsApp): `https://<your-link>/`
2. Each person opens it on their phone, taps **New staff? Create an account**, enters their name, **phone number** (or email) and a password.
3. They add it to their home screen: Android Chrome ⋮ → **Add to Home screen / Install app**; iPhone Safari Share → **Add to Home Screen**. The first time they clock in, the phone asks to allow **location** and **camera**: they must tap **Allow**.
4. In the dashboard open **Staff** → **Review & approve** for each person. Set their **usual shift**, **join date** (for leave entitlement), **gender** (for maternity/paternity leave), and tick **Field / sales staff** for people who clock in at customer locations. Click **Approve**.
5. Use **Roster** for anyone whose shift changes during the week.

Tip: Supabase limits how many accounts can be created from one internet connection in a short time (about 30 every 5 minutes). If many staff sign up at once on the office Wi-Fi and get an error, wait a few minutes or let them use mobile data.

### 6. Every week (2 minutes)

- Click **Download backup** on the dashboard (a yellow reminder appears when it is due) and save the Excel file to Google Drive or OneDrive. The free database plan has no automatic backups.
- Old selfies are deleted automatically when an admin opens the dashboard.

### Good to know about the free plans

- **Supabase pauses a free project after 7 days with no activity** (for example a long holiday shutdown). If the app stops loading after a break, sign in to supabase.com and click **Restore project**; nothing is lost. Daily use keeps it awake.
- Free limits are far above what 40 staff need: 500 MB database, 1 GB file storage (selfies use roughly 40–50 MB a month and are deleted after 90 days), 50,000 monthly users.
- If you outgrow it later, Supabase Pro is about USD 25 a month. Cloudflare Pages stays free.

### Forgot password

Staff ask an admin. Admin: **Staff** → **Edit** → **Reset password** → type a new one → tell the staff member.

### Pilot plan

Run it with 5–10 staff for two to four weeks while Infotech keeps running, compare the monthly report with Infotech's, then roll out to everyone and cancel Infotech.

---

## How it works (for whoever maintains it)

```
web/                     static site served by Cloudflare Pages (no build step)
  index.html             staff phone app
  admin.html             admin dashboard
  js/config.js           Supabase URL + anon key (the only file you edit)
  js/common.js           shared helpers (Supabase client, dates in Asia/Kuala_Lumpur, GPS, UI)
  js/auth.js             sign-in / sign-up (phone numbers become <phone>@phone.staff logins)
  js/staff.js            staff app
  js/admin.js            dashboard
  sw.js, manifest.webmanifest, icons/   installable web app (PWA)
  _headers               Cloudflare headers (camera + location allowed for this site only)
supabase/schema.sql      all tables, security rules, clock-in logic, reports, selfie bucket
```

- **All clock-in checks run in the database** (`clock_in` / `clock_out` functions): account active, selfie belongs to the person, distance to the nearest office vs. radius + GPS allowance, field-staff exception, which shift applies (roster → usual shift on work days → none), and the server's own time. Staff cannot write attendance rows directly.
- **Late / early-out / overtime** are calculated by a database trigger from the shift snapshot saved with each record, so changing a shift later does not rewrite history.
- **Row level security**: staff read only their own rows; admins read everything; settings, sites and shifts are read-only for staff. Admin edits of attendance go through `admin_save_attendance` / `admin_delete_attendance`, which write to `attendance_edits` with the reason.
- Libraries are loaded from CDNs with pinned versions: supabase-js 2.45.4, Leaflet 1.9.4 (OpenStreetMap tiles), SheetJS 0.20.3 (Excel). Street addresses for field check-ins come from OpenStreetMap Nominatim (free, no key).
- Re-running `schema.sql` is safe: it keeps data, re-creates functions and security rules.

### Known limits

- A determined person can fake GPS with a spoofing app. The selfie and the map of check-ins make this visible; the app does not do face recognition.
- Public holidays are not automatic yet: set those days to **Off** in the roster.
- iPhone home-screen apps sometimes ask for location permission again after an iOS update.
