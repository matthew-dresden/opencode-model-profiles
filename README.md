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
`tests/repo-controls.test.mjs` covers CODEOWNERS, the pull request template,
this README's Repository controls section, and the shape of the actionlint
workflow.

## Repository controls

- **CODEOWNERS** (`.github/CODEOWNERS`): `@matthew-dresden` owns every path (`*`) and has explicit rules for these guarded paths: `.github/`, `.gitleaks.toml`, `githooks/`, `ci/`, `scripts/`, `scripts/security/`, and `package.json`. This repository has no lockfile. CODEOWNERS routes review requests to the owner (GitHub does not request a review from a pull request's own author). It blocks a merge only when "Require review from Code Owners" is enabled in branch protection, a setting configured outside this repository's files. A test (`tests/repo-controls.test.mjs`) fails if an explicit rule names a path that no longer exists.
- **Pull request template** (`.github/PULL_REQUEST_TEMPLATE.md`): the verdict gate. A PR stays draft until the code, test, doc, security, and changes-manifest judge verdicts all cover the current head. Any new commit voids prior verdicts. A merge needs a registered verdict-marker approval from an authorized actor plus green required checks, never green CI alone. The marker registry is declared by the repository owner, not by this repository.
- **Status checks reported on a pull request**: this list covers only checks defined in this repository's workflows, one line per workflow that runs on `pull_request`. Some of them are skipped by design (for example on draft PRs, and for Dependabot or release-bot authors), so they do not all run on every pull request.
  - `.github/workflows/ci.yml`: `pr-title`, `lint`, `build`, `test`, `license-check`, `tarball-check`, `version-immutability`
  - `.github/workflows/security.yml`: `gitleaks full-history scan`
  - `.github/workflows/actionlint.yml`: `actionlint` (lints every workflow file, on every pull request)
  - `.github/workflows/automerge.yml`: `enable-automerge`
  - `.github/workflows/dependabot-auto-merge.yml`: `dependabot-auto-merge`
  - `.github/workflows/verdict-gate.yml`: `verdict-gate` (the release kit's dual-gate merge check, fail-closed until the owner declares the verdict writer and the judge panel posts a verdict attesting the current head)

  Which checks are required, and whether a verdict approval is technically enforced, is configured in the repository's branch protection settings, not by this repository's files.

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
