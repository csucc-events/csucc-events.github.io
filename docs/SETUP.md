# Setting up CSU Event Tracker

About 10 minutes, once. You need the Supabase project and the GitHub repository already made.

## 1. Create the database (Supabase)

When the app is updated, run the newest `supabase/setup.sql` again the same way. It is safe to run again.


1. Open your project at https://supabase.com/dashboard and choose **SQL Editor** in the left menu.
2. Click **New query**.
3. Open `supabase/setup.sql` from this folder in Notepad, select everything (Ctrl+A), copy, and paste it into the editor.
4. Click **Run**. It should end with "Success. No rows returned".

If it shows an error instead, copy the error text and send it to Claude.

## 2. Create the logins (Supabase)

Logins are made in Supabase, so that only people you choose can sign in.

1. Choose **Authentication** in the left menu, then **Users**.
2. Click **Add user** > **Create new user**.
3. Enter the person's email and a password, tick **Auto Confirm User**, and click **Create user**.
4. Repeat for every coordinator and facilitator (up to 10 facilitators per event).

Give each facilitator their own login; the attendance report shows who scanned whom.

## 3. Make yourself the first coordinator (Supabase)

In **SQL Editor** > **New query**, paste the contents of `supabase/make-coordinator.sql`, change the name
and the email to yours (the email of the login you made for yourself), and click **Run**.

It should say "1 row affected". From then on, add other coordinators and facilitators inside the app
(Coordinator page > Staff); their logins must exist first (step 2).

## 4. Close public sign-up (Supabase)

Choose **Authentication** > **Sign In / Providers** (in some versions **Providers** > **Email**) and turn
**off** "Allow new users to sign up". This stops strangers from making logins. They could not do anything
in the app anyway, because only people on the staff list get a role.

## 5. Publish the app (GitHub Pages)

1. Open the repository on GitHub (account `csucc-events`, repository `csucc-events.github.io`) > **Settings** > **Pages**.
2. Under **Build and deployment**, set **Source** to "Deploy from a branch", **Branch** to `main` and folder `/ (root)`, and click **Save**.
3. After a minute the address appears at the top of that page: `https://csucc-events.github.io/`.
   (A repository named `<account>.github.io` is served at the top of the address, with no folder.)

| Page | Address | Who |
|---|---|---|
| Registration | `https://csucc-events.github.io/` | Participants |
| Coordinator | `https://csucc-events.github.io/coordinator.html` | Coordinators |
| Facilitator | `https://csucc-events.github.io/facilitator.html` | Facilitators |

A registration link straight to one event: `https://csucc-events.github.io/?e=EVENTCODE` (the Coordinator page shows it, with a QR to print).

## 6. Install the staff-admin function (Supabase)

This lets coordinators create staff logins with a password, set a new password, and remove a login, all from
the Coordinator page (Staff). Without it, logins are made by hand as in step 2.

1. Choose **Edge Functions** in the left menu, then **Deploy a new function** > **Via Editor**.
2. Name it exactly `staff-admin`.
3. Delete the sample code in the editor. Open `supabase/functions/staff-admin/index.ts` from this folder in
   Notepad, copy all of it, paste it into the editor, and click **Deploy function**.
4. When it is deployed, open the function's **Details** (or **Settings**) and turn **off**
   "Verify JWT with legacy secret" (in some versions "Enforce JWT verification"). Save. The function checks
   who is asking by itself, and allows coordinators only.
5. Test it: Coordinator page > **Staff** > fill in a name and email > **Create login**.

If the Staff window says the function "cannot find its admin key": open **Project Settings** > **API Keys**,
reveal and copy the **secret** key, then go to **Edge Functions** > **Secrets**, add a secret named `ADMIN_KEY`
with that key as its value, and save. Never paste the secret key anywhere else.

## Before every event

- **Supabase pauses a free project after a week without use.** If the coordinator page says it cannot
  connect, open the Supabase dashboard and click **Restore project**, then wait a few minutes.
- Facilitators open the Facilitator page **while still online** on the morning of the event and tap
  **Get ready for offline**. After that, scanning works without a signal.
