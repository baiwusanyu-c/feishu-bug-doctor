<p>
  <img src="icon.svg" alt="Bug doctor icon" width="96">
</p>

# Bug doctor

**Fixes Feishu Project bugs overnight. You review them in the morning.**

English | [简体中文](README.zh-CN.md) | [Contributing](CONTRIBUTING.md) | [贡献指南](CONTRIBUTING.zh-CN.md) | [MIT License](LICENSE)

> Early release: `0.0.1-rc.3`. Developed and tested on Windows. Try it on a low-risk repository first.

Bug doctor is a DeepSeek Harness plugin. Link a local Git repository and a Feishu Project (Meego) requirement, and it can pull pending bugs, fix them in separate worktrees, and leave an MR/PR and a local acceptance branch ready for your review.

## Screenshots

| Projects                                             | Requirements and schedules                                         |
| ---------------------------------------------------- | ------------------------------------------------------------------ |
| ![Project overview](assets/screenshots/projects.png) | ![Requirements and schedules](assets/screenshots/requirements.png) |
| **Bug board**                                        | **Acceptance drawer**                                              |
| ![Bug board](assets/screenshots/bug-board.png)       | ![Acceptance drawer](assets/screenshots/acceptance-drawer.png)     |

The screenshots use the seeded data from `pnpm dev`.

## What it does

- Runs on a schedule or on demand. Add triggers such as daily at 01:00, Tue/Thu at 01:00, cron, or RRULE; use **Fix now** on a single pending bug when that is all you need.
- Gives each bug a reusable worktree and `fix/bug-<id>` branch. Rework stays in the same worktree.
- Rework and **Continue fix** reuse the bug's DSH session; only after more than 10 reworks is a new session forked from the previous one. Session titles lead with `#<bugId> · <bug title>` and carry no rework marker.
- Review rejection and supplement feedback accept text plus files picked from Explorer, pasted from the clipboard, or dropped into the composer. The Host forwards them to the DSH session as native attachments (raster images reach the model; other files become read-only handles), falling back to local paths if native forwarding is unavailable.
- Starts a DSH agent session that follows the project's Trellis workflow, runs a self-check, and reports back with `doctor_report`.
- Commits with the requirement id, pushes the branch, and opens a Codeup MR or GitHub PR against the requirement's development branch.
- Merges finished bug branches into a local-only acceptance branch, so you can review the full batch in the morning. The acceptance branch is sticky per requirement: later days and rework merges keep updating the same branch instead of creating a new date branch.
- Records every attempt under `.doctor-log/` and, if configured, sends a Feishu group-bot summary.

## How a run works

1. **Gate.** The project must be a Git repository with Trellis set up: `.trellis/`, a runnable `.trellis/scripts/task.py`, the `trellis-start` skill view, and the `trellis` CLI. If a required piece is missing, the run stops and records the bugs as `not_completed`.
2. **Pull and decide.** Bug doctor pulls pending bugs assigned to you for each requirement and checks them against `.doctor-log/`. Bugs already ignored, accepted, awaiting acceptance, or no longer pending are skipped. Rejected bugs and `not-completed` bugs with a note go to rework.
3. **Fix and self-check.** The plugin creates or reuses a worktree and starts a DSH agent session there. The default self-check budget is three rounds. If the bug cannot be reproduced, verified, or fixed safely, the session reports `not_completed` with a reason.
4. **Commit and open a change request.** Commits look like `fix(<scope>): <description>[<requirementId>]`. The branch is pushed and a Codeup MR or GitHub PR is opened. The PAT needs permission to create it.
5. **Acceptance branch and logs.** Finished branches are merged locally; merge conflicts are skipped and recorded. Each bug gets a JSON record under `.doctor-log/<date>_id_<requirementId>/`.

Open the project's **Run history** to inspect a run. On **Bug board**, open **Awaiting acceptance**, choose **Accepted** or **Rejected**, then click **Submit review**. Rejecting requires feedback and/or at least one attachment and starts rework. Accepting advances the Feishu status through the names configured for the project. The plugin does not merge the MR/PR for you. After merging it yourself, use **Clean up worktree…** on the accepted row or in its drawer: after confirmation this removes the local worktree plus the local and remote `fix/bug-<id>` branch, keeping the MR record and logs. The **Accepted** tab also offers **Clean up all worktrees (N)** to clean every worktree still present in the current list at once. Timeline details longer than 500 characters stay collapsed until you click **Show all**.

## Requirements

- DeepSeek Harness `0.4.0-rc.1` or a later `0.4.x`.
- Node.js `>=22.19.0`, pnpm `11.5.1`, Git, and Python on `PATH` (Trellis uses it).
- A Trellis-initialized Git project with the `trellis-start` skill view. Trellis CLI `0.6.17` is expected; other versions only produce a warning.
- A Feishu Project MCP token for `https://project.feishu.cn/mcp_server/v1`.
- A Codeup PAT with repository and MR access, or a GitHub fine-grained PAT with `contents: write` and `pull_requests: write`.
- Optional: a Feishu group-bot webhook and signing secret for run summaries.

Only Windows has been verified so far.

## Install

Bug doctor is on npm as [`feishu-bug-doctor`](https://www.npmjs.com/package/feishu-bug-doctor) and in the [dsh-market](https://github.com/dsh-market/dsh-market) catalog.

- **DSH Desktop:** open **Plugins → Add plugin**, enter `feishu-bug-doctor`, then choose **Install** and **Enable now**.
- **DSH CLI:** run `dsh plugin --profile web add feishu-bug-doctor` (replace `web` with your profile).
- **From source:** run `pnpm install && pnpm build:client`, then add the repository folder from **Plugins → Add plugin** or run `dsh plugin --profile web add .`.

Open **Bug doctor** from the sidebar after installing.

The defaults live in [`cordis.patch.yml`](cordis.patch.yml) and [`src/host/config.js`](src/host/config.js). The default `dataDir` points to a path on the author's Windows machine; change it to a writable path on your machine before the first run.

## Configure and use

Open **Bug doctor → Settings** and:

1. Add your **Feishu Project MCP token** and verify it. You can import the token from your global MCP config. By default it is stored in the DSH credential store; the custom-file option stores it in plain text.
2. Add a **Yunxiao PAT** or **GitHub PAT** for the host your project uses, and run its connection check.
3. Optionally add a **Feishu bot webhook** and signing secret, then send a test message.
4. Under **Projects**, choose **Add project** and select a local repository. Trellis is checked before the project is linked.
5. Open **Requirements & schedules**, add a requirement by link or id (or load your Feishu requirements), pick its development branch, and add one or more triggers.
6. Wait for a trigger, or open **Bug board → Pending fixes**, click **Refresh pending**, and use **Fix now** on a bug.
7. Self-check prompts have three levels: **Settings → Self-check prompt** edits the global default; **Self-check prompt → Settings** on a project card overrides it for that project (saved to `<project>/.doctor/self-check.md`, never added to `.gitignore` automatically — whether to commit it is your call). **Fix now** defaults to the project's effective prompt; **rework** and **continue after interruption** default to this bug's last saved prompt, and an edit becomes the default for the next round. Scheduled runs show no dialog, use the project's current prompt, and save it as that bug's snapshot.

Set each project's **Status name mapping** to the workflow names used in your Feishu space. The pull entry defaults to 待处理; accepting uses the two configured target states in order.

Files written by the plugin:

- `<project>/.doctor-log/`: acceptance records (added to `.gitignore`).
- `<project>/.doctor/self-check.md`: a project's optional self-check prompt override; never added to `.gitignore` or committed automatically.
- `<dataDir>/`: registry, run history, locks, and downloaded attachments.
- `<dataDir>/feedback/<bugId>/`: files uploaded with a rejection or supplement; metadata lives on the bug snapshot and the files stay available for rework and automatic retries.
- `<project parent>/.fbd-worktrees/`: bug and acceptance worktrees, kept until you clean them up.

## Language

The interface supports **简体中文** and **English**. In DSH, use the language button in Bug doctor or change **Settings → General → Language**; the plugin follows the active DSH locale and switches immediately.

In the standalone preview (`pnpm dev`), use the same language button or open `/?lang=en` or `/?lang=zh`. The preview remembers the choice in local storage.

## Appearance and theme

The UI supports **light / dark / system** using DSH's shared theme preference (**Settings → General → Appearance**). Bug doctor's header theme menu updates the same preference; the standalone preview accepts `/?theme=light|dark|system` or the same menu.

Read [DESIGN.md](DESIGN.md) before changing colors, and edit the semantic tokens in `src/client/styles/artideck-tokens.css`; do not hard-code colors in components.

**Requirement IDs in commit titles** is on by default and can be turned off in **Settings → Treatment defaults**. When off, fix commits and acceptance merge commits no longer require or append the `[requirement id]` suffix; the subject format stays `fix(<scope>): <description>` (with the `Co-Authored-By` trailer).

## Limits

- The acceptance branch is local only. Bug doctor never pushes it or creates a roll-up MR, and it does not merge individual bug MR/PRs.
- Source edits happen only in plugin-managed worktrees. Outside them, the plugin writes `.doctor-log/` in the project root, an explicitly saved project self-check prompt under `.doctor/`, and files under `dataDir`.
- Feishu writes are narrow: acceptance advances bug states using the project's configured status names.
- Credentials stay on this machine and are redacted in error messages. Do not put tokens or webhook secrets in issues or logs.
- This is an early release candidate. Verify it on a low-risk project before scheduling unattended runs.

## Development

```bash
pnpm install
pnpm dev          # standalone UI preview with mock data — http://127.0.0.1:4173
pnpm test         # Vitest: host and unit suites
pnpm typecheck
pnpm gate         # format, lint, typecheck, tests, client and Storybook builds
pnpm verify       # gate + Playwright end-to-end tests
```

The host half is plain ESM JavaScript under `src/host/`. The UI is React 19 + TypeScript under `src/client/`; UI copy lives in `src/client/i18n/messages.ts`.

See [CONTRIBUTING.md](CONTRIBUTING.md) for the full development and pull-request checklist, and [RELEASE.md](RELEASE.md) for the release process.

## Acknowledgements

The glass controls under `src/client/components/liquid-glass/` come from [bilalgursen/liquid-glass](https://github.com/bilalgursen/liquid-glass) v4.0.7 under the MIT license, copied verbatim. Treat that directory as vendored code.

## License

[MIT](LICENSE) © 2026 baiwusanyu-c
