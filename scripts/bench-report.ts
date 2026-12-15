import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

export interface Sample {
	fixtures: string[];
	peakRssKiB: number;
	externalBytes: number;
	results: { name: string; detail: string; cold: number; warm: number; gc?: number }[];
}

export function describeFixture(label: string, data: string | Uint8Array, file?: string) {
	const description = `${label}, SHA-256 ${createHash('sha256').update(data).digest('hex')}`;
	if (!file) {
		return description;
	}
	let revision: string;
	try {
		revision = execFileSync('git', ['rev-parse', 'HEAD'], {
			cwd: path.dirname(path.resolve(file)), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
		}).trim();
	} catch {
		revision = 'unavailable';
	}
	return `${description}, revision ${revision}`;
}

function spread(values: number[]) {
	const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
	return `${mean.toFixed(2)} [${Math.min(...values).toFixed(2)}, ${Math.max(...values).toFixed(2)}]`;
}

export function report(samples: Sample[]) {
	const first = samples[0];
	if (samples.some(sample => JSON.stringify(sample.fixtures) !== JSON.stringify(first.fixtures))) {
		throw new Error('Fixtures changed between benchmark processes.');
	}
	const lines = [
		`Node ${process.version}, ${process.platform} ${os.release()} ${process.arch}, ${samples.length} fresh processes`,
		...first.fixtures,
		`Peak RSS (KiB): ${samples.map(sample => sample.peakRssKiB).join(', ')}`,
		`External bytes at end: ${samples.map(sample => sample.externalBytes).join(', ')}`,
		'',
		'Cold is the first call for each workload, warm is the mean of the following calls. Times are mean [min, max] across processes.',
		'',
		'| Benchmark | Cold (ms) | Warm (ms) | Fixture |',
		'|---|---|---|---|',
	];
	// The two supply area workloads share a name, not a sample series.
	first.results.forEach(({ name, detail, gc }, index) => {
		const rows = samples.map(sample => sample.results[index]);
		const cold = spread(rows.map(row => row.cold));
		const warm = spread(rows.map(row => row.warm));
		const collections = gc === undefined ? '' : `; GCs/warm call: ${rows.map(row => row.gc?.toFixed(1)).join(', ')}`;
		lines.push(`| \`${name}\` | ${cold} | ${warm} | ${detail}${collections} |`);
	});
	return lines.join('\n');
}
