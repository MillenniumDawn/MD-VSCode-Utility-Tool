import * as assert from "assert";
import { mock } from "node:test";
import type * as vscode from "vscode";
import type { FileStamp } from "../../../util/common";
import * as fileloader from "../../../util/fileloader";
import { buildIndexHalf, readIndexFileContent } from "../../../util/indexHalf";
import { useIndexWorld, workspaceFile } from "../indexes";

type Record_ = [filePath: string, text: string];

describe("util/indexHalf", () => {
	const world = useIndexWorld(() => undefined, {});
	const name = "localisation/a.yml";
	let index: Map<string, string>;
	let parsed = 0;

	beforeEach(() => {
		world.useDisk();
		world.read = () => Buffer.from("saved");
		parsed = 0;
	});

	/** One start of the editor: an empty index built over whatever the cache holds. */
	async function start(filePaths: string[], stamp?: FileStamp): Promise<string | undefined> {
		index = new Map();
		await buildIndexHalf<Record_>(
			{
				cacheName: "test",
				version: 1,
				listFiles: async () => ({
					filePaths,
					uris: new Map(),
					stamps: new Map(stamp ? filePaths.map((path) => [path, stamp]) : []),
				}),
				recordFilePath: ([path]) => path,
				hydrate: ([path, text], skipFiles) => {
					if (!skipFiles.has(path)) { index.set(path, text); }
				},
				parseFile: async (file) => {
					parsed++;
					const content = await readIndexFileContent("Test index", file, { parent: false, hoi4: false });
					if (content !== undefined) { index.set(file.path, content.toString()); }
					return content !== undefined;
				},
				serialize: () => [...index],
			},
			{ report: () => undefined, token: { isCancellationRequested: false } as vscode.CancellationToken },
		);
		await world.drainCacheWrites();
		return index.get(name);
	}

	describe("a listed file with no stamp", () => {
		it("is parsed again on a warm start", async () => {
			assert.strictEqual(await start([name]), "saved");
			assert.strictEqual(await start([name]), "saved");
			assert.strictEqual(parsed, 2);
		});

		it("is parsed when the cache has never heard of it", async () => {
			await start([]);
			assert.strictEqual(await start([name]), "saved");
		});
	});

	describe("a file open in an editor", () => {
		const stamp = { mtime: 1, size: 1 };

		function open(isDirty: boolean): void {
			const uri = workspaceFile(name);
			const opened = { fragment: ":opened", with: () => uri } as unknown as vscode.Uri;
			world.textDocuments = [{ uri, isDirty } as vscode.TextDocument];
			mock.method(fileloader, "readFileFromModOrHOI4", async () => [Buffer.from(isDirty ? "unsaved" : "saved"), opened]);
		}

		function close(): void {
			world.textDocuments = [];
			mock.method(fileloader, "readFileFromModOrHOI4", async () => [Buffer.from("saved"), workspaceFile(name)]);
		}

		it("is read again on the next start when the text read was never saved", async () => {
			open(true);
			assert.strictEqual(await start([name], stamp), "unsaved");
			close();
			assert.strictEqual(await start([name], stamp), "saved");
		});

		it("is cached when it had no unsaved changes", async () => {
			open(false);
			await start([name], stamp);
			close();
			assert.strictEqual(await start([name], stamp), "saved");
			assert.strictEqual(parsed, 1);
		});
	});
});
