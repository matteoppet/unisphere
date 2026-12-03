# Global Academic & Grading System — Design Document

**Date:** 2026-12-03
**Selected Approach:** Approach 3 — 10 Built-in Country Presets + Manual Custom Scale Builder

## 1. Intent & Why

UniSphere was originally built around the Italian university system (`0–30` exam grades, `18` pass, `/110` graduation base, `CFU` credits, `Laurea Triennale / Magistrale / Ciclo Unico`, and `Esonero 1 / 2` split midterms). To open the platform globally, each user selects their country/location during registration or in Settings, and the entire workspace adapts its grading scale, strict validation, pass/fail thresholds, weighted average, honours/graduation summary, credit unit labels, degree types, split-exam terminology, and form placeholders.

Because the project owner is currently the only user on the platform, automatic conversion of historical grades when switching countries is intentionally out of scope. Instead, the design focuses on accurate per-scale math, strict input rejection of out-of-range grades (e.g., rejecting `28` and accepting `1.4` or `1.8` on Germany's `1.0–5.0` scale), and non-destructive handling if any out-of-scale legacy grades exist.

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **10 researched built-in country presets** covering all major university grading archetypes (`numeric-asc`, inverted `numeric-desc`, `letter-gpa`, `percentage`), plus a `CUSTOM` manual scale builder for any other country or university.
- **Strict scale-aware input validation** everywhere grades are entered (rejecting e.g. `28` and accepting `1.4` / `1.8` on Germany's `1.0–5.0` scale).
- **Global UI adaptation** across Registration (`pages/login.html`), Settings (`pages/settings.html`), Dashboard (`pages/dashboard.html`), Courses (`pages/courses.html`), Exams & Assignments (`pages/assignments.html`), and landing copy (`index.html`).
- **Zero regressions** to existing tests, solo-user isolation (`/squads` and `friendProfiles` stay strictly grade-free), and Firestore security rules.

### Non-Goals
- Full UI language translation (UI stays English; academic domain terminology adapts per country).
- Automatic conversion of existing grades when switching countries in Settings.
- Per-course mixed grading scales within one workspace.

### Anti-Goals
- Silently clamping out-of-scale grades on form input or during cloud sync (e.g., turning `28` into `5.0` on Germany's `1.0–5.0` scale).
- Writing unallowlisted fields to Firestore without updating `firestore.rules`.
- Breaking existing `IT` defaults for legacy accounts without a saved `country`.

## 3. Approaches Considered

1. **Country-Only Registry (~40–50 countries):** Single `country` field, but no escape hatch for unlisted countries or alternate university scales.
2. **Country Registry + Settings Scale Override:** Large catalog plus a scale override dropdown in Settings.
3. **Major Presets (10) + Manual Custom Scale Builder *(Selected)*:** 10 deeply researched major presets with full local terminology + a manual custom scale builder so any student worldwide can configure their exact scale and terms.

## 4. Grading Presets & Custom Scale Builder

### Scale Archetypes
- **`numeric-asc`** (higher is better): valid in `[min, max]`, pass when `grade >= passing`.
- **`numeric-desc`** (lower is better / inverted): valid in `[min, max]` (`min` best, `max` worst), pass when `grade <= passing`.
- **`letter-gpa`**: accepts letter grades (`A+`..`F`, case-insensitive, assisted by `<datalist>`) **or** numeric GPA decimals in `[0.0, 4.0]`. Stored as canonical GPA (`0.0–4.0`); pass when `grade >= 0.7` (`D-`+; `F = 0.0` fails); displayed with letter equivalent (e.g., `A- (3.7)`).
- **`percentage`**: numeric ascending `0–100%`, pass when `grade >= passing`, formatted with `%` and mapped to Honours / Grade Bands.

### Built-in Presets (10 Nations + Custom)

| Code | Country | Archetype | Range | Pass | Avg Includes Fails? | Primary Summary | Secondary Summary / Honours | Credits (Target / Course) | Degree Types | Split Exam Term | Student ID Label |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `IT` | Italy | `numeric-asc` | `0–30` | `>= 18` | No (pass-only) | Weighted Avg (`/30`) | Graduation Base (`/110` = `avg * 110 / 30`) | `CFU` (`180` / `6`) | Laurea Triennale, Laurea Magistrale, Ciclo Unico | `Esonero` (`Esonero 1 / 2`) | `Matricola / Student ID` |
| `US` | United States | `letter-gpa` | `A+–F` (`0.0–4.0`) | `>= 0.7` | Yes | Cumulative GPA (`/4.0`) | Standing (`Summa` >= 3.9, `Magna` >= 3.7, `Cum Laude` >= 3.5, `Good Standing` >= 2.0, `Probation` < 2.0) | `Credits` (`120` / `3`) | Bachelor's, Master's, Associate, PhD / Doctorate | `Midterm` (`Midterm 1 / 2`) | `Student ID` |
| `GB` | United Kingdom | `percentage` | `0–100%` | `>= 40%` | Yes | Weighted Avg (`%`) | Honours (`1st` >= 70%, `2:1` >= 60%, `2:2` >= 50%, `3rd` >= 40%, `Fail` < 40%) | `Credits` (`360` / `20`) | Bachelor's Honours, Master's, Integrated Master's | `Midterm` (`Midterm 1 / 2`) | `Student ID` |
| `DE` | Germany | `numeric-desc` | `1.0–5.0` (1.0 best) | `<= 4.0` | No (pass-only) | Grade Avg (`1.0–5.0`) | Classification (`Sehr gut` <= 1.5, `Gut` <= 2.5, `Befriedigend` <= 3.5, `Ausreichend` <= 4.0, `Nicht ausreichend` > 4.0) | `ECTS` (`180` / `6`) | Bachelor, Master, Staatsexamen / Diplom | `Teilprüfung` (`Teilprüfung 1 / 2`) | `Matrikelnummer / Student ID` |
| `FR` | France | `numeric-asc` | `0–20` | `>= 10` | Yes | Moyenne (`/20`) | Mention (`Très Bien` >= 16, `Bien` >= 14, `Assez Bien` >= 12, `Passable` >= 10, `Ajourné` < 10) | `ECTS` (`180` / `6`) | Licence, Master, Cycle Ingénieur | `Partiel` (`Partiel 1 / 2`) | `Numéro Étudiant / Student ID` |
| `ES` | Spain | `numeric-asc` | `0–10` | `>= 5` | No (pass-only) | Nota Media (`/10`) | Calificación (`Sobresaliente` >= 9.0, `Notable` >= 7.0, `Aprobado` >= 5.0, `Suspenso` < 5.0) | `ECTS` (`240` / `6`) | Grado, Máster Universitario, Doble Grado | `Parcial` (`Parcial 1 / 2`) | `NIA / Student ID` |
| `NL` | Netherlands | `numeric-asc` | `1–10` | `>= 5.5` | No (pass-only) | Weighted Avg (`/10`) | Classification (`Cum Laude` >= 8.0, `Goed` >= 7.5, `Ruim Voldoende` >= 6.5, `Voldoende` >= 5.5, `Onvoldoende` < 5.5) | `ECTS` (`180` / `6`) | Bachelor WO, Bachelor HBO, Master | `Deeltentamen` (`Deeltentamen 1 / 2`) | `Studentnummer / Student ID` |
| `CH` | Switzerland | `numeric-asc` | `1–6` | `>= 4.0` | No (pass-only) | Weighted Avg (`/6`) | Classification (`Excellent` >= 5.5, `Very Good` >= 5.0, `Good` >= 4.5, `Pass` >= 4.0, `Fail` < 4.0) | `ECTS` (`180` / `6`) | Bachelor, Master, Master 90 | `Midterm` (`Midterm 1 / 2`) | `Legi / Student ID` |
| `CA` | Canada | `letter-gpa` | `A+–F` (`0.0–4.0`) | `>= 0.7` | Yes | Cumulative GPA (`/4.0`) | Standing (`Dean's List` >= 3.7, `Honours` >= 3.3, `Good Standing` >= 2.0, `Probation` < 2.0) | `Credits` (`120` / `3`) | Bachelor's, Honours Bachelor's, Master's | `Midterm` (`Midterm 1 / 2`) | `Student ID` |
| `AU` | Australia | `percentage` | `0–100%` | `>= 50%` | Yes | WAM (`%`) | Band & Per-Course 7-pt GPA (`HD=7` >= 80%, `D=6` >= 70%, `C=5` >= 60%, `P=4` >= 50%, `F=0` < 50%) | `CP` (`144` / `6`) | Bachelor's, Honours, Master's | `Midterm` (`Midterm 1 / 2`) | `Student ID` |
| `CUSTOM` | Other / Custom | `numeric-asc` or `numeric-desc` | User `[min, max]` (default `0–100`) | User `passing` (default `50`) | Yes | Weighted Avg | Pass / Fail status | User `creditLabel` (default `Credits`, `120` / `3`) | Bachelor's, Master's, PhD / Doctorate, Other | User `midtermLabel` (default `Midterm`) | `Student ID` |

*(For split midterms: pass-only European presets require both parts to pass to enter the degree average; cumulative systems average any two valid in-range parts.)*

### Custom Scale Builder (`CUSTOM`)
Configurable fields when `country === 'CUSTOM'`: Country/Region Name (optional, `<= 60` chars), Scale Direction (`Higher is better` / `Lower is better`), Min (`0..999`), Max (`1..1000`, strictly `> min`), Passing (`min <= passing <= max`), Display as Percentage (`boolean`), Credit Unit Label (`<= 24` chars), and Split Exam Name (`<= 32` chars).

### Settled Reviewer Decisions
1. **Failing grades in averages:** European retake systems (`IT`, `DE`, `ES`, `NL`, `CH`) keep pass-only weighted averages; cumulative GPA/term-average systems (`US`, `CA`, `GB`, `AU`, `FR`, `CUSTOM`) include all valid in-range grades (including failing grades).
2. **Preserving grades on sync without silent clamping:** Form inputs strictly reject out-of-range grades, while background cloud sync/hydration uses non-clamping sanitization so out-of-scale legacy grades are preserved untouched in storage, excluded from averages, and displayed neutrally.
3. **Australia's 7-point GPA:** Computed per course (each exam percentage mapped to `7 / 6 / 5 / 4 / 0` and credit-weighted) alongside the percentage WAM.

## 5. Data Model, Persistence & Security Rules
- **`profile.country`** (`string`, max 16 chars, default `'IT'`) and **`profile.customGrading`** (optional map, max 10 keys, present only when `country === 'CUSTOM'`) stored in `localStorage` and Firestore `users/{uid}`.
- **`firestore.rules`:** Allowlist and strictly validate `country` and `customGrading` inside `isValidUserPayload` (authored via the `firestore-rules-author` subagent). `friendProfiles` remains untouched and grade-free.
- **`src/lib/authService.js` & `src/lib/migrationService.js`:** Allowlist `country` and `customGrading` in `sanitizeUserProfile` and `ALLOWED_LEGACY_USER_KEYS`. Keep `sanitizeAssignmentItem(raw)` backward-compatible for 1-arg callers, and add `{ gradingSystem, clampOutOfRange }` options.
- Existing `totalTargetCFU` and `course.cfu` storage keys stay unchanged for zero-migration compatibility; UI target-credit bounds widen from `30–360` to `30–600` (within Firestore's `0..1000` rule).

## 6. Global UI Adaptation
- **Registration (`pages/login.html`):** Country `<select id="auth-reg-country">` + conditional Custom Scale Builder panel; updates Target Credits label/default and Degree/Institution placeholders dynamically.
- **Settings (`pages/settings.html`):** Country `<select id="set-country">` + live scale summary badge + conditional Custom Scale Builder panel; updates Degree Type options, Student ID label, Target Credits label, and placeholders dynamically.
- **Dashboard (`pages/dashboard.html`) & Courses (`pages/courses.html`):** Relabel `CFU` to active `creditLabel` everywhere; display formatted primary average + secondary honours/projection/GPA; dynamically update all 5 Courses Degree Progress Summary headers.
- **Exams & Assignments (`pages/assignments.html`) & Shared Modals:** Keep the 5-column table; format grades and pass/fail colors per active scale and direction; show `0/30` when ungraded on `IT` and `-` on all other scales; render out-of-scale grades neutrally without crashing; update modal grade labels, placeholders, `<datalist>` (for `letter-gpa`), split-exam labels, live preview, and strict `setCustomValidity` messages.
- **Landing Page (`index.html`):** Update the Courses & Credits card description to mention global grading & credit systems without breaking `introPage.test.js`.
