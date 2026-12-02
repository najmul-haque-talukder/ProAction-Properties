# GoHighLevel Native vs. Custom Feasibility & Setup Guide

## 1. Feasibility Answer: Native GoHighLevel vs. Custom Development

**Can all requirements be accomplished using GoHighLevel's native functionality alone?**  
**No — a hybrid architecture (Native GoHighLevel + Custom Embedded Web App) is required.**

| Requirement | Native GoHighLevel | Custom Embedded App (Included Here) |
|---|---|---|
| 12-stage short-sale pipeline & manual stage movement | Native (Opportunities Pipeline) | Mirrored + drag-and-drop & two-way GHL API sync |
| Website lead intake & manual entry | Native (Forms + Contacts + Opportunities) | `/api/leads/intake` + manual intake modal + GHL webhook |
| **Per-stage interactive checklists with completion progress (`7 of 10 items completed`)** | **Not supported natively** (GHL Tasks are flat per contact, not grouped into 12 stage checklists with stage progress counters) | **Full native-feeling stage checklist workspace** |
| **Modify stage checklist templates without affecting existing deals unless chosen** | **Not supported natively** (Workflows cannot cleanly retrofit/exclude existing checklists with selective sync) | **Template Manager with explicit "New deals only" vs "Push to existing deals"** |
| **Add/edit/remove custom checklist items per individual property** | **Limited** (ad-hoc tasks exist, but not inside stage checklists) | **Full per-property custom checklist item CRUD** |
| **Audit stamp on completed items (who + when) & preservation across stage moves** | **Partial** (Tasks don't stay grouped by stage with completion counters across stage moves) | **Every item stays saved across all stages with `completed_by` + timestamp** |
| **Property document & photo storage with role-based access restrictions** | **Limited** (Attachments live in contact notes/custom fields without stage categorization or per-document role locks) | **Categorized file vault with role-based access enforcement** |
| **Foreclosure date tracking + verified postponement log** | **Partial** (Date custom field + workflow alerts, no verified postponement audit table) | **Countdown alerts + Verified Postponement log with source & confirmation #** |

---

## 2. How to Embed & Connect This App to GoHighLevel

### Step 1: Create the Pipeline & Custom Fields in GoHighLevel
1. In your GoHighLevel sub-account, go to **Opportunities → Pipelines → + Create New Pipeline** named `ProAction Properties — Short-Sale Pipeline`.
2. Create the exact 12 stages listed in `ghl/pipeline-blueprint.json`.
3. Create the custom fields listed in `ghl/custom-fields.json` under **Settings → Custom Fields → Opportunity**.

### Step 2: Embed the App Inside GoHighLevel (Custom Menu Link)
1. Deploy this app on HTTPS (e.g. `https://crm.proactionproperties.com`).
2. In GoHighLevel Agency Settings → **Custom Menu Links**, create a new menu link:
   - **Title:** `Short-Sale Checklists`
   - **URL:** `https://YOUR-HOST/?ghl_embed=1&locationId={{location.id}}`
   - **Open in:** `Iframe inside the platform` (this app explicitly allows GoHighLevel `frame-ancestors` in CSP).
3. Optional: On Opportunity/Contact buttons or custom tabs, link directly to a deal using:
   `https://YOUR-HOST/?ghl_embed=1&opportunityId={{opportunity.id}}&contactId={{contact.id}}`

### Step 3: Configure Two-Way Sync
1. Generate a **Private Integration Token** in GoHighLevel (**Settings → Integrations → Private Integrations**) with scopes:
   - `opportunities.readonly`, `opportunities.write`
   - `contacts.readonly`, `contacts.write`
   - `locations/customFields.readonly`
2. Open the **GoHighLevel Sync** tab inside this app, enter your Location ID, Pipeline ID, Private Integration Token, Webhook Secret, and map your 12 GHL Stage IDs.

### Step 4: Configure GHL Workflows (`ghl/workflows-spec.md`)
Point your GHL Workflow **Webhook** actions to:
- `POST https://YOUR-HOST/api/ghl/webhook` with header `x-ghl-secret: <your-secret>`.
