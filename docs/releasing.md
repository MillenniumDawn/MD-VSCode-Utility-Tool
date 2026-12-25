# Releasing

Nothing here needs doing on a feature branch. For that, see the version and changelog rules in
[AGENTS.md](../AGENTS.md).

## How a release happens

It happens after the merge, on its own:

1. A push to `main` that changed anything outside documentation and CI makes
   [.github/workflows/release.yml](../.github/workflows/release.yml) open a
   **release pull request** on branch `release/version-bump`.
2. That pull request carries the +1 patch bump and renames `Unreleased` to `vX.Y.Z`,
   leaving a fresh empty `Unreleased` above it for the branches that come next. Any pull
   request that shipped without writing its own bullet gets one seeded from its title:
   the `[ Component ]` prefix comes from the files it touched, the
   `Functionality:` / `Bugfixes:` split from its `enhancement` / `bug` labels, and the
   wording from a model called through OpenRouter, prompted with the changelog style in
   [AGENTS.md](../AGENTS.md#changelog-writing-style). "Without
   writing its own bullet" means the pull request did not change `CHANGELOG.md`; nothing is
   matched on sentences or issue numbers.
3. **It stays open and updates itself.** Every later merge into `main` is merged into it
   and adds its bullets, so five merges in an afternoon become one release, not five.
   Its section is rebuilt from `main`'s `Unreleased` each time: every hand-written bullet
   exactly as it stands on `main`, in `main`'s order, followed by the seeded ones.
4. Whoever merges it reads the bullets and fixes anything that reads wrong: a seeded bullet
   on the release branch, where it is kept from then on, and a hand-written one on `main`,
   which the release pull request follows at its next update. A hand-written bullet edited
   on the release branch is not kept apart from `main`'s copy, so it ends up in the release twice.
   Merging it publishes the extension.

The wording is drafted, not authoritative — read it before merging. Everything degrades
to the pull request title if the model is unreachable, so a release never waits on it.
The two settings behind that are the `OPENROUTER_API_KEY` secret and the
`OPENROUTER_MODEL` variable; neither is required.

## The release bot

Everything the automation publishes is published by **MD Utilities Release Bot**, a GitHub
App owned by the `MillenniumDawn` organisation and installed on this repository: it opens
and pushes the release pull request, and it authors the GitHub release and every
pre-release. Its two secrets are **required** — `RELEASE_PR_APP_CLIENT_ID` (the Client ID
from the App's settings page) and `RELEASE_PR_APP_PRIVATE_KEY` — and without them the
release pull request and publish jobs fail at their first step. The older
`RELEASE_PR_APP_ID` still works in place of the client id. The App needs four repository
permissions: Metadata read, Contents read & write, Pull requests read & write, and
Workflows read & write. The last one is not optional: the release branch merges `main`,
so its push carries any change to `.github/workflows/**`, and GitHub rejects such a push
from an App without it.

The point of the App, beyond one identity for everything MD publishes, is that a pull
request opened by an App installation token starts workflow runs. A pull request opened
with `GITHUB_TOKEN` starts none. The release pull request runs the version check. It skips
Test and Compat, because it is `main` plus a version bump and every merge to `main` would run them again. Merging it
runs lint, the type checks and the Ubuntu unit tests in `verify`, and loads the built webview
bundles in `Release: Build`, before anything publishes. The Windows, editor, browser and
Compat checks run only on the pull requests that went into it, never on the combination.

The release pull request's changelog is never merged with `main`'s; it is rebuilt from it
on every update, conflict or not. `main`'s `Unreleased` section is taken as it stands and
given the version heading, and the release branch adds only the bullets `main` never had:
those in neither `main`'s section now nor the one it had when the release branch last
caught up (the merge base). That is the seeded bullets and any fix made to them on the
release branch.

A branch that does bump `package.json` does not ship the moment it is merged: the
release pull request takes that version over and publishes it from there, so the batching
holds either way.

## The Release workflow

Everything above comes out of [.github/workflows/release.yml](../.github/workflows/release.yml),
on pushes to `main` and a daily schedule. The `check` job runs `scripts/release-check.ts`.
A push that changed the extension opens or refreshes the release pull request. Merging that
pull request publishes the stable release. Only the schedule publishes pre-releases.
The **Run workflow** button keeps its own rule: a version
with no tag yet is published, a tagged one gets a release pull request with the bump size
you pick.
`verify` lints and tests the commit once; then a build job packages the `.vsix` and hands it
to **two sibling jobs — VS Code Marketplace and Open VSX — that publish in parallel**. They
are siblings so that one registry's outage does not stop the other, and re-running one job
republishes one target. **The GitHub release comes after
both, and only when at least one registry took the build**, because that release is the tag
and the tag is what says a version shipped. A release
both registries rejected gets no tag and waits for the fix pull request below.

**A registry with no token fails.** `VSCE_PAT`
and `OPEN_VSX_TOKEN` are both required, and the error says what to create and where. Open VSX
also needs the publisher namespace to exist before the first publish
(`npx ovsx create-namespace <publisher> -p <token>`, once).

**A failed release leaves somewhere to fix it.** When any `Release:` job fails, the bot
pushes `fix/release-v<version>` — the failing commit plus one empty commit — and opens a
**draft pull request** whose body lists the jobs that failed, each with a link to its log —
only those; anything not listed passed or did not need to run, so what already reached a
registry is visible without opening anything. Nothing to clean up: push the
fix, mark it ready, merge. **That merge is the release**: `release-check.ts` recognises the
branch name and publishes the version again, tag or no tag, and every target treats a
version it already has as done (`--skip-duplicate` on the Marketplace, `skipDuplicate` on
Open VSX, an in-place update of the GitHub release), so only what failed actually changes. No
second release pull request is involved. The one thing to remember: if the fix changes what
ships — anything outside `.github/` and documentation — bump `package.json` and the
`Unreleased` heading on the fix branch first, or the new build replaces `v<version>` on the
targets that already have the old one. If the branch already has an open pull request,
someone is on it, and the new run is reported as a comment rather than force-pushed over. Until
that merge, other pushes to `main` do not retry the stable release: the version has no
tag, but `release-check.ts` asks the commit that changed `"version"` where it came from, sees the
release pull request, and neither publishes it again nor adopts it as a hand bump. A
failed *pre-release* gets no fix pull request.

**Both registry publishes retry.** `scripts/publish-extension.ts` runs `vsce publish` or
`ovsx publish` up to three times, pausing between, when the failure reads like the registry or
the network (a gallery timeout, a 503) rather than the extension. A rejected token or a bad
manifest fails at once. When all three quick attempts fail on something transient, the job says
so in its `transient` output and **Release: VS Code Marketplace (retry later)** or
**Release: Open VSX (retry later)** asks again five, ten and fifteen minutes on. The fix pull
request is opened only when the retry job fails too, or was skipped because the failure was
never transient. The retry waits inside the run, so a push to `main` in that half hour queues
behind it.

At 04:00 UTC each day, the workflow checks `main`. If the tip already has a version tag or
is a stable release merge, nothing builds. Otherwise it tests that commit and publishes it
to both registries on the **pre-release** channel and attaches the `.vsix` to a GitHub prerelease. It touches nothing in
the repository: the version it packages is written into its own checkout and thrown away, and
`CHANGELOG.md` is never part of it. Pre-release versions take the odd minor above the stable
line with the run number as the patch — `1.3.57` while stable is `1.1.x` — which is why a
minor bump steps `1.1 -> 1.2 -> 1.4`, over the pre-release line rather than onto it.

The daily run has its own concurrency group so it cannot replace a pending stable release.
Neither group cancels a publish in progress.

The version check on a pull request is advisory and quiet. It runs only when the branch
touches `package.json`, and leaving the version alone
passes without a comment. It only speaks up when a branch touched the version and got it
wrong — a version that already shipped, one below `main`, or a CHANGELOG heading that
disagrees — and even then it never fails the check.

Bump by hand only when a branch has to ship its own version (rare), and then keep
`package.json` and the CHANGELOG heading at exactly the same version.
