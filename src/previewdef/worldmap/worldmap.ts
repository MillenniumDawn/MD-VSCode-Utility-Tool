import type * as vscode from "vscode";
import { host } from "../../util/host";
import worldmapview from "./worldmapview.html";
import worldmapviewstyles from "./worldmapview.css";
import { localize, localizeText, i18nTableAsScript } from "../../util/i18n";
import { html } from "../../util/html";
import { resumeIndexing } from "../../util/indexBuild";
import { error, debug } from "../../util/debug";
import {
	WorldMapMessage,
	ProgressReporter,
	WorldMapData,
	MapItemMessage,
	RequestMapItemMessage,
	isWorldMapHostMessage,
} from "./definitions";
import { matchPathEnd } from "../../util/nodecommon";
import { writeFile, getConfiguration } from "../../util/vsccommon";
import { slice, debounceByInput, forceError, jsonForScript } from "../../util/common";
import { openOrCopyHoiFile } from "../../util/previewfileopener";
import { WorldMapLoader } from "./loader/worldmaploader";
import { buildWorldMapChangeMessages } from "./worldmapchanges";
import { renderWorldMapIcons } from "./toolbar";
import { LoaderSession } from "../../util/loader/loader";

type WorldMapItemField =
	| "provinces"
	| "states"
	| "countries"
	| "strategicRegions"
	| "supplyAreas"
	| "railways"
	| "supplyNodes";

interface MapTransfer {
	id: number;
	data: WorldMapData;
	edit: symbol | undefined;
}

const requestItemData: Record<
	RequestMapItemMessage["command"],
	{ field: WorldMapItemField; responseCommand: MapItemMessage["command"] }
> = {
	requestprovinces: { field: "provinces", responseCommand: "provinces" },
	requeststates: { field: "states", responseCommand: "states" },
	requestcountries: { field: "countries", responseCommand: "countries" },
	requeststrategicregions: {
		field: "strategicRegions",
		responseCommand: "strategicregions",
	},
	requestsupplyareas: { field: "supplyAreas", responseCommand: "supplyareas" },
	requestrailways: { field: "railways", responseCommand: "railways" },
	requestsupplynodes: { field: "supplyNodes", responseCommand: "supplynodes" },
};

export class WorldMap {
	public panel: vscode.WebviewPanel | undefined;

	// The supply-area flag the page currently carries its toolbar options by: the value written
	// into the page HTML at render, kept in step by every enablesupplyarea message pushed below.
	// Not set until the page is rendered, so a send before that cannot claim the page is in step.
	private supplyAreaFlagKnownToWebview: boolean = false;

	private worldMapLoader: WorldMapLoader;
	private worldMapDependencies: string[] | undefined;
	private readonly editsBeforeDependencies = new Set<string>();
	private cachedWorldMap: WorldMapData | undefined;
	private mapTransfer: MapTransfer | undefined;
	// Remains set if a hide or a failed post interrupted the transfer.
	private needsFullMap = false;
	private requestSequence = 0;
	private pendingRequests = 0;
	// Set anew by each edit to a file the map uses, and cleared once the page is sent a map with it.
	private unshownEdit: symbol | undefined;
	private wasHidden = false;

	private lastRequestedExportUri: vscode.Uri | undefined;
	private lastRequestedExportRequestId = 0;
	private exportInProgressRequestId: number | undefined;

	private subscriptions: vscode.Disposable[] = [];

	constructor(panel: vscode.WebviewPanel) {
		this.panel = panel;
		this.worldMapLoader = new WorldMapLoader();
		this.worldMapLoader.onProgress(this.progressReporter);
	}

	public initialize(): void {
		if (!this.panel) {
			return;
		}

		const webview = this.panel.webview;
		this.supplyAreaFlagKnownToWebview = this.enableSupplyAreaSetting();
		webview.html = this.renderWorldMap(webview);
		this.subscriptions.push(
			webview.onDidReceiveMessage((msg) => this.onMessage(msg)),
			this.panel.onDidChangeViewState(() => this.onViewStateChanged()),
		);
	}

	// The full world map (provinces, states, countries, ...) is 100-300 MB. When the panel is
	// hidden, release the extension-host copy so it doesn't linger for the whole session. The
	// webview keeps its own rendered copy (when retainContextWhenHidden is on), so the map is
	// still shown immediately on return. An edit or an interrupted transfer is sent on return.
	private onViewStateChanged(): void {
		if (!this.panel) {
			return;
		}

		if (!this.panel.visible) {
			this.wasHidden = true;
			this.releaseMemory();
		} else if (this.wasHidden && this.panel.options?.retainContextWhenHidden) {
			// This event also fires on a change of focus, which must not reload again.
			this.wasHidden = false;
			if (this.unshownEdit || this.needsFullMap) {
				void this.sendProvinceMapSummaryToWebview(false);
			}
		}
	}

	private releaseMemory(): void {
		this.cachedWorldMap = undefined;
		this.mapTransfer = undefined;
		this.releaseIfIdle();
	}

	// Keep the loader until every outstanding response has finished posting.
	private releaseIfIdle(): void {
		if (this.pendingRequests !== 0) {
			return;
		}
		this.editsBeforeDependencies.clear();
		if (this.panel === undefined || this.panel.visible === false) {
			this.cachedWorldMap = undefined;
			this.worldMapLoader = new WorldMapLoader();
			this.worldMapLoader.onProgress(this.progressReporter);
		}
	}

	public onDocumentChange = debounceByInput(
		(uri: vscode.Uri) => {
			if (!this.panel) {
				return;
			}

			const documentUri = uri.toString();
			if (this.worldMapDependencies === undefined) {
				if (this.pendingRequests > 0) {
					this.editsBeforeDependencies.add(documentUri);
				}
				return;
			}
			if (this.usesDocument(documentUri)) {
				this.unshownEdit = Symbol();
				if (this.panel.visible) {
					void this.sendProvinceMapSummaryToWebview(false);
				}
			}
		},
		(uri) => uri.toString(),
		1000,
		{ trailing: true },
	);

	private usesDocument(uri: string): boolean {
		return this.worldMapDependencies?.some((d) => matchPathEnd(uri, d.split("/"))) ?? false;
	}

	public dispose() {
		host().Disposable.from(...this.subscriptions).dispose();
		this.subscriptions = [];
		this.panel = undefined;
		this.editsBeforeDependencies.clear();
		this.unshownEdit = undefined;
		this.needsFullMap = false;
		this.releaseMemory();
	}

	private renderWorldMap(webview: vscode.Webview): string {
		return html(
			webview,
			localizeText(renderWorldMapIcons(worldmapview, localize)),
			[
				{ content: i18nTableAsScript() },
				{
					// jsonForScript, not concatenation: the setting is whatever the workspace's
					// settings.json says it is, not necessarily the boolean it is declared as. An
					// absent value takes the setting's declared default.
					content:
						"window.__enableSupplyArea = " +
						jsonForScript(this.enableSupplyAreaSetting()) +
						";",
				},
				"common.js",
				"worldmap.js",
			],
			["common.css", "codicon.css", { content: worldmapviewstyles }],
		);
	}

	private enableSupplyAreaSetting(): boolean {
		return getConfiguration().enableSupplyArea ?? false;
	}

	/**
	 * mdHoi4Utilities.enableSupplyArea changed with the panel open: reload the data through the
	 * loader, which re-reads the setting, and push the new flag so the page's toolbar options
	 * follow in the same pass.
	 */
	public async onEnableSupplyAreaChanged(): Promise<void> {
		if (this.panel === undefined) {
			return;
		}

		await this.sendProvinceMapSummaryToWebview(false);
		// A load that started before the setting changed may have read the old value.
		if (this.panel && this.worldMapLoader.isShallowReloadPending()) {
			await this.sendProvinceMapSummaryToWebview(false);
		}
	}

	private async onMessage(msg: unknown): Promise<void> {
		try {
			if (!isWorldMapHostMessage(msg)) {
				return;
			}
			debug("worldmap message " + msg.command);
			switch (msg.command) {
				case "loaded":
					if (this.wasHidden && this.panel?.visible && !this.panel.options?.retainContextWhenHidden) {
						// A send to the discarded page might have finished after the tab returned.
						// The restored page still needs a full map to apply future differences to.
						this.cachedWorldMap = undefined;
						this.wasHidden = false;
					}
					if (msg.force) {
						resumeIndexing();
					}
					await this.sendProvinceMapSummaryToWebview(msg.force);
					break;
				case "maploaded": {
					const transfer = this.mapTransfer;
					if (transfer?.id === msg.transferId) {
						this.mapTransfer = undefined;
						this.mapDisplayed(transfer.data, transfer.edit);
					}
					break;
				}
				case "requestprovinces":
				case "requeststates":
				case "requestcountries":
				case "requeststrategicregions":
				case "requestsupplyareas":
				case "requestrailways":
				case "requestsupplynodes":
					await this.sendItemData(msg);
					break;
				case "openfile":
					await this.openFile(msg.file, msg.type, msg.start, msg.end);
					break;
				case "requestexportmap":
					await this.requestExportMap();
					break;
				case "exportmap":
					await this.exportMap(msg.data);
					break;
			}
		} catch (e) {
			error(e);
			await this.postMessageToWebview({
				command: "error",
				data: localize(
					"worldmap.failedtoload",
					"Failed to load world map: {0}.",
					forceError(e).toString(),
				),
			} as WorldMapMessage);
		}
	}

	private sendMapData(
		command: MapItemMessage["command"],
		msg: RequestMapItemMessage,
		value: unknown[],
	) {
		return this.postMessageToWebview({
			command: command,
			data: JSON.stringify(slice(value, msg.start, msg.end)),
			start: msg.start,
			end: msg.end,
			...(msg.transferId === undefined ? {} : { transferId: msg.transferId }),
		} as WorldMapMessage);
	}

	private async sendItemData(msg: RequestMapItemMessage): Promise<void> {
		const transfer = msg.transferId === undefined ? undefined : this.mapTransfer;
		if (!this.panel?.visible || (msg.transferId !== undefined && msg.transferId !== transfer?.id)) {
			return;
		}

		this.pendingRequests++;
		try {
			const { field, responseCommand } = requestItemData[msg.command];
			// A full transfer reads every slice from the same map as its summary.
			const map = transfer?.data ?? await this.worldMapLoader.getWorldMap();
			const delivered = await this.sendMapData(responseCommand, msg, map[field]);
			if (!delivered && transfer && transfer === this.mapTransfer) {
				this.mapTransfer = undefined;
			}
		} catch (e) {
			// A response to an abandoned transfer can settle after the replacement starts.
			if (transfer && transfer !== this.mapTransfer) {
				return;
			}
			if (transfer) {
				this.mapTransfer = undefined;
			}
			throw e;
		} finally {
			this.pendingRequests--;
			this.releaseIfIdle();
		}
	}

	private progressReporter: ProgressReporter = async (progress: string) => {
		debug("Progress:", progress);
		await this.postMessageToWebview({
			command: "progress",
			data: progress,
		} as WorldMapMessage);
	};

	private async sendProvinceMapSummaryToWebview(force: boolean) {
		const requestSequence = ++this.requestSequence;
		this.mapTransfer = undefined;
		this.pendingRequests++;
		try {
			// The controls take their flag from the page HTML, so a Refresh that reloads the data
			// with a flag it does not already carry must apply the current one to them too.
			await this.sendSupplyAreaFlag();
			let worldMap: WorldMapData;
			let edit: symbol | undefined;
			for (;;) {
				edit = this.unshownEdit;
				this.worldMapLoader.shallowForceReload();
				const loaded = await this.worldMapLoader.load(
					new LoaderSession(force, () => this.panel === undefined),
				);
				if (requestSequence !== this.requestSequence || this.panel === undefined) {
					return;
				}
				worldMap = loaded.result;
				this.worldMapDependencies = loaded.dependencies;
				if (this.editsBeforeDependencies.size > 0) {
					if ([...this.editsBeforeDependencies].some((uri) => this.usesDocument(uri))) {
						this.unshownEdit = Symbol();
					}
					this.editsBeforeDependencies.clear();
				}

				// A queued reload means this request joined an older load. Read again before
				// sending a summary so the page asks for slices from the same version of the map.
				const missedEdit = this.unshownEdit !== undefined &&
					(edit !== this.unshownEdit || this.worldMapLoader.isShallowReloadPending());
				if (!missedEdit) {
					break;
				}
				if (!this.panel.visible) {
					edit = undefined;
					break;
				}
			}
			const changeMessages =
				!force && this.cachedWorldMap
					? await this.compareWorldMaps(this.cachedWorldMap, worldMap)
					: undefined;
			// The comparison yields, so a newer request may have started. It compares with the map the
			// page still shows, which covers these changes too, so this one sends nothing.
			if (requestSequence !== this.requestSequence || this.panel === undefined) {
				return;
			}

			// A partial or failed send leaves no reliable base for the next comparison.
			this.cachedWorldMap = undefined;
			if (!changeMessages) {
				await this.sendFullMap(worldMap, requestSequence, edit);
			} else if (await this.sendDifferences(changeMessages, requestSequence) &&
				requestSequence === this.requestSequence && this.panel) {
				this.mapDisplayed(worldMap, edit);
			}
		} catch (e) {
			error(e);
			if (
				requestSequence !== this.requestSequence ||
				this.panel === undefined
			) {
				return;
			}

			this.mapTransfer = undefined;
			await this.postMessageToWebview({
				command: "error",
				data: localize(
					"worldmap.failedtoload",
					"Failed to load world map: {0}.",
					forceError(e).toString(),
				),
			} as WorldMapMessage);
		} finally {
			this.pendingRequests--;
			this.releaseIfIdle();
		}
	}

	private async sendFullMap(worldMap: WorldMapData, id: number, edit: symbol | undefined): Promise<void> {
		// A map without slices is complete in the summary. Only a streamed map needs an acknowledgement.
		const hasSlices = [
			worldMap.provincesCount, worldMap.badProvincesCount, worldMap.statesCount, worldMap.badStatesCount,
			worldMap.countriesCount, worldMap.strategicRegionsCount, worldMap.badStrategicRegionsCount,
			worldMap.supplyAreasCount, worldMap.badSupplyAreasCount, worldMap.railwaysCount, worldMap.supplyNodesCount,
		].some(count => count > 0);
		this.needsFullMap ||= hasSlices;
		if (!this.panel?.visible && (this.unshownEdit || this.needsFullMap)) {
			return;
		}

		const transfer = hasSlices ? { id, data: worldMap, edit } : undefined;
		this.mapTransfer = transfer;
		const delivered = await this.postMessageToWebview({
			command: "provincemapsummary",
			data: {
				...worldMap,
				provinces: [],
				states: [],
				countries: [],
				strategicRegions: [],
				supplyAreas: [],
				railways: [],
				supplyNodes: [],
			},
			...(transfer ? { transferId: id } : {}),
		});
		if (transfer) {
			if (!delivered && this.mapTransfer === transfer) {
				this.mapTransfer = undefined;
			}
		} else if (delivered && id === this.requestSequence && this.panel) {
			this.mapDisplayed(worldMap, edit);
		}
	}

	private mapDisplayed(worldMap: WorldMapData, edit: symbol | undefined): void {
		this.cachedWorldMap = worldMap;
		this.needsFullMap = false;
		// Keep any edit that arrived after this load started.
		if (edit === this.unshownEdit) {
			this.unshownEdit = undefined;
		}
	}

	private async openFile(
		file: string,
		type: "state" | "strategicregion" | "supplyarea",
		start: number | undefined,
		end: number | undefined,
	): Promise<void> {
		const openFileTypeKeys: Record<
			typeof type,
			| "worldmap.openfiletype.state"
			| "worldmap.openfiletype.strategicregion"
			| "worldmap.openfiletype.supplyarea"
		> = {
			state: "worldmap.openfiletype.state",
			strategicregion: "worldmap.openfiletype.strategicregion",
			supplyarea: "worldmap.openfiletype.supplyarea",
		};
		const typeName = localize(openFileTypeKeys[type], type);
		await openOrCopyHoiFile(file, start, end, {
			mustOpenFolderMessage: localize(
				"worldmap.mustopenafolder",
				"Must open a folder before opening {0} file.",
				typeName,
			),
			selectFolderMessage: localize(
				"worldmap.selectafolder",
				"Select a folder to copy {0} file",
				typeName,
			),
			failedToOpenMessage: (errorMessage) =>
				localize(
					"worldmap.failedtoopenstate",
					"Failed to open {0} file: {1}.",
					typeName,
					errorMessage,
				),
		});
	}

	private async compareWorldMaps(
		shownWorldMap: WorldMapData,
		worldMap: WorldMapData,
	): Promise<WorldMapMessage[] | undefined> {
		await this.progressReporter(
			localize("worldmap.progress.comparing", "Comparing changes..."),
		);
		return await buildWorldMapChangeMessages(shownWorldMap, worldMap);
	}

	private async sendDifferences(
		changeMessages: WorldMapMessage[],
		requestSequence: number,
	): Promise<boolean> {
		await this.progressReporter(
			localize("worldmap.progress.applying", "Applying changes..."),
		);
		let delivered = true;
		for (const message of changeMessages) {
			if (requestSequence !== this.requestSequence || !(await this.postMessageToWebview(message))) {
				delivered = false;
				break;
			}
		}
		if (requestSequence === this.requestSequence) {
			await this.progressReporter("");
		}
		return delivered;
	}

	/**
	 * Brings the page's supply-area controls in step with the workspace setting. The page starts
	 * with the flag written into its HTML, so a send only pushes a message when the setting has
	 * moved since the page last saw it.
	 */
	private async sendSupplyAreaFlag(): Promise<void> {
		const enableSupplyArea = this.enableSupplyAreaSetting();
		if (enableSupplyArea === this.supplyAreaFlagKnownToWebview) {
			return;
		}
		this.supplyAreaFlagKnownToWebview = enableSupplyArea;
		await this.postMessageToWebview({
			command: "enablesupplyarea",
			data: enableSupplyArea,
		} as WorldMapMessage);
	}

	private postMessageToWebview(message: WorldMapMessage): Thenable<boolean> {
		if (!this.panel) {
			return Promise.resolve(false);
		}

		return this.panel.webview.postMessage(message);
	}

	private async requestExportMap() {
		const uri = await host().window.showSaveDialog({
			filters: { [localize("pngfile", "PNG file")]: ["png"] },
		});
		this.lastRequestedExportUri = uri;
		this.lastRequestedExportRequestId++;
		if (!uri) {
			return;
		}

		await this.postMessageToWebview({ command: "requestexportmap" });
	}

	private async exportMap(data?: Uint8Array | ArrayBuffer) {
		const uri = this.lastRequestedExportUri;
		const requestId = this.lastRequestedExportRequestId;
		if (!uri || this.exportInProgressRequestId !== undefined) {
			return;
		}

		const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : data;
		if (!bytes || bytes.byteLength === 0) {
			void host().window.showErrorMessage(
				localize(
					"worldmap.export.error.imgformat",
					"Can't export world map: Image is not in correct format.",
				),
			);
			return;
		}

		this.exportInProgressRequestId = requestId;
		try {
			await writeFile(
				uri,
				Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
			);

			if (this.lastRequestedExportRequestId === requestId) {
				this.lastRequestedExportUri = undefined;
			}
			void host().window.showInformationMessage(
				localize("worldmap.export.success", "Successfully exported world map."),
			);
		} catch (e) {
			error(e);
			void host().window.showErrorMessage(
				localize("worldmap.export.error", "Can't export world map: {0}.", e),
			);
		} finally {
			if (this.exportInProgressRequestId === requestId) {
				this.exportInProgressRequestId = undefined;
			}
		}
	}
}
