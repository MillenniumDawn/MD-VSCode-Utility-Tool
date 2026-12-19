import * as assert from "assert";
import { mock } from "node:test";
import * as path from "path";
import * as fileloader from "../../../../util/fileloader";
import { UserError } from "../../../../util/common";
import { ContentLoader, FileLoader, FolderLoader, Loader, LoaderSession, LoadResult, LoadResultOD } from "../../../../util/loader/loader";
import { deferred } from "../../async";

class NameLoader extends FileLoader<string> {
	protected async loadFromFile(): Promise<LoadResultOD<string>> {
		return { result: this.file };
	}
}

class NamesLoader extends FolderLoader<string[], string> {
	constructor() {
		super("common/scripts", NameLoader);
	}

	protected async mergeFiles(files: LoadResult<string>[]): Promise<LoadResult<string[]>> {
		return { result: files.map(file => file.result), dependencies: [this.folder + "/*"] };
	}
}

// Each load returns its own number. The first waits on a gate and then checks its session, the way
// a real load finds out its caller gave up.
class GatedLoader extends Loader<number> {
	public loads = 0;
	public readonly gate = deferred();
	public failure: Error | undefined;

	protected async loadImpl(session: LoaderSession): Promise<LoadResult<number>> {
		const load = ++this.loads;
		if (load === 1) {
			await this.gate.promise;
		}
		session.throwIfCancelled();
		if (this.failure) {
			throw this.failure;
		}
		return { result: load, dependencies: [] };
	}
}

function cancellableSession(): { session: LoaderSession; cancel(): void } {
	let cancelled = false;
	return { session: new LoaderSession(false, () => cancelled), cancel: () => { cancelled = true; } };
}

describe("util/loader/Loader shared in-flight load", () => {
	it("loads again for live sessions that joined a load whose starter was cancelled", async () => {
		const loader = new GatedLoader();
		const starter = cancellableSession();
		const started = assert.rejects(loader.load(starter.session), UserError);
		const joined = Promise.all([loader.load(new LoaderSession(false)), loader.load(new LoaderSession(false))]);
		starter.cancel();
		loader.gate.resolve();

		await started;
		assert.deepStrictEqual((await joined).map(r => r.result), [2, 2]);
		// The second joiner joins the first one's new load instead of starting a third.
		assert.strictEqual(loader.loads, 2);
	});

	it("still rejects a joiner that was cancelled too, without loading again", async () => {
		const loader = new GatedLoader();
		const starter = cancellableSession();
		const joiner = cancellableSession();
		const started = assert.rejects(loader.load(starter.session), UserError);
		const joined = assert.rejects(loader.load(joiner.session), UserError);
		starter.cancel();
		joiner.cancel();
		loader.gate.resolve();

		await Promise.all([started, joined]);
		assert.strictEqual(loader.loads, 1);
	});

	it("rejects every joiner of a load that failed for another reason, without loading again", async () => {
		const loader = new GatedLoader();
		loader.failure = new Error("boom");
		const started = assert.rejects(loader.load(new LoaderSession(false)), /boom/);
		const joined = assert.rejects(loader.load(new LoaderSession(false)), /boom/);
		loader.gate.resolve();

		await Promise.all([started, joined]);
		assert.strictEqual(loader.loads, 1);
	});
});

class FlakyFileLoader extends FileLoader<string> {
	public fail = false;

	protected async loadFromFile(): Promise<LoadResultOD<string>> {
		if (this.fail) {
			throw new Error("bad");
		}
		return { result: (await fileloader.readFileFromModOrHOI4(this.file))[0].toString() };
	}
}

class FlakyContentLoader extends ContentLoader<string> {
	public fail = false;

	protected async postLoad(content: string | undefined): Promise<LoadResultOD<string>> {
		if (this.fail) {
			throw new Error("bad");
		}
		return { result: content ?? "" };
	}
}

describe("util/loader a load that threw", () => {
	afterEach(() => mock.restoreAll());

	const cases: { name: string; create: (text: () => string) => FlakyFileLoader | FlakyContentLoader }[] = [
		{ name: "a file loader", create: () => new FlakyFileLoader("a.txt") },
		{ name: "a content loader reading the disk", create: () => new FlakyContentLoader("a.txt") },
		{ name: "a content loader given the editor's text", create: text => new FlakyContentLoader("a.txt", async () => text()) },
	];

	for (const { name, create } of cases) {
		// The failed load left the result from before it cached, so the next check must not take the
		// new text as already loaded.
		it(`${name} reloads text whose last load threw`, async () => {
			let text = "v1";
			mock.method(fileloader, "hoiFileExpiryToken", async () => text);
			mock.method(fileloader, "readFileFromModOrHOI4", async () => [Buffer.from(text)]);
			const loader = create(() => text);
			await loader.load(new LoaderSession(false));

			text = "v2";
			loader.fail = true;
			await assert.rejects(loader.load(new LoaderSession(false)), /bad/);
			loader.fail = false;

			assert.strictEqual((await loader.load(new LoaderSession(false))).result, "v2");
		});
	}
});

class FlakyFolderLoader extends FolderLoader<string[], string> {
	public failMerge = false;
	public merges = 0;

	constructor() {
		super("common/scripts", FlakyFileLoader);
	}

	protected async mergeFiles(files: LoadResult<string>[]): Promise<LoadResult<string[]>> {
		this.merges++;
		if (this.failMerge) {
			throw new Error("merge failed");
		}
		return { result: files.map(file => file.result), dependencies: [this.folder + "/*"] };
	}
}

describe("util/loader/FolderLoader failed merge", () => {
	afterEach(() => mock.restoreAll());

	it("retries a failed merge even when its changed child is now cached", async () => {
		let text = "v1";
		mock.method(fileloader, "listFilesFromModOrHOI4", async () => ["a.txt"]);
		mock.method(fileloader, "hoiFileExpiryToken", async () => text);
		const read = mock.method(fileloader, "readFileFromModOrHOI4", async () => [Buffer.from(text)]);
		const loader = new FlakyFolderLoader();
		assert.deepStrictEqual((await loader.load(new LoaderSession(false))).result, ["v1"]);

		text = "v2";
		loader.failMerge = true;
		await assert.rejects(loader.load(new LoaderSession(false)), /merge failed/);
		loader.failMerge = false;

		assert.deepStrictEqual((await loader.load(new LoaderSession(false))).result, ["v2"]);
		assert.deepStrictEqual((await loader.load(new LoaderSession(false))).result, ["v2"]);
		assert.strictEqual(loader.merges, 3);
		assert.strictEqual(read.mock.callCount(), 2);
	});
});

describe("util/loader/FolderLoader script files", () => {
	let files: string[];
	let checked: string[];

	beforeEach(() => {
		files = ["a.txt", "README.md", "backup.txt.bak", "b.TXT"];
		checked = [];
		mock.method(fileloader, "listFilesFromModOrHOI4", async () => files);
		mock.method(fileloader, "hoiFileExpiryToken", async (file: string) => {
			checked.push(file);
			return "v1";
		});
	});

	afterEach(() => mock.restoreAll());

	it("loads text scripts only, keeping their order and folder dependency", async () => {
		const result = await new NamesLoader().load(new LoaderSession(false));

		assert.deepStrictEqual(result.result, ["a.txt", "b.TXT"].map(file => path.join("common/scripts", file)));
		assert.deepStrictEqual(checked, result.result);
		assert.deepStrictEqual(result.dependencies, ["common/scripts/*"]);
	});

	it("ignores documentation changes but reloads when a script is added or removed", async () => {
		const loader = new NamesLoader();
		await loader.load(new LoaderSession(false));
		files = ["a.txt", "another.md", "b.TXT", "a.txt~"];
		assert.strictEqual(await loader.shouldReload(new LoaderSession(false)), false);

		files.push("c.txt");
		assert.strictEqual(await loader.shouldReload(new LoaderSession(false)), true);
		const loaded = await loader.load(new LoaderSession(false));
		assert.deepStrictEqual(loaded.result, ["a.txt", "b.TXT", "c.txt"].map(file => path.join("common/scripts", file)));

		files = ["a.txt", "README.md", "c.txt"];
		assert.strictEqual(await loader.shouldReload(new LoaderSession(false)), true);
		assert.deepStrictEqual((await loader.load(new LoaderSession(false))).result, ["a.txt", "c.txt"].map(file => path.join("common/scripts", file)));
		assert.ok(checked.every(file => file.toLowerCase().endsWith(".txt")));
	});
});

describe("util/loader/LoaderSession cancellation", () => {
	it("reports the cancelled callback's answer, on a child session too", () => {
		let cancelled = false;
		const session = new LoaderSession(false, () => cancelled);
		const child = session.forChild();

		assert.deepStrictEqual([session.isCancellationRequested, child.isCancellationRequested], [false, false]);
		cancelled = true;
		assert.deepStrictEqual([session.isCancellationRequested, child.isCancellationRequested], [true, true]);
	});

	it("is never cancelled when it was given no callback", () => {
		assert.strictEqual(new LoaderSession(true).isCancellationRequested, false);
	});
});
