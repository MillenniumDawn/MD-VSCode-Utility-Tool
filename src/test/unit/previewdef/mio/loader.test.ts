import * as assert from "assert";
import { mock } from "node:test";
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import * as fileloader from "../../../../util/fileloader";
import * as gfxindex from "../../../../util/gfxindex";
import * as hoiparser from "../../../../hoiformat/hoiparser";
import * as installpath from "../../../../util/installpath";
import * as moddependencies from "../../../../util/moddependencies";
import * as modfile from "../../../../util/modfile";
import * as parentmods from "../../../../util/parentmods";
import * as vsccommon from "../../../../util/vsccommon";
import { LoaderSession } from "../../../../util/loader/loader";
import { MioLoader } from "../../../../previewdef/mio/loader";
import { Logger } from "../../../../util/logger";
import { waitFor } from "../../../waitfor";
import { handOver } from "../../host";

describe("previewdef/mio/loader organization includes", () => {
	const folder = "common/military_industrial_organization/organizations";
	let root: string;
	let errors: string[];
	let icons: (string | undefined)[];

	async function write(file: string, content: string): Promise<void> {
		const target = path.join(root, file);
		await fs.mkdir(path.dirname(target), { recursive: true });
		await fs.writeFile(target, content);
	}

	beforeEach(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), "mio-loader-"));
		errors = [];
		icons = [];
		handOver({ workspace: { getConfiguration: () => ({}) } });
		mock.method(Logger, "error", (message: string) => errors.push(message));
		mock.method(console, "error", () => undefined);
		mock.method(gfxindex, "getGfxContainerFiles", async (names: (string | undefined)[]) => {
			icons.push(...names);
			return names.includes("GFX_inherited") ? ["interface/inherited.gfx"] : [];
		});
		// Only the editor's filesystem boundary is replaced. Actual files, dependency loading,
		// parsing, include resolution and reload decisions all run together.
		mock.method(fileloader, "listFilesFromModOrHOI4", async (dir: string) => fs.readdir(path.join(root, dir)));
		mock.method(fileloader, "readFileFromModOrHOI4", async (file: string) => [await fs.readFile(path.join(root, file)), file]);
		mock.method(fileloader, "hoiFileExpiryToken", async (file: string) => {
			try { return (await fs.readFile(path.join(root, file))).toString(); }
			catch { return "missing"; }
		});
		await write(`${folder}/00_generic_organization.txt`, "generic = { }");
	});

	afterEach(async () => {
		mock.restoreAll();
		await fs.rm(root, { recursive: true, force: true });
	});

	// The files parsed from now on, named the way the loader names them in a syntax error.
	function watchParses(): () => string[] {
		const parse = mock.method(hoiparser, "parseHoi4File");
		return () => parse.mock.calls.map(call => String(call.arguments[1]).replace(/^In file |:\n$/g, "")).sort();
	}

	const organizationDependencies = (dependencies: string[]) => dependencies.filter(d => d.startsWith(folder)).sort();

	it("parses and reports no other organization file when nothing uses include", async () => {
		await write(`${folder}/A.txt`, "a = { trait = { token = a_trait } }");
		await write(`${folder}/B.txt`, "b = { trait = { token = b_trait } }");
		const parsed = watchParses();
		const { result, dependencies } = await new MioLoader(`${folder}/A.txt`).load(new LoaderSession(false));
		assert.deepStrictEqual(result.mios.map(mio => mio.id), ["a"]);
		assert.deepStrictEqual(Object.keys(result.mios[0]!.traits), ["a_trait"]);
		assert.deepStrictEqual(parsed(), [`${folder}/A.txt`]);
		assert.deepStrictEqual(organizationDependencies(dependencies), [`${folder}/A.txt`]);
		assert.deepStrictEqual(errors, []);
	});

	it("parses only the files that name an include target", async () => {
		await write(`${folder}/A.txt`, "a = { include = b }");
		await write(`${folder}/B.txt`, "# b is defined further on\nother = { }");
		await write(`${folder}/C.txt`, "b = { trait = { token = found } }");
		await write(`${folder}/D.txt`, "unrelated = { }");
		await write(`${folder}/notes.md`, "b is not hoi4 syntax");
		const parsed = watchParses();
		const { result, dependencies } = await new MioLoader(`${folder}/A.txt`).load(new LoaderSession(false));
		assert.deepStrictEqual(Object.keys(result.mios[0]!.traits), ["found"]);
		assert.deepStrictEqual(parsed(), [`${folder}/A.txt`, `${folder}/B.txt`, `${folder}/C.txt`]);
		assert.deepStrictEqual(organizationDependencies(dependencies), [`${folder}/*`, `${folder}/A.txt`, `${folder}/B.txt`, `${folder}/C.txt`]);
		assert.deepStrictEqual(errors, []);
	});

	it("takes a duplicated id from the generic file, then the first other file, then its own", async () => {
		await write(`${folder}/A.txt`, "own = { trait = { token = from_a } } x = { include = own }");
		await write(`${folder}/B.txt`, "shared = { trait = { token = from_b } }");
		await write(`${folder}/C.txt`, "shared = { trait = { token = from_c } } own = { trait = { token = from_c } }");
		await write(`${folder}/D.txt`, "y = { include = shared } z = { include = generic_dup }");
		await write(`${folder}/E.txt`, "generic_dup = { trait = { token = from_e } }");
		await write(`${folder}/00_generic_organization.txt`, "generic_dup = { trait = { token = from_generic } }");
		const traitsOf = async (file: string, id: string) => {
			const { result } = await new MioLoader(`${folder}/${file}`).load(new LoaderSession(false));
			return Object.keys(result.mios.find(mio => mio.id === id)!.traits);
		};
		assert.deepStrictEqual(await traitsOf("A.txt", "x"), ["from_c"]);
		assert.deepStrictEqual(await traitsOf("D.txt", "y"), ["from_b"]);
		assert.deepStrictEqual(await traitsOf("D.txt", "z"), ["from_generic"]);
		assert.deepStrictEqual(errors, []);
	});

	it("picks up a missing include target once another file defines it", async () => {
		await write(`${folder}/A.txt`, "a = { include = b }");
		const loader = new MioLoader(`${folder}/A.txt`);
		const missing = await loader.load(new LoaderSession(false));
		assert.deepStrictEqual(Object.keys(missing.result.mios[0]!.traits), []);
		assert.ok(missing.dependencies.includes(`${folder}/*`));
		await write(`${folder}/B.txt`, "b = { trait = { token = added } }");
		const added = await loader.load(new LoaderSession(true));
		assert.deepStrictEqual(Object.keys(added.result.mios[0]!.traits), ["added"]);
		assert.deepStrictEqual(errors, []);
	});

	it("starts looking in other files when the open document gains an include", async () => {
		let text = "a = { }";
		const loader = new MioLoader(`${folder}/A.txt`, async () => text);
		await write(`${folder}/B.txt`, "b = { trait = { token = inherited } }");
		const before = await loader.load(new LoaderSession(false));
		assert.ok(!before.dependencies.includes(`${folder}/*`));
		text = "a = { include = b }";
		const after = await loader.load(new LoaderSession(false));
		assert.deepStrictEqual(Object.keys(after.result.mios[0]!.traits), ["inherited"]);
		assert.ok(after.dependencies.includes(`${folder}/*`));
		assert.deepStrictEqual(errors, []);
	});

	it("resolves cross-file chains and same-file forward includes with source navigation and GFX", async () => {
		await write(`${folder}/A.txt`, "a = { include = b add_trait = { token = a_trait } }");
		await write(`${folder}/B.txt`, "b = { include = forward } forward = { include = c }");
		await write(`${folder}/C.txt`, "c = { trait = { token = inherited icon = GFX_inherited } }");
		const { result, dependencies } = await new MioLoader(`${folder}/A.txt`).load(new LoaderSession(false));
		assert.deepStrictEqual(Object.keys(result.mios[0]!.traits), ["inherited", "a_trait"]);
		assert.strictEqual(result.mios[0]!.traits.inherited!.file, `${folder}/C.txt`);
		assert.strictEqual(result.mios[0]!.traits.inherited!.sourceMioId, "c");
		assert.ok(icons.includes("GFX_inherited"));
		for (const file of ["interface/inherited.gfx", "interface/ideas.gfx", "interface/nationalfocusview.gfx"]) {
			assert.ok(result.gfxFiles.includes(file), file);
			assert.ok(dependencies.includes(file), file);
		}
		assert.deepStrictEqual(errors, []);
	});

	it("allows reciprocal file references when their organization chains are acyclic", async () => {
		await write(`${folder}/A.txt`, "a = { include = b_base } a_base = { trait = { token = from_a } }");
		await write(`${folder}/B.txt`, "b = { include = a_base } b_base = { trait = { token = from_b } }");
		for (const [file, id, trait] of [["A.txt", "a", "from_b"], ["B.txt", "b", "from_a"]]) {
			const { result } = await new MioLoader(`${folder}/${file}`).load(new LoaderSession(false));
			const mio = result.mios.find(item => item.id === id)!;
			assert.ok(mio.traits[trait!]);
			assert.deepStrictEqual(mio.warnings, []);
		}
		assert.deepStrictEqual(errors, []);
	});

	describe("an include that names no organization", () => {
		const missingWarnings = (mio: { warnings: { text: string }[] }) => mio.warnings.filter(warning => warning.text.includes("which no organization file defines"));

		let game: { path: string } | undefined;
		let folders: string[];
		let unresolved: string[];

		beforeEach(() => {
			game = { path: "/game" };
			folders = ["/game", "/parent"];
			unresolved = [];
			mock.method(installpath, "getEffectiveInstallPathUri", () => game);
			mock.method(parentmods, "getParentModUris", () => [{ path: "/parent" }]);
			mock.method(parentmods, "getUnresolvedDependencies", () => unresolved);
			mock.method(vsccommon, "isDirectory", async (uri: { path: string }) => folders.includes(uri.path));
		});

		it("is reported once the base game and the parent mods are searched too", async () => {
			await write(`${folder}/A.txt`, "a = { include = typo_org } found = { include = b } loop = { include = loop }");
			await write(`${folder}/B.txt`, "b = { trait = { token = inherited } }");
			const { result } = await new MioLoader(`${folder}/A.txt`).load(new LoaderSession(false));
			const byId = (id: string) => result.mios.find(mio => mio.id === id)!;
			assert.deepStrictEqual(missingWarnings(byId("a")).map(warning => warning.text), [
				"Military industrial organization a includes typo_org, which no organization file defines.",
			]);
			assert.deepStrictEqual(missingWarnings(byId("found")), []);
			assert.deepStrictEqual(missingWarnings(byId("loop")), []);
			assert.deepStrictEqual(errors, []);
		});

		for (const [when, arrange] of [
			["no install path is set", () => { game = undefined; }],
			["the install path is not a folder", () => { folders = ["/parent"]; }],
			["a parent mod path is not a folder", () => { folders = ["/game"]; }],
			["a mod it depends on was not found", () => { unresolved = ["Millennium Dawn"]; }],
		] as const) {
			it(`is not claimed missing when ${when}`, async () => {
				arrange();
				await write(`${folder}/A.txt`, "a = { include = other_org }");
				const { result } = await new MioLoader(`${folder}/A.txt`).load(new LoaderSession(false));
				assert.deepStrictEqual(missingWarnings(result.mios[0]!), []);
			});
		}

		it("is reported without an install path when the mod replaces the folder", async () => {
			game = undefined;
			mock.method(modfile, "getSelectedModFileUri", async () => "/mod/my.mod");
			mock.method(vsccommon, "isFile", async () => true);
			mock.method(vsccommon, "getLastModifiedAsync", async () => 1);
			mock.method(vsccommon, "readFile", async () => Buffer.from(`replace_path = "${folder}"`));
			handOver({ Uri: { parse: (text: string) => text as never, joinPath: () => "/parent/descriptor.mod" as never }, workspace: { getConfiguration: () => ({}) } });
			await write(`${folder}/A.txt`, "a = { include = typo_org }");
			const { result } = await new MioLoader(`${folder}/A.txt`).load(new LoaderSession(false));
			assert.strictEqual(missingWarnings(result.mios[0]!).length, 1);
		});

		it("is looked for in parent mods that are still being found", async () => {
			let settle!: () => void;
			mock.method(moddependencies, "whenModDependenciesSettled", () => new Promise<void>(resolve => { settle = resolve; }));
			await write(`${folder}/A.txt`, "a = { include = parent_org }");
			const loading = new MioLoader(`${folder}/A.txt`).load(new LoaderSession(false));
			await waitFor(() => settle !== undefined);
			await write(`${folder}/parent.txt`, "parent_org = { trait = { token = inherited } }");
			settle();
			const { result } = await loading;
			assert.deepStrictEqual(Object.keys(result.mios[0]!.traits), ["inherited"]);
			assert.deepStrictEqual(missingWarnings(result.mios[0]!), []);
		});
	});

	it("reports real cross-file include cycles as organization warnings", async () => {
		await write(`${folder}/A.txt`, "a = { include = b }");
		await write(`${folder}/B.txt`, "b = { include = a }");
		const { result } = await new MioLoader(`${folder}/A.txt`).load(new LoaderSession(false));
		assert.ok(result.mios[0]!.warnings.some(warning => warning.text.includes("a -> b -> a")));
		assert.deepStrictEqual(errors, []);
	});

	it("follows explicit dependencies outside the folder transitively, even reciprocal file declarations", async () => {
		await write(`${folder}/A.txt`, "#!mio:extra/B.txt\na = { include = b }");
		await write("extra/B.txt", "#!mio:extra/C.txt\n#!gfx:interface/custom.gfx\nb = { include = c }");
		await write("extra/C.txt", `#!mio:${folder}/A.txt\nc = { trait = { token = extra } }`);
		const { result, dependencies } = await new MioLoader(`${folder}/A.txt`).load(new LoaderSession(false));
		assert.ok(result.mios[0]!.traits.extra);
		assert.ok(result.gfxFiles.includes("interface/custom.gfx"));
		for (const file of ["extra/B.txt", "extra/C.txt", "interface/custom.gfx"]) {
			assert.ok(dependencies.includes(file), file);
		}
		assert.deepStrictEqual(errors, []);
	});

	it("keeps a nested file's explicit dependency ahead of a competing generic definition", async () => {
		await write(`${folder}/A.txt`, "#!mio:extra/B.txt\na = { include = b }");
		await write(`${folder}/00_generic_organization.txt`, "base = { trait = { token = automatic } }");
		await write("extra/B.txt", "#!mio:extra/C.txt\nb = { include = base }");
		await write("extra/C.txt", "base = { trait = { token = explicit } }");
		const { result } = await new MioLoader(`${folder}/A.txt`).load(new LoaderSession(false));
		assert.deepStrictEqual(Object.keys(result.mios[0]!.traits), ["explicit"]);
		assert.strictEqual(result.mios[0]!.traits.explicit!.file, "extra/C.txt");
		assert.deepStrictEqual(errors, []);
	});

	it("refreshes unchanged editor content after a dependency edit and forced folder change", async () => {
		const loader = new MioLoader(`${folder}/A.txt`, async () => "a = { include = b }");
		await write(`${folder}/B.txt`, "b = { trait = { token = old } }");
		assert.ok((await loader.load(new LoaderSession(false))).result.mios[0]!.traits.old);
		await write(`${folder}/B.txt`, "b = { trait = { token = edited } }");
		assert.ok((await loader.load(new LoaderSession(false))).result.mios[0]!.traits.edited);
		await fs.rm(path.join(root, folder, "B.txt"));
		await write(`${folder}/C.txt`, "b = { trait = { token = moved } }");
		const changed = await loader.load(new LoaderSession(true));
		assert.ok(changed.result.mios[0]!.traits.moved);
		assert.ok(changed.dependencies.includes(`${folder}/C.txt`));
		assert.ok(!changed.dependencies.includes(`${folder}/B.txt`));
		assert.deepStrictEqual(errors, []);
	});
});
