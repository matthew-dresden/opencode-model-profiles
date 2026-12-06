// Tests for the repository controls: CODEOWNERS, the pull request template's
// verdict gate, the README's Repository controls section, and the shape of the
// actionlint workflow.
//
// Every assertion reads the real file from the working tree and can fail if
// the file is missing or drifts from the control it documents.
import { test } from "node:test"
import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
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

const judges = ["code", "test", "doc", "security", "changes-manifest"]

/** Version and digest of the pinned actionlint release the workflow installs. */
const actionlintVersion = "1.7.12"
const actionlintSha256 = "8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8"

/** Status checks the workflows in this repository report on a pull request. */
const reportedChecks = [
  "pr-title",
  "lint",
  "build",
  "test",
  "license-check",
  "tarball-check",
  "version-immutability",
  "gitleaks full-history scan",
  "actionlint",
  "enable-automerge",
  "dependabot-auto-merge",
]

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

/** Returns the workflow's lines with full-line comments removed. */
function workflowLines() {
  return readFileSync(actionlintPath, "utf8")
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

test("every explicit CODEOWNERS rule names a path that exists in the repository", () => {
  const missing = parseCodeowners()
    .filter((rule) => rule.pattern !== "*")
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
  assert.match(draftItem, /\bdraft\b/i)
  assert.match(draftItem, /all five/i)
  assert.match(draftItem, /current head/i)
})

test("the Verdict gate states that any new commit voids prior verdicts", () => {
  const item = bullet(section(readTemplate(), "Verdict gate"), /new commit voids/i)
  assert.notEqual(item, "", "no new-commit item inside the Verdict gate section")
  assert.match(item, /prior verdicts/i)
})

test("the Verdict gate states a merge needs a registered verdict-marker approval plus green required checks, never green CI alone", () => {
  const item = bullet(section(readTemplate(), "Verdict gate"), /verdict-marker approval/i)
  assert.notEqual(item, "", "no merge item inside the Verdict gate section")
  assert.match(item, /authorized actor/i)
  assert.match(item, /required checks/i)
  assert.match(item, /never green CI alone/i)
  assert.ok(item.includes("the repository's declared verdict-marker registry"))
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

test("README says CODEOWNERS blocks a merge only when branch protection requires code-owner review", () => {
  const text = readmeSection()
  assert.ok(text.includes("Require review from Code Owners"))
  assert.match(text, /branch protection/i)
})

test("README does not claim the guarded paths can only change by reviewed pull request", () => {
  assert.notEqual(readmeSection(), "")
  assert.doesNotMatch(readmeSection(), /only change by (a )?reviewed pull request/i)
})

test("README names the full path of this test file", () => {
  assert.ok(readmeSection().includes("tests/repo-controls.test.mjs"))
})

test("README states the verdict gate is process policy: green CI alone never merges", () => {
  const text = readmeSection()
  assert.match(text, /verdict-marker approval/i)
  assert.match(text, /never green CI alone/i)
  assert.match(text, /declared by the repository owner, not by this repository/i)
})

test("README names every status check the workflows report", () => {
  const text = readmeSection()
  for (const check of reportedChecks) {
    assert.ok(text.includes(`\`${check}\``), `README does not name the check ${check}`)
  }
})

test("README says which checks are required is configured in the repository's branch protection settings", () => {
  assert.match(readmeSection(), /configured in the repository's branch protection \(settings\)/)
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

test("the install step downloads the pinned release and verifies its sha256 before extracting", () => {
  const install = steps().find((step) => step.includes("releases/download"))
  assert.ok(install, "no install step")
  assert.match(install, /^ {6}- name: .+/)
  assert.match(install, /^ {8}shell: bash$/m)
  assert.match(install, /set -euo pipefail/)
  assert.match(install, new RegExp(`ACTIONLINT_VERSION: "?${actionlintVersion.replaceAll(".", "\\.")}"?`))
  assert.match(install, new RegExp(`ACTIONLINT_SHA256: "?${actionlintSha256}"?`))
  assert.ok(
    install.includes(
      `https://github.com/rhysd/actionlint/releases/download/v${actionlintVersion}/actionlint_${actionlintVersion}_linux_amd64.tar.gz`,
    ) ||
      install.includes(
        "https://github.com/rhysd/actionlint/releases/download/v${ACTIONLINT_VERSION}/actionlint_${ACTIONLINT_VERSION}_linux_amd64.tar.gz",
      ),
    "install step does not download the pinned linux_amd64 release",
  )
  const verify = install.indexOf('echo "${ACTIONLINT_SHA256}  actionlint.tgz" | sha256sum -c -')
  const extract = install.indexOf("tar xzf")
  assert.notEqual(verify, -1, "install step does not verify the digest with sha256sum -c")
  assert.notEqual(extract, -1, "install step does not extract the archive")
  assert.ok(verify < extract, "the digest must be verified before the archive is extracted")
  assert.doesNotMatch(install, /checksums\.txt/)
})

test("the final step runs actionlint with bash", () => {
  const all = steps()
  const last = all[all.length - 1]
  assert.match(last, /^ {8}shell: bash$/m)
  assert.match(last, /^ {8}run: \.\/actionlint -color$/m)
})
