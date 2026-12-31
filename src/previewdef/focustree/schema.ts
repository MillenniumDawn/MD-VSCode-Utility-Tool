import { Node, Token } from "../../hoiformat/hoiparser";
import {
	HOIPartial,
	SchemaDef,
	Position,
	convertNodeToJson,
	positionSchema,
	Raw,
	isSymbolNode,
} from "../../hoiformat/schema";
import { normalizeNumberLike } from "../../util/hoi4gui/common";
import flatten from "lodash/flatten";
import groupBy from "lodash/groupBy";
import uniq from "lodash/uniq";
import {
	ConditionItem,
	ConditionComplexExpr,
	extractConditionValues,
	extractConditionValue,
	extractConditionalExprs,
	applyCondition,
} from "../../hoiformat/condition";
import { countryScope } from "../../hoiformat/scope";
import { getFlags } from "../../util/featureflags";
import { randomString, Warning } from "../../util/common";
import { localize } from "../../util/i18n";
import * as path from "path";
import { parseInlayWindowRef } from "./inlay";
import { ContainerWindowType } from "../../hoiformat/gui";

export interface FocusTree {
	id: string;
	focuses: Record<string, Focus>;
	inlayWindowRefs: FocusTreeInlayRef[];
	inlayWindows: FocusTreeInlay[];
	inlayConditionExprs: ConditionItem[];
	allowBranchOptions: string[];
	conditionExprs: ConditionItem[];
	isSharedFocues: boolean;
	// The other pseudo-tree's focuses when a file defines both shared and joint focuses. The game
	// treats both kinds as one pool, so a shared focus may sit relative_position_id to a joint one;
	// these resolve such anchors and are never drawn or checked as part of this tree.
	anchorFocuses?: Record<string, Focus>;
	continuousFocusPositionX?: number;
	continuousFocusPositionY?: number;
	// The file and offset of the tree's `focus_tree` key, so the preview can write a dragged
	// continuous focus position back. Only real focus_tree entries have one.
	continuousFocusSource?: { file: string; start: number };
	// Where the game opens the tree: a focus, or a grid position when no focus is named.
	initialShowPosition?: { focus?: string; x: number; y: number };
	// The tree's shortcut blocks, in file order. Pseudo-trees have none.
	shortcuts?: FocusTreeShortcut[];
	warnings: FocusWarning[];
}

export interface FocusTreeShortcut {
	name: string;
	target: string;
}

interface FocusIconWithCondition {
	icon: string | undefined;
	condition: ConditionComplexExpr;
}

export interface Focus {
	x: number;
	y: number;
	id: string;
	icon: FocusIconWithCondition[];
	textIcon?: string;
	overlay?: string;
	prerequisite: string[][];
	exclusive: string[];
	hasAllowBranch: boolean;
	inAllowBranch: string[];
	allowBranch: ConditionComplexExpr | undefined;
	relativePositionId: string | undefined;
	offset: Offset[];
	token: Token | undefined;
	file: string;
	text?: string;
}

export interface FocusWarning extends Warning<string> {
	navigations?: { file: string; start: number; end: number }[];
	// Other focuses involved in this warning (e.g. the other focus of a pair), so the webview
	// can highlight every offender instead of only the warning's source.
	relatedSources?: string[];
	// Set on the layout validators' output. Such a warning describes one tree's own grid, so
	// addSharedFocus does not replay it into a tree that merges the focus in: that tree lays the
	// focus out on a different grid, and usually only part of the offending group comes across.
	layout?: boolean;
}

export interface FocusTreeInlayRef {
	id: string;
	position: { x: number; y: number };
	file: string;
	token: Token | undefined;
}

export interface FocusTreeInlay {
	id: string;
	file: string;
	token: Token | undefined;
	windowName?: string;
	guiFile?: string;
	guiWindow?: HOIPartial<ContainerWindowType>;
	internal: boolean;
	visible: ConditionComplexExpr;
	position: { x: number; y: number };
	scriptedImages: FocusInlayImageSlot[];
	scriptedButtons: FocusTreeInlayButtonMeta[];
	conditionExprs: ConditionItem[];
}

export interface FocusInlayImageSlot {
	id: string;
	file: string;
	token: Token | undefined;
	gfxOptions: FocusInlayGfxOption[];
}

export interface FocusInlayGfxOption {
	gfxName: string;
	condition: ConditionComplexExpr;
	file: string;
	token: Token | undefined;
	gfxFile?: string;
}

export interface FocusTreeInlayButtonMeta {
	id: string;
	file: string;
	token: Token | undefined;
	available?: ConditionComplexExpr;
}

interface Offset {
	x: number;
	y: number;
	trigger: ConditionComplexExpr | undefined;
}

interface FocusTreeDef {
	id: string;
	shared_focus: Raw[];
	focus: FocusDef[];
	continuous_focus_position: Position;
	initial_show_position: InitialShowPositionDef;
	inlay_window: Raw[];
	shortcut: ShortcutDef[];
	_token: Token;
}

interface ShortcutDef {
	name: string;
	target: string;
}

interface InitialShowPositionDef extends Position {
	focus: string;
}

interface FocusDef {
	id: string;
	icon: Raw[];
	text_icon: string;
	overlay: string;
	x: number;
	y: number;
	prerequisite: FocusOrORList[];
	mutually_exclusive: FocusOrORList[];
	relative_position_id: string;
	allow_branch: Raw[] /* FIXME not symbol node */;
	offset: OffsetDef[];
	// Nested focus = { ... } children of a top-level shared_focus/joint_focus block.
	focus: FocusDef[];
	_token: Token;
	text?: string;
}

interface FocusIconDef {
	trigger: Raw;
	value: string;
}

interface OffsetDef {
	x: number;
	y: number;
	trigger: Raw[];
}

interface FocusOrORList {
	focus: string[];
	// Raw node list: an OR block's contents cannot be expressed with the plain string schema
	// (a block converts via convertString to undefined), so extractOrListIds walks them.
	or: Raw[];
}

interface FocusFile {
	focus_tree: FocusTreeDef[];
	shared_focus: FocusDef[];
	joint_focus: FocusDef[];
}

const focusOrORListSchema: SchemaDef<FocusOrORList> = {
	focus: {
		_innerType: "string",
		_type: "array",
	},
	// Schema keys are matched against lowercased file keys, so this must be lowercase.
	or: {
		_innerType: "raw",
		_type: "array",
	},
};

const focusSchema: SchemaDef<FocusDef> = {
	id: "string",
	icon: {
		_innerType: "raw",
		_type: "array",
	},
	text_icon: "string",
	overlay: "string",
	x: "number",
	y: "number",
	prerequisite: {
		_innerType: focusOrORListSchema,
		_type: "array",
	},
	mutually_exclusive: {
		_innerType: focusOrORListSchema,
		_type: "array",
	},
	relative_position_id: "string",
	allow_branch: {
		_innerType: "raw",
		_type: "array",
	},
	offset: {
		_innerType: {
			x: "number",
			y: "number",
			trigger: {
				_innerType: "raw",
				_type: "array",
			},
		},
		_type: "array",
	},
	focus: {
		// SAFETY: The assignment below closes the recursive schema before any conversion can read it.
		_innerType: undefined as unknown as SchemaDef<FocusDef>,
		_type: "array",
	},
	text: "string",
};

focusSchema.focus._innerType = focusSchema;

const focusTreeSchema: SchemaDef<FocusTreeDef> = {
	id: "string",
	// A block-form shared_focus = { SH_a SH_b } converts via convertString to undefined per
	// occurrence, so this is kept raw and walked with extractOrListIds like an OR block.
	shared_focus: {
		_innerType: "raw",
		_type: "array",
	},
	focus: {
		_innerType: focusSchema,
		_type: "array",
	},
	continuous_focus_position: positionSchema,
	initial_show_position: {
		...positionSchema,
		focus: "string",
	},
	inlay_window: {
		_innerType: "raw",
		_type: "array",
	},
	shortcut: {
		_innerType: {
			name: "string",
			target: "string",
		},
		_type: "array",
	},
};

const focusFileSchema: SchemaDef<FocusFile> = {
	focus_tree: {
		_innerType: focusTreeSchema,
		_type: "array",
	},
	shared_focus: {
		_innerType: focusSchema,
		_type: "array",
	},
	joint_focus: {
		_innerType: focusSchema,
		_type: "array",
	},
};

const focusIconSchema: SchemaDef<FocusIconDef> = {
	trigger: "raw",
	value: "string",
};

export function convertFocusFileNodeToJson(
	node: Node,
	constants: {},
): HOIPartial<FocusFile> {
	return convertNodeToJson<FocusFile>(node, focusFileSchema, constants);
}

/**
 * The parser's `allowExtraClose` for focus files, because the base game's
 * common/national_focus/TSR_lingguang_incident_joint_branch.txt ends with a closing brace too many.
 * A shared or joint focus that closes too early spills to the top level, where this sees it. One in a
 * focus_tree or a group would be drawn wrong without a word, so those files keep the error.
 */
export function holdsOnlySharedFocuses(root: Node[]): boolean {
	return root.every(({ name, value }) =>
		/^(shared|joint)_focus$/i.test(name ?? "") &&
		Array.isArray(value) &&
		!value.some((child) => child.name?.toLowerCase() === "focus"),
	);
}

export function getFocusTreeWithFocusFile(
	file: HOIPartial<FocusFile>,
	sharedFocusTrees: FocusTree[],
	filePath: string,
	constants: {},
	useConditionInFocus = getFlags().useConditionInFocus,
	undefinedFocuses: ReadonlySet<string> = new Set(),
): FocusTree[] {
	const focusTrees: FocusTree[] = [];
	const sharedConditionExprs: ConditionItem[] = [];
	const sharedWarnings: FocusWarning[] = [];
	const sharedFocuses = getFocuses(
		flattenFocusGroups(file.shared_focus),
		sharedConditionExprs,
		filePath,
		sharedWarnings,
		constants,
		undefinedFocuses,
	);
	const jointConditionExprs: ConditionItem[] = [];
	const jointWarnings: FocusWarning[] = [];
	const jointFocuses = getFocuses(
		flattenFocusGroups(file.joint_focus),
		jointConditionExprs,
		filePath,
		jointWarnings,
		constants,
		undefinedFocuses,
	);
	const hasSharedFocuses = file.shared_focus.length > 0;
	const hasJointFocuses = file.joint_focus.length > 0;
	const ownPseudoTrees: FocusTree[] = [];
	// Without useConditionInFocus no tree merges shared focuses, so the pseudo-trees are the only
	// place their overlaps are checked, and every pair stays in.
	const importRoots =
		(hasSharedFocuses || hasJointFocuses) && useConditionInFocus
			? computeImportRoots({ ...jointFocuses, ...sharedFocuses })
			: undefined;

	if (hasSharedFocuses) {
		const anchorFocuses = hasJointFocuses ? jointFocuses : undefined;
		runLayoutValidation(sharedFocuses, sharedWarnings, false, {
			anchorFocuses,
			importRoots,
		});

		const sharedFocusTree: FocusTree = {
			id: localize("focustree.sharedfocuses", "<Shared focuses>"),
			focuses: sharedFocuses,
			inlayWindowRefs: [],
			inlayWindows: [],
			inlayConditionExprs: [],
			allowBranchOptions: getAllowBranchOptions(sharedFocuses),
			conditionExprs: sharedConditionExprs,
			isSharedFocues: true,
			...(anchorFocuses ? { anchorFocuses } : {}),
			warnings: sharedWarnings,
		};
		focusTrees.push(sharedFocusTree);
		ownPseudoTrees.push(sharedFocusTree);
	}

	if (hasJointFocuses) {
		const anchorFocuses = hasSharedFocuses ? sharedFocuses : undefined;
		runLayoutValidation(jointFocuses, jointWarnings, false, {
			anchorFocuses,
			importRoots,
		});

		const jointFocusTree: FocusTree = {
			id: getJointFocusTreeId(filePath),
			focuses: jointFocuses,
			inlayWindowRefs: [],
			inlayWindows: [],
			inlayConditionExprs: [],
			allowBranchOptions: getAllowBranchOptions(jointFocuses),
			conditionExprs: jointConditionExprs,
			// isSharedFocues also gates loader.ts's cross-file synthetic-tree inclusion and the
			// webview's always-allow-branch handling for pseudo-trees, both of which apply here too.
			isSharedFocues: true,
			...(anchorFocuses ? { anchorFocuses } : {}),
			warnings: jointWarnings,
		};
		focusTrees.push(jointFocusTree);
		ownPseudoTrees.push(jointFocusTree);
	}
	const poolFor = sharedFocusPools([...ownPseudoTrees, ...sharedFocusTrees]);

	for (const focusTree of file.focus_tree) {
		const conditionExprs: ConditionItem[] = [];
		const warnings: FocusWarning[] = [];
		const focuses = getFocuses(
			focusTree.focus,
			conditionExprs,
			filePath,
			warnings,
			constants,
			undefinedFocuses,
		);

		if (useConditionInFocus) {
			for (const sharedFocus of extractOrListIds(focusTree.shared_focus)) {
				addSharedFocus(focuses, poolFor(sharedFocus), sharedFocus, conditionExprs, warnings);
			}
		}

		runLayoutValidation(focuses, warnings, true, { treeId: focusTree.id });

		focusTrees.push({
			id:
				focusTree.id ??
				localize("focustree.ananymous", "<Anonymous focus tree>"),
			focuses,
			inlayWindowRefs: focusTree.inlay_window
				.map((v) => v?._raw)
				.filter((v): v is Node => v !== undefined)
				.map((v) => parseInlayWindowRef(v, filePath))
				.filter((v): v is FocusTreeInlayRef => v !== undefined),
			inlayWindows: [],
			inlayConditionExprs: [],
			allowBranchOptions: getAllowBranchOptions(focuses),
			continuousFocusPositionX:
				normalizeNumberLike(focusTree.continuous_focus_position?.x, 0) ?? 50,
			continuousFocusPositionY:
				normalizeNumberLike(focusTree.continuous_focus_position?.y, 0) ?? 1000,
			...(focusTree._token
				? {
						continuousFocusSource: {
							file: filePath,
							start: focusTree._token.start,
						},
					}
				: {}),
			...(focusTree.initial_show_position
				? {
						initialShowPosition: {
							...(focusTree.initial_show_position.focus
								? { focus: focusTree.initial_show_position.focus }
								: {}),
							x: normalizeNumberLike(focusTree.initial_show_position.x, 0) ?? 0,
							y: normalizeNumberLike(focusTree.initial_show_position.y, 0) ?? 0,
						},
					}
				: {}),
			shortcuts: focusTree.shortcut
				.filter((v): v is ShortcutDef => !!v?.name && !!v.target)
				.map((v) => ({ name: v.name, target: v.target })),
			conditionExprs,
			isSharedFocues: false,
			warnings,
		});
	}

	return focusTrees;
}

/**
 * The shared/joint pseudo-trees of dependency files that get their own entry next to this file's
 * trees. One whose focuses were already merged into a tree of this file (a `shared_focus`
 * reference with useConditionInFocus on) is left out: it would only repeat those focuses, and as a
 * second entry it made the tree picker appear for a file with a single focus tree.
 */
export function importedPseudoTreesToShow(ownTrees: FocusTree[], imported: FocusTree[]): FocusTree[] {
	const merged = new Set<string>();
	for (const tree of ownTrees) {
		if (!tree.isSharedFocues) {
			Object.keys(tree.focuses).forEach((id) => merged.add(id));
		}
	}
	return imported.filter(
		(tree) => tree.isSharedFocues && !Object.keys(tree.focuses).some((id) => merged.has(id)),
	);
}

/**
 * The trees the preview offers in its tree picker. A file with at least one real `focus_tree` lists
 * only those: its shared focuses are seen where a tree merges them, not as a `<Shared focuses>` entry
 * of their own. A file of only shared or joint focuses keeps its pseudo-trees, or it would show
 * nothing. The loader result keeps every tree, because other files merge from its pseudo-trees.
 */
export function focusTreesToDisplay(trees: FocusTree[]): FocusTree[] {
	const ownTrees = trees.filter((tree) => !tree.isSharedFocues);
	return ownTrees.length > 0 ? ownTrees : trees;
}

function getJointFocusTreeId(filePath: string): string {
	const fileName = path.basename(filePath, path.extname(filePath));
	const label = localize("focustree.jointfocustree", "<Joint focus tree>");
	return fileName ? `${label} (${fileName})` : label;
}

/**
 * Lightweight ID-only extraction for the shared focus index.
 * Skips expensive per-focus parsing (icons, conditions, prerequisites)
 * that getFocusTree/getFocuses/getFocus would do.
 */
export function extractFocusIds(node: Node): string[] {
	const constants = {};
	const file = convertFocusFileNodeToJson(node, constants);
	const ids: string[] = [];

	for (const tree of file.focus_tree) {
		for (const focus of tree.focus) {
			if (focus.id) {
				ids.push(focus.id);
			}
		}
	}
	for (const focus of file.shared_focus) {
		collectFocusIds(focus, ids);
	}
	for (const focus of file.joint_focus) {
		collectFocusIds(focus, ids);
	}

	return ids;
}

// Mirrors flattenFocusGroups: a container block itself isn't a focus, so only its (recursive)
// focus children contribute ids.
function collectFocusIds(focus: HOIPartial<FocusDef>, ids: string[]): void {
	if (focus.focus.length > 0) {
		for (const child of focus.focus) {
			collectFocusIds(child, ids);
		}
		return;
	}
	if (focus.id) {
		ids.push(focus.id);
	}
}

/**
 * A top-level shared_focus/joint_focus block can be a group container (`id = SH_group  focus =
 * { ... }  focus = { ... }`) instead of a single focus. A container has no real position of its
 * own, so it is unwrapped recursively into its `focus` children instead of becoming a pseudo
 * focus. A block with no nested focus is a single focus.
 */
function flattenFocusGroups(
	hoiFocuses: HOIPartial<FocusDef>[],
): HOIPartial<FocusDef>[] {
	const result: HOIPartial<FocusDef>[] = [];
	for (const hoiFocus of hoiFocuses) {
		if (hoiFocus.focus.length > 0) {
			result.push(...flattenFocusGroups(hoiFocus.focus));
		} else {
			result.push(hoiFocus);
		}
	}
	return result;
}

/** The focuses `files` name in a `prerequisite` or a `mutually_exclusive`, but do not define. */
export function findForeignFocuses(files: HOIPartial<FocusFile>[]): Set<string> {
	const focuses = files.flatMap((file) => [
		...file.focus_tree.flatMap((tree) => tree.focus),
		...flattenFocusGroups(file.shared_focus),
		...flattenFocusGroups(file.joint_focus),
	]);
	const defined = new Set(focuses.map((focus) => focus.id));
	return new Set(
		focuses
			.flatMap((focus) => [...flatten(prerequisiteIds(focus)), ...exclusiveIds(focus)])
			.filter((id) => id !== "" && !defined.has(id)),
	);
}

function getFocuses(
	hoiFocuses: HOIPartial<FocusDef>[],
	conditionExprs: ConditionItem[],
	filePath: string,
	warnings: FocusWarning[],
	constants: {},
	undefinedFocuses: ReadonlySet<string>,
): Record<string, Focus> {
	const focuses: Record<string, Focus> = {};

	for (const hoiFocus of hoiFocuses) {
		const focus = getFocus(
			hoiFocus,
			conditionExprs,
			filePath,
			warnings,
			constants,
			undefinedFocuses,
		);
		if (focus !== null) {
			if (focus.id in focuses) {
				const otherFocus = focuses[focus.id];
				if (!otherFocus) {
					continue;
				}
				warnings.push({
					text: localize(
						"focustree.warnings.focusidconflict",
						"There're more than one focuses with ID {0} in file: {1}.",
						focus.id,
						filePath,
					),
					source: focus.id,
					navigations: [
						{
							file: filePath,
							start: focus.token?.start ?? 0,
							end: focus.token?.end ?? 0,
						},
						{
							file: filePath,
							start: otherFocus.token?.start ?? 0,
							end: otherFocus.token?.end ?? 0,
						},
					],
				});
			}
			focuses[focus.id] = focus;
		}
	}

	// Propagate inAllowBranch from prerequisites to dependents via BFS
	const abQueue = Object.values(focuses).filter(focus => focus.hasAllowBranch);
	if (abQueue.length === 0) {
		return focuses;
	}
	const dependents = focusDependents(focuses);
	for (const source of abQueue) {
		for (const dep of dependents.get(source.id) ?? []) {
			let changed = false;
			for (const ab of source.inAllowBranch) {
				if (!dep.inAllowBranch.includes(ab)) {
					dep.inAllowBranch.push(ab);
					changed = true;
				}
			}
			if (changed) {
				abQueue.push(dep);
			}
		}
	}

	return focuses;
}

function getFocus(
	hoiFocus: HOIPartial<FocusDef>,
	conditionExprs: ConditionItem[],
	filePath: string,
	warnings: FocusWarning[],
	constants: {},
	undefinedFocuses: ReadonlySet<string>,
): Focus | null {
	const id = hoiFocus.id ?? `[missing_id_${randomString(8)}]`;

	if (!hoiFocus.id) {
		warnings.push({
			text: localize(
				"focustree.warnings.focusnoid",
				"A focus defined in this file don't have ID: {0}.",
				filePath,
			),
			source: id,
		});
	}

	const x = hoiFocus.x ?? 0;
	const y = hoiFocus.y ?? 0;
	const relativePositionId = hoiFocus.relative_position_id;

	const exclusive = exclusiveIds(hoiFocus);
	const prerequisite = prerequisiteIds(hoiFocus);
	for (const missing of uniq(flatten(prerequisite)).filter((p) => undefinedFocuses.has(p))) {
		warnings.push({
			text: localize(
				"focustree.warnings.prerequisitemissing",
				"Prerequisite {0} of focus {1} does not exist.",
				missing,
				id,
			),
			source: id,
		});
	}
	for (const missing of uniq(exclusive).filter((e) => undefinedFocuses.has(e))) {
		warnings.push({
			text: localize(
				"focustree.warnings.exclusivemissing",
				"Mutually exclusive focus {0} of focus {1} does not exist.",
				missing,
				id,
			),
			source: id,
		});
	}
	const icon = parseFocusIcon(
		hoiFocus.icon.filter((v): v is Raw => v !== undefined).map((v) => v._raw),
		constants,
		conditionExprs,
	);
	const textIcon = hoiFocus.text_icon;
	const overlay = hoiFocus.overlay;
	const hasAllowBranch = hoiFocus.allow_branch.length > 0;
	const allowBranchCondition = extractConditionValues(
		hoiFocus.allow_branch
			.filter((v): v is Raw => v !== undefined)
			.map((v) => v._raw.value),
		countryScope,
		conditionExprs,
	).condition;
	const offset: Offset[] = hoiFocus.offset.map((o) => ({
		x: o.x ?? 0,
		y: o.y ?? 0,
		trigger: o.trigger
			? extractConditionValues(
					o.trigger
						.filter((v): v is Raw => v !== undefined)
						.map((v) => v._raw.value),
					countryScope,
					conditionExprs,
				).condition
			: false,
	}));

	const text = hoiFocus.text;

	return {
		id,
		icon,
		textIcon,
		overlay,
		x,
		y,
		relativePositionId,
		prerequisite,
		exclusive,
		hasAllowBranch,
		inAllowBranch: hasAllowBranch ? [id] : [],
		allowBranch: allowBranchCondition,
		offset,
		token: hoiFocus._token,
		file: filePath,
		text,
	};
}

function exclusiveIds(focus: HOIPartial<FocusDef>): string[] {
	return focus.mutually_exclusive
		.flatMap((f) => f.focus.concat(extractOrListIds(f.or)))
		.filter((s): s is string => s !== undefined);
}

function prerequisiteIds(focus: HOIPartial<FocusDef>): string[][] {
	return focus.prerequisite.map((p) =>
		p.focus
			.concat(extractOrListIds(p.or))
			.filter((s): s is string => s !== undefined),
	);
}

function focusDependents(focuses: Record<string, Focus>): Map<string, Focus[]> {
	const dependents = new Map<string, Focus[]>();
	for (const focus of Object.values(focuses)) {
		for (const group of focus.prerequisite) {
			for (const id of group) {
				const list = dependents.get(id);
				if (list) {
					list.push(focus);
				} else {
					dependents.set(id, [focus]);
				}
			}
		}
	}
	return dependents;
}

interface SharedFocusPool {
	file: string;
	focuses: Record<string, Focus>;
	dependents: Map<string, Focus[]>;
	warnings: FocusWarning[];
}

function sharedFocusPools(trees: FocusTree[]) {
	const pools = new Map<FocusTree, SharedFocusPool>();
	return (id: string): SharedFocusPool | undefined => {
		const tree = trees.find(t => id in t.focuses);
		const requested = tree?.focuses[id];
		if (!tree || !requested) {
			return undefined;
		}
		const cached = pools.get(tree);
		if (cached && cached.file === requested.file) {
			return cached;
		}

		// Shared and joint focuses from one file travel together. The requested tree wins duplicate ids.
		const donors = uniq(trees.filter(t =>
			t === tree || (t.isSharedFocues && Object.values(t.focuses).some(f => f.file === requested.file)),
		));
		const focuses: Record<string, Focus> = donors.length === 1
			? tree.focuses
			: Object.assign({}, ...donors.map(t => t.focuses), tree.focuses);
		const pool = {
			file: requested.file,
			focuses,
			dependents: focusDependents(focuses),
			warnings: donors.flatMap(t => t.warnings).filter(w => !w.layout),
		};
		pools.set(tree, pool);
		return pool;
	};
}

function addSharedFocus(
	focuses: Record<string, Focus>,
	pool: SharedFocusPool | undefined,
	sharedFocusId: string,
	conditionExprs: ConditionItem[],
	warnings: FocusWarning[],
) {
	const root = pool?.focuses[sharedFocusId];
	if (!pool || !root) {
		return;
	}
	if (sharedFocusId in focuses) {
		// Replacing an existing root satisfies no new prerequisites.
		focuses[sharedFocusId] = root;
		updateConditionExprsByFocus(root, conditionExprs);
		return;
	}

	const merged = sharedBranch(root, pool, focuses);
	for (const [id, focus] of merged) {
		focuses[id] = focus;
		updateConditionExprsByFocus(focus, conditionExprs);
	}

	// Only replay warnings about the newly imported focuses. Layout is checked on the host grid.
	for (const warning of pool.warnings) {
		if (merged.has(warning.source)) {
			warnings.push(warning);
		}
	}
}

function sharedBranch(root: Focus, pool: SharedFocusPool, host: Record<string, Focus>) {
	// Keep the host unchanged during the breadth-first walk so each count starts from the same set.
	const merged = new Map([[root.id, root]]);
	const remaining = new Map<Focus, number>();
	for (const id of merged.keys()) {
		for (const dep of pool.dependents.get(id) ?? []) {
			if (dep.id in host || merged.has(dep.id)) {
				continue;
			}
			const needed = remaining.get(dep) ?? flatten(dep.prerequisite).filter(
				p => p in pool.focuses && !(p in host),
			).length;
			if (needed === 1) {
				merged.set(dep.id, dep);
			} else {
				remaining.set(dep, needed - 1);
			}
		}
	}
	return merged;
}

function updateConditionExprsByFocus(
	focus: Focus,
	conditionExprs: ConditionItem[],
) {
	if (focus.allowBranch) {
		extractConditionalExprs(focus.allowBranch, conditionExprs);
	}

	for (const offset of focus.offset) {
		if (offset.trigger) {
			extractConditionalExprs(offset.trigger, conditionExprs);
		}
	}

	for (const icon of focus.icon) {
		extractConditionalExprs(icon.condition, conditionExprs);
	}
}

function getAllowBranchOptions(focuses: Record<string, Focus>): string[] {
	return uniq(
		Object.values(focuses)
			.filter((f) => f.hasAllowBranch && f.allowBranch !== true)
			.map((f) => f.id),
	);
}

interface FocusPosition {
	x: number;
	y: number;
	// The absolute sum bounds every intermediate sum, even when deltas cancel.
	distance: number;
}

function addFocusPosition(sum: FocusPosition, focus: Focus, treeId: string | undefined) {
	const add = ({ x, y }: { x: number; y: number }) => {
		sum.x += x;
		sum.y += y;
		sum.distance += Number.isInteger(x) && Number.isInteger(y) ? Math.abs(x) + Math.abs(y) : Infinity;
	};
	add(focus);
	for (const offset of focus.offset) {
		if (isFocusTreeOffsetApplied(offset, treeId)) {
			add(offset);
		}
	}
}

function resolveFocusPositions(focuses: Record<string, Focus>, context: LayoutContext) {
	const positions = new Map<string, FocusPosition>();
	const path = new Map<string, FocusPosition>();
	for (const focus of Object.values(focuses)) {
		if (positions.has(focus.id)) {
			continue;
		}
		path.clear();
		const sum = { x: 0, y: 0, distance: 0 };
		let current: Focus | undefined = focus;
		while (current && !path.has(current.id)) {
			const anchor = positions.get(current.id);
			if (anchor && Number.isSafeInteger(sum.distance + anchor.distance)) {
				sum.x += anchor.x;
				sum.y += anchor.y;
				sum.distance += anchor.distance;
				break;
			}
			path.set(current.id, { ...sum });
			addFocusPosition(sum, current, context.treeId);
			const id: string | undefined = current.relativePositionId;
			current = id === undefined ? undefined : focuses[id] ?? context.anchorFocuses?.[id];
		}
		// Regrouping fractional or overflowing sums can move a focus off an exact row match.
		if (!Number.isSafeInteger(sum.distance)) {
			positions.set(focus.id, sum);
			continue;
		}
		// Subtract the path before each focus. Every member of a cycle takes one full lap.
		let cycle: FocusPosition | undefined;
		for (const [id, prefix] of path) {
			const position = cycle ?? {
				x: sum.x - prefix.x,
				y: sum.y - prefix.y,
				distance: sum.distance - prefix.distance,
			};
			if (id === current?.id) {
				cycle = position;
			}
			positions.set(id, position);
		}
	}
	return positions;
}

/**
 * Whether an offset whose trigger tests nothing but has_focus_tree applies in the tree being
 * checked. Millennium Dawn moves a shared focus per importing tree this way, and the webview
 * already applies it, because it treats `has_focus_tree = <selected tree>` as true. Under a
 * country scope, like `GER = { has_focus_tree = X }`, it tests a tree this check does not know,
 * so such an offset is condition-dependent and ignored.
 */
function isFocusTreeOffsetApplied(
	offset: Offset,
	treeId: string | undefined,
): boolean {
	if (treeId === undefined || offset.trigger === undefined) {
		return false;
	}
	const leaves = extractConditionalExprs(offset.trigger);
	return (
		leaves.length > 0 &&
		leaves.every(
			(leaf) =>
				leaf.scopeName === "" && /^has_focus_tree\s*=/.test(leaf.nodeContent),
		) &&
		applyCondition(offset.trigger, [
			{ scopeName: "", nodeContent: "has_focus_tree = " + treeId },
		])
	);
}

/**
 * What the layout checks know about a tree beyond its focuses.
 */
interface LayoutContext {
	// The focus_tree's id, for offsets triggered by has_focus_tree. Pseudo-trees have none.
	treeId?: string;
	// Focuses that only resolve relative_position_id anchors (FocusTree.anchorFocuses).
	anchorFocuses?: Record<string, Focus>;
	// For a pseudo-tree: the import roots each focus arrives with (computeImportRoots).
	importRoots?: Map<string, Set<string>>;
}

/**
 * The roots a shared or joint focus is imported with. A tree imports a root with
 * `shared_focus = <id>` and gets every focus whose prerequisites in the pool it then holds, so a
 * root is a focus with no prerequisite in the pool, and a focus belongs to the roots of its
 * prerequisites. The pseudo-trees draw every root on one grid, but two focuses with no root in
 * common only meet in a tree that imports both, and that tree's own layout check covers them.
 */
function computeImportRoots(
	pool: Record<string, Focus>,
): Map<string, Set<string>> {
	const roots = new Map<string, Set<string>>();
	const inProgress = new Set<string>();
	const rootsOf = (id: string): Set<string> => {
		const cached = roots.get(id);
		if (cached !== undefined) {
			return cached;
		}
		const focus = pool[id];
		if (focus === undefined || inProgress.has(id)) {
			return new Set();
		}
		inProgress.add(id);
		const prerequisites = flatten(focus.prerequisite).filter(
			(p) => p !== id && p in pool,
		);
		const result = new Set<string>();
		if (prerequisites.length === 0) {
			result.add(id);
		}
		for (const prerequisite of prerequisites) {
			rootsOf(prerequisite).forEach((root) => result.add(root));
		}
		inProgress.delete(id);
		roots.set(id, result);
		return result;
	};
	Object.keys(pool).forEach(rootsOf);
	return roots;
}

/**
 * Runs both layout validators over one tree and tags what they produce, so addSharedFocus can
 * tell a tree-local layout problem from a warning about the focus itself.
 *
 * A shared or joint focus file is a fragment: the game resolves it only once it is merged into a
 * country tree, so a focus there may legitimately be positioned relative to a focus defined in
 * another file. Such a fragment passes reportMissingRelativePositionTarget = false so the missing
 * anchor is not reported. Those focuses stay in the layout checks: a fragment normally hangs off
 * one external anchor, so its focuses are still positioned consistently against each other.
 */
function runLayoutValidation(
	focuses: Record<string, Focus>,
	warnings: FocusWarning[],
	reportMissingRelativePositionTarget: boolean,
	context: LayoutContext = {},
) {
	const layoutWarnings: FocusWarning[] = [];
	validateRelativePositionId(
		focuses,
		layoutWarnings,
		reportMissingRelativePositionTarget,
	);
	validateFocusLayout(focuses, layoutWarnings, context);
	for (const warning of layoutWarnings) {
		warnings.push({ ...warning, layout: true });
	}
}

/**
 * Layout checks for the common focus-tree mistakes that make the game render a broken tree:
 * a prerequisite not positioned above its dependent (unless the two are row-mates in a mutually
 * exclusive row, see below), mutually exclusive focuses not sharing a row, and icons less than two
 * grid units apart on the same row (the sprites are two units wide, so they overlap). Positions are
 * resolved through relative_position_id chains like the preview does. Of the offsets, only those
 * triggered by has_focus_tree alone are applied, against the tree being checked; the rest are
 * condition-dependent and ignored.
 *
 * Checked one defining file at a time, so a country tree flags the shared and joint focuses merged
 * into it instead of only its own. The two sets are never compared against each other: a merged
 * focus is placed by offset blocks that pick a position per country, and this check ignores those,
 * so a cross-boundary pair reads as a collision that the game never draws.
 *
 * Two focuses that allow_branch never shows at the same time are not checked for overlap either:
 * a pair of alternatives gated on `has_country_flag = X` and `NOT = { has_country_flag = X }` is
 * routinely drawn on one spot, and only one of them is ever on screen. The same goes for two
 * focuses that each sit under an allow_branch gate the other does not: that is how alternative
 * branches are gated, on flags set by exclusive events or focuses. In a shared or joint pseudo-tree,
 * two focuses no single `shared_focus` import brings in together are not checked either.
 */
function validateFocusLayout(
	focuses: Record<string, Focus>,
	warnings: FocusWarning[],
	context: LayoutContext,
) {
	// A shared focus can be anchored to a focus in the importing file.
	const positions = resolveFocusPositions(focuses, context);
	for (const [filePath, fileFocuses] of Object.entries(
		groupBy(Object.values(focuses), "file"),
	)) {
		validateFocusLayoutOfFile(focuses, warnings, filePath, fileFocuses, context, positions);
	}
}

function validateFocusLayoutOfFile(
	focuses: Record<string, Focus>,
	warnings: FocusWarning[],
	filePath: string,
	fileFocuses: Focus[],
	context: LayoutContext,
	positions: Map<string, FocusPosition>,
) {
	const entries = fileFocuses.map((focus) => ({ focus, position: positions.get(focus.id)! }));

	// A focus is part of a side-by-side alternative row when one of its mutually exclusive partners
	// resolves to the same row it does. Millennium Dawn chains further picks along such a row (the
	// Zyuganov row in 05_russia.txt puts five alternatives on one row, two of which require an
	// earlier one on that same row), so a prerequisite there is a row-mate, not a mistake.
	// Cached per focus: y is that focus's own resolved row, so it never varies for a given id.
	const rowMateCache = new Map<string, boolean>();
	const hasExclusiveRowMate = (id: string, y: number): boolean => {
		const cached = rowMateCache.get(id);
		if (cached !== undefined) {
			return cached;
		}
		const focus = focuses[id];
		const result =
			focus !== undefined &&
			focus.exclusive.some((exclusive) => {
				const other = focuses[exclusive];
				return (
					exclusive !== id &&
					other !== undefined &&
					other.file === filePath &&
					positions.get(exclusive)?.y === y
				);
			});
		rowMateCache.set(id, result);
		return result;
	};

	const reportedPairs = new Set<string>();
	const pairKey = (a: string, b: string) =>
		a < b ? `${a}\u0001${b}` : `${b}\u0001${a}`;

	// Two focuses overlap on screen only when the game can show both at once. Visibility follows
	// the preview's own model (calculateFocusAllowed in the webview): a focus with allow_branch is
	// shown when its condition holds, and a focus below one is shown when every prerequisite group
	// has a shown option. Two focuses under different gates are taken as alternatives; otherwise
	// every true/false combination of the allow_branch conditions involved is tried, and a pair is
	// only excused when no combination shows both.
	const visibleTogetherCache = new Map<string, boolean>();
	const canBeVisibleTogether = (a: string, b: string): boolean => {
		const key = pairKey(a, b);
		const cached = visibleTogetherCache.get(key);
		if (cached !== undefined) {
			return cached;
		}
		const result =
			shareImportRoot(context.importRoots, a, b) &&
			computeVisibleTogether(focuses, a, b);
		visibleTogetherCache.set(key, result);
		return result;
	};

	for (const { focus, position } of entries) {
		// An OR-group prerequisite is satisfied by completing any one of its focuses, so it is
		// only a layout problem when none of the group's options sits above the dependent, or
		// alongside it in a mutually exclusive row.
		for (const group of focus.prerequisite) {
			const options = group.filter((p) => {
				const prerequisite = focuses[p];
				return (
					p !== focus.id &&
					prerequisite !== undefined &&
					prerequisite.file === filePath
				);
			});
			const anySatisfied = options.some((p) => {
				const optionPosition = positions.get(p);
				if (optionPosition === undefined) {
					return false;
				}
				if (optionPosition.y < position.y) {
					return true;
				}
				// Sharing a row is only acceptable when exclusivity explains the row, either for
				// the dependent itself or for the prerequisite it chains from. A prerequisite
				// below its dependent is never excused.
				return (
					optionPosition.y === position.y &&
					(hasExclusiveRowMate(focus.id, position.y) ||
						hasExclusiveRowMate(p, position.y))
				);
			});
			if (options.length > 0 && !anySatisfied) {
				warnings.push({
					text: localize(
						"focustree.warnings.prerequisitenotabove",
						"Prerequisite {0} of focus {1} is not positioned above it.",
						options.join(", "),
						focus.id,
					),
					source: focus.id,
					relatedSources: options,
				});
			}
		}

		// Mutually exclusive focuses are drawn side by side and linked by a horizontal red
		// exclusivity marker, so they must share a row. Differing X is the normal case, not a
		// mistake: the standard idiom places the alternatives two columns apart and lets
		// allow_branch hide the loser while offset slides the survivor into the vacated slot.
		for (const exclusive of focus.exclusive) {
			const exclusiveFocus = focuses[exclusive];
			if (
				exclusive === focus.id ||
				exclusiveFocus === undefined ||
				exclusiveFocus.file !== filePath
			) {
				continue;
			}
			const key = pairKey(focus.id, exclusive);
			if (reportedPairs.has(key)) {
				continue;
			}
			reportedPairs.add(key);
			const exclusivePosition = positions.get(exclusive);
			if (
				exclusivePosition !== undefined &&
				exclusivePosition.y !== position.y
			) {
				warnings.push({
					text: localize(
						"focustree.warnings.exclusivenotsamey",
						"Mutually exclusive focuses {0} and {1} are not on the same row.",
						focus.id,
						exclusive,
					),
					source: focus.id,
					relatedSources: [exclusive],
				});
			}
		}
	}

	// Focuses stacked on the exact same resolved position collapse into one warning each, so a
	// pile of focuses on one spot emits a single line instead of one per pair.
	const stacks = new Map<string, string[]>();
	for (const { focus, position } of entries) {
		const key = `${position.x}\u0001${position.y}`;
		const stack = stacks.get(key);
		if (stack === undefined) {
			stacks.set(key, [focus.id]);
		} else {
			stack.push(focus.id);
		}
	}
	for (const fullStack of stacks.values()) {
		// Only the members the game can show alongside another member of the stack overlap.
		const stack =
			fullStack.length > 1
				? fullStack.filter((id) =>
						fullStack.some(
							(other) => other !== id && canBeVisibleTogether(id, other),
						),
					)
				: fullStack;
		const first = stack[0];
		if (stack.length > 1 && first !== undefined) {
			warnings.push({
				text: localize(
					"focustree.warnings.sameposition",
					"Focuses {0} share the same position, so their icons overlap.",
					stack.join(", "),
				),
				source: first,
				relatedSources: stack.slice(1),
			});
		}
	}

	// Focus icons span two grid columns, so the remaining same-row pairs need at least two X
	// units between them or the sprites overlap. Same-position pairs are covered by the stacks.
	// Keep row members in entry order so warnings retain the original outer-i/inner-j order.
	const entriesByY = new Map<
		number,
		{ entries: (typeof entries)[number][]; next: number }
	>();
	for (const entry of entries) {
		if (Number.isNaN(entry.position.y)) {
			continue;
		}
		const row = entriesByY.get(entry.position.y);
		if (row === undefined) {
			entriesByY.set(entry.position.y, { entries: [entry], next: 0 });
		} else {
			row.entries.push(entry);
		}
	}
	for (const entryA of entries) {
		const row = entriesByY.get(entryA.position.y);
		if (row === undefined) {
			continue;
		}
		// Entries reach this row in insertion order, so its cursor points at entryA.
		row.next++;
		for (let j = row.next; j < row.entries.length; j++) {
			const entryB = row.entries[j];
			if (entryB === undefined || entryA.position.x === entryB.position.x) {
				continue;
			}
			if (
				Math.abs(entryA.position.x - entryB.position.x) < 2 &&
				canBeVisibleTogether(entryA.focus.id, entryB.focus.id)
			) {
				warnings.push({
					text: localize(
						"focustree.warnings.overlap",
						"Focuses {0} and {1} are less than 2 apart on the same row, so their icons overlap.",
						entryA.focus.id,
						entryB.focus.id,
					),
					source: entryA.focus.id,
					relatedSources: [entryB.focus.id],
				});
			}
		}
	}
}

// Outside a pseudo-tree every focus is on screen with the rest; inside one, only focuses sharing an
// import root are. A focus whose roots are unknown, such as one caught in a prerequisite cycle, is
// compared with everything.
function shareImportRoot(
	importRoots: Map<string, Set<string>> | undefined,
	a: string,
	b: string,
): boolean {
	const rootsOfA = importRoots?.get(a);
	const rootsOfB = importRoots?.get(b);
	if (
		rootsOfA === undefined ||
		rootsOfB === undefined ||
		rootsOfA.size === 0 ||
		rootsOfB.size === 0
	) {
		return true;
	}
	for (const root of rootsOfA) {
		if (rootsOfB.has(root)) {
			return true;
		}
	}
	return false;
}

// Past this many distinct allow_branch conditions the pair is assumed visible together (it keeps
// its warning) rather than trying every one of 2^n combinations.
const maxAllowBranchConditions = 12;

function computeVisibleTogether(
	focuses: Record<string, Focus>,
	a: string,
	b: string,
): boolean {
	const rootsOfA = focuses[a]?.inAllowBranch ?? [];
	const rootsOfB = focuses[b]?.inAllowBranch ?? [];
	if (onlyUnderDistinctGates(focuses, a, b)) {
		return false;
	}
	const roots = uniq([...rootsOfA, ...rootsOfB]);
	if (roots.length === 0) {
		return true;
	}

	const conditions: ConditionItem[] = [];
	for (const root of roots) {
		const allowBranch = focuses[root]?.allowBranch;
		if (allowBranch !== undefined) {
			extractConditionalExprs(allowBranch, conditions);
		}
	}
	if (conditions.length > maxAllowBranchConditions) {
		return true;
	}

	for (let mask = 0; mask < 1 << conditions.length; mask++) {
		const trueExprs = conditions.filter((_, i) => (mask & (1 << i)) !== 0);
		const isHidden = hiddenByAllowBranch(
			focuses,
			(focus) =>
				focus.allowBranch === undefined ||
				applyCondition(focus.allowBranch, trueExprs),
		);
		if (!isHidden(a) && !isHidden(b)) {
			return true;
		}
	}
	return false;
}

/**
 * Whether a and b each depend on an allow_branch condition the other does not: that is how a mod
 * draws alternative branches on one spot, gated on flags set by rival events or exclusive focuses,
 * though nothing here can prove two such flags exclusive. Gates are compared by condition, so two
 * gates testing the same thing count as one, and a focus only depends on a condition when closing
 * every gate testing it hides the focus: an OR prerequisite with an ungated option keeps it shown.
 *
 * Only gates that start closed and test nothing in common count. A gate open by default, such as
 * `NOT = { has_completed_focus = X }` on the obsolete-branch pattern or `always = yes`, shows its
 * branch next to the other until something closes it; and a gate sharing a test with the other
 * side, such as `has_dlc = X` against `has_dlc = X` plus another check, can be open with it.
 */
function onlyUnderDistinctGates(
	focuses: Record<string, Focus>,
	a: string,
	b: string,
): boolean {
	const gateKey = (root: string) => JSON.stringify(focuses[root]?.allowBranch);
	const keysOfA = new Set((focuses[a]?.inAllowBranch ?? []).map(gateKey));
	const keysOfB = new Set((focuses[b]?.inAllowBranch ?? []).map(gateKey));
	const onlyA = [...keysOfA].filter((key) => !keysOfB.has(key));
	const onlyB = [...keysOfB].filter((key) => !keysOfA.has(key));
	if (onlyA.length === 0 || onlyB.length === 0) {
		return false;
	}
	const conditionByKey = new Map<string, ConditionComplexExpr | undefined>(
		[...(focuses[a]?.inAllowBranch ?? []), ...(focuses[b]?.inAllowBranch ?? [])].map(
			(root) => [gateKey(root), focuses[root]?.allowBranch] as const,
		),
	);
	const closedByDefault = (key: string) => {
		const condition = conditionByKey.get(key);
		return condition !== undefined && !applyCondition(condition, []);
	};
	if (!onlyA.every(closedByDefault) || !onlyB.every(closedByDefault)) {
		return false;
	}
	const leafKeys = (keys: string[]) =>
		new Set(
			keys.flatMap((key) => {
				const condition = conditionByKey.get(key);
				return condition === undefined
					? []
					: extractConditionalExprs(condition).map(
							(leaf) => `${leaf.scopeName}
${leaf.nodeContent}`,
						);
			}),
		);
	const leavesOfA = leafKeys(onlyA);
	if ([...leafKeys(onlyB)].some((leaf) => leavesOfA.has(leaf))) {
		return false;
	}
	const hiddenWhenClosed = (keys: string[]) =>
		hiddenByAllowBranch(
			focuses,
			(focus) => !keys.includes(JSON.stringify(focus.allowBranch)),
		);
	return hiddenWhenClosed(onlyA)(a) && hiddenWhenClosed(onlyB)(b);
}

/**
 * The webview's calculateFocusAllowed as a lookup: a focus with allow_branch is hidden when its
 * gate is closed, and any other focus is hidden when one of its prerequisite groups has every
 * option hidden. A prerequisite outside the tree, or a cycle, hides nothing.
 */
function hiddenByAllowBranch(
	focuses: Record<string, Focus>,
	isGateOpen: (focus: Focus) => boolean,
): (id: string) => boolean {
	const memo = new Map<string, boolean>();
	const inProgress = new Set<string>();
	const isHidden = (id: string): boolean => {
		const cached = memo.get(id);
		if (cached !== undefined) {
			return cached;
		}
		const focus = focuses[id];
		if (focus === undefined || inProgress.has(id)) {
			return false;
		}
		inProgress.add(id);
		const hidden = focus.hasAllowBranch
			? !isGateOpen(focus)
			: focus.prerequisite.some(
					(group) => group.length > 0 && group.every(isHidden),
				);
		inProgress.delete(id);
		memo.set(id, hidden);
		return hidden;
	};
	return isHidden;
}

function validateRelativePositionId(
	focuses: Record<string, Focus>,
	warnings: FocusWarning[],
	reportMissingTarget: boolean,
) {
	// Add links in file order so a cycle is reported at the focus that closes it.
	const ends = new Map<string, string>();

	for (const focus of Object.values(focuses)) {
		if (focus.relativePositionId === undefined) {
			continue;
		}

		if (!(focus.relativePositionId in focuses)) {
			if (reportMissingTarget) {
				warnings.push({
					text: localize(
						"focustree.warnings.relativepositionidnotexist",
						"Relative position ID of focus {0} not exist: {1}.",
						focus.id,
						focus.relativePositionId,
					),
					source: focus.id,
				});
			}
			continue;
		}

		// Shorten each path as we follow it. A later focus may extend its current end.
		let end = focus.relativePositionId;
		let next = ends.get(end);
		while (next !== undefined) {
			const shortcut = ends.get(next) ?? next;
			ends.set(end, shortcut);
			end = shortcut;
			next = ends.get(end);
		}
		if (end !== focus.id) {
			ends.set(focus.id, end);
			continue;
		}

		// Leave the closing link out of the shortcuts. Only the warning needs the original path.
		const cycle = [focus.id];
		let id: string | undefined = focus.relativePositionId;
		while (id !== undefined && id !== focus.id) {
			cycle.push(id);
			id = focuses[id]?.relativePositionId;
		}
		cycle.push(focus.id);
		warnings.push({
			text: localize(
				"focustree.warnings.relativepositioncircularref",
				"There're circular reference in relative position ID of these focuses: {0}.",
				cycle.join(" -> "),
			),
			source: focus.id,
		});
	}
}

function nodeValueToString(value: Node["value"]): string | undefined {
	if (typeof value === "string") {
		return value;
	}
	return isSymbolNode(value) ? value.name : undefined;
}

/**
 * Reads bare focus ids out of a raw node list. The plain string schema cannot express a block
 * value (it converts via convertString to undefined), so both a prerequisite/mutually_exclusive
 * OR block and a focus_tree's shared_focus references are kept raw and walked here. Both the
 * single-symbol form (OR = focus_a, shared_focus = SH_a) and the block forms are accepted:
 * OR = { focus_a focus_b }, OR = { focus = focus_a focus = focus_b }, shared_focus = { SH_a SH_b }.
 */
export function extractOrListIds(orList: (Raw | undefined)[]): string[] {
	return flatten(
		orList
			.map((v) => v?._raw)
			.filter((v): v is Node => v !== undefined)
			.map((node) => {
				const value = node.value;
				if (Array.isArray(value)) {
					return value
						.map((child) =>
							child.name === "focus"
								? nodeValueToString(child.value)
								: child.name,
						)
						.filter((v): v is string => typeof v === "string");
				}
				const single = nodeValueToString(value);
				return single !== undefined ? [single] : [];
			}),
	);
}

function parseFocusIcon(
	nodes: Node[],
	constants: {},
	conditionExprs: ConditionItem[],
): FocusIconWithCondition[] {
	return flatten(
		nodes.map((n) => parseSingleFocusIcon(n, constants, conditionExprs)),
	);
}

function parseSingleFocusIcon(
	node: Node,
	constants: {},
	conditionExprs: ConditionItem[],
): FocusIconWithCondition[] {
	// Simple form: icon = GFX_focus_x
	const stringResult = convertNodeToJson<string>(node, "string", constants);
	if (stringResult) {
		return [{ icon: stringResult, condition: true }];
	}

	const children = Array.isArray(node.value) ? node.value : [];

	// Old block form: icon = { trigger = { ... }  value = GFX_focus_x }
	if (children.some((c) => c.name === "value")) {
		const iconWithCondition = convertNodeToJson<FocusIconDef>(
			node,
			focusIconSchema,
			constants,
		);
		return [
			{
				icon: iconWithCondition.value,
				condition: iconWithCondition.trigger
					? extractConditionValue(
							iconWithCondition.trigger._raw.value,
							countryScope,
							conditionExprs,
						).condition
					: true,
			},
		];
	}

	// New block form (HOI4 1.19+): icon = { GFX_focus_x = { <triggers> }  GFX_focus_y = yes }
	// Each child names a GFX sprite; a block value holds its triggers, `= yes` marks the default.
	// Source order is preserved so the first matching condition wins on the client (the `= yes`
	// default is conventionally last and always matches).
	return children
		.filter((c): c is Node & { name: string } => c.name !== null)
		.map((c) =>
			Array.isArray(c.value)
				? {
						icon: c.name,
						condition: extractConditionValue(
							c.value,
							countryScope,
							conditionExprs,
						).condition,
					}
				: { icon: c.name, condition: true },
		);
}
