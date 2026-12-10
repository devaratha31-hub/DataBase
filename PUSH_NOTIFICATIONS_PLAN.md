# Attendance Push Notifications — Final Plan

Goal: when a teacher posts attendance for a subject, every student in that section
gets a push within ~2 minutes — without polling all ~11k students.

## 1. Watch one student per section
Attendance is posted for a **whole section at once**, so we watch **one student per
section** (a "watcher"). When the watcher's data changes, the whole section changed.

- Sections already classified: **143** (50 Y1 + 51 Y2 + 42 Y3), stored on each student as
  `section`, `study_year`, `resolved_branch`, `timetable_sig`.
- Each student already has `pushTokens` (native FCM/APNs; send via Firebase Admin).

## 2. How often we poll
- **143 sections = 143 requests per cycle** (one watcher each).
- **One cycle every 2 minutes.**
- That is ~1 request/second, ~4,300/hour, **~56,000/day** over an 8 AM–9 PM window.
- Spread each cycle with a small random jitter and a concurrency cap (~10–20 in flight)
  so the 143 requests don't all hit at the same instant.
- Why a steady interval: attendance can be posted **at any time and in any order** (period
  5 at 10 AM, period 1 at 3 PM) — there is no fixed posting time to target, so we just
  poll steadily. Worst-case notification delay = the interval = **~2 minutes**.

## 3. Daily baseline at 8 AM, then compare
**Every morning at 8:00 AM**, snapshot each section (from its watcher's register):
- the **N/M count** = total `held` (the denominator in `attended/held`), and
- **today's date column** = each subject's marks for today (starts empty: all `-`).

This baseline is "nothing posted yet today." Everything after is compared against it.

## 4. How we detect a new posting
Each 2-minute cycle, per section, fetch the watcher's register and compare to the stored state:

1. Has the **N/M count gone up** AND does **today's date column** now have a new `P`/`A`
   mark? -> a period was posted -> **push**.
2. Which subject: the subject row whose **today cell gained a mark**.
3. **Same subject, multiple periods in a day:** the today cell accumulates marks —
   `P` (period 1) -> `P A` -> `P A P` (three periods of that subject). **Each new mark is a
   new period -> push again.** We compare the number of marks in the cell, not empty-vs-filled.
4. Save the new N/M count and today's column.

Order-independent (each subject/cell tracked on its own) and needs **no timetable** in the
watch loop — the subject name comes straight from the register row.

## 4b. Mark the section DONE for the day
Count the marks posted in today's column across all subjects = **periods posted today**.
When that reaches the day's period count (**usually 7**; fewer on short days), mark the
section **done for today** and **stop polling it** until tomorrow's 8 AM baseline.
(This is the only place a day's period count is needed — to know when to stop.)

## 4. What the push says
Just the subject — **"DBMS attendance has been posted."**
- **No Present/Absent** in the notification.
- So it's the **same message for the whole section = one send per subject**, to all the
  section members' `pushTokens`. **No per-student fetch, no fan-out.**
- The student opens the app to see their own P/A.

## 5. Daily cycle and state
- **8:00 AM** — take the baseline (section 3) for every section; reset `done = false`.
- **8 AM onward** — poll every 2 minutes; a section stops the moment it hits all 7 (section 4b).
- A section only keeps getting polled while it still has unposted periods today, so by
  evening most sections are `done` and the load keeps dropping.
- **Evening cutoff (e.g. 9 PM)** — stop remaining sections even if some period never came
  (free period / teacher absent); tomorrow's 8 AM baseline starts fresh.
- Per-section daily state (baseline N/M, today's column, `done`) lives in the **DB**
  (survives restarts) so we never double-send.

## 6. Daily load summary
| Item | Amount |
|---|---|
| Watcher requests | 143 per cycle, one cycle / 2 min -> ~56,000/day |
| Pushes | one per subject that changed, per section (cheap) |
| Per-student fetches | none |

## 7. Pieces
Already built (plumbing):
- `lib/push.js` — Firebase Admin `sendToTokens()`.
- `controllers/push.controller.js` + `routes/push.router.js` — `POST /push/section`
  sends one message to a whole section's tokens.
- `POST /chat/push-token` — the app registers device tokens here.

Still to build (the watch loop):
- `scripts/attendance-watcher.js` (skeleton exists):
  - **8 AM job:** baseline every section (N/M count + today's empty column), `done = false`.
  - **Every 2 min:** for each not-`done` section, fetch the watcher's register; if the N/M
    count rose and today's column gained a mark, for each newly marked subject-period call
    `POST /push/section { year, branch, section, title:"<subject> attendance posted" }`;
    when today's posted count hits 7, set `done = true`.
- Pick each section's watcher (prefer a student who rarely opens the app, so a server
  login doesn't evict their own session).

## 8. To confirm before go-live
1. `npm i firebase-admin`, set `FIREBASE_SERVICE_ACCOUNT`.
2. Whether the portal rate-limits/locks after repeated logins. If it does, keep the
   watcher cookie alive (log in once, reuse) — the 2-min cadence already keeps logins rare.
3. `PROXY_BASE` / `PROXY_KEY` point at the FastAPI proxy.
