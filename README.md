# ProAction Properties — GoHighLevel Short-Sale CRM & Checklist App

A complete short-sale pipeline, customizable stage-checklist CRM, document vault, foreclosure tracker, authentication & team management system, and GoHighLevel two-way integration built to satisfy every requirement in **ProAction Properties – GoHighLevel CRM Requirements**.

## Quick Start

```bash
npm install
npm start
```

- Open `http://localhost:4000` in your browser.
- On first launch (with zero dummy data), create your **Initial Admin Account** to initialize the workspace.
- Public Website Lead Form: `http://localhost:4000/lead-form.html`

To run the automated test suite:

```bash
npm test
```

## Implemented Capabilities

1. **Authentication & Team Management**:
   - Real login/signup with `scrypt` password hashing and `HttpOnly` session cookies (`sessions` table).
   - First registered user automatically becomes `Admin`; Admins can add, edit roles, reset passwords, or deactivate team members (`Admin`, `Acquisitions`, `Transaction Coordinator`, `Field Inspector`).
2. **12-Stage Short-Sale Pipeline**:
   - All 12 stages (`New Lead` through `Closed / Funded`) with exact standard checklists from the requirements document.
   - Switch between **Kanban Board** (drag-and-drop stage movement) and **List View**, plus **CSV Export** (`GET /api/export/pipeline.csv`).
3. **Customizable Stage Checklists**:
   - Edit standard stage templates without altering existing active deals unless explicitly requested.
   - Add, edit, reorder, assign, set due dates, check/uncheck, and delete custom items per individual property.
   - Audit stamp on completed items (`completed_by_name` + timestamp) and per-stage progress counters (`X of Y items completed`).
   - Checklist progress across all stages remains saved when a property moves manually between stages.
4. **Lead Intake**:
   - Manual property creation inside the CRM, standalone public website submission page ([public/lead-form.html](public/lead-form.html) -> `POST /api/leads/intake`), and `POST /api/ghl/webhook` for GoHighLevel triggers.
5. **Property Files & Document Storage**:
   - Upload documents and photos categorized by property & stage with role-based access restrictions (`All Team`, `Acquisitions, TC & Admin`, `TC & Admin Only`, `Admin Only`) and inline preview.
6. **Follow-Up Reminders & Team Accountability**:
   - Schedule lender/seller/title follow-ups, view the topbar Notification & Deadline Alert Center, track overdue tasks, and monitor per-member completion metrics.
7. **Foreclosure Date Tracking**:
   - Approaching-deadline alerts and verified postponement recording with confirmation numbers and audit history.
8. **GoHighLevel Integration & Blueprints**:
   - See [ghl/GHL-SETUP-GUIDE.md](ghl/GHL-SETUP-GUIDE.md) for the **Native vs. Custom Development feasibility assessment** and iframe Custom Menu Link instructions.
   - See [ghl/pipeline-blueprint.json](ghl/pipeline-blueprint.json), [ghl/custom-fields.json](ghl/custom-fields.json), and [ghl/workflows-spec.md](ghl/workflows-spec.md).
