import type * as vscode from "vscode";
import { CancelledError, FileStamp } from "./common";
import {
	getFilePathFromModOrHOI4,
	listFileEntriesFromModOrHOI4,
	ListFileEntriesOptions,
	ModOrHoi4FileEntry,
} from "./fileloader";
import { getFileStamps } from "./indexCache";
import { Logger } from "./logger";

/*
 * What the four index builds ask the filesystem for, in one place.
 *
 * Each of them used to do this in two passes: list the names under a folder, then walk that list
 * resolving every name back to a path and stat'ing it. The second pass was the expensive one -- for
 * the vanilla half it stat'd the install path and every DLC folder, per file, through a filesystem
 * provider that answers by calling vscode.workspace.fs again -- and it was asking for something the
 * listing had already been holding. Now the listing hands back names, URIs and stamps together, and
 * the second pass only runs for files a listing could not date: the web build, a remote install path,
 * or a file deleted between the walk and its stat.
 */

export interface IndexListingSpec {
	/** The folders to list, in the order their files should appear. */
	roots: string[];
	/** Applied to the name relative to its root, before the `${root}/` prefix goes on. */
	filter?: (relativePath: string) => boolean;
	/** Which sources to look in. Passed through as-is; a missing key is not the same as `false`. */
	options: ListFileEntriesOptions;
	/** Treat a root that cannot be listed as an empty one, rather than failing the whole build. */
	tolerateRootErrors?: boolean;
}

export interface IndexListing {
	/** `${root}/${name}` for every file that passed the filter, roots in the order given. */
	filePaths: string[];
	/** Where each of those files is, for the parse phase to read without resolving it again. */
	uris: Map<string, vscode.Uri>;
	/**
	 * Each file's mtime and size. A file whose stamp could not be determined is absent rather than
	 * zero, which is what the stat fallback has always done and what computeStaleFiles reads as "gone".
	 */
	stamps: Map<string, FileStamp>;
}

/** A file the parse phase is about to read, with the URI its listing resolved, where there was one. */
export interface IndexFile {
	path: string;
	uri?: vscode.Uri;
	/** Set by the read when it took unsaved editor text, which the cache must not keep. */
	unsaved?: boolean;
}

export function toIndexFiles(
	paths: string[],
	uris: Map<string, vscode.Uri>,
): IndexFile[] {
	return paths.map((path) => ({ path, uri: uris.get(path) }));
}

export async function listIndexFiles(
	spec: IndexListingSpec,
): Promise<IndexListing> {
	const { roots, filter, options } = spec;
	const tolerateRootErrors = spec.tolerateRootErrors === true;

	const perRoot = await Promise.all(
		roots.map((root) => listRoot(root, options, tolerateRootErrors)),
	);

	const filePaths: string[] = [];
	const uris = new Map<string, vscode.Uri>();
	const stamps = new Map<string, FileStamp>();
	const undated: string[] = [];

	for (let i = 0; i < roots.length; i++) {
		const root = roots[i]!;
		for (const entry of perRoot[i]!) {
			if (filter && !filter(entry.relativePath)) {
				continue;
			}

			const filePath = `${root}/${entry.relativePath}`;
			filePaths.push(filePath);
			uris.set(filePath, entry.uri);
			if (entry.stamp === undefined) {
				undated.push(filePath);
			} else {
				stamps.set(filePath, entry.stamp);
			}
		}
	}

	if (undated.length > 0) {
		// The slow path, and on a desktop install it does not run at all: stat each of these where the
		// listing found it, and resolve only an entry that came back without a URI. The stat is still
		// needed -- a failed one leaves the file absent rather than zero -- and the fallback keeps all
		// four source switches, so a parent-only listing never dates the workspace's copy.
		const resolveOptions = {
			mod: options.mod,
			hoi4: options.hoi4,
			workspace: options.workspace,
			parent: options.parent,
			parentModUris: options.parentModUris,
		};
		const resolved = await getFileStamps(
			undated,
			async (filePath) =>
				uris.get(filePath) ??
				await getFilePathFromModOrHOI4(filePath, resolveOptions),
		);
		for (const [filePath, stamp] of resolved) {
			stamps.set(filePath, stamp);
		}
	}

	return { filePaths, uris, stamps };
}

async function listRoot(
	root: string,
	options: ListFileEntriesOptions,
	tolerateErrors: boolean,
): Promise<ModOrHoi4FileEntry[]> {
	if (!tolerateErrors) {
		return await listFileEntriesFromModOrHOI4(root, options);
	}

	try {
		return await listFileEntriesFromModOrHOI4(root, options);
	} catch (cause) {
		// A root a mod simply does not have is ordinary. A cancellation is not: swallowing it would
		// leave the build to finish against an empty listing and write that emptiness to the cache.
		if (cause instanceof CancelledError) {
			throw cause;
		}
		Logger.warn(`Index listing: skipping ${root}: ${cause}`);
		return [];
	}
}
