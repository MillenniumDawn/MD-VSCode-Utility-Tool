import * as assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const { describeFixture, report } = require('../../../../../scripts/bench-report.ts');

describe('scripts/bench', () => {
	it('identifies the fixture by content and the checkout containing an override', () => {
		const hash = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
		assert.equal(describeFixture('generated', 'abc'), `generated, SHA-256 ${hash}`);
		const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: __dirname, encoding: 'utf8' }).trim();
		assert.equal(describeFixture('mod', Buffer.from('abc'), __filename), `mod, SHA-256 ${hash}, revision ${head}`);
	});

	const sample = {
		fixtures: ['focus abc', 'map def'], peakRssKiB: 1024, externalBytes: 512,
		results: [
			{ name: 'contiguity', detail: '10 states', cold: 8, warm: 2 },
			{ name: 'contiguity', detail: '200 states', cold: 30, warm: 10 },
		],
	};

	it('keeps same-name workloads apart and shows the spread of both timings and process memory', () => {
		const output = report([sample, {
			...sample, peakRssKiB: 2048, externalBytes: 768,
			results: [{ ...sample.results[0], cold: 4, warm: 6 }, sample.results[1]],
		}]);
		assert.ok(output.includes('6.00 [4.00, 8.00] | 4.00 [2.00, 6.00] | 10 states'));
		assert.ok(output.includes('30.00 [30.00, 30.00] | 10.00 [10.00, 10.00] | 200 states'));
		assert.ok(output.includes('Peak RSS (KiB): 1024, 2048'));
		assert.ok(output.includes('External bytes at end: 512, 768'));
		assert.ok(output.includes(process.version));
		assert.ok(output.includes(process.platform));
		assert.ok(output.includes('map def'));
	});

	it('refuses to pool measurements when an input changed between processes', () => {
		assert.throws(() => report([sample, { ...sample, fixtures: ['focus xyz', 'map def'] }]), /fixtures changed/i);
	});
});
