# opencode-model-profiles

opencode plugin: per-model parameter profiles applied at config load and
request time. Extracted from
[matthew-dresden/opencode-config](https://github.com/matthew-dresden/opencode-config)
(`plugins/model-profiles.js` + `lib/model-profiles.js`, single-source
registry) at commit `1857c39b7c7bd5ca38ff976b6df18ab54784dd40`.

## Status

Bootstrapped ahead of the v2 migration cutover. The config repository keeps
its own live copy until the consumer switch (migration story 2.6); until then
this package is **structurally dead**: it is not published to any registry
(publish is canary-gated behind a `REGISTRY_READY` repository variable that is
intentionally unset), and nothing consumes it.

## What it does

The registry (`src/registry.js`) is the single source of truth for per-model
request parameters:

| Model | Profile |
| --- | --- |
| `glm-5.3` | temperature 1.0, thinking enabled, reasoning_effort max |
| `glm-5.3-flash` | temperature 1.0, thinking enabled, reasoning_effort high |
| `claude-opus-5` | deliberate no-op (temperature is non-tunable on the Claude 5 series; overriding degrades output) |

Profile values are vendor-sourced (docs.z.ai/guides/llm/glm-5.3; models.dev
Claude 5 entries), not guessed. The Z.AI transport wrappers in the config
repository enforce the same registry at the fetch boundary, because
OpenCode's reasoning synthesis overrides both config options and
`chat.params`.

## Dual-shape plugin (V1 + V2 from one package)

`index.js` re-exports a single default object that serves both host
generations. It is self-contained: no `@opencode/plugin` import, zero
runtime dependencies.

```js
export default {
  id: "opencode-model-profiles",
  async setup(ctx) { /* V2 host */ },
  async server() { /* V1 host */ },
}
```

- **V2 host** — `setup(ctx)` registers:
  - `ctx.session.hook("context", ...)`: applies the profile's keys
    (temperature included) to the semantic `event.options` of the model
    request — the documented destination of V1 `chat.params`.
  - `ctx.model.transform(...)`: merges the profile into each matching model
    record's `settings` across the active-provider model collection — the
    documented destination of V1 `config`. Per-provider/per-model failures
    are logged through `MODEL_PROFILES_LOG` instead of thrown: a throw inside
    a transform callback disables the entire plugin on opencode 2.0.30
    (observed, SPIKE-2.2).
- **V1 host** — `server()` returns the original hooks
  `{ "chat.params", config }` with verbatim behavior from the extracted
  plugin.

Known open question (R11(d)): the `context` hook covers agent model
requests; if title/compaction requests must also receive profiles, the
`title`/`compaction` hooks need separate registrations once the spike
determines which hook kinds fire for those requests.

## Environment overrides

| Variable | Effect |
| --- | --- |
| `MODEL_PROFILES_DISABLED=1` | skip application entirely (both halves) |
| `MODEL_PROFILES_LOG=<path>` | append timestamped log lines for every applied profile |

## Development

```sh
node --test tests/model-profiles.test.mjs tests/repo-controls.test.mjs
node scripts/check-license.mjs
node scripts/check-tarball.mjs
```

The test suite covers the registry API, the V2 half against a mocked plugin
context (capturing hook/transform registries, fake context events, fake
model editor), and the V1 half against the original fixture config.
`tests/repo-controls.test.mjs` covers CODEOWNERS, the pull request
template's verdict gate, this README's Repository controls section, the
shape of the actionlint workflow, the verdict gate's required-checks
input mirror, and the every-workflow uses: pin check.

## Repository controls

- **CODEOWNERS** (`.github/CODEOWNERS`): `@matthew-dresden` owns every path (`*`) and has explicit rules for these guarded paths: `.github/`, `.gitleaks.toml`, `githooks/`, `ci/`, `scripts/`, `scripts/security/`, and `package.json`. This repository has no lockfile. CODEOWNERS routes review requests to the owner (GitHub does not request a review from a pull request's own author). It blocks a merge only when "Require review from Code Owners" is enabled in branch protection, a setting configured outside this repository's files. A test (`tests/repo-controls.test.mjs`) fails if an explicit rule names a path that no longer exists.
- **Pull request template** (`.github/PULL_REQUEST_TEMPLATE.md`): the verdict gate. A PR stays draft until the code, test, doc, security, and changes-manifest judge verdicts all cover the current head. Any new commit voids prior verdicts. A merge needs a registered verdict-marker approval from an authorized actor plus green required checks, never green CI alone. The marker registry is declared by the repository owner, not by this repository.
- **Automerge gate** (`.github/workflows/automerge.yml` with `scripts/automerge-gate.mjs`): the arming-point check for that verdict-gate policy. The Automerge workflow enables a pull request's auto-merge only after the gate finds the declared writer's latest marker comment carrying the marker string (`VERDICT-PANEL: APPROVED`) and the pull request's current head sha; a stale-head or absent verdict is one typed refusal line and disarms an armed auto-merge, and an undeclared writer fails closed. The declared writer is the `RELEASE_JUDGE_BOT_LOGIN` repository variable, declared by the repository owner outside this repository's files. Check-greenness at merge time stays with branch protection's required checks.
- **Dependabot Auto-merge** (`.github/workflows/dependabot-auto-merge.yml`): the Dependabot plane rides the `pull_request` trigger behind the author no-op gate (the pull request's author must be `dependabot[bot]` - an unforgeable identity that covers every genuine Dependabot pull request including a human's extra push to the branch; a head-branch-name clause would be forgeable by naming any branch `dependabot/**` - and drafts are refused). It performs no checkout and only calls the gh API on the workflow's own `GITHUB_TOKEN`: it mints no App token, and its `permissions` block raises the read-only token a Dependabot-triggered `pull_request` run gets by default; its arming-state read quotes its jq expression, so the enablement step's `already_enabled == 'false'` gate evaluates real state. When a Dependabot pull request lands, the workflow's closed path emits the `release-merge` `repository_dispatch` that wakes the release dispatch listener (AzDO #3249) - the recursion rule's documented exception, gated to the automation mergers (GitHub's auto-merge system merges with no user at all; a human's manual merge never emits).
- **Action pinning** (every `uses:` line under `.github/workflows/`): every workflow action and reusable workflow is pinned to a full 40-hex commit SHA with a trailing version comment - the upstream tag where one exists (`actions/checkout@<40-hex sha> # v7`); the kit callers carry the kit's landing-date marker instead, because the kit publishes no release tag a caller could pin (the verdict-gate header records this). A loose reference cannot reach main unflagged: `tests/repo-controls.test.mjs` carries a drift check (`every workflow action is pinned to a commit SHA (AzDO #3114)`) that sweeps every `.yml`/`.yaml` workflow file and fails on any unpinned line, any tag- or branch-form reference, any non-block-style pin, and any pin missing its version comment (AzDO #3114).
- **Status checks reported on a pull request**: this list covers only checks defined in this repository's workflows, one line per workflow that runs on `pull_request`. Some of them are skipped by design (for example on draft PRs, and for Dependabot or release-bot authors), so they do not all run on every pull request.
  - `.github/workflows/ci.yml`: `pr-title`, `lint`, `build`, `test`, `license-check`, `tarball-check`, `version-immutability`
  - `.github/workflows/security.yml`: `gitleaks full-history scan`
  - `.github/workflows/actionlint.yml`: `actionlint` (lints every workflow file, on every pull request)
  - `.github/workflows/automerge.yml`: `enable-automerge`
  - `.github/workflows/dependabot-auto-merge.yml`: `dependabot-auto-merge`, `emit-release-dispatch`
  - `.github/workflows/verdict-gate.yml`: `verdict-gate` (the release kit's dual-gate merge check, fail-closed until the owner declares the verdict writer and the judge panel posts a verdict attesting the current head)
    The gate's `required-checks` input is kept aligned with the contexts main's branch protection requires as observed on 2026-12-21, except the three the gate cannot attest by construction - `verdict-gate` (its own run is in flight), `version-immutability` (skipped by design on release-bot PRs) and `CodeQL` (which concluded `neutral` on 19 of the 48 release pull requests that carry a CodeQL check run across the seven fleet repositories; the gate action refuses every conclusion but success while branch protection counts `neutral` as passing) - and it includes the CodeQL default-setup `Analyze (...)` contexts, which no workflow file emits; a protection change needs a matching change to the input.

  Which checks are required, and whether a verdict approval is technically enforced, is configured in the repository's branch protection settings, not by this repository's files.

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
