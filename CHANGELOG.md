# Changelog

## [1.6.0] - 2026-12-30

### Added

- the dispatch listener and the automerge plane's release emission (AzDO #3249) (#32)

### Fixed

- drop the path.resolve source behind the pre-push hook tests (CodeQL js/shell-command-injection-from-environment) (#28)

### Maintenance

- correct the custody prose to the srs model of record - the repo-level pair feeds the dispatch mint (#33)
- pin every action to a commit SHA and align the verdict gate's required checks (AzDO #3114) (#30)
- port the never-skip gate redesign (pull_request-only, kit pin 9971afac) (#27)
- run the binding test in both workflow test steps (#24)
- bind the kit pin - advance to fc6b650 and add the gate-pin binding test (zai #33 adjudication follow-up) (#23)
- the kit caller grants its nested jobs' contents:read request (AzDO #2961) (#21)
- v1.5.0 (#18)

## [1.5.0] - 2026-12-14

### Maintenance

- the release flow rides the shared kit's reusable workflow (AzDO #2962) (#20)
- the disarm mutation rides gh's typed field (-F), not the raw field (-f) (#19)
- the automerge arms only on a verdict marker attesting the current head (AzDO #3115) (#17)

## [1.4.0] - 2026-12-13

### Maintenance

- the caller rides pull_request - pull_request_target is platform-blocked (#15)

## [1.3.0] - 2026-12-13

### Maintenance

- add the release kit verdict gate caller (AzDO #2979) (#13)

## [1.2.1] - 2026-12-13

### Fixed

- the pre-push secret scan is scoped to the pushed range (AzDO 2982) (#11)

## [1.2.0] - 2026-12-06

### Maintenance

- report actionlint on every PR and add CODEOWNERS and a verdict-gate PR template (#9)

## [1.1.1] - 2026-11-29

### Maintenance

- bump actions/create-github-app-token from 2 to 3 (#6)

## [1.1.0] - 2026-11-28

### Added

- promote opencode-model-profiles-mac-dev dev main to production main (the 2026-11-28 wave) (#4)

## [1.0.0] - 2026-10-16

### Breaking Changes

- extract model-profiles plugin with v2 port (dual-shape) (#1)

### Added

- extract model-profiles plugin with v2 port (dual-shape) (#1)

### Maintenance

- seed opencode-model-profiles repository
