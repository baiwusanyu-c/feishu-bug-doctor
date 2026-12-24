<p>
  <img src="icon.svg" alt="Bug doctor icon" width="96">
</p>

# Bug doctor

**Overnight triage and next-morning acceptance for Feishu Project defects — as a DeepSeek Harness plugin.**

English | [简体中文](README.zh-CN.md) | [Contributing](CONTRIBUTING.md) | [贡献指南](CONTRIBUTING.zh-CN.md) | [MIT License](LICENSE)

> **Project status:** `0.0.1-rc.1` release candidate. The plugin has been developed and tested on Windows; behavior and configuration may still change. Try it on a non-critical repository before relying on it for unattended runs.

Bug doctor (`feishu-bug-doctor`) connects a local Git repository to a Feishu Project (Meego) requirement. On a schedule — or from the per-defect **立即诊治** action — it pulls pending defects assigned to you, starts an isolated fix session for each one, and leaves a reviewable change set for the next morning.

## Screenshots

**Project overview**

![Bug doctor project overview](assets/screenshots/projects.png)

**Requirements and schedules**

![Bug doctor requirements and schedules](assets/screenshots/requirements.png)

**Bug board**

![Bug doctor bug board](assets/screenshots/bug-board.png)

**Acceptance drawer**

![Bug doctor acceptance drawer](assets/screenshots/acceptance-drawer.png)

Screenshots are taken from the standalone development preview (`pnpm dev`) with its seeded demo data.

## What you get

- **Scheduled and on-demand work.** Give a requirement one or more trigger rules (daily 01:00, Tue/Thu 01:00, cron, or RRULE). Or open the pending-defect pool and use **立即诊治** (Fix now) on a single defect without starting a full run.
- **One reusable worktree per defect.** Each defect gets a `fix/bug-<id>` branch cut from the requirement's development branch. Rework reuses the same worktree instead of creating another one.
- **Trellis-aware fix sessions.** A DSH agent session runs inside the worktree, follows the project's Trellis workflow, performs a self-check, and reports back with the `doctor_report` tool.
- **Reviewable output.** After verification, Bug doctor commits with the requirement id, pushes the branch, and opens a Codeup merge request or a GitHub pull request against the requirement's `developmentBranch`.
- **A local acceptance branch.** Completed bug branches are merged into `fix/<YYYY-MM-DD>_id_<requirementId>` for your morning review. It is never pushed and no roll-up MR is created.
- **Acceptance loop.** Accepting a fix advances the Feishu defect through your configured states (by default 待处理 → 处理中 → 待验证). Rejecting with feedback sends it back for rework in the same worktree. A note on a `not-completed` defect triggers a retry.
- **Audit trail and notifications.** Every attempt is written under `.doctor-log/`; an optional Feishu group bot receives a run summary.

## How a run works

1. **Gate.** The project must be a Git repository with Trellis set up: `.trellis/`, a runnable `.trellis/scripts/task.py`, a `trellis-start` skill view, and the `trellis` CLI. A missing gate requirement fails the whole run and records each defect as `not_completed` with `trellis_missing`. A Trellis version other than `0.6.17` is only a warning.
2. **Pull and decide.** Bug doctor asks Feishu Project for defects assigned to you under the requirement and crosses the result with `.doctor-log/`. Defects that are already ignored, already accepted, awaiting acceptance, or no longer in the configured pending state are skipped. Rejected defects and `not-completed` defects with a note are queued for rework.
3. **Worktree and fix session.** The plugin creates or reuses the bug worktree and starts one DSH agent session in it. When the defect cannot be reproduced, verified, or fixed safely, the session reports `not_completed` instead of forcing a change.
4. **Self-check.** The default budget is three review rounds. Exhausting it produces a `not_completed` record with `self_check_exhausted`.
5. **Commit, push, open a change request.** Commits use `fix(<scope>): <description>[<requirementId>]`. The branch is pushed and a Yunxiao Codeup MR or GitHub PR is opened against the requirement's development branch. The PAT needs permission to create it.
6. **Local acceptance branch.** All completed bug branches are merged into the acceptance branch. Conflicts that cannot be resolved are skipped and reported.
7. **Log and notify.** Each defect gets a JSON record in `.doctor-log/<date>_id_<requirementId>/{completed,not-completed}/bug_id_<bugId>.json`. Bug doctor adds `.doctor-log/` to the project's `.gitignore` and, if configured, sends a Feishu summary card.

After the run, open **Bug doctor → the project → 运行历史** to inspect it. Select **验收通过** or **验收不通过** in the acceptance drawer and press **提交验收** to record the result. Acceptance also drives the configured Feishu state transitions. The PR/MR is still yours to merge: Bug doctor does not auto-merge it into the development branch.

## Requirements

- **DeepSeek Harness (DSH)** `0.3.0-rc.4` or a later `0.3.x`; the package declares `engines.dsh: ^0.3.0-rc.4`.
- **Node.js** `>=22.19.0`, **pnpm** `11.5.1`, and **Git**.
- **Python** on `PATH` for Trellis's `.trellis/scripts/task.py`.
- A **Trellis-initialized Git project** with the `trellis-start` skill view. `trellis` CLI 0.6.17 is expected; other versions produce a warning.
- A **Feishu Project MCP token** for the endpoint `https://project.feishu.cn/mcp_server/v1`.
- For creating change requests: a **Yunxiao Codeup PAT** with read/write access to code repositories and merge requests, or a **GitHub fine-grained PAT** with `contents: write` and `pull_requests: write` for the target repository.
- Optional: a **Feishu group-bot webhook** and signing secret for run summaries.

Bug doctor has been developed and tested on Windows. Other platforms are not verified.

## Install

Bug doctor is published to npm as [`feishu-bug-doctor`](https://www.npmjs.com/package/feishu-bug-doctor) and is listed in the community catalog that powers [dsh-market](https://github.com/dsh-market/dsh-market).

- **dsh-market (recommended on DSH Desktop):** install the [dsh-market](https://github.com/dsh-market/dsh-market) plugin once, open **Plugins → Plugin Market**, search for **Bug doctor**, then choose **Install**.
- **DSH Desktop:** open **Plugins → Add plugin**, enter `feishu-bug-doctor`, then choose **Install** and **Enable now**.
- **DSH CLI:** run `dsh plugin --profile web add feishu-bug-doctor` (replace `web` with your profile). pnpm holds releases younger than 24 hours by default; to try a brand-new version immediately, name it: `dsh plugin --profile web add feishu-bug-doctor@0.0.1-rc.1`.
- **From source:** clone the repository, run `pnpm install && pnpm build:client`, then use **Plugins → Add plugin** and select the directory (the folder that contains `package.json`), or run `dsh plugin --profile web add .`.

Then open **Bug doctor** from the sidebar.

Startup defaults are defined in [`cordis.patch.yml`](cordis.patch.yml) and [`src/host/config.js`](src/host/config.js). The default `dataDir` points at the author's Windows workspace, so set it to a writable path on your machine before the first run:

| Setting                  | Default                                      | Purpose                                                 |
| ------------------------ | -------------------------------------------- | ------------------------------------------------------- |
| `dataDir`                | `D:/dsh-default-workspace/feishu-bug-doctor` | Registry, run records, caches, and lock files           |
| `concurrency`            | `5`                                          | Maximum defects processed concurrently                  |
| `selfCheckMaxRounds`     | `3`                                          | Review rounds before a fix becomes `not_completed`      |
| `doctorLogDir`           | `.doctor-log`                                | Per-project log directory, relative to the project root |
| `timezone`               | `Asia/Shanghai`                              | Timezone used by trigger rules                          |
| `feishuMcpEndpoint`      | `https://project.feishu.cn/mcp_server/v1`    | Feishu Project MCP endpoint                             |
| `expectedTrellisVersion` | `0.6.17`                                     | Preferred Trellis version; mismatches are warnings      |

## Configure and use

Open **Bug doctor → Settings** and:

1. Save your **Feishu Project MCP token** and run the connection check. If you already have a local MCP configuration, the import action can copy its token. Tokens are stored in the DSH credential store by default; a custom JSON file can be selected instead and is stored in plain text.
2. Add your **Codeup PAT** or **GitHub PAT**, depending on the project's remote host. You can run a platform connection check from the same page.
3. Optionally add a **Feishu bot webhook** and signing secret, then send a test message.
4. Add a **project** — a local Git repository with a working Trellis setup. For each requirement, choose its **development branch**; it becomes the worktree base, the MR/PR target, and the acceptance-branch base.
5. Add a **requirement** by URL, by id, or from your Feishu todo list, and add one or more **triggers** for it.
6. Leave the scheduler to run, or open the **待修复** tab, press **刷新待处理**, then use **立即诊治** on one defect.

Results and generated files live in these places:

- `<project>/.doctor-log/` — acceptance records; safe to keep locally and ignored by Git.
- `<dataDir>/` — plugin registry, run history, locks, and downloaded defect attachments.
- `<project parent>/.fbd-worktrees/` — bug and acceptance worktrees, by default; worktrees are kept until you clean them up.

## Important limits

- The acceptance branch is **local only**. Bug doctor never pushes it or opens a roll-up MR, and it does not merge individual bug MR/PRs for you.
- Source edits and fix commits happen only inside plugin-managed worktrees. Outside the worktrees, the plugin writes `.doctor-log/` (and its `.gitignore` entry) in the project root, plus files under `dataDir`.
- Feishu writes are intentionally narrow: acceptance can advance defect states using the project's configured status names.
- Do not put tokens or webhook secrets in issues or logs. Bug doctor redacts secrets in errors and stores credentials outside the repository.
- This is an early release candidate. Verify it against a low-risk project before scheduling unattended runs.

## Development

```bash
pnpm install
pnpm dev              # standalone UI preview with mock data — http://127.0.0.1:4173
pnpm storybook        # component stories — http://127.0.0.1:6006
pnpm test             # Vitest: host and unit suites
pnpm test:e2e         # Playwright end-to-end suite
pnpm typecheck
pnpm lint
pnpm build:client     # writes dist/client.js used by DSH
pnpm gate             # format:check + lint + typecheck + test + client and Storybook builds
pnpm verify           # gate + e2e
pnpm pack:verify      # build, npm pack and validate the publishable tarball (dist/*.tgz)
pnpm release          # bumpp: bump version, commit, tag v<version>, push -> GitHub release
pnpm deps:check       # taze: check for dependency updates
pnpm changelog       # preview Conventional Commits since the last tag
```

`src/host/` is the DSH Host half in plain ESM JavaScript: service contract, scheduler, runner, gate, decision logic, log store, and platform clients. `src/client/` is the React 19 + TypeScript UI. `tests/` contains Vitest suites and Playwright end-to-end tests. `scripts/` holds the client bundle builder, commit-message check, packaging validation, changelog and dsh-market helpers.

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) (or the [Chinese guide](CONTRIBUTING.zh-CN.md)) for the development workflow and pull-request checklist. How a version is cut, published to npm, listed in dsh-market and verified through `dsh plugin add` is described in [RELEASE.md](RELEASE.md) ([简体中文](RELEASE.zh-CN.md)).

## Acknowledgements

The glass controls under `src/client/components/liquid-glass/` come from [bilalgursen/liquid-glass](https://github.com/bilalgursen/liquid-glass) and retain their upstream MIT notices. Treat that directory as vendored code when making changes.

## License

[MIT](LICENSE) © 2026 baiwusanyu-c
