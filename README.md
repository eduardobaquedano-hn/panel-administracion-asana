# Asana workspace access audit and project administration

[Español](README.es.md)

**A Google Apps Script panel for taking inventory of an Asana workspace, inspecting direct memberships and verifying administrative changes through the API.**

## The problem started with a handover

From 2015 through 2021, another company administered the Asana workspace for the Proyecto de Modernización Delegada. In 2022, Inversiones y Servicios Megaplatinum S. de R.L. (INSEMEP) took over project operations. During my time as INSEMEP’s Technical Director, I was responsible for both technology and operations. The handover exposed a gap that affected both: there was no consolidated inventory showing which projects were still active, who administered them or what access each account retained.

By 2025, auditing the workspace had become an operational priority. The Enterprise plan and a service account offered a way to inspect resources through the API. By then, **close to 800 projects had accumulated over almost ten years**. During the broader reorganization, the team consolidated its operations into **roughly 100 projects**, using portfolios organized by department and strategy. Older projects and portfolios were archived, teams were reorganized, and rules, custom fields and multi-homing helped coordinate work across departments.

That experience shaped the experimental panel I built. I wanted an inventory someone could run again, and a record showing what access an account held before and after an intervention. The project counts describe the wider workspace reorganization. The walkthrough below demonstrates the audit mechanism using fictional resources.

## What the audit verifies

An inventory run queries teams, projects, portfolios or users and writes the results to Sheets. The relevant records expose direct members, administrators and guest accounts. Run history preserves the filter and counts of verified resources, pending assignments and errors.

The engineering problem I cared most about was **verifying a role change**. When the designated account needs project admin access, the panel reads its current membership, requests the change if needed and reads the role back. Before converting another administrator to an editor, it checks that the designated account still controls the resource. Team roles remain a manual review step.

Jobs can span Apps Script executions. The panel saves the current phase and resource, and records when it can resume if Asana rate-limits a request.

![Run history showing a project inventory and a verified administrator assignment in the fictional workspace](docs/preview.png)

## Reproduce an audit

Run `node local.cjs` with Node.js 22 or later, or open `INICIAR.cmd` on Windows. The local walkthrough uses fictional memberships.

1. Click **Consultar proyectos** with the **Vigentes** filter. The first run shows one active project processed and **one pending assignment**.
2. Click **Abrir hoja de resultados** and inspect who currently administers that project.
3. Click **Asignar administrador en proyectos**, then run the inventory again. The history retains the initial finding and the subsequent check with **zero pending assignments**.

**Development and scope.** I developed the experimental panel independently with assistance from Codex. All ten actions were tested against the local service. The native integration reads its credential, target account, workspace, portfolio and results workbook from private script properties. Administrative actions in a connected deployment change the configured Asana workspace.

<details>
<summary>Connect an Asana test workspace</summary>

Copy the files from `apps-script/` into a private Apps Script project, preserving the HTML filename and the manifest. Set these private script properties:

| Property | Purpose |
| --- | --- |
| `ASANA_WORKSPACE_ID` | Workspace to inventory |
| `ASANA_TARGET_EMAIL` | Account whose access is being reviewed |
| `ASANA_PORTFOLIO_ID` | Destination portfolio for consolidation |
| `SHEET_ID` | Results workbook |
| `ASANA_PAT` | Private integration credential |

Run `instalarPanel()` as owner and deploy with access restricted to yourself. In this mode, administrative actions change real memberships and portfolios in the configured workspace. Verify permissions and results in a test workspace before operational use.

</details>
