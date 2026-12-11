# CLAUDE.md — CSU Event Tracker

Event registration and attendance tracking for Caraga State University. This folder is a Git working copy of
`github.com/giovannimamogay/CSUEventTracker` (public; GitHub Pages serves `main`, folder `/`).
Live: `https://giovannimamogay.github.io/CSUEventTracker/`. Setup steps: `docs/SETUP.md`.

First used for **SINAG 2026** (event code `SINAG2026`, December 14, 2026), built and published 2026-12-11.

## Map

| Path | What it is |
|---|---|
| `index.html`, `js/participant.js` | Participants: open events, registration, the "Download your Event ID now" screen |
| `coordinator.html`, `js/coordinator.js` | Events, sessions, ID design editor, facilitators, registrants, reports, clearing records, staff |
| `facilitator.html`, `js/facilitator.js` | Scanner (time in/out per session, offline queue), find and show an ID, walk-ins |
| `js/idcard.js` | Draws the Event ID: design + QR + name + role + code; PNG with 300 ppi written in |
| `js/sb.js` | Supabase web API without a library (auth, tables, RPC, storage) |
| `js/config.js` | Project URL and publishable key (public by design). Never the service role key |
| `supabase/setup.sql` | Tables, row-level security, functions, storage bucket. Safe to run again |
| `sw.js` | Keeps the app's files on the phone for offline use |
| `tests/selftest.html` | 31 checks: codes, QR decoding from finished IDs, PNG, Excel/CSV |

## Decisions (agreed with the instructor; do not quietly reverse)

- Hosting: GitHub Pages + Supabase (Singapore). The repository is public; no personal data is ever committed.
- No event materials. The coordinator uploads an **ID design**; the participant's own phone builds the ID.
- Standard fields for every event: full name, email, role, affiliation. Roles are editable per event.
- One code per registration (`XXXX-XXXX`, no look-alike characters). The QR carries only the code.
- Attendance per **session**; the first time in and the first time out count.
- Lost IDs: there is no participant "Find my ID". Facilitators search and show the ID (download or share).
- Up to 10 facilitators per event (enforced by a trigger). Android Chrome is the target scanner.
- Coordinators can clear an event's records or delete the event, after being offered the report and
  typing the event code.

## Hard-won facts

- **This Supabase project grants no table privileges by default.** Without the `grant` lines in
  `setup.sql`, every read failed with "permission denied for table events".
- **Supabase's SQL editor says "Success. No rows returned" after an insert**, even when the row was added.
- **Claude cannot sign in to the staff pages**: passwords may not be typed by Claude, and the login goes to
  Supabase, another host. The instructor signs in; Claude checks the database from outside with the
  publishable key (only what visitors may see) and through `register` with consent false, which never inserts.
- **The built-in browser pane refuses service workers.** Test `sw.js` in headless Chrome:
  `_devtools/run_page.ps1 -Root <this folder> -Page tests/swtest.html -Port 8831` (it registered and cached 21 files).
- Code blocks in instructions get pasted with their ``` lines; give SQL as a file to paste whole (`supabase/*.sql`).
- Commits use a repository-local identity with GitHub's noreply address, so no personal email is published.
  Pushing needs the instructor's go-ahead each time.
- `tests/sinag-design-300ppi.png` (the test fixture) is git-ignored. The instructor's original template PNG is
  164 px wide, too small; the 300 ppi export is `SINAG 2026\Sinag Event ID\SINAG 2026 ID Card - Template 300ppi (upload this).png`.
- The SINAG design is 58 x 85.6 mm, not the standard 54 x 85.6 mm; the app prints it at its own width.

## State on 2026-12-11

Published and verified from outside: pages load over HTTPS, visitors see only open events, sign-up is closed,
SINAG 2026 is open with the 300 ppi design, Morning and Afternoon sessions, one facilitator. Not yet tested on
phones (the instructor tests on 2026-12-12): live registration and ID download, camera scanning, offline queue,
the Excel report. Test registrations must be deleted before registration opens to participants.
