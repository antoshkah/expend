# −expend

A small spending tracker, one month at a time. A month starts on payday (when you add a salary) and runs until the next salary.

Two pages, swipe between them:
1. **The month.** One big number: what you have spent this month. Tap it to add a spending (value, category, date, and where, if you like). Under it, a third of the size, is what you still have **to spend**. Tap the month (`12/26`) to see each day: what you spent, green at or below the daily average and red above it, and what you spent it on. Tap a spending there to change or delete it.
2. **Categories.** A pie of where the month went, then **spendings** (what's left to spend, the same number as on page 1) and **savings**, and **add salary** at the bottom, which starts a new month.

**Adding a salary** takes three steps, each shown only as an icon:
- **wallet with an arrow coming in**: the salary.
- **piggy bank**: the % of it you save. It starts from the default you set in settings, and shows what that puts aside and what's left to spend.
- **calendar**: which month the salary is for (‹ 12/26 ›) and the day it came in. You pick from the three weeks around the start of that month, so November's salary can arrive at the end of October.

**Every number can be changed.** Tap spendings / "to spend" or savings and type a new value. "To spend" and savings are plain numbers that you own, and nothing recalculates them. Your actions only move them:
- a spending takes from "to spend". Once that reaches zero, the rest comes from savings.
- changing or deleting a spending moves the difference back.
- a salary adds its "put aside" part to savings and the rest to "to spend". A salary cannot be changed once it is in. Deleting one leaves spendings and savings as they are.

The menu (top, centred) has **salaries**, **categories**, **settings** and **log out**. Salaries lists each one as its date and amount. Tap one to see the salary, the part put aside (piggy bank) and the part to spend (€), and to delete it.

Plain HTML, CSS and JS, with no build step. Everything is stored in your account in the cloud (Supabase), so it's the same on every device. The style follows [stats](https://github.com/antoshkah/stats) (iA Writer Mono).

## Layout

```
src/            the site (publish this folder)
  index.html
  style.css
  app.js        the app: months, spendings, categories, stats
  cloud.js      Supabase: login + data (plain fetch, no library)
  fonts/        iA Writer Mono (SIL OFL)
supabase/
  schema.sql    the tables + row-level security (run once)
```

## Setup (Supabase)

1. Create a project at [supabase.com](https://supabase.com).
2. **SQL Editor → New query**: paste all of [supabase/schema.sql](supabase/schema.sql) and click **Run**. The last result should list 5 policies called "own rows". Run it again after updating the app: it adds any new columns and is safe to repeat.
3. **Project Settings → API keys**: copy the **Project URL** and the **publishable key** (`sb_publishable_…`, or the legacy `anon` key). Put them at the top of [src/cloud.js](src/cloud.js):
   ```js
   const SB_URL = "https://xxxx.supabase.co";
   const SB_KEY = "sb_publishable_…";
   ```
   The publishable key is meant to be public. Row-level security is what protects the data.
4. **Authentication → Sign In / Providers → Email**: keep it enabled. "Confirm email" is up to you: when it's on, new accounts need to click the emailed link first.
5. **Authentication → URL Configuration**: set **Site URL** to where the site lives (e.g. `https://you.github.io/expend/`) and add it, plus `http://localhost:8000/` for local testing, under **Redirect URLs**. The confirmation email's link comes back there.
6. Optional: once your account exists, turn off **Allow new users to sign up** so only you can use it.

## Run locally

Any static server, from the repo root:

```
npx serve src        # or: python -m http.server 8000 -d src
```

## Host

The `src/` folder works on any static host (GitHub Pages, Netlify, Cloudflare Pages). On your phone, open it in Safari or Chrome and choose **add to home screen**.
