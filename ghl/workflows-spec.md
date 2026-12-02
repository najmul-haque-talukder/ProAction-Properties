# GoHighLevel Workflows Specification

Configure these 4 workflows inside GoHighLevel to automate lead intake, reminders, and foreclosure escalations alongside the embedded checklist app:

## Workflow 1: Website / Wholesaler Lead Intake -> Sync to Checklist App
- **Trigger:** `Form Submitted` (Website Short-Sale Form) OR `Opportunity Created` in `ProAction Properties — Short-Sale Pipeline`
- **Actions:**
  1. `Assign to User` (Round-robin or Acquisitions Specialist)
  2. `Webhook (POST)` -> `https://YOUR-HOST/api/ghl/webhook`
     - Header: `x-ghl-secret: <WEBHOOK_SECRET>`
     - Body includes `opportunityId`, `contactId`, `locationId`, `full_name`, `phone`, `email`, `property_address`, `referral_source`, `foreclosure_date`
  3. `Internal Notification` (SMS/Email to assigned team member)

## Workflow 2: Opportunity Stage Changed -> Two-Way Sync
- **Trigger:** `Pipeline Stage Changed` in `ProAction Properties — Short-Sale Pipeline`
- **Actions:**
  1. `Webhook (POST)` -> `https://YOUR-HOST/api/ghl/webhook` (updates stage inside the embedded checklist app without overwriting checklist items)

## Workflow 3: Foreclosure Auction Date Alerts (30d, 14d, 7d, 1d)
- **Trigger:** `Custom Date Reminder` on Opportunity field `Foreclosure Auction Date`
- **Branches:**
  - **30 Days Before:** Internal notification + Email to Transaction Coordinator
  - **14 Days Before:** Urgent SMS + Task to contact lender loss mitigation for postponement status
  - **7 Days Before:** Critical escalation to Managing Partner (Admin) + Transaction Coordinator
  - **1 Day Before:** Final auction alert (if not postponed)

## Workflow 4: Short-Sale Approval Expiration Alert
- **Trigger:** `Custom Date Reminder` on `Short-Sale Approval Expiration Date`
- **Actions:**
  - **14 Days & 7 Days Before:** Notify Transaction Coordinator & Title Company to confirm closing schedule or request lender extension.
