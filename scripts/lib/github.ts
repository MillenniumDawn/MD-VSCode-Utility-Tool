import childProcess from 'node:child_process';

export function gh(args: string[]) {
	return childProcess.execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}
