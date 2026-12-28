// Tests for the repository controls: CODEOWNERS, the pull request template's
// verdict gate, the README's Repository controls section, the shape of the
// actionlint workflow, the verdict gate's required-checks input mirror, and
// the every-workflow uses: pin check.
//
// Every assertion reads the real file from the working tree and can fail if
// the file is missing or drifts from the control it documents.
import { describe, test } from "node:test"
import assert from "node:assert/strict"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..")

const codeownersPath = join(repoRoot, ".github/CODEOWNERS")
const templatePath = join(repoRoot, ".github/PULL_REQUEST_TEMPLATE.md")
const actionlintPath = join(repoRoot, ".github/workflows/actionlint.yml")
const readmePath = join(repoRoot, "README.md")

/** The one account that owns every path in this repository. */
const owner = "@matthew-dresden"

/** Paths whose changes must always route to the owner through an explicit CODEOWNERS rule. */
const guardedPaths = [
  "/.github/",
  "/.gitleaks.toml",
  "/githooks/",
  "/ci/",
  "/scripts/",
  "/scripts/security/",
  "/package.json",
]

const fillInLabels = ["Head sha:", "CI run (exact head):", "Panel started:", "Judge session ids:"]

/** The exact CODEOWNERS caveat wording, shared by the CODEOWNERS comments and the README. */
const routingSentence =
  "CODEOWNERS routes review requests to the owner (GitHub does not request a review from a pull request's own author)."
const blockSentence =
  'It blocks a merge only when "Require review from Code Owners" is enabled in branch protection, a setting configured outside this repository\'s files.'
const requiredChecksSentence =
  "Which checks are required, and whether a verdict approval is technically enforced, is configured in the repository's branch protection settings, not by this repository's files."

/** Exhaustive ("only") claims about what branch protection enforces are never accurate for this repository. */
const enforcesOnlyClaim = /enforces only|only enforces|enforced only|only the required (status )?checks/i

/** The exact digest verification line: nothing chained after it, no fallback. */
const verifyLine = 'echo "${ACTIONLINT_SHA256}  actionlint.tgz" | sha256sum -c -'

const judges = ["code", "test", "doc", "security", "changes-manifest"]

/** Version and digest of the pinned actionlint release the workflow installs. */
const actionlintVersion = "1.7.12"
const actionlintSha256 = "8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8"

/** Repo-relative path of this test file, which package.json and the CI test steps must run. */
const thisTestPath = "tests/repo-controls.test.mjs"

const workflowDir = join(repoRoot, ".github/workflows")

/** Parses CODEOWNERS into ordered { pattern, owners } rules, skipping blanks and comments. */
function parseCodeowners() {
  return readFileSync(codeownersPath, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"))
    .map((line) => {
      const [pattern = "", ...owners] = line.split(/\s+/)
      return { pattern, owners }
    })
}

/** Returns the body of the `## heading` section up to the next `## ` heading. */
function section(markdown, heading) {
  const lines = markdown.split("\n")
  const start = lines.findIndex((line) => line.trim() === `## ${heading}`)
  if (start === -1) return ""
  const end = lines.findIndex((line, index) => index > start && line.startsWith("## "))
  return lines.slice(start + 1, end === -1 ? undefined : end).join("\n")
}

/** Returns the checklist item (first line plus indented continuation lines) matching `opener`. */
function bullet(block, opener) {
  const lines = block.split("\n")
  const start = lines.findIndex((line) => opener.test(line))
  if (start === -1) return ""
  const end = lines.findIndex((line, index) => index > start && !/^\s+\S/.test(line))
  return lines.slice(start, end === -1 ? undefined : end).join("\n")
}

/** Normalizes a CODEOWNERS pattern to the repo-relative path it names. */
function repoRelative(pattern) {
  return pattern.replace(/^\//, "").replace(/\/$/, "")
}

/** Returns a workflow file's lines with full-line comments removed. */
function workflowLines(path = actionlintPath) {
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => !line.trim().startsWith("#"))
}

/** Returns the indented body of the top-level `key:` block, up to the next top-level key. */
function topLevelBlock(lines, key) {
  const start = lines.findIndex((line) => line === `${key}:`)
  if (start === -1) return []
  const end = lines.findIndex((line, index) => index > start && /^\S/.test(line))
  return lines.slice(start + 1, end === -1 ? undefined : end).filter((line) => line.trim() !== "")
}

/** Returns the workflow files (.yml or .yaml) in the workflows directory, as sorted repo-relative paths. */
function workflowFiles() {
  return readdirSync(workflowDir)
    .filter((name) => name.endsWith(".yml") || name.endsWith(".yaml"))
    .sort()
    .map((name) => `.github/workflows/${name}`)
}

/** Parses the verdict gate's quoted required-checks input into its context list; fails fast when the quoted input is missing. */
function gateRequiredChecks() {
  const text = readFileSync(join(repoRoot, ".github/workflows/verdict-gate.yml"), "utf8")
  const match = /^ *required-checks: "([^"]+)"/m.exec(text)
  assert.ok(match, "verdict-gate.yml carries a quoted required-checks input")
  return match[1].split(",").map((name) => name.trim()).filter((name) => name !== "")
}

/** Returns the check name each job reports: its `name:` when set, else its id. */
function checkNames(relativePath) {
  const jobs = topLevelBlock(workflowLines(join(repoRoot, relativePath)), "jobs")
  const names = []
  let id = null
  let name = null
  const flush = () => {
    if (id !== null) names.push(name ?? id)
  }
  for (const line of jobs) {
    const idMatch = /^ {2}([\w-]+):\s*$/.exec(line)
    if (idMatch) {
      flush()
      id = idMatch[1]
      name = null
      continue
    }
    const nameMatch = /^ {4}name:\s*(.+?)\s*$/.exec(line)
    if (nameMatch) name = nameMatch[1].replace(/^["']|["']$/g, "")
  }
  flush()
  return names
}

/** True when the workflow runs on pull_request, so its jobs report checks on a pull request. */
function runsOnPullRequest(relativePath) {
  return topLevelBlock(workflowLines(join(repoRoot, relativePath)), "on").some((line) =>
    /^ {2}pull_request(?:_target)?:/.test(line),
  )
}

/** Parses the README's per-workflow check list into { file -> [check names] }. */
function readmeChecks() {
  const documented = {}
  for (const line of readmeSection().split("\n")) {
    const match = /^\s+- `(\.github\/workflows\/[^`]+)`: (.+)$/.exec(line)
    if (!match) continue
    documented[match[1]] = [...match[2].matchAll(/`([^`]+)`/g)].map((entry) => entry[1])
  }
  return documented
}

/** Splits the single job's steps into one text block per `- ` step entry. */
function steps() {
  const body = topLevelBlock(workflowLines(), "jobs")
  const first = body.findIndex((line) => /^ {6}- /.test(line))
  const entries = []
  for (const line of body.slice(first)) {
    if (/^ {6}- /.test(line)) entries.push([])
    entries[entries.length - 1].push(line)
  }
  return entries.map((entry) => entry.join("\n"))
}

// ---------------------------------------------------------------------------
// CODEOWNERS
// ---------------------------------------------------------------------------

test("CODEOWNERS file exists", () => {
  assert.equal(existsSync(codeownersPath), true)
})

test("every CODEOWNERS rule names at least one owner, and the only owner is the repository owner", () => {
  const rules = parseCodeowners()
  assert.ok(rules.length > 0, "CODEOWNERS has no rules")
  for (const rule of rules) {
    assert.ok(rule.owners.length > 0, `rule "${rule.pattern}" has no owner`)
    assert.deepEqual(
      rule.owners.filter((candidate) => candidate !== owner),
      [],
      `rule "${rule.pattern}" names an owner other than ${owner}`,
    )
  }
})

test("the CODEOWNERS default rule for * exists once and is the first rule, because the last match wins", () => {
  const rules = parseCodeowners()
  assert.equal(rules.filter((rule) => rule.pattern === "*").length, 1)
  assert.equal(rules[0]?.pattern, "*")
})

for (const guarded of guardedPaths) {
  test(`guarded path ${guarded} has an explicit CODEOWNERS rule`, () => {
    assert.ok(
      parseCodeowners().some((rule) => rule.pattern === guarded),
      `no CODEOWNERS rule for ${guarded}`,
    )
  })
}

test("CODEOWNERS comments carry the routing and Code Owners caveat wording, without a stale or overclaiming phrase", () => {
  const comments = readFileSync(codeownersPath, "utf8")
    .split("\n")
    .filter((line) => line.startsWith("#"))
    .map((line) => line.replace(/^#\s?/, ""))
    .join(" ")
    .replace(/\s+/g, " ")
  assert.ok(comments.includes(routingSentence), "missing routing sentence")
  assert.ok(comments.includes(blockSentence), "missing Code Owners caveat sentence")
  assert.doesNotMatch(comments, /this (change|file) does not (make|change)/i)
  assert.doesNotMatch(comments, /only by (a )?reviewed pull request/i)
  assert.doesNotMatch(comments, enforcesOnlyClaim)
})

test("every explicit CODEOWNERS rule names a path that exists in the repository", () => {
  const explicit = parseCodeowners().filter((rule) => rule.pattern !== "*")
  assert.ok(explicit.length >= guardedPaths.length, "fewer explicit rules than guarded paths")
  const missing = explicit
    .filter((rule) => !existsSync(join(repoRoot, repoRelative(rule.pattern))))
    .map((rule) => rule.pattern)
  assert.deepEqual(missing, [])
})

// ---------------------------------------------------------------------------
// Pull request template
// ---------------------------------------------------------------------------

/** Read per test, unconditionally, so a missing template fails with a clear ENOENT. */
const readTemplate = () => readFileSync(templatePath, "utf8")

test("pull request template file exists", () => {
  assert.equal(existsSync(templatePath), true)
})

for (const heading of ["## Summary", "## Verification", "## Changes manifest", "## Verdict gate"]) {
  test(`pull request template has the ${heading} section`, () => {
    assert.ok(readTemplate().includes(heading), `missing heading ${heading}`)
  })
}

for (const judge of judges) {
  test(`the stays-draft item of the Verdict gate names the ${judge} judge`, () => {
    const draftItem = bullet(section(readTemplate(), "Verdict gate"), /stays draft/i)
    assert.notEqual(draftItem, "", "no stays-draft item inside the Verdict gate section")
    assert.match(draftItem, new RegExp(`(?<![\\w-])${judge}(?![\\w-])`, "i"))
  })
}

test("the stays-draft item says all five verdicts must cover the current head", () => {
  const draftItem = bullet(section(readTemplate(), "Verdict gate"), /stays draft/i)
  assert.match(draftItem, /all five/i)
  assert.match(draftItem, /current head/i)
})

test("the Verdict gate states that any new commit voids prior verdicts", () => {
  const item = bullet(section(readTemplate(), "Verdict gate"), /new commit voids/i)
  assert.notEqual(item, "", "no new-commit item inside the Verdict gate section")
  assert.match(item, /voids all prior verdicts/i)
  assert.match(item, /current head|new head/i)
})

test("the Verdict gate states a merge needs a registered verdict-marker approval plus green required checks, never green CI alone", () => {
  const item = bullet(section(readTemplate(), "Verdict gate"), /merge needs/i)
  assert.notEqual(item, "", "no merge item inside the Verdict gate section")
  assert.match(item, /verdict-marker approval from an authorized actor/i)
  assert.match(item, /plus green required checks/i)
  assert.match(item, /never green CI alone/i)
})

test("the Verdict gate says the marker registry is declared by the repository owner outside this repository, without a circular parenthetical", () => {
  const item = bullet(section(readTemplate(), "Verdict gate"), /merge needs/i)
  assert.match(item, /registry of markers and authorized actors is declared by the repository owner outside this repository/i)
  assert.doesNotMatch(item, /\(the repository's declared/i)
})

test("pull request template makes no exhaustive claim about what branch protection enforces", () => {
  const template = readTemplate()
  assert.notEqual(template, "")
  assert.doesNotMatch(template, enforcesOnlyClaim)
})

for (const label of fillInLabels) {
  test(`the Verdict gate has the fill-in label ${label}`, () => {
    assert.ok(section(readTemplate(), "Verdict gate").includes(label), `missing label ${label}`)
  })
}

test("pull request template does not invent a marker syntax", () => {
  const template = readTemplate()
  assert.notEqual(template, "")
  assert.equal(template.includes("<!--"), false)
})

// ---------------------------------------------------------------------------
// README
// ---------------------------------------------------------------------------

const readmeSection = () => section(readFileSync(readmePath, "utf8"), "Repository controls")

test("README has a Repository controls section", () => {
  assert.notEqual(readmeSection(), "")
})

for (const guarded of guardedPaths) {
  test(`README lists the guarded path ${guarded}`, () => {
    assert.ok(
      readmeSection().includes(`\`${guarded.replace(/^\//, "")}\``),
      `README does not list ${guarded}`,
    )
  })
}

test("README says CODEOWNERS routes review requests and blocks a merge only when branch protection requires code-owner review", () => {
  const text = readmeSection()
  assert.ok(text.includes(routingSentence), "missing routing sentence")
  assert.ok(text.includes(blockSentence), "missing Code Owners caveat sentence")
})

test("README does not use stale or overclaiming CODEOWNERS wording", () => {
  const text = readmeSection()
  assert.notEqual(text, "")
  assert.doesNotMatch(text, /this change does not make/i)
  assert.doesNotMatch(text, /(only changes?|changes? only) by (a )?reviewed pull request/i)
})

test("README makes no exhaustive claim about what branch protection enforces", () => {
  const text = readmeSection()
  assert.notEqual(text, "")
  assert.doesNotMatch(text, enforcesOnlyClaim)
})

test("README names the full path of this test file", () => {
  assert.ok(readmeSection().includes("tests/repo-controls.test.mjs"))
})

test("README states the verdict gate is process policy: green CI alone never merges", () => {
  const text = readmeSection()
  assert.match(text, /verdict-marker approval from an authorized actor plus green required checks, never green CI alone/i)
  assert.match(text, /declared by the repository owner, not by this repository/i)
})

test("README lists the checks of every workflow that runs on a pull request, derived from the workflow files", () => {
  const expected = Object.fromEntries(
    workflowFiles()
      .filter(runsOnPullRequest)
      .map((file) => [file, checkNames(file)]),
  )
  assert.ok(Object.keys(expected).length >= 5, "found fewer pull_request workflows than expected")
  assert.ok(checkNames(".github/workflows/actionlint.yml").includes("actionlint"))
  assert.deepEqual(readmeChecks(), expected)
})

test("README lists no check for a workflow that does not run on a pull request", () => {
  const pushOnly = workflowFiles().filter((file) => !runsOnPullRequest(file))
  assert.ok(pushOnly.length > 0, "expected at least one push-only workflow")
  const text = readmeSection()
  for (const file of pushOnly) {
    assert.equal(text.includes(`\`${file}\``), false, `README documents push-only workflow ${file}`)
  }
})

test("README says the check list covers only this repository's workflows and some checks are skipped by design", () => {
  const text = readmeSection().replace(/\s+/g, " ")
  assert.match(text, /only checks defined in this repository's workflows/i)
  assert.match(text, /skipped by design/i)
  assert.match(text, /draft/i)
  assert.match(text, /Dependabot/)
  assert.match(text, /release-bot/i)
  assert.doesNotMatch(text, /\balways (run|report)/i)
})

test("README says which checks are required, and whether verdict approval is enforced, is configured in branch protection settings", () => {
  assert.ok(readmeSection().includes(requiredChecksSentence), "missing required-checks sentence")
})

// ---------------------------------------------------------------------------
// actionlint workflow shape
// ---------------------------------------------------------------------------

test("actionlint workflow file exists and is named actionlint", () => {
  assert.equal(existsSync(actionlintPath), true)
  assert.ok(workflowLines().includes("name: actionlint"))
})

test("actionlint runs on a bare pull_request with no filter, so a required check is never skipped", () => {
  const lines = workflowLines()
  const on = topLevelBlock(lines, "on")
  const index = on.findIndex((line) => /^ {2}pull_request:\s*$/.test(line))
  assert.notEqual(index, -1, "pull_request must be a bare key with no inline value")
  const next = on[index + 1]
  assert.ok(next === undefined || /^ {2}\S/.test(next), `pull_request must have no nested filter, found: ${next}`)
  assert.ok(on.some((line) => /^ {2}push:\s*$/.test(line)))
  assert.ok(on.some((line) => /^ {4}branches: \[main\]\s*$/.test(line)))
  assert.ok(on.some((line) => /^ {2}workflow_dispatch: \{\}\s*$/.test(line)))
})

test("actionlint never uses pull_request_target or workflow_run", () => {
  const text = workflowLines().join("\n")
  assert.doesNotMatch(text, /pull_request_target/)
  assert.doesNotMatch(text, /workflow_run/)
})

test("actionlint grants exactly contents: read at the top level", () => {
  assert.deepEqual(topLevelBlock(workflowLines(), "permissions"), ["  contents: read"])
})

test("actionlint has one job, with id actionlint and neither name nor if", () => {
  const jobs = topLevelBlock(workflowLines(), "jobs")
  const ids = jobs.filter((line) => /^ {2}\S/.test(line))
  assert.deepEqual(ids, ["  actionlint:"])
  assert.equal(jobs.some((line) => /^ {4}name:/.test(line)), false)
  assert.equal(jobs.some((line) => /^ {4}if:/.test(line)), false)
  assert.ok(jobs.includes("    runs-on: ubuntu-latest"))
})

test("the actionlint job has no job-level permissions key, so the top-level contents: read is the only grant", () => {
  const jobs = topLevelBlock(workflowLines(), "jobs")
  assert.ok(jobs.includes("  actionlint:"), "job actionlint not found")
  assert.equal(jobs.some((line) => /^ {4}permissions:/.test(line)), false)
  assert.equal(jobs.some((line) => /^\s+(id-token|packages|actions|contents|pull-requests|issues): (write|read)/.test(line)), false)
})

test("actionlint never runs on a self-hosted runner", () => {
  assert.doesNotMatch(workflowLines().join("\n"), /self-hosted/)
})

test("every uses: in the actionlint workflow is pinned to a 40-hex commit SHA", () => {
  const uses = workflowLines().filter((line) => /\buses:/.test(line))
  assert.ok(uses.length > 0, "no uses: found")
  for (const line of uses) {
    assert.match(line, /uses:\s*[\w.-]+\/[\w./-]+@[0-9a-f]{40}(\s+#.*)?$/, `unpinned: ${line}`)
  }
})

test("actionlint checks out without persisting credentials", () => {
  const checkout = steps().find((step) => step.includes("actions/checkout@"))
  assert.ok(checkout, "no checkout step")
  assert.match(checkout, /persist-credentials: false/)
})

test("the install step downloads the pinned release over a templated URL with version and digest in env", () => {
  const install = steps().find((step) => step.includes("releases/download"))
  assert.ok(install, "no install step")
  assert.match(install, /^ {6}- name: .+/)
  assert.match(install, /^ {8}shell: bash$/m)
  assert.match(install, /^ {10}set -euo pipefail$/m)
  assert.match(install, new RegExp(`^ {10}ACTIONLINT_VERSION: "${actionlintVersion.replaceAll(".", "\\.")}"$`, "m"))
  assert.match(install, new RegExp(`^ {10}ACTIONLINT_SHA256: "${actionlintSha256}"$`, "m"))
  assert.ok(
    install.includes(
      "https://github.com/rhysd/actionlint/releases/download/v${ACTIONLINT_VERSION}/actionlint_${ACTIONLINT_VERSION}_linux_amd64.tar.gz",
    ),
    "install step does not download the pinned linux_amd64 release",
  )
  assert.doesNotMatch(install, /checksums\.txt/)
})

test("the install step verifies the digest with the exact sha256sum line, standing alone and before tar", () => {
  const install = steps().find((step) => step.includes("releases/download"))
  assert.ok(install, "no install step")
  const lines = install.split("\n").map((line) => line.trim())
  const verify = lines.indexOf(verifyLine)
  assert.notEqual(verify, -1, `install step has no line exactly equal to: ${verifyLine}`)
  assert.equal(lines.filter((line) => line.includes("sha256sum")).length, 1)
  assert.equal(install.includes("|| true"), false)
  const download = lines.findIndex((line) => line.startsWith("curl "))
  const extract = lines.findIndex((line) => /^tar\b/.test(line))
  assert.notEqual(download, -1, "install step has no curl download")
  assert.notEqual(extract, -1, "install step does not extract the archive")
  assert.ok(download < verify, "the digest is verified before the download")
  assert.ok(verify < extract, "the digest must be verified before the archive is extracted")
})

test("the final step runs actionlint with bash", () => {
  const all = steps()
  const last = all[all.length - 1]
  assert.match(last, /^ {8}shell: bash$/m)
  assert.match(last, /^ {8}run: \.\/actionlint -color$/m)
})

// ---------------------------------------------------------------------------
// Wiring: the files that make CI run this test file
// ---------------------------------------------------------------------------

test("package.json test script runs this test file with node --test", () => {
  const { scripts } = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"))
  assert.match(scripts.test, /^node --test( \S+)* tests\/repo-controls\.test\.mjs( \S+)*$/)
  assert.equal(existsSync(join(repoRoot, thisTestPath)), true)
})

for (const workflow of ["ci.yml", "main-validation.yml"]) {
  test(`${workflow} has a test step that runs this test file with node --test`, () => {
    const runLines = workflowLines(join(workflowDir, workflow)).filter((line) => /^\s+run: node --test /.test(line))
    assert.ok(runLines.length > 0, `${workflow} has no node --test run step`)
    assert.ok(
      runLines.some((line) => new RegExp(`\\b${thisTestPath.replaceAll(".", "\\.")}\\b`).test(line)),
      `${workflow} does not run ${thisTestPath}`,
    )
  })
}

test("the verdict gate's required-checks input mirrors the checks the pull-request workflows emit minus the documented exclusions plus the CodeQL default-setup Analyze (...) contexts", () => {
  const gate = gateRequiredChecks()
  const emitted = new Set(workflowFiles().filter(runsOnPullRequest).flatMap((file) => checkNames(file)))
  // The gate cannot attest itself (its own run is in flight while it runs);
  // version-immutability is skipped by design for release-bot PRs; the
  // automerge enablement checks are not branch-protection required; the
  // release emission (AzDO #3249) acts only on a closed+merged Dependabot
  // pull request, so it is skipped on every open pull request - and the
  // gate refuses every conclusion but success, so a skipped conclusion
  // must never be required. The Analyze (...) contexts are platform-emitted
  // (CodeQL default setup) and declared in the constant below.
  const exclusions = new Set(["version-immutability", "enable-automerge", "dependabot-auto-merge", "verdict-gate", "emit-release-dispatch"])
  // CodeQL default setup emits these check runs from the platform's
  // configuration, not from a workflow file; main's branch protection
  // requires them, so the gate's verdict must attest them too. The CodeQL
  // summary check stays out: it concludes neutral on some release-bot pull
  // requests, and the gate action refuses every conclusion but success.
  const codeqlRequiredChecks = ["Analyze (actions)", "Analyze (javascript-typescript)", "Analyze (python)"]
  const expected = [...emitted].filter((name) => !exclusions.has(name)).concat(codeqlRequiredChecks).sort()
  assert.deepEqual([...gate].sort(), expected)
})

test("the gate does not list the contexts it cannot attest by construction (itself, version-immutability, CodeQL)", () => {
  const gate = gateRequiredChecks()
  for (const name of ["verdict-gate", "version-immutability", "CodeQL"]) {
    assert.ok(!gate.includes(name), `the gate must not list ${name}`)
  }
})

describe("every workflow action is pinned to a commit SHA (AzDO #3114)", () => {
  const PINNED_USES = /^\s*(?:- )?uses:\s*[\w./-]+@[0-9a-f]{40}\s+#\s+\S/
  const USES_KEY = /(?:^|[{,\s])["']?uses["']?\s*:/
  const TAG_REF = /[\w.-]+\/[\w./-]+@(?:v\d[\w.-]*|main|master)\b/

  test("every uses: in every .yml and .yaml workflow is a block-style <action>@<40-hex sha> followed by a trailing comment, and no tag-form action reference remains", () => {
    const offenders = []
    let examined = 0
    for (const file of workflowFiles()) {
      readFileSync(join(repoRoot, file), "utf8").split("\n").forEach((line, index) => {
        if (line.trimStart().startsWith("#")) return
        const code = line.replace(/\s+#.*$/, "")
        if (USES_KEY.test(code)) {
          examined += 1
          if (!PINNED_USES.test(line)) offenders.push(`${file}:${index + 1}: ${line.trim()}`)
        }
        if (TAG_REF.test(code)) offenders.push(`${file}:${index + 1}: tag-form action reference: ${line.trim()}`)
      })
    }
    assert.ok(examined > 0, "no uses: lines found under .github/workflows")
    assert.deepEqual(offenders, [])
  })
})

test("the verdict gate never skips: sole pull_request trigger with the labeled type, no issue_comment re-run, no job-level if", () => {
  const text = readFileSync(join(repoRoot, ".github/workflows/verdict-gate.yml"), "utf8")
  assert.match(text, /^ {2}pull_request:\n {4}types: \[opened, synchronize, reopened, labeled\]$/m, "the sole pull_request trigger with the labeled green-flip type is missing")
  assert.doesNotMatch(text, /^ {2}issue_comment:/m, "the privileged issue_comment re-run is retired by the trigger redesign")
  assert.doesNotMatch(text, /^ {4}if:/m, "the gate never skips: a job-level if would report Success while skipped")
})
