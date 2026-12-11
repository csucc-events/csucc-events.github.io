# CSU Event Tracker

Event registration and attendance tracking for **Caraga State University**.

- **Participants** register for an open event and download their **Event ID**: the event's own ID design with
  their name, role, code and a QR code placed on it.
- **Facilitators** (up to 10 per event) scan Event IDs with an Android phone for **time in and time out** per
  session. Scans are saved on the phone and sent when there is a signal, so a weak venue connection does not stop
  the line. They can also find a participant and show their ID, and register walk-ins.
- **Coordinators** create events of any kind, set sessions and roles, upload the ID design and place its fields,
  assign facilitators, download the attendance report (Excel or CSV), print a paper sheet, and clear or delete an
  event's records.

| Page | Who |
|---|---|
| `index.html` | Participants (`?e=EVENTCODE` opens one event's form) |
| `coordinator.html` | Coordinators |
| `facilitator.html` | Facilitators |

## How it is built

Plain HTML, CSS and JavaScript modules, with no build step, served by GitHub Pages. Data lives in Supabase
(PostgreSQL, sign-in and file storage). Row-level security in `supabase/setup.sql` decides what each role may do.
The publishable key in `js/config.js` is meant to be public.

QR codes are drawn with [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT) and read
with Chrome's built-in barcode reader, or [jsQR](https://github.com/cozmo/jsQR) (Apache-2.0) where that is
missing. Both are in `assets/vendor/`. Names on the IDs use Orbitron (SIL Open Font License, `assets/fonts/`).

Setup: [docs/SETUP.md](docs/SETUP.md). Self-test: open `tests/selftest.html` through a local web server.
