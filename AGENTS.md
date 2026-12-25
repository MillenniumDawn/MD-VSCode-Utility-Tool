# Project: MD VSCode Utility Tool

`CLAUDE.md` imports this file, so edit this one.

- How the code fits together: [docs/architecture.md](docs/architecture.md)
- Which checks to run: [docs/contributing-validation.md](docs/contributing-validation.md)
- How a release is made: [docs/releasing.md](docs/releasing.md)

## Version & changelog — the version never by hand

**Do not bump the version on a feature branch.** [package.json](package.json) stays
untouched while you are fixing a bug or building a feature, and so does every `vX.Y.Z`
heading in [CHANGELOG.md](CHANGELOG.md).

**Write your changelog bullet under the `Unreleased` heading at the top of
[CHANGELOG.md](CHANGELOG.md).** That heading is the one part of the file a branch does
touch: add a `- ` bullet under its `  Functionality:` or `  Bugfixes:` subheading, in the
style below. It is a normal part of the change, reviewed with it, so nobody has to guess
your wording later.

After the merge a bot opens or refreshes the release pull request, which carries the version bump
and the bullets. Merging that one publishes. [docs/releasing.md](docs/releasing.md) has the
details, including what to do when a release fails.

Bump by hand only when a branch has to ship its own version (rare), and then keep
`package.json` and the CHANGELOG heading at exactly the same version. The version check on a pull
request only speaks up when a branch touched the version and got it wrong, and it never fails.

### Changelog writing style

This section is also the prompt: [scripts/rewrite-bullets.ts](scripts/rewrite-bullets.ts)
carries the same rules, so changing one means changing both.

Entries are for users of the extension, not for whoever wrote the code. Keep them
**short and plain**: one or two sentences per bullet, describing what is different
when you use the extension.

- Say what changed and, where it helps, why it was wrong before.
- No internals: no function names, no type names, no file paths, no counts of
  nodes, bytes or lint warnings, and no reasoning about how it was implemented.
- Game syntax (`random_list`, `var:my_array^0`, `FROM`) is fine, because that is
  what the reader has open in the editor.
- One bullet per user-visible change. If a change is only visible to a developer
  reading the source, it usually does not need a bullet at all.
- Reference the issue with a trailing `Issue #NN.` where there is one.
- Subsections are `  Functionality:` and/or `  Bugfixes:`, bullets start at the
  left margin with `- `.

Anything longer belongs in the pull request description, not in the changelog.

### In implementation plans

A plan that adds or changes functionality needs **no** version-bump step — the
release pull request covers that. It does need a **changelog step**: one bullet
under `Unreleased`, in the style above. What belongs in the pull request
description is the detail a reviewer needs, not that bullet.

Two things follow from that, for every branch. Write the **title** as the sentence
you would want in the changelog, because it is what a bullet is seeded from if you
did not write one. And **label** the pull request `bug` or `enhancement`, or close
an issue that carries one, because that is what decides whether a seeded bullet
lands under `Functionality:` or `Bugfixes:`.

A pull request that changes nothing a user sees, such as tests or tooling, gets the `no-changelog`
label before it is merged. It is still listed in the release pull request, but seeds no bullet. The
label has to be there at merge time: the release run on that push seeds the bullet and marks the
pull request covered, so a label added later changes nothing. Dependabot updates and pull requests
that change `CHANGELOG.md` already skip seeded bullets.

## Writing a preview — the checks a green suite does not make

A preview is a loader, a payload and a webview, and the same handful of mistakes gets
through a passing test suite every time, because a fixture written by hand is tidier
than the mod. Before opening the pull request, walk this list against
`c:/Millennium-Dawn` rather than against the fixtures.

**The data.** Read the real files, not the documentation comment at the top of them —
it is out of date wherever the game has moved on.

- A block the game lets you **repeat** is repeated somewhere in the mod: three
  `advisor` blocks on one character, two `army = { }` portrait blocks on another. Every
  id the payload keys on has to survive that, occurrence index and all, or the webview's
  `id -> card` map keeps only the last one and draws it once per slot.
- A classifier of the form *"everything I do not recognise is a modifier, except these"*
  is only as good as its exception list. Enumerate the keys the mod actually writes and
  read the whole list:

  ```
  grep -rhP "^\t\t[A-Za-z_][A-Za-z0-9_]* *= *[^{ ]" common/unit_leader/*.txt \
    | sed -E 's/^[[:space:]]*([A-Za-z_][A-Za-z0-9_]*) *=.*/\1/' | sort | uniq -c | sort -rn
  ```

  Then check the other direction: a key named in the exception list with no handler
  behind it is a whole feature the preview silently drops.
- Millennium Dawn writes `@constants` in `common/`, not only in scripted GUI. Anything
  whose values reach the reader is parsed with `parseAndResolveHoi4FileCached`.
- The mod's syntax is looser than the documentation: quoted where you expect bare,
  `0.` where you expect `0.0`, a date in four parts. Feed the parser a real file and
  count the failures before trusting it.

**The loader.** If it reads files besides its own, it owes them both halves: report them
in `dependencies`, *and* force the session on `dependencyChanged`. Reporting alone leaves
the panel repainting cached numbers, because the reload decision hashes the preview's own
document, which did not change.

**The webview.** `subscribeNavigators()` puts its click listener on the same element
`applyNav` marked, so an element with its own handler needs `stopImmediatePropagation()`;
stopping the bubble does nothing about a listener already on the element. Click
behaviour is only real in the wired page — test it in the `rendering` describe that
dispatches `load`, and assert on what reached the host, never on a detached element the
builder returned.

**Test it as the reader meets it.** One character with the same role three times; one
trait carrying the nested block, not just the flat one; one constant defined in the
fixture's own file; one quoted identifier; one dependency edit.

## The editor API and the unit tests

Only [src/extension.ts](src/extension.ts) imports `vscode` as a value. It hands the API to
[src/util/host.ts](src/util/host.ts) as it activates. Every other file takes its types from
`import type * as vscode from "vscode"` and makes its calls through `host()`. ESLint enforces it.

Nothing may call `host()` while a file is still loading. Read a setting on first use, not into a
module-level constant. `src/test/unit/loads.test.ts` loads every module with no editor and fails
when one reaches for it.

New tests go in `src/test/unit`, at the same path as the source file, and run with no `vscode`
stub. A test that needs the editor hands over plain objects with `handOver` from
`src/test/unit/host.ts`. The tests still outside `src/test/unit` are the old suite, which runs
through `src/test/_vscode_stub.ts` until each area is rewritten.
