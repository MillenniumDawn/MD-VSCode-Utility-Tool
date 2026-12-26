import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'js-yaml';

// The workflows are the only part of the release machinery with no unit test behind it -- what they
// do only happens on GitHub. These are the properties that would be silently wrong rather than
// loudly broken: an unpinned action, a publish step that skips itself for want of a token, a
// pre-release build that forgets it is one.

const workflowDir = path.join(__dirname, '..', '..', '..', '.github', 'workflows');

interface Step {
    id?: string;
    name?: string;
    uses?: string;
    run?: string;
    if?: string;
    with?: Record<string, unknown>;
    env?: Record<string, string>;
}

interface Job {
    name?: string;
    needs?: string | string[];
    if?: string;
    steps?: Step[];
    concurrency?: unknown;
    permissions?: unknown;
    env?: Record<string, string>;
    outputs?: Record<string, string>;
    'timeout-minutes'?: number;
}

interface Workflow {
    env?: Record<string, string>;
    on?: Record<string, unknown>;
    name?: string;
    concurrency?: { group?: string; 'cancel-in-progress'?: boolean };
    jobs?: Record<string, Job>;
}

function workflowFiles(): string[] {
    return fs.readdirSync(workflowDir).filter((file) => file.endsWith('.yml') || file.endsWith('.yaml'));
}

function load(file: string): Workflow {
    const workflow = yaml.load(fs.readFileSync(path.join(workflowDir, file), 'utf8')) as Workflow;
    for (const step of steps(workflow)) {
        step.run = step.run?.replace(/\\\n[ \t]*/g, '');
    }
    return workflow;
}

// `on` is a boolean in YAML 1.1 and a plain string in 1.2, and which one a parser believes decides
// whether the trigger block comes back under "on" or under "true". Ask for both rather than depend
// on the schema whichever js-yaml is installed happens to use.
function triggers(workflow: Workflow): Record<string, unknown> {
    return (workflow.on ?? (workflow as unknown as Record<string, unknown>)['true'] ?? {}) as Record<string, unknown>;
}

function steps(workflow: Workflow): Step[] {
    return Object.values(workflow.jobs ?? {}).flatMap((job) => job.steps ?? []);
}

function jobSteps(workflow: Workflow, job: string): Step[] {
    return workflow.jobs?.[job]?.steps ?? [];
}

function usesIn(workflow: Workflow, job: string, action: string): Step | undefined {
    return jobSteps(workflow, job).find((step) => step.uses?.startsWith(`${action}@`));
}

function runsIn(workflow: Workflow, job: string, fragment: string): Step | undefined {
    return jobSteps(workflow, job).find((step) => step.run?.includes(fragment));
}

// A step runs Node when a line of its script starts with node, npm or npx, or pipes into or
// substitutes one -- not when it only names them in a message it echoes.
function runsNode(step: Step): boolean {
    return (step.run ?? '').split('\n').some((line) => {
        const trimmed = line.trim();
        return !trimmed.startsWith('echo ') && !trimmed.startsWith('#') && /(^|[\s(|])(node|npm|npx)\s/.test(trimmed);
    });
}

describe('.github/workflows', function () {
    it('parses every workflow', function () {
        const files = workflowFiles();
        assert.ok(files.length >= 5, `expected the workflows to still be there, found ${files.length}`);
        for (const file of files) {
            assert.ok(load(file)?.jobs, `${file} has no jobs`);
        }
    });

    it('pins every action to a commit, never to a tag someone else can move', function () {
        // A published image has no commit. Its digest is just as fixed.
        const pinned = /^(?:[\w-]+\/[\w.-]+@[0-9a-f]{40}|docker:\/\/[\w./-]+:[\w.-]+@sha256:[0-9a-f]{64})$/;
        for (const file of workflowFiles()) {
            for (const step of steps(load(file))) {
                if (!step.uses || step.uses.startsWith('./')) {
                    continue;
                }
                assert.match(step.uses, pinned, `${file}: ${step.uses}`);
            }
        }
    });

    it('names the version on the same line as each pinned action', function () {
        // Dependabot updates the comment there. On a line of its own it kept naming the old version.
        for (const file of workflowFiles()) {
            for (const line of fs.readFileSync(path.join(workflowDir, file), 'utf8').split(/\r?\n/)) {
                if (/@[0-9a-f]{40}/.test(line)) {
                    assert.match(line, /@[0-9a-f]{40} +# v\d+\.\d+\.\d+$/, `${file}: ${line.trim()}`);
                }
            }
        }
    });

    it('sets up the pinned Node before any job runs it', function () {
        // The check and release pull request jobs used to run release-check.js and the bump
        // scripts on whatever Node the runner image shipped, which GitHub rolls forward without
        // notice, while the tests pinned theirs. Every job that runs node now sets it up first, and
        // every setup reads the one declaration in .nvmrc rather than carrying its own number.
        for (const file of workflowFiles()) {
            for (const [id, job] of Object.entries(load(file).jobs ?? {})) {
                let setUp = false;
                for (const step of job.steps ?? []) {
                    if (step.uses?.startsWith('actions/setup-node@')) {
                        assert.strictEqual(step.with?.['node-version-file'], '.nvmrc', `${file}: ${id} does not read .nvmrc`);
                        assert.strictEqual(step.with?.['node-version'], undefined, `${file}: ${id} pins its own Node version`);
                        setUp = true;
                    }
                    if (runsNode(step)) {
                        assert.ok(setUp, `${file}: ${id} runs node in "${step.name ?? step.run}" without setting it up`);
                    }
                }
            }
        }
    });

    it('downloads Chromium only in jobs that run the browser smoke', function () {
        for (const file of workflowFiles()) {
            const workflow = load(file);
            for (const [id, job] of Object.entries(workflow.jobs ?? {})) {
                const runsBrowserSmoke = job.steps?.some((step) => step.run?.includes('npm run test:web'));
                for (const step of job.steps ?? []) {
                    if (!step.run?.includes('npm ci')) {
                        continue;
                    }
                    const env = { ...workflow.env, ...job.env, ...step.env };
                    if (runsBrowserSmoke) {
                        assert.notStrictEqual(env.PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD, '1', `${file}: ${id} skips its browser download`);
                    } else {
                        assert.strictEqual(env.PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD, '1', `${file}: ${id} downloads an unused browser`);
                    }
                }
            }
        }
    });

    it('approves the locked Chromium install script', function () {
        const root = path.join(workflowDir, '..', '..');
        const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
            allowScripts: Record<string, boolean>;
        };
        const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8')) as {
            packages: Record<string, { version: string }>;
        };
        const version = lock.packages['node_modules/@playwright/browser-chromium'].version;
        assert.strictEqual(pkg.allowScripts[`@playwright/browser-chromium@${version}`], true);
    });

    it('gives every job a time limit', function () {
        // None had one, so each inherited GitHub's six-hour default. release.yml never cancels a
        // run, so one stuck publish would have parked every later release for that long.
        // The patient registry retries are the jobs whose work is the waiting: five, ten and
        // fifteen minutes between attempts, so their limit has to hold that half hour plus the
        // attempts themselves.
        const allowed = (id: string) => (id.endsWith('-retry') ? 45 : 30);
        for (const file of workflowFiles()) {
            for (const [id, job] of Object.entries(load(file).jobs ?? {})) {
                const limit = (job as Record<string, unknown>)['timeout-minutes'];
                assert.strictEqual(typeof limit, 'number', `${file}: ${id} has no timeout-minutes`);
                assert.ok((limit as number) > 0 && (limit as number) <= allowed(id), `${file}: ${id} allows ${limit} minutes`);
            }
        }
    });

    it('names the token scope every job runs with', function () {
        // Every workflow runs npm lifecycle scripts or gh over branch code; the default token scope
        // is whatever the repository settings say, which is not something a reviewer can see here.
        for (const file of workflowFiles()) {
            const workflow = load(file) as Workflow & { permissions?: unknown };
            if (workflow.permissions !== undefined) {
                continue;
            }
            for (const [id, job] of Object.entries(workflow.jobs ?? {})) {
                assert.ok(job.permissions !== undefined, `${file}: ${id} runs with the default token scope`);
            }
        }
    });

    it('runs on a pull request whatever branch it targets', function () {
        // `branches: "*"` names the base branch, and "*" does not match a "/" -- a pull request into
        // release/version-bump or feature/x used to trigger nothing.
        for (const file of workflowFiles()) {
            const on = triggers(load(file));
            const pullRequest = on.pull_request as Record<string, unknown> | null | undefined;
            if (pullRequest === undefined) {
                continue;
            }
            assert.strictEqual(pullRequest?.branches, undefined, `${file}: pull_request carries a branches filter`);
            assert.strictEqual(pullRequest?.['branches-ignore'], undefined, `${file}: pull_request carries a branches-ignore filter`);
        }
    });

    it('never force-pushes over a commit it has not seen', function () {
        for (const file of workflowFiles()) {
            for (const step of steps(load(file))) {
                for (const line of (step.run ?? '').split('\n')) {
                    if (/git push\b/.test(line) && /--force\b/.test(line)) {
                        assert.match(line, /--force-with-lease/, `${file}: "${line.trim()}" would discard a push that landed since the checkout`);
                    }
                }
            }
        }
    });

    it('declares the Node version once and keeps the types on it', function () {
        const root = path.join(workflowDir, '..', '..');
        const major = fs.readFileSync(path.join(root, '.nvmrc'), 'utf8').trim();
        assert.match(major, /^\d+$/, '.nvmrc should carry a bare major version');
        const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
            engines?: Record<string, string>;
            devDependencies?: Record<string, string>;
        };
        assert.strictEqual(pkg.engines?.node, `>=${major}`);
        assert.strictEqual(pkg.devDependencies?.['@types/node'], `^${major}`);
    });

    describe('shared release helpers', function () {
        const root = path.join(workflowDir, '..', '..');
        const helperPath = (name: string) => path.join(root, 'scripts', 'lib', `${name}.ts`);
        let eslint: import('eslint').ESLint;

        before(async function () {
            // Loading the flat config imports the TypeScript parser and its plugins on a cold
            // worker. Bound that once in setup, not inside a test of the resolved settings.
            this.timeout(30_000);
            const { ESLint } = require('eslint');
            eslint = new ESLint({ cwd: root, flags: ['unstable_native_nodejs_ts_config'] });
            await eslint.calculateConfigForFile(helperPath('actions-log'));
        });

        it('lints shared release helpers as TypeScript modules', async function () {
            const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
            assert.match(pkg.scripts.lint, /\bscripts\b/);
            for (const file of ['actions-log', 'flags', 'github', 'openrouter']) {
                const config = await eslint.calculateConfigForFile(helperPath(file));
                assert.ok(config, file);
                assert.strictEqual(config.languageOptions?.sourceType, 'module');
                const unusedVars = config.rules?.['@typescript-eslint/no-unused-vars'];
                assert.ok(Array.isArray(unusedVars), file);
                assert.strictEqual(unusedVars[0], 2);
            }
        });
    });

    describe('release.yml', function () {
        const workflow = load('release.yml');
        const jobs = workflow.jobs ?? {};

        const preReleaseTargets = ['pre-release-marketplace', 'pre-release-open-vsx', 'pre-release-github'];
        const releaseTargets = ['release-marketplace', 'release-open-vsx', 'release-github'];

        it('does everything a push to main leads to from one run', function () {
            // The pre-release and the release pull request each used to be a workflow of their own,
            // starting from the same release-check.js decision the publish made separately.
            for (const file of ['pre-release.yml', 'version-bump.yml']) {
                assert.ok(!workflowFiles().includes(file), `${file} is back; a push to main should be one run, not two`);
            }
            for (const job of ['check', 'verify', 'release-pull-request', 'build-pre-release', 'build-release', ...preReleaseTargets, ...releaseTargets]) {
                assert.ok(jobs[job], `${job} is missing`);
            }
        });

        it('runs on every push to main, and on demand with a bump size', function () {
            const on = triggers(workflow);
            assert.deepStrictEqual((on.push as { branches: string[] }).branches, ['main']);
            const dispatch = on.workflow_dispatch as { inputs?: Record<string, { options?: string[]; default?: string }> };
            assert.ok(dispatch, 'no workflow_dispatch trigger');
            assert.deepStrictEqual(dispatch.inputs?.release_type?.options, ['patch', 'minor', 'major']);
            assert.strictEqual(dispatch.inputs?.release_type?.default, 'patch');
        });

        it('opens the release pull request from the same decision as the publish', function () {
            const job = jobs['release-pull-request'];
            assert.ok([job?.needs ?? []].flat().includes('check'), 'the release pull request does not wait for check');
            assert.match(job?.if ?? '', /needs\.check\.outputs\.bump == 'true'/);
            // The decision is made once, in check; asking again here is how two answers drift apart.
            assert.strictEqual(runsIn(workflow, 'release-pull-request', 'scripts/release-check.ts'), undefined);
            for (const step of jobSteps(workflow, 'release-pull-request')) {
                for (const value of [step.if ?? '', step.run ?? '', ...Object.values(step.with ?? {}), ...Object.values(step.env ?? {})]) {
                    assert.doesNotMatch(String(value), /steps\.state\.outputs/, `${step.name} still reads the old in-job decision`);
                }
            }
            const open = runsIn(workflow, 'release-pull-request', 'gh pr create');
            assert.match(open?.run ?? '', /--head "\$RELEASE_BRANCH"/);
            assert.strictEqual(job?.env?.RELEASE_BRANCH, 'release/version-bump');
            assert.match(job?.env?.RELEASE_TYPE ?? '', /inputs\.release_type/);
            // The release pull request is what the bot pushes; a run that is not a release must never
            // reach the publish targets through it.
            assert.strictEqual(runsIn(workflow, 'release-pull-request', 'vsce publish'), undefined);
        });

        it('never cancels a run that may already be halfway through publishing', function () {
            assert.strictEqual(workflow.concurrency?.group, "${{ github.event_name == 'schedule' && 'publish-daily' || 'publish' }}");
            assert.strictEqual(workflow.concurrency?.['cancel-in-progress'], false);
        });

        it('gives every publish target its own job, so a failing registry costs only itself', function () {
            for (const job of [...preReleaseTargets, ...releaseTargets]) {
                assert.ok(jobs[job]?.name, `${job} has no name to show in the Actions graph`);
            }
            // One registry must never be reachable only through the other.
            assert.doesNotMatch(runsIn(workflow, 'release-marketplace', 'scripts/publish-extension.ts')?.run ?? '', /open-vsx/);
            assert.doesNotMatch(runsIn(workflow, 'release-open-vsx', 'scripts/publish-extension.ts')?.run ?? '', /marketplace/);
            // The publish action made one request and died on a 503; the script retries.
            for (const job of Object.keys(jobs)) {
                assert.strictEqual(usesIn(workflow, job, 'HaaLeo/publish-vscode-extension'), undefined, `${job} still publishes through the action`);
            }
        });

        it('builds beside the tests and publishes only after both', function () {
            // The build used to queue behind `verify` although neither reads the other's output;
            // now they run side by side and the publish jobs wait for both.
            for (const build of ['build-pre-release', 'build-release']) {
                const needs = [jobs[build]?.needs ?? []].flat();
                assert.ok(needs.includes('check'), `${build} does not wait for check`);
                assert.ok(!needs.includes('verify'), `${build} still queues behind verify`);
            }
            for (const [target, build] of [
                ...preReleaseTargets.map((target) => [target, 'build-pre-release']),
                ...releaseTargets.map((target) => [target, 'build-release']),
            ]) {
                const needs = [jobs[target]?.needs ?? []].flat();
                assert.ok(needs.includes(build), `${target} does not wait for ${build}`);
                assert.ok(needs.includes('verify'), `${target} could publish a build the tests failed`);
            }
        });

        it('takes main\'s package.json when the catch-up merge conflicts on it', function () {
            // `--ours` on package.json kept the release branch's copy wholesale, which quietly
            // reverted whatever a branch on main had added to it; only the version is this
            // branch's to keep, and merge-changelog.js writes that back.
            const refresh = runsIn(workflow, 'release-pull-request', 'git merge --no-edit origin/main');
            assert.ok(refresh, 'no catch-up merge step');
            const [beforeCheckout, afterCheckout] = (refresh.run ?? '').split('git checkout -B');
            assert.match(beforeCheckout, /higher=\$\(node scripts\/release-version\.ts "origin\/\$RELEASE_BRANCH" origin\/main\)/);
            assert.ok(afterCheckout && !afterCheckout.split('git merge --no-edit origin/main')[0].includes('require('));
            assert.doesNotMatch(refresh.run ?? '', /git checkout --ours -- \$conflicts/);
            assert.match(refresh.run ?? '', /git checkout --theirs -- "\$conflict"/);
            assert.match(refresh.run ?? '', /merge-changelog\.ts --main [\s\S]* --version "\$higher"/);
        });

        it('rebuilds the release changelog from main\'s on every catch-up, conflict or not', function () {
            // Keeping the release branch's copy and merging main into it dropped main's bullets that
            // shared an issue number with one already there (Issue #498).
            const refresh = runsIn(workflow, 'release-pull-request', 'git merge --no-edit origin/main');
            const run = refresh?.run ?? '';
            assert.match(run, /git show "\$\(git merge-base HEAD origin\/main\):CHANGELOG\.md" > "\$RUNNER_TEMP\/previous-main-changelog\.md"/);
            assert.ok(run.indexOf('previous-main-changelog.md') < run.indexOf('git merge --no-edit origin/main'),
                'the merge base has to be read before the merge moves it');
            assert.doesNotMatch(run, /git checkout --ours/);
            assert.strictEqual(run.match(/^\s*rebuild_changelog$/gm)?.length, 2, 'both merge outcomes rebuild the changelog');
        });

        it('runs the daily pre-release decision only from the schedule and tests the selected build', function () {
            assert.deepStrictEqual(triggers(workflow).schedule, [{ cron: '0 4 * * *' }]);
            assert.match(runsIn(workflow, 'check', 'scripts/release-check.ts')?.run ?? '', /github\.event_name == 'schedule' && '--daily'/);
            assert.strictEqual(jobs.check.outputs?.preRelease, '${{ steps.check.outputs.preRelease }}');
            assert.strictEqual(jobs['build-pre-release']?.if, "${{ needs.check.outputs.preRelease == 'true' }}");
            assert.strictEqual(jobs.verify.if, "${{ github.event_name != 'schedule' || needs.check.outputs.preRelease == 'true' }}");
            assert.match(jobs['build-release']?.if ?? '', /needs\.check\.outputs\.release == 'true'/);
        });

        it('packages and publishes the pre-release as a pre-release, not as a release', function () {
            assert.ok(
                runsIn(workflow, 'build-pre-release', 'package:pre-release'),
                'nothing packages the VSIX with --pre-release');
            assert.match(runsIn(workflow, 'pre-release-marketplace', 'scripts/publish-extension.ts')?.run ?? '', /--pre-release/);
            assert.strictEqual(
                usesIn(workflow, 'pre-release-github', 'softprops/action-gh-release')?.with?.prerelease, true);
            // Not Open VSX: ovsx ignores --pre-release for a built .vsix and reads the manifest.
            assert.doesNotMatch(runsIn(workflow, 'pre-release-open-vsx', 'scripts/publish-extension.ts')?.run ?? '', /--pre-release/);

            // The release goes out as a release: no --pre-release anywhere on that side.
            assert.doesNotMatch(runsIn(workflow, 'release-marketplace', 'scripts/publish-extension.ts')?.run ?? '', /--pre-release/);
            assert.strictEqual(
                usesIn(workflow, 'release-github', 'softprops/action-gh-release')?.with?.prerelease, undefined);
        });

        it('takes the pre-release version from the script rather than from package.json', function () {
            const resolve = runsIn(workflow, 'build-pre-release', 'scripts/prerelease-version.ts');
            assert.strictEqual(resolve?.id, 'version');
            assert.match(resolve?.run ?? '', /--apply/);
        });

        it('fails when a registry token is missing instead of skipping and reporting success', function () {
            // A missing OPEN_VSX_TOKEN used to skip the publish step and leave the job green, which is
            // how the extension reached no one on Open VSX for months while every run said success.
            // Both sides hand the token to the script's own step, which exits 1 without it.
            const registries: [string[], string, string][] = [
                [['pre-release-marketplace', 'release-marketplace', 'release-marketplace-retry'], 'VSCE_PAT', 'marketplace'],
                [['pre-release-open-vsx', 'release-open-vsx', 'release-open-vsx-retry'], 'OPEN_VSX_TOKEN', 'open-vsx'],
            ];
            for (const [targets, token, registry] of registries) {
                for (const job of targets) {
                    const publish = runsIn(workflow, job, 'scripts/publish-extension.ts');
                    assert.ok(publish, `${job} does not publish through the script`);
                    assert.strictEqual(publish?.env?.[token], `\${{ secrets.${token} }}`, `${job} does not hand ${token} to the script`);
                    assert.match(publish?.run ?? '', new RegExp(`--registry ${registry}\\b`));
                    assert.strictEqual(publish?.if, undefined, `${job} still skips itself when ${token} is missing`);
                    // The script runs the registry clients from the installed dev dependencies.
                    assert.ok(runsIn(workflow, job, 'npm ci'), `${job} publishes without installing the registry client`);
                }
            }
        });

        it('hands a registry token to the publish step alone, never to the jobs that run npm ci', function () {
            // npm ci runs dependency install scripts. With the token in the job's env, a compromised
            // dependency could read it and publish its own build of the extension.
            const tokens = ['VSCE_PAT', 'OPEN_VSX_TOKEN'];
            const heldBy = (env: Record<string, string> = {}) => Object.entries(env)
                .filter(([key, value]) => tokens.includes(key) || tokens.some((token) => String(value).includes(`secrets.${token}`)))
                .map(([key]) => key);
            assert.deepStrictEqual(heldBy(workflow.env), [], 'a registry token is in the workflow env');
            for (const [id, job] of Object.entries(jobs)) {
                assert.deepStrictEqual(heldBy(job.env), [], `${id} hands a registry token to every step`);
                for (const step of job.steps ?? []) {
                    const held = heldBy(step.env);
                    if (held.length === 0) {
                        continue;
                    }
                    assert.strictEqual(held.length, 1, `${id}: "${step.name}" holds both registry tokens`);
                    assert.ok(step.run?.includes('scripts/publish-extension.ts'), `${id}: "${step.name}" holds ${held[0]} but does not publish`);
                    assert.doesNotMatch(step.run ?? '', /\bnpm (ci|install)\b/, `${id}: "${step.name}" installs with ${held[0]} in reach`);
                }
            }
        });

        it('looks up its own pull requests among same-repository ones only', function () {
            // `gh pr list --head` cannot take owner:branch, so it also matches a fork's branch of the
            // same name, and the bot edited or commented on that pull request as if it were its own.
            const lookups: [string, string][] = [
                ['release-pull-request', 'gh pr list --head "$RELEASE_BRANCH"'],
                ['release-failed', 'gh pr list --head "$BRANCH"'],
            ];
            for (const [job, lookup] of lookups) {
                const run = runsIn(workflow, job, lookup)?.run;
                assert.ok(run, `${job} no longer looks up its pull request`);
                assert.match(run, /--json number,isCrossRepository\b/, `${job} does not read isCrossRepository`);
                assert.match(run, /select\(\.isCrossRepository \| not\)\]\[0\]\.number/, `${job} can pick a fork's pull request`);
            }
            for (const step of steps(workflow)) {
                if (step.run?.includes('gh pr list')) {
                    assert.match(step.run, /isCrossRepository/, `"${step.name}" lists pull requests without checking for forks`);
                }
            }
        });

        it('hands both registries the VSIX that was built, out of the artifact', function () {
            const chains: [string, string[]][] = [
                ['build-pre-release', ['pre-release-marketplace', 'pre-release-open-vsx']],
                ['build-release', ['release-marketplace', 'release-marketplace-retry', 'release-open-vsx', 'release-open-vsx-retry']],
            ];
            for (const [build, targets] of chains) {
                for (const job of targets) {
                    assert.strictEqual(jobs[job]?.env?.VSIX, `\${{ needs.${build}.outputs.vsix }}`, `${job} does not take the VSIX from ${build}`);
                    assert.match(runsIn(workflow, job, 'scripts/publish-extension.ts')?.run ?? '', /--vsix "\$VSIX"/);
                }
            }
        });

        it('tries a registry again later when the first job gave up on an outage, and only then', function () {
            // v1.1.36 failed to publish on nothing but a 503 from Open VSX, and v1.1.37 on three
            // of them from the Marketplace, which had no second job; each time a fix pull request
            // was opened for a build with nothing wrong with it. The first job says whether its
            // failure looked transient; the retry job runs on that, waits, and asks again.
            const registries: [string, string, string][] = [
                ['release-marketplace', 'release-marketplace-retry', 'marketplace'],
                ['release-open-vsx', 'release-open-vsx-retry', 'open-vsx'],
            ];
            for (const [job, retryJob, registry] of registries) {
                const first = jobs[job];
                assert.strictEqual(first?.outputs?.transient, '${{ steps.publish.outputs.transient }}', `${job} does not say whether its failure was transient`);
                assert.strictEqual(runsIn(workflow, job, 'scripts/publish-extension.ts')?.id, 'publish');
                assert.doesNotMatch(runsIn(workflow, job, 'scripts/publish-extension.ts')?.run ?? '', /--schedule/);

                const retry = jobs[retryJob];
                assert.ok(retry, `no retry job for ${registry}`);
                assert.ok([retry.needs ?? []].flat().includes(job));
                assert.match(retry.if ?? '', /always\(\)/);
                assert.match(retry.if ?? '', new RegExp(`needs\\['${job}'\\]\\.result == 'failure'`));
                assert.match(retry.if ?? '', new RegExp(`needs\\['${job}'\\]\\.outputs\\.transient == 'true'`));
                const publish = runsIn(workflow, retryJob, 'scripts/publish-extension.ts');
                assert.match(publish?.run ?? '', new RegExp(`--registry ${registry}\\b`));
                assert.match(publish?.run ?? '', /--schedule patient/);
                // Three waits of up to fifteen minutes, and a ceiling so a hung registry cannot hold
                // the publish concurrency group for the six hours a job is allowed.
                assert.ok(typeof retry['timeout-minutes'] === 'number' && retry['timeout-minutes'] <= 60, `${retryJob} has no sensible timeout`);
            }
            // A pre-release is superseded by the next push, so it gets no second job.
            assert.strictEqual(jobs['pre-release-marketplace-retry'], undefined);
            assert.strictEqual(jobs['pre-release-open-vsx-retry'], undefined);
        });

        it('gives all three targets the same bytes, through an artifact', function () {
            const chains: [string, string, string[]][] = [
                ['build-pre-release', 'pre-release-vsix', preReleaseTargets],
                ['build-release', 'release-vsix', releaseTargets],
            ];
            for (const [build, artifact, targets] of chains) {
                assert.strictEqual(usesIn(workflow, build, 'actions/upload-artifact')?.with?.name, artifact);
                for (const target of targets) {
                    assert.strictEqual(
                        usesIn(workflow, target, 'actions/download-artifact')?.with?.name, artifact,
                        `${target} does not take the build from ${artifact}`);
                }
            }
        });

        it('creates the GitHub release and its tag only after a registry took the build', function () {
            // The GitHub release is the tag, and the tag is what release-check.js reads as "this
            // version shipped". It used to run beside the registries, so a release both of them
            // rejected still got its tag and the version was burned while nobody could install it.
            const github = jobs['release-github'];
            const needs = [github?.needs ?? []].flat();
            for (const registry of ['release-marketplace', 'release-marketplace-retry', 'release-open-vsx', 'release-open-vsx-retry']) {
                assert.ok(needs.includes(registry), `release-github does not wait for ${registry}`);
                // At least one, not both: a single registry outage still costs only that registry.
                // A patient retry that got through counts as that registry taking the build.
                assert.match(github?.if ?? '', new RegExp(`needs\\.${registry}\\.result == 'success'`), `release-github ignores ${registry}`);
            }
            assert.match(github?.if ?? '', /\|\|/);
            assert.match(github?.if ?? '', /needs\.build-release\.result == 'success'/);
            // Evaluated even though a needed job failed, but never on a run someone stopped.
            assert.match(github?.if ?? '', /!cancelled\(\)/);
            assert.doesNotMatch(github?.if ?? '', /always\(\)/);

            // A pre-release is superseded by the next push and has no fix branch, so its GitHub
            // prerelease stays independent of the registries. It still waits for verify, like
            // every other target, so a build that fails lint or the unit tests publishes nothing.
            assert.deepStrictEqual(
                [jobs['pre-release-github']?.needs ?? []].flat(),
                ['build-pre-release', 'verify'],
            );

            // The fix pull request lists only what failed -- successes and skips drowned out the one
            // line that mattered -- but a skipped GitHub release still gets a sentence, because
            // that is what says there is no tag.
            const summary = runsIn(workflow, 'release-failed', 'Publishing **$TAG** failed');
            assert.match(summary?.run ?? '', /select\(\.conclusion == "failure"\)/);
            assert.doesNotMatch(summary?.run ?? '', /startswith\("Release:"\)/);
            assert.doesNotMatch(summary?.run ?? '', /\\\(\.conclusion/, 'the list still prints a conclusion per job');
            assert.match(summary?.run ?? '', /"Release: GitHub release" and\s+\.conclusion == "skipped"/);
            assert.match(summary?.run ?? '', /No GitHub release was created/);
            assert.match(summary?.run ?? '', /\$TAG tag yet/);
        });

        it('opens a draft pull request on a branch when a release fails', function () {
            const failed = jobs['release-failed'];
            assert.ok(failed, 'nothing reacts to a failed release');

            const watched = [failed.needs ?? []].flat();
            for (const job of ['check', 'verify', 'build-release', ...releaseTargets, 'release-marketplace-retry', 'release-open-vsx-retry']) {
                assert.ok(watched.includes(job), `release-failed does not watch ${job}`);
            }
            // A pre-release runs on every push and the next one supersedes it, so it stays out. So
            // does the release pull request: it is skipped on a release push, and a failure there
            // is not a failed publish.
            for (const job of [...preReleaseTargets, 'release-pull-request']) {
                assert.ok(!watched.includes(job), `release-failed should not watch ${job}`);
            }

            // Evaluated even though a needed job failed, but never on a run someone stopped by
            // hand -- that is not a problem to fix. `always()` is also true on a cancelled run,
            // and a retry cancelled mid-wait would then read as "not success" and open a pull
            // request for the first registry failure.
            assert.match(failed.if ?? '', /!cancelled\(\)/);
            assert.doesNotMatch(failed.if ?? '', /always\(\)/);
            // Every job whose failure is a failed release, by name: the old `contains(join(...))`
            // over every result would have opened a pull request for the registry job that only
            // handed over to the retry.
            for (const job of ['verify', 'build-release', 'release-github', 'release-marketplace-retry', 'release-open-vsx-retry']) {
                assert.match(failed.if ?? '', new RegExp(`needs(?:\\.|\\[')${job}(?:'\\])?\\.result == 'failure'`), `release-failed ignores ${job}`);
            }
            assert.doesNotMatch(failed.if ?? '', /join\(needs/);
            // A registry's first failure counts only when its retry did not put it right: it failed
            // too, or was skipped because the failure was never transient. v1.1.37 opened a fix
            // pull request on the Marketplace's first failure alone, because it had no retry.
            for (const job of ['release-marketplace', 'release-open-vsx']) {
                assert.match(failed.if ?? '', new RegExp(`\\(needs\\['${job}'\\]\\.result == 'failure' && needs\\['${job}-retry'\\]\\.result != 'success'\\)`), `release-failed opens a pull request on ${job}'s first failure`);
                assert.doesNotMatch(failed.if ?? '', new RegExp(`\\|\\|\\s*needs\\['${job}'\\]\\.result == 'failure'\\s*\\|\\|`), `${job}'s first failure counts on its own`);
            }
            // Folded into one line, or the runner sees a string rather than an expression.
            assert.doesNotMatch(failed.if ?? '', /\n/);

            const open = runsIn(workflow, 'release-failed', 'gh pr create');
            assert.match(open?.run ?? '', /--draft/);
            // One empty commit, so there is nothing to delete before the fix can merge.
            assert.match(open?.run ?? '', /commit --allow-empty/);
        });

        it('lets the merge of the fix pull request publish the same version again', function () {
            // Merging fix/release-v<version> is the release, and the tag and some of the targets
            // may already be there from the failed run. Each target has to read "already
            // published" as done, or the fix would fail on what did not fail the first time.
            const publish = require('../../../scripts/publish-extension.ts');
            for (const registry of ['marketplace', 'open-vsx']) {
                assert.ok(
                    publish.commandFor({ registry, vsix: 'ext.vsix', pat: 'secret', preRelease: false }).includes('--skip-duplicate'),
                    `${registry} fails on a version it already has`);
            }
            // And the pull request says so, instead of sending the fixer to a release pull request.
            const summary = runsIn(workflow, 'release-failed', 'Publishing **$TAG** failed');
            assert.match(summary?.run ?? '', /merge publishes \$TAG again/);
            assert.doesNotMatch(summary?.run ?? '', /release pull request after it/);
        });

        it('limits bot tokens to the permissions each job needs', function () {
            const writers = ['release-pull-request', 'release-failed'];
            for (const [id, job] of Object.entries(jobs)) {
                for (const step of job.steps ?? []) {
                    if (!step.uses?.startsWith('actions/create-github-app-token@')) {
                        continue;
                    }
                    const permissions = Object.fromEntries(Object.entries(step.with ?? {})
                        .filter(([key]) => key.startsWith('permission-')));
                    assert.deepStrictEqual(permissions, writers.includes(id) ? {
                        'permission-contents': 'write',
                        'permission-pull-requests': 'write',
                        'permission-workflows': 'write',
                    } : { 'permission-contents': 'write' }, id);
                    assert.strictEqual(step.with?.owner, undefined, `${id} broadens the repository scope`);
                    assert.notStrictEqual(step.with?.['skip-token-revoke'], true, `${id} leaves its token alive`);
                }
            }
        });

        it('authenticates release pushes without persisting checkout credentials', function () {
            for (const id of ['release-pull-request', 'release-failed']) {
                const auth = runsIn(workflow, id, 'GIT_CONFIG_VALUE_0=AUTHORIZATION: basic $header');
                assert.ok(auth, `${id} cannot authenticate its pushes`);
                assert.match(auth.run ?? '', /echo "::add-mask::\$header"/);
                assert.match(auth.run ?? '', /GIT_CONFIG_COUNT=1/);
                assert.match(auth.run ?? '', /GIT_CONFIG_KEY_0=http\.https:\/\/github\.com\/\.extraheader/);
                assert.match(auth.run ?? '', />> "\$GITHUB_ENV"/);
                assert.strictEqual(auth.env?.TOKEN, '${{ steps.app-token.outputs.token }}');
                const checkout = usesIn(workflow, id, 'actions/checkout');
                assert.ok(checkout);
                assert.strictEqual(checkout.with?.token, '${{ steps.app-token.outputs.token }}');
                assert.ok(jobSteps(workflow, id).indexOf(auth) > jobSteps(workflow, id).indexOf(checkout));
            }
            assert.deepStrictEqual(jobs['release-failed'].permissions, { contents: 'read', actions: 'read' });
            assert.strictEqual(runsIn(workflow, 'release-failed', 'Publishing **$TAG** failed')?.env?.GH_TOKEN,
                '${{ secrets.GITHUB_TOKEN }}');
        });

        it('mints the bot token with a client id, not the deprecated app id', function () {
            const minting = steps(workflow).filter((step) => step.uses?.startsWith('actions/create-github-app-token@'));
            assert.ok(minting.length > 0, 'no step mints the release bot token');
            for (const step of minting) {
                assert.ok(step.with?.['client-id'], `${step.name} has no client-id`);
                assert.strictEqual(step.with?.['app-id'], undefined, `${step.name} still passes the deprecated app-id`);
            }
        });
    });

    describe('test.yml', function () {
        const workflow = load('test.yml');

        it('runs one browser smoke after uploading the artifacts', function () {
            const testSteps = jobSteps(workflow, 'test');
            const browser = testSteps.filter((step) => step.run?.includes('npm run test:web'));
            assert.strictEqual(browser.length, 1);
            for (const upload of testSteps.filter((step) => step.uses?.startsWith('actions/upload-artifact@'))) {
                assert.ok(testSteps.indexOf(browser[0]) > testSteps.indexOf(upload));
            }
        });

        it('pins the VS Code web build to a commit', function () {
            const root = path.join(workflowDir, '..', '..');
            const runner = fs.readFileSync(path.join(root, 'src/test/integration/runWebTest.ts'), 'utf8');
            assert.match(runner, /commit: "[0-9a-f]{40}"/);
        });

        it('gates every pull request on coverage of the lines it changed', function () {
            // The whole-suite c8 thresholds leave room for thousands of untested lines, so the
            // step reading the lcov report is the one that keeps coverage from sliding. It diffs
            // against HEAD^1 -- the base branch, since HEAD is the merge commit on a pull request
            // -- which only exists when the checkout is deeper than the default one commit.
            const gate = runsIn(workflow, 'test', 'scripts/diff-coverage.ts');
            assert.ok(gate, 'no changed-lines coverage step');
            assert.match(gate.run ?? '', /--base HEAD\^1/);
            assert.match(gate.if ?? '', /github\.event_name == 'pull_request'/);

            const testSteps = jobSteps(workflow, 'test');
            const coverage = testSteps.findIndex((step) => step.run?.includes('test:coverage'));
            assert.ok(coverage >= 0, 'no coverage step');
            assert.ok(testSteps.indexOf(gate) > coverage, 'the gate runs before the report it reads exists');

            assert.strictEqual(usesIn(workflow, 'test', 'actions/checkout')?.with?.['fetch-depth'], 2);
        });

        it('runs the unit suite standalone on Windows only, and Ubuntu under coverage', function () {
            const unit = workflow.jobs?.unit as {
                strategy?: { matrix?: { os?: string[] } };
                steps?: { run?: string }[];
            };
            assert.deepStrictEqual(unit?.strategy?.matrix?.os, ['windows-latest']);
            assert.ok(unit?.steps?.some((step) => step.run === 'npm test'), 'the unit job does not run the suite');
            assert.ok(!unit?.steps?.some((step) => step.run?.includes('npm run package') || step.run?.includes('test:integration') || step.run?.includes('test:web')));
            assert.ok(jobSteps(workflow, 'test').some((step) => step.run?.includes('test:coverage')),
                'the removed Ubuntu unit run is not covered by the test job');
        });
    });
});
