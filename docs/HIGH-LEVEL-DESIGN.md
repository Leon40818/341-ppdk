# PPDK High-Level Design

Owner: A. Use this document for design review during the team rounds and
include the reviewed version in the server release PR (A-03). The design
describes the integrated release. The foundation and classroom branches are
incremental development checkpoints.

## System overview

PPDK lets a teacher prepare activities for a student, switch the browser
into learner mode, and review confirmed work. The browser uses one HTTPS
origin for the application, API, and activity content. Caddy serves the
built React client and routes API and content requests to the Java backend.
The backend owns session authorization, plan revisions, learning contexts,
attempt validation, and reporting. PostgreSQL stores authoritative records.

```mermaid
flowchart LR
    Browser["React browser client"] -->|HTTPS| Gateway["Caddy gateway"]
    Browser --- Device["Browser storage and pending work"]
    Gateway -->|API and activity content| Backend["Java backend"]
    Gateway -->|Static site| Site["Built web assets"]
    Backend --> Database["PostgreSQL"]
    Init["Demo initializer"] -->|Teacher session and application interface| Backend
```

## Module ownership and interfaces

| Owner | Implementation | Shared interface |
| --- | --- | --- |
| A | Browser startup, gateway, deployment, release verification, Windows launcher | Same-origin HTTP and service-worker startup, OpenAPI compatibility, Compose configuration |
| B | Java identity, curriculum, learning, evidence, and reports | Versioned OpenAPI operations, transactional state changes, PostgreSQL migrations |
| C | Teacher workspace, shared frontend, request validation, Mock and Live transport | Teacher navigation and API adapter, session state, planning and preparation screens |
| D | Learner activities, browser queue and synchronization, progress, demo initialization | Learner views, context-scoped drafts, pending work, confirmed receipts and reports |

The frontend and backend OpenAPI files describe the same HTTP contract. B
reviews backend impact, C reviews client and generated validator impact, D
reviews learner or reporting impact when applicable, and A records the
cross-module decision. Mock and Live transport use the same client-facing
behavior at the transport interface. Training and demo assets belong to
their owning module. A assembles the built release outputs.

## Classroom flow and invariants

1. The teacher signs in. The backend creates or rotates the browser session
   and checks CSRF on writes. The client uses the teacher session for the roster
   and plan editor.
2. A teacher-owned plan has a version. Preparing a learning context freezes
   a snapshot of the selected learner, plan, and activity versions.
3. Activation enters the learner session. The browser stores drafts and
   pending work in the owning context. The backend validates evidence,
   records accepted attempts, and returns the receipt for a repeated
   submission without adding another attempt.
4. Reporting reads confirmed attempts and summary data scoped to the
   selected learner. A pending device item stays visible as pending until a
   receipt confirms it. Ending the context requires the original teacher.

## Deployment and verification

Compose starts PostgreSQL, the Java backend, and the gateway. Local demo
defaults work with no .env file. A blank .env.example documents optional
overrides. The Windows launcher generates its local settings, starts the
same stack, initializes the demo, and exports the local HTTPS certificate.
The demo initializer uses the application interface to create sample data.

| Checkpoint | Verification |
| --- | --- |
| Foundation | Check module ownership, configuration, wire shape, and startup prerequisites. |
| Classroom | Trace planning, activation, attempt submission, and reporting through their shared interfaces. |
| Stabilization | Check cross-learner isolation, original-teacher recovery, package inputs, and cold login. |
| Releases | Verify the exact built tree, fresh local startup, distinct teacher sessions, and Windows initialization. |

For design and code reviews, record the affected interface or invariant,
tested commit, observed behavior, and required change. Update this document
when a reviewed change alters an interface, ownership boundary, or
deployment decision.

