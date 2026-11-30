type Flag<T> = {
	[K in keyof T & string]: (string extends T[K] ? K : never)
		| { name: K; value: T[K] }
		| { name: K; parse: (value: string | undefined, options: Partial<T>) => T[K] }
}[keyof T & string];

export function parseFlags<T extends object>(argv: string[], spec: Record<string, Flag<T>>,
	{ defaults, strict = false }: { defaults?: Partial<T>; strict?: boolean } = {}): Partial<T> {
	const options: Partial<T> = { ...defaults };
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		const flag = Object.hasOwn(spec, arg) ? spec[arg] : undefined;
		if (flag && typeof flag === 'object' && 'value' in flag) {
			options[flag.name] = flag.value;
			continue;
		}
		const value = argv[i + 1];
		if (strict && value === undefined) {
			throw new Error(`Missing value for ${arg}`);
		}
		if (!flag) {
			if (strict) {
				throw new Error(`Unknown option ${arg}`);
			}
			continue;
		}
		if (typeof flag === 'string') {
			Object.assign(options, { [flag]: value });
		} else {
			options[flag.name] = flag.parse(value, options);
		}
		i++;
	}
	return options;
}
