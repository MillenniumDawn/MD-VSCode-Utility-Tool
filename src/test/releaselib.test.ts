import * as assert from 'assert';
import { mock } from 'node:test';

const actionsLog = require('../../../scripts/lib/actions-log.ts');
const { parseFlags } = require('../../../scripts/lib/flags.ts');
const { gh } = require('../../../scripts/lib/github.ts');
const childProcess = require('child_process');

describe('scripts/lib/flags', function () {
    const spec = {
        '--output': 'output',
        '--dry-run': { name: 'dryRun', value: true },
        '--count': { name: 'count', parse: Number },
    };

    it('keeps defaults, aliases and booleans without consuming the next flag', function () {
        const defaults = { output: '', dryRun: false };
        assert.deepStrictEqual(parseFlags(['--dry-run', '--output', 'file.json'], spec, { defaults }),
            { output: 'file.json', dryRun: true });
        assert.deepStrictEqual(defaults, { output: '', dryRun: false });
    });

    it('applies conversions and keeps the last repeated value', function () {
        assert.deepStrictEqual(parseFlags(['--count', '1', '--count', '2'], spec), { count: 2 });
    });

    it('ignores unknown arguments without swallowing the next known flag', function () {
        assert.deepStrictEqual(parseFlags(['--unknown', 'ignored', 'toString', '--output', 'file'], spec), { output: 'file' });
    });

    it('preserves permissive missing values and flag-looking values', function () {
        assert.deepStrictEqual(parseFlags(['--output'], spec), { output: undefined });
        assert.deepStrictEqual(parseFlags(['--output', '--dry-run'], spec), { output: '--dry-run' });
    });

    it('lets conversions keep the current value when an argument is missing', function () {
        assert.deepStrictEqual(parseFlags(['--output', 'first', '--output'], {
            '--output': { name: 'output', parse: (value: string, options: { output: string }) => value || options.output },
        }), { output: 'first' });
    });

    it('keeps strict missing-value and unknown-option failures distinct', function () {
        assert.throws(() => parseFlags(['--output'], spec, { strict: true }), /Missing value for --output/);
        assert.throws(() => parseFlags(['--unknown', 'value'], spec, { strict: true }), /Unknown option --unknown/);
        assert.throws(() => parseFlags(['--unknown'], spec, { strict: true }), /Missing value for --unknown/);
    });
});

describe('scripts/lib/actions-log', function () {
    it('writes annotations only to stderr, keeping stdout available for results', function () {
        const stdout = process.stdout.write;
        const stderr = process.stderr.write;
        const output: string[] = [];
        const annotations: string[] = [];
        process.stdout.write = ((chunk: string) => { output.push(chunk); return true; }) as typeof stdout;
        process.stderr.write = ((chunk: string) => { annotations.push(chunk); return true; }) as typeof stderr;
        try {
            actionsLog.warn('warning');
            actionsLog.notice('notice');
            actionsLog.warn('uncovered', { file: 'src/file.ts', line: 3 });
        } finally {
            process.stdout.write = stdout;
            process.stderr.write = stderr;
        }
        assert.deepStrictEqual(output, []);
        assert.deepStrictEqual(annotations, ['::warning::warning\n', '::notice::notice\n',
            '::warning file=src/file.ts,line=3::uncovered\n']);
    });
});

describe('scripts/lib/github', function () {
    afterEach(function () { mock.restoreAll(); });

    it('executes argv directly and captures both streams', function () {
        mock.method(childProcess, 'execFileSync', (command: string, args: string[], options: unknown) => {
            assert.strictEqual(command, 'gh');
            assert.deepStrictEqual(args, ['issue', 'view', '1', '--repo', 'a/b']);
            assert.deepStrictEqual(options, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
            return 'result\n';
        });
        assert.strictEqual(gh(['issue', 'view', '1', '--repo', 'a/b']), 'result\n');
    });

    it('preserves CLI errors and their stderr for the caller', function () {
        const error = Object.assign(new Error('failed'), { stderr: 'not authorized' });
        mock.method(childProcess, 'execFileSync', () => { throw error; });
        assert.throws(() => gh(['api', 'repos/a/b/pulls']), (found: unknown) => found === error);
    });
});
