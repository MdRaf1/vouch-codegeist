# Testing Vouch — Judge Guide

This guide walks through testing **Vouch** from scratch, even if you are new to Jira Service Management (JSM).

Before you start, download and unzip **`demo-files/vouch-demo-files.zip`** from this repository. It contains `good/` and `bad/` evidence folders for all 36 demo requests (`PBC-001` through `PBC-036`) plus a `README.txt` explaining what to expect for each folder.

---

## 1. Install the app

1. Open the Vouch installation link provided with the submission.
2. Choose your Jira Service Management site and click **Get it now** / **Install**.
3. Wait for confirmation that **Vouch** is installed on your site.

---

## 2. Create a Jira Service Management space (or use an existing one)

If you already have a JSM space (project) you want to test in, you can reuse it and skip to Step 3.

1. In Jira, click **Spaces** → **+** / **Create space**.
2. Select **Service management** → **General service management** → **Use template**.
3. Choose **Team-managed** or **Company-managed**, give the space a name (for example, `Vouch Audit Demo`), and click **Create space**.

---

## 3. Load the demo engagement

1. Click the **Settings** gear icon (top right of Jira) → **Apps**.
2. In the left sidebar under **Apps**, open **Vouch setup**.
3. Choose your JSM space from the **JSM project** dropdown and pick a request type from the **Request type** dropdown (Vouch loads the space's request types automatically and preselects a matching question type such as *Ask a question* or *Questions for finance*).
4. Click **Load demo engagement**.
5. Wait until the status displays **Demo loaded**.
   - This creates a realistic 36-request FY2026 audit engagement for **Acme Trading Ltd** across 6 areas (Cash, Revenue, Receivables, Payables, Payroll, Fixed assets) with real PDFs and Excel schedules already seeded in every lifecycle state (Requested, Overdue, Needs changes, Ready for review, Needs manual check, Accepted, and Reopened after acceptance).

---

## 4. Explore the project's Vouch page (Dashboard and Register)

1. Open your JSM project and click **Vouch** in the left project sidebar.
2. **Dashboard tab**:
   - Review the summary metrics, the **Status** donut chart, and the **By audit area** horizontal stacked bar chart.
   - Check the **Who to chase**, **Top reasons for sending back**, and **Overdue** tables to see which client owners have overdue or repeatedly bounced items.
3. **Register tab**:
   - Browse the 36 PBC requests table and click any request key to open the Jira issue and inspect the **Vouch evidence** panel (on team-managed issues the panel starts collapsed — click the **Vouch evidence** button under the issue title to open it).
   - Scroll to the **Exports** section below the table to download the two audit evidence register file cards (`vouch-register-{project}-{date}.csv` and `vouch-register-{project}-{date}.html`).

---

## 5. Test the client portal check-and-bounce flow

1. From the **Vouch** Register tab (or from any Jira issue in **Requested** status — for example **PBC-006**, **PBC-012**, or **PBC-030**), open the issue and click **View request in portal** (in the right-hand details panel) to open the JSM Customer Portal view that a client sees (the demo sets you as the requester, so you can reply as yourself without creating a separate customer account).
2. On the portal page, scroll to the **Vouch check** panel to see what Vouch requires for this request.
3. **Upload the bad file(s) first:**
   - Open the matching folder in your unzipped `vouch-demo-files.zip` (for example `PBC-012/bad/` or `PBC-006/bad/`).
   - Add a reply on the portal request attaching the file(s) from `bad/`.
   - In the **Vouch check** panel, press **Submit for review**.
   - After a few seconds, Vouch parses the file(s), fails the check, moves the request to **Needs changes**, and explains the exact issue (for example, wrong invoice amount, missing sample item, or short statement period).
4. **Withdraw the bad file and upload the good file(s):**
   - In the **Vouch check** panel, click **Withdraw** next to the bad file(s).
   - Reply with the file(s) from the matching `good/` folder (for example `PBC-012/good/` or `PBC-006/good/`).
   - Press **Submit for review** again.
   - Vouch re-checks the upload, passes every rule, and moves the request to **Ready for review** for the auditor.

---

## 6. Test the Rovo rescue flow (PBC-021)

> **Note:** Rovo Chat requires a site with Rovo available (Standard, Premium, Enterprise, or a trial); Free sites may not show Chat.
> Everything else in Vouch — including the portal checks, auditor panel, dashboard, register, and MCP — works on Free sites.

**PBC-021** (*Purchase invoices, sample P-21 to P-23*) is pre-seeded in **Needs manual check**: invoice `P-22` writes its payable total in words only (*"One Hundred Twenty-Five Thousand Taka Only"*), so Vouch's deterministic parser intentionally refuses to guess and flags the amount as unread.

1. Open **PBC-021** in Jira (find it from the **Vouch** Register tab).
2. Open **Rovo Chat** (top right) and select the **Vouch assistant** agent.
3. Ask:
   > `Read the unread file on this request and propose its fields`
4. The **Vouch assistant** reads the stored text of the unread bill (`Emerald_Freight_bill_Jul2026.pdf`), extracts the amount (`125,000.00`), and saves a pending field proposal (it never auto-accepts).
5. Look at the **Vouch evidence** panel on PBC-021, review the proposed fields, and click **Confirm**.
6. Vouch re-runs the deterministic rules with the auditor-confirmed value and moves PBC-021 to **Ready for review**.

You can also try other **Vouch assistant** prompts such as *"What's blocking fieldwork?"*, *"Who should I chase today?"*, or *"Why was PBC-010 sent back?"*.

---

## 7. Optional: Connect via MCP

Vouch exposes its read-only engagement status and blockers tools (`get-engagement-status`, `list-blockers`) over Atlassian's Forge MCP server.

1. As an **Organization Admin**, go to **admin.atlassian.com** → **Apps** → **Sites** → `{your site}` → **Connected apps** → **Vouch** → **Details** → **Tools**.
2. Turn on **Expose tools to MCP-compatible apps**.
3. Connect any MCP-compatible client to:
   ```
   https://mcp.atlassian.com/forge/11c2cd48-bf0d-4ff6-a626-576877a3d357
   ```
4. Once authenticated, call `get-engagement-status` or `list-blockers` with your JSM project key to query live audit readiness from outside Jira.
