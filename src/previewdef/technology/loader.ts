import { TechnologyTree, getTechnologyTrees } from "./schema";
import { EquipmentArchetype, getEquipmentArchetypes } from "./equipmentschema";
import { HOIPartial } from "../../hoiformat/schema";
import { GuiFile } from "../../hoiformat/gui";
import { ContentLoader, Dependency, LoadResultOD, LoaderSession, mergeInLoadResult } from "../../util/loader/loader";
import { parseHoi4File } from "../../hoiformat/hoiparser";
import { localize } from "../../util/i18n";
import uniq from "lodash/uniq";
import { GuiFileLoader } from "../gui/loader";
import { hoiFilesExpiryToken, listFilesFromModOrHOI4, readFileFromModOrHOI4 } from "../../util/fileloader";
import { getConfiguration } from "../../util/vsccommon";
import { listGfxFilesFromConfiguredRoots, listGuiGfxFiles } from "../../util/guiwindowindex";
import { getFlags } from "../../util/featureflags";
import { debug } from "../../util/debug";
import { PromiseCache } from "../../util/cache";
import { getCountryTagsByFolder } from "./countryicons";
import { loadCountryTags } from "../../util/countrytags";

export interface TechnologyTreeLoaderResult {
    technologyTrees: TechnologyTree[];
    guiFiles: { file: string, data: HOIPartial<GuiFile> }[];
    gfxFiles: string[];
    equipmentArchetypes: Record<string, EquipmentArchetype>;
    // Folder -> the country tags that ship their own icons for a technology in it. Empty when the
    // country-icon setting is off, which is also when nothing renders a country selector.
    countryTagsByFolder: Record<string, string[]>;
}

const equipmentFolder = 'common/units/equipment';
const equipmentFolderDependencies = [`${equipmentFolder}/*`, `${equipmentFolder}/*/*`];

async function listEquipmentFiles(): Promise<string[]> {
    return uniq(
        (await listFilesFromModOrHOI4(equipmentFolder, { recursively: true }))
            .filter(f => f.toLowerCase().endsWith('.txt'))
            .map(f => `${equipmentFolder}/${f}`.replace(/\/+/g, '/')));
}

const technologyUIGfxFiles = [
    'interface/countrytechtreeview.gfx',
    'interface/countrytechnologyview.gfx',
];
const technologiesGFX = 'interface/technologies.gfx';
const relatedGfxFiles = [...technologyUIGfxFiles, technologiesGFX];
const guiFilePath = [
    'interface/countrytechtreeview.gui',
    'interface/countrydoctrinetreeview.gui',
];

export class TechnologyTreeLoader extends ContentLoader<TechnologyTreeLoaderResult> {
    protected async postLoad(content: string | undefined, dependencies: Dependency[], error: unknown, session: LoaderSession): Promise<LoadResultOD<TechnologyTreeLoaderResult>> {
        if (error || (content === undefined)) {
            throw error;
        }

        const gfxDependencies = [...relatedGfxFiles, ...dependencies.filter(d => d.type === 'gfx').map(d => d.path)];
        if (!getFlags().gfxIndex) {
            gfxDependencies.unshift(...await listGuiGfxFiles());
        }
        const technologyTrees = getTechnologyTrees(parseHoi4File(content, localize('infile', 'In file {0}:\n', this.file)));
        const guiDependencies = [...guiFilePath, ...dependencies.filter(d => d.type === 'gui').map(d => d.path)];

        const extraGfxFiles = await listGfxFilesFromConfiguredRoots(getConfiguration().technologyGfxRoots ?? [], 'mdHoi4Utilities.technologyGfxRoots');

        const guiDepFiles = await this.loaderDependencies.loadMultiple(guiDependencies, session, GuiFileLoader);

        const { equipmentArchetypes, equipmentFiles } = await loadEquipmentArchetypes();
        const { countryTagsByFolder, countryTagFiles } = await loadCountryTagsByFolder(technologyTrees);

        return {
            result: {
                technologyTrees,
                gfxFiles: uniq([...gfxDependencies, ...extraGfxFiles, ...guiDepFiles.flatMap(r => r.result.gfxFiles)]),
                guiFiles: uniq(guiDepFiles.flatMap(r => r.result.guiFiles)),
                equipmentArchetypes,
                countryTagsByFolder,
            },
            dependencies: uniq([this.file, ...gfxDependencies, ...extraGfxFiles, ...guiDependencies, ...equipmentDependencies(equipmentFiles), ...countryTagFiles, ...mergeInLoadResult(guiDepFiles, 'dependencies')]),
        };
    }

    public override toString() {
        return `[TechnologyTreeLoader ${this.file}]`;
    }
}

interface CountryTagsByFolderResult {
    countryTagsByFolder: Record<string, string[]>;
    countryTagFiles: string[];
}

// Returns the country_tags files it read so they can be registered as preview dependencies: the
// dropdown is built from them, so a tag added while the preview is open has to reach it.
async function loadCountryTagsByFolder(technologyTrees: TechnologyTree[]): Promise<CountryTagsByFolderResult> {
    if (!getFlags().technologyCountryIcons) {
        return { countryTagsByFolder: {}, countryTagFiles: [] };
    }

    const folders = uniq(technologyTrees.map(tt => tt.folder));
    const [countryTagsByFolder, { files }] = await Promise.all([
        getCountryTagsByFolder(technologyTrees, folders),
        loadCountryTags(),
    ]);

    return { countryTagsByFolder, countryTagFiles: files };
}

interface EquipmentArchetypesResult {
    equipmentArchetypes: Record<string, EquipmentArchetype>;
    equipmentFiles: string[];
}

// The globs catch a file created at the equipment root or one folder below it. The loaded files are
// listed as well because the globs reach no deeper than that.
export function equipmentDependencies(equipmentFiles: string[]): string[] {
    return [...equipmentFiles, ...equipmentFolderDependencies];
}

// A single tech-tree preview renders many technologies, and a workspace can hold many tech-tree
// files; without caching, every render would re-walk and re-parse all `common/units/equipment`
// files.
//
// `life` is a TTL since the last *access* and `get` pushes it forward on every hit, so on its own it
// could never expire an entry a render reads every few seconds -- and the equipment files are
// registered as preview dependencies, so an edit to one has to reach the next render. The expiry
// token is what does that: every equipment file as listed now, each with its mtime, which for a file
// open in the editor is Date.now() and so always looks changed. The list is read again rather than
// taken from the load, because a file added since then is in no list the load made, and each part
// of the token carries its path, so a file added or removed changes it too.
const equipmentArchetypeCache = new PromiseCache<EquipmentArchetypesResult>({
    factory: () => loadEquipmentArchetypesUncached(),
    expireWhenChange: (_key, cached) => cached.then(
        async () => {
            if (!getFlags().localisationIndex) {
                return 'off';
            }
            try {
                return `on|${await hoiFilesExpiryToken(await listEquipmentFiles())}`;
            } catch (e) {
                // An expiry check must not throw, and a token that differs every time reloads.
                debug('Failed to list equipment files', e);
                return `failed@${Date.now()}`;
            }
        },
        () => '',
    ),
    life: 3 * 1000,
    maxSize: 1,
});

// Returns the parsed equipment files so they can be registered as preview dependencies (edits refresh).
function loadEquipmentArchetypes(): Promise<EquipmentArchetypesResult> {
    return equipmentArchetypeCache.get('');
}

// Parses every `common/units/equipment/*.txt` file (mod + base game) into a single
// id -> archetype map so the renderer can resolve equipment short names. Skipped when the
// localisation index is off, since without it all name modes fall back to the raw id anyway.
async function loadEquipmentArchetypesUncached(): Promise<EquipmentArchetypesResult> {
    if (!getFlags().localisationIndex) {
        return { equipmentArchetypes: {}, equipmentFiles: [] };
    }

    const relativeFiles = await listEquipmentFiles();

    const fileArchetypes = await Promise.all(relativeFiles.map(async file => {
        try {
            const [buffer, realPath] = await readFileFromModOrHOI4(file);
            return getEquipmentArchetypes(parseHoi4File(buffer.toString(), localize('infile', 'In file {0}:\n', realPath)));
        } catch (e) {
            debug('Failed to parse equipment file ' + file, e);
            return {};
        }
    }));

    return { equipmentArchetypes: Object.assign({}, ...fileArchetypes), equipmentFiles: relativeFiles };
}
