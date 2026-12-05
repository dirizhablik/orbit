> Superseded by docs/superpowers/specs/2026-12-04-orbit-v1-design.md; kept for history.

# Orbit — Product Requirements Summary

> **Orbit — Your Life, In Motion.** A personal life-planning platform that helps people understand,
> organize, and realistically balance responsibilities, goals, relationships, interests, and time.

This is a summary for engineers. It states what Orbit is for and what each version includes, so
technical decisions can be checked against product intent. Delivery order lives in
[ROADMAP.md](./ROADMAP.md).

## Problem

Calendars record _when_ things happen and task managers record _what_ needs doing. Neither
understands how commitments affect each other: a heavy exam week squeezes friends, sleep, and
side projects without anyone noticing. Orbit's goal is not to maximize completed tasks or fill
every free hour. It aims to help people make meaningful progress across the areas of life they
value.

## Users

| Phase     | Users                                                                                                                       |
| --------- | --------------------------------------------------------------------------------------------------------------------------- |
| Initial   | One university student balancing academics, clubs, fitness, friends, hobbies, projects, and career. Single-user deployment. |
| Long term | Students, professionals, and anyone with a complex personal schedule. Multi-user, possibly with optional collaboration.     |

**Design constraint:** the data model and copy must not assume every user is a student. For
example, the default area is "Learning", not "Classes", and `Commitment.kind` includes `job`,
`project`, and `other`.

## Product principles

1. **Whole-life awareness.** Academics, career, relationships, clubs, health, hobbies, projects,
   and rest are all first-class life areas.
2. **User agency.** Orbit recommends; the user explicitly approves. Nothing changes the schedule
   without approval.
3. **Balanced progress.** Planning respects the user's own priorities and protected time.
4. **Low-friction capture.** Quick text entry, with structured editing afterwards.
5. **Transparency.** Recommendations explain their reasons and show their uncertainty.
6. **Privacy.** Schedules, goals, and relationships are sensitive data.
7. **Realistic planning.** Not every free hour needs to be productive.
8. **Extensibility.** AI and advanced planning can be added without a rewrite.

## V1 — Foundational life planner

| Capability               | Summary                                                                                                                                                                                                        |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dashboard                | Today's agenda, upcoming deadlines, recommendations, weekly workload, progress across life areas, quick add.                                                                                                   |
| Calendar                 | Day/week/month views; local events and time blocks; read-only Google Calendar; recurrence; time zones and DST; filter by area or commitment; busy/free; protected time.                                        |
| Tasks                    | CRUD and completion; deadline, priority, status, estimate; optional subtasks; tasks with or without deadlines; deadlines kept separate from scheduled work sessions.                                           |
| Life areas & commitments | User-defined areas containing commitments (courses, clubs, jobs, projects), goals, tasks, events, resources, and routines.                                                                                     |
| Goals & routines         | Goals without hard deadlines; recurring habits with flexible frequency; optional activities; protected time.                                                                                                   |
| Quick capture            | Rapid entry; deterministic extraction of dates, times, and durations; review of ambiguous input before saving.                                                                                                 |
| Planning intelligence    | Deterministic and testable. Detects conflicts, estimates workload, flags overloaded days, ranks tasks, suggests sessions, respects protected time, approve/reject proposals, explains its reasons. **No LLM.** |

## V2 — AI-assisted planning (future)

Syllabus PDF extraction, LLM natural-language understanding, daily and weekly briefings, smarter
study-session suggestions, optional Google Calendar write access, and preference-aware schedule
generation.

## V3 — Adaptive life copilot (future)

Personalized time estimates, learning from completion patterns, what-if simulations, adaptive
recommendations, long-term goal forecasting, more integrations, and possibly native mobile apps.

## Non-goals for V1

No AI features, calendar write access, background workers, push notifications, collaboration,
billing, or native apps.

## Success signals (qualitative, V1)

- The primary user plans their week in Orbit instead of in a separate calendar plus task list.
- The user approves most planner proposals and never finds a schedule change they did not make.
- Protected time stays protected: the user's rest and relationship time is never consumed by
  suggested work.
