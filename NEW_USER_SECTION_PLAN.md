# Auto-categorize a new student's section on registration

## Where it hooks
`log.controller.js -> post()` runs on every successful portal login (`status === 200`).
- Existing student  -> password refreshed.
- New student        -> `new UsersModel({ number, password })`. **This is the hook point.**

When a new student is created (or an existing one still has no section), assign their
section right away using the same timetable-signature method as the batch classifier.

## How assignment works (one student)
1. Resolve from the roll number: **campus** (26AC.. -> vpharma, else viit), **study year**
   (admit-year prefix, +1 for lateral L35), **branch** (roll branch-code, learned from
   peers). Skip NM rolls and anyone past 4th year.
2. Fetch the student's **timetable** via the FastAPI proxy and compute the signature
   (weekly grid + faculty) — identical to `classify-sections.js`.
3. Match it:
   - If an existing student has the **same signature + same year** -> copy their
     `section` and `resolved_branch`. (The new student joins that section.)
   - If no match -> this is a new/unseen section: take the **next free letter** for that
     (year, branch) and create it.
4. Write `section / study_year / resolved_branch / timetable_sig` onto the student.

## Non-blocking
The login response must stay fast, and step 2 hits the external portal (~1–3 s). So the
assignment runs **fire-and-forget** after the student is saved — the login returns
immediately; the section lands a couple of seconds later. Failures are caught and logged,
never breaking login.

## Failure / retry
- Timetable fetch fails (wrong password, no timetable, portal down) -> leave unassigned.
- A nightly sweep re-tries every student that still has no `section` (also catches
  students created while the proxy was down).

## Caveats
- Study-year is derived from the current academic year automatically (no yearly code edit).
- Brand-new-section letter assignment is best-effort; two simultaneous first-members of a
  truly new section could both get "A". Rare; the nightly sweep can re-normalize.
- Needs `PROXY_BASE` / `PROXY_KEY` env vars pointing at the FastAPI proxy.

## Code
- `lib/sectionAssign.js` — `assignSection(number, password)` (resolve + fetch + match + write).
- `log.controller.js` — calls it fire-and-forget for new students and section-less logins.
- `scripts/resweep-sections.js` (optional) — nightly retry of unassigned students.
