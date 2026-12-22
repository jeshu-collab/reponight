# RepoNight

RepoNight coordinates two independent overnight engineering workflows. Contribution Scout gathers issue context and prepares a plan. Documentation Archaeologist compares supported Markdown examples with JavaScript exports and signatures. Night Manager runs both workflows, saves their progress, and writes a morning report.

The included demo uses a local fixture and the offline Echo provider. Echo returns its input and cannot reason about code. Configure a real Omega model to obtain model-generated plans. Tirion is an optional, explicitly enabled proposal worker in this implementation.

## Getting started

Use Node.js 22.18 or newer. The project uses the built-in SQLite module, which may print an experimental warning on Node 22.

~~~bash
npm ci
npm run demo
npm test
~~~

The demo prints the run ID and the paths of the Markdown and JSON reports. Open the Markdown report to see the two intentional documentation mismatches in the sample project.

~~~bash
npm start -- --local fixtures/demo-repo --workflow documentation
npm start -- --repo owner/repository --workflow both
npm start -- --resume RUN_ID
~~~

Replace RUN_ID with the printed ID. A resumed run uses its original configuration and completed checkpoints. Set --state-dir to use a different state directory, and pass the same directory when resuming. Only one process should operate on a given run at a time.

## Configuration

Optional variables can be exported in the shell or loaded with Node's --env-file=.env option. The npm scripts do not load .env automatically.

- GITHUB_TOKEN supplies GitHub API access and is required for the explicit draft-publishing command.
- OPENAI_API_KEY is an example provider credential. Other providers use their documented environment variables.
- NVIDIA_API_KEY enables the NVIDIA hosted Chat Completions integration.
- NEBIUS_API_KEY enables the Nebius Token Factory Chat Completions integration.
- SONAR_TOKEN is used when reading a private SonarQube Cloud quality gate.
- SONAR_REGION can be EU or US. The default is EU.
- OMEGA_HOME can select Omega's local data directory. RepoNight defaults it to the state directory.

Use --model provider:model to select a configured Omega provider. The default is echo. Use --sonar-project PROJECT_KEY to read an existing cloud quality gate. This does not run a Sonar analysis or configure a cloud project.

For NVIDIA GLM 5.3 Flash, use `--model nvidia:z-ai/glm-5.3-flash`. The adapter sends the model ID to NVIDIA's hosted endpoint. Load the key from your local environment or an ignored environment file. The adapter disables automatic retries and limits a request to 120 seconds.

For Nebius GLM 5.3 Flash, use `--model nebius:zai-org/GLM-5.3-Flash` with `NEBIUS_API_KEY`. Nebius and NVIDIA credentials are specific to their respective endpoints.

For a live Tirion proposal with Nebius, add the following to Tirion's user settings and make `NEBIUS_API_KEY` available to the process. The Chat Completions setting selects the endpoint used in the verified workflow.

```toml
[model_profiles.nebius-glm]
provider_profile = "nebius-compatible"
base_model = "zai-org/GLM-5.3-Flash"

[roles]
build = "nebius-glm"

[provider_profiles.nebius-compatible]
service = "openai_compatible"
base_url = "https://api.tokenfactory.nebius.com/v1"
wire_api = "chat"
authentication = { primary = { source = "environment", name = "NEBIUS_API_KEY" } }
```

## How the code is organized

### Entry points and orchestration

- bin/reponight.js parses options, loads saved configuration for a resume, and prints report locations.
- src/orchestrator/night-manager.js opens the run, snapshots the source, and executes the selected workflows independently. A workflow failure is recorded without cancelling its sibling.
- src/storage/checkpoints.js stores run configuration, workflow status, and completed stage outputs in SQLite. Each workflow also writes its own JSONL event log. A stage with a saved output is reused on restart.
- src/reports/morning-report.js writes the combined Markdown and JSON reports.

### Repository access

- src/integrations/repository.js provides local and GitHub adapters. GitHub file reads use the default branch's captured commit SHA. Issue listings are fetched separately and sampled from the first 20 open items, excluding pull requests.
- File collection visits the root and selected common directories to a bounded depth. It keeps up to 120 paths. Files over 250 KB are rejected. Large repositories may therefore receive a partial analysis.

### Contribution Scout

- src/workflows/contribution/scout.js ranks sampled issues using path and filename matches, then reads up to four matching files.
- src/workflows/contribution/workflow.js checkpoints the issue list, investigation, and Omega planning result. A plan is a suggestion for review.
- An explicit issue number is required to enable the contribution proposal worker. Without it, the workflow produces a plan only.

### Documentation Archaeologist

- src/workflows/documentation/drift-detector.js checks simple named imports in Markdown against exported JavaScript names. It also compares explicit signature annotations with exported function signatures.
- src/workflows/documentation/workflow.js checkpoints findings and plans. When Tirion is enabled, it requests a local proposal and repeats the static checks in that worktree.
- Signature annotations use the form shown in fixtures/demo-repo/README.md. The detector uses regular expressions, so complex syntax, re-exports, multiline imports, runtime behavior, and general prose claims can be missed.

### Omega and Tirion

- src/integrations/omega.js creates an Omega runtime and durable run per planning role. Its file store is separate for each workflow. Completed roles are reused and stale running tasks can be retried.
- src/integrations/tirion.js creates a separate Git worktree and branch, then invokes Tirion's documented headless interface. It records the result and optionally runs npm test in that worktree. The real Tirion CLI must be installed and configured.
- A failed or interrupted proposal can leave a modified worktree. The adapter returns existing changes for human review rather than overwriting them.

For a GitHub target, the checkout must be at the analyzed commit before generating proposals. The following command requires an existing checkout and a sampled issue number.

~~~bash
npm start -- --repo owner/repository --checkout /path/to/checkout --issue 123 --tirion --test --model provider:model
~~~

Replace the placeholders with real values. Review each worktree and its test results. No push or merge happens during workflow execution.

After reviewing a GitHub proposal, the separate command below commits the worktree changes, pushes its isolated branch, and opens a draft pull request. It requires the checkout's origin to match the analyzed repository and a GitHub token. Publishing is an explicit human action.

~~~bash
npm run publish-proposal -- --run RUN_ID --workflow documentation --approve
~~~

Use contribution for a contribution proposal. The command never merges a pull request.

### Night shift

- src/orchestrator/night-shift.js periodically fingerprints the selected source and issue sample. It starts a new run when the source changes and logs unchanged intervals.
- bin/night-shift.js is the command-line entry point. Shift state and timestamped events live under the state directory's shifts folder. A resumed shift starts a new continuous measurement period.
- The scheduler records real elapsed time. An unchanged source may produce only one workflow run during a shift. A six-hour offline rehearsal alone does not establish a qualifying hackathon submission.

~~~bash
npm run shift -- --local fixtures/demo-repo --hours 6 --interval 300 --shift-id my-rehearsal
~~~

Use a real repository and configured model for an actual autonomous trial. Hosted model calls may incur cost. Stop the process with Ctrl+C. Repeating the command with the same shift ID and configuration resumes its saved state.

## Tests and recovery

~~~bash
npm test
~~~

Tests cover the examples, static drift checks, GitHub response handling with mocked HTTP, independent workflow failure and retry, a simulated Tirion worktree, and a short shift. The example recovery tests forcibly terminate subprocesses and verify saved results or retry of an active task. Tests use temporary directories.

Reports and checkpoints default to runs/reponight. Each run has separate contribution and documentation JSONL logs, Omega state directories, and morning reports. The SQLite database is shared by runs. Generated data is excluded from Git.

The local source adapter does not freeze file contents. A resumed run can combine previously saved results with newly read files. Start a new run to analyze changed files. A retried provider call starts again from the beginning. There is no exactly-once guarantee for external side effects.

## Integration and submission status

The offline demo and automated tests exercise the local mechanics. Live GitHub access, a real hosted model, Tirion execution, a configured SonarQube Cloud project, and a real draft pull request require separate verification in an environment with the corresponding access. The quality-gate adapter reads status only. The project has not established a passing cloud gate or a qualifying six-hour run.

Official references

- https://www.wemakedevs.org/hackathons/nightshift
- https://github.com/future-agi/omega
- https://www.tirioncode.com/docs/automation/
- https://docs.github.com/en/rest
- https://docs.sonarsource.com/sonarqube-cloud/appendices/web-api

## Earlier examples

The examples folder retains the first Omega experiment, a two-step recovery demonstration, and a standalone documentation inventory. The fixtures folder contains their sample inputs and the full demo repository. These examples are learning aids. The application entry point is bin/reponight.js.
