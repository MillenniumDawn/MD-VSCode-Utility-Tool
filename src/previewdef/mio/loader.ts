import { ContentLoader, LoadResultOD, Dependency, LoaderSession } from "../../util/loader/loader";
import { Node, parseHoi4File } from "../../hoiformat/hoiparser";
import { localize } from "../../util/i18n";
import uniq from "lodash/uniq";
import { Mio, getMioDefinitions, getMiosFromFile } from "./schema";
import { getGfxContainerFiles } from "../../util/gfxindex";
import { listFilesFromModOrHOI4, readFileFromModOrHOI4 } from "../../util/fileloader";
import { nationalFocusViewGfxFile } from "../../util/hoi4gui/exclusivelinkimages";
import { error as logError } from "../../util/debug";
import { getEffectiveInstallPathUri } from "../../util/installpath";
import { whenModDependenciesSettled } from "../../util/moddependencies";
import { getParentModUris, getUnresolvedDependencies } from "../../util/parentmods";
import { isDirectory } from "../../util/vsccommon";

export interface MioLoaderResult {
    mios: Mio[];
    gfxFiles: string[];
}

const mioGFX = 'interface/military_industrial_organization/industrial_organization_policies_and_traits_icons.gfx';
const ideaGFX = 'interface/ideas.gfx';
// The mutually exclusive link textures live here, not in the mio interface folder: the game's mio
// view reuses the focus view's sprites. Listed as a dependency so editing it refreshes the preview.
const exclusiveLinkGFX = nationalFocusViewGfxFile;
const mioOrgDir = 'common/military_industrial_organization/organizations';
const genericMio = `${mioOrgDir}/00_generic_organization.txt`;

interface MioCandidate {
    node: Node;
    filePath: string;
    explicitDependencies: Dependency[];
}

const mioPaths = (dependencies: Dependency[]) => dependencies.filter(d => d.type === 'mio').map(d => d.path);

// Whether the game and every mod this one extends are there to search. If one is not, an organization
// found nowhere may be defined in it.
async function canSearchEverySource(): Promise<boolean> {
    const game = getEffectiveInstallPathUri();
    if (game === undefined || getUnresolvedDependencies().length > 0) {
        return false;
    }
    return (await Promise.all([game, ...getParentModUris()].map(isDirectory))).every(Boolean);
}

// A discovery candidate is only parsed here. Recursing through MioLoader would manufacture
// A -> B -> A whenever two organization files share the same discovery folder.
class MioDefinitionsLoader extends ContentLoader<MioCandidate> {
    protected async postLoad(content: string | undefined, dependencies: Dependency[], error: unknown): Promise<LoadResultOD<MioCandidate>> {
        if (error || content === undefined) {
            throw error;
        }
        return {
            result: { node: parseHoi4File(content, localize('infile', 'In file {0}:\n', this.file)), filePath: this.file, explicitDependencies: dependencies },
            dependencies: [this.file],
        };
    }
}

export class MioLoader extends ContentLoader<MioLoaderResult> {
    protected async postLoad(content: string | undefined, dependencies: Dependency[], error: unknown, session: LoaderSession): Promise<LoadResultOD<MioLoaderResult>> {
        if (error || (content === undefined)) {
            throw error;
        }

        const root: MioCandidate = {
            node: parseHoi4File(content, localize('infile', 'In file {0}:\n', this.file)),
            filePath: this.file,
            explicitDependencies: dependencies,
        };
        // Every file asked for, including one that failed to load, so creating it refreshes the preview.
        const requested = new Set<string>();
        const sources = new Map<string, MioCandidate>();
        const load = async (files: string[]) => {
            const batch = uniq(files).filter(file => file !== this.file && !requested.has(file));
            batch.forEach(file => requested.add(file));
            session.throwIfCancelled();
            const loaded = (await this.loaderDependencies.loadMultiple(batch, session, MioDefinitionsLoader)).map(file => file.result);
            loaded.forEach(source => sources.set(source.filePath, source));
            return loaded;
        };

        for (let pending = mioPaths(dependencies); pending.length > 0;) {
            pending = (await load(pending)).flatMap(source => mioPaths(source.explicitDependencies));
        }

        const includesOf = (source: MioCandidate, ids: readonly string[]) => ids.flatMap(id => {
            const include = getMioDefinitions(source.node).get(id)?._value.include;
            return include ? [{ source, include }] : [];
        });
        // Walked in the order getMiosFromFile resolves them. The list grows as chains are followed.
        const includes = includesOf(root, getMioDefinitions(root.node).ids);
        let discovered: string[] = [];
        if (includes.length > 0) {
            // Until then the parent mods are not all known, and an include from one looks missing.
            await whenModDependenciesSettled();
            const orgFiles = (await listFilesFromModOrHOI4(mioOrgDir))
                .filter(f => f.toLowerCase().endsWith('.txt'))
                .map(f => `${mioOrgDir}/${f}`);
            // The generic file goes first. A mod that replaces the folder may not have one.
            discovered = uniq([...orgFiles.filter(f => f === genericMio), ...orgFiles]);
        }

        // A file that does not contain an id cannot define it, so it is not worth parsing.
        const texts = new Map<string, Buffer | undefined>();
        const mentions = async (file: string, id: string) => {
            if (!texts.has(file)) {
                let text: Buffer | undefined;
                try {
                    text = (await readFileFromModOrHOI4(file))[0];
                } catch (e) {
                    logError(e);
                }
                texts.set(file, text);
            }
            return texts.get(file)?.includes(id) ?? false;
        };

        const lookupOrder = (source: MioCandidate) => uniq([...mioPaths(source.explicitDependencies), ...discovered]);
        const followed = new Set<string>();
        for (const { source, include } of includes) {
            const explicit = mioPaths(source.explicitDependencies);
            let found = source;
            for (const file of lookupOrder(source)) {
                if (file === source.filePath) {
                    continue;
                }
                session.throwIfCancelled();
                if (file !== this.file && !sources.has(file) && (explicit.includes(file) || await mentions(file, include))) {
                    await load([file]);
                }
                const candidate = file === this.file ? root : sources.get(file);
                if (candidate && getMioDefinitions(candidate.node).get(include)) {
                    found = candidate;
                    break;
                }
            }
            const key = `${found.filePath}\n${include}`;
            if (!followed.has(key)) {
                followed.add(key);
                includes.push(...includesOf(found, [include]));
            }
        }

        const mios = getMiosFromFile(root.node, this.file, {
            files: Array.from(sources.values(), source => ({ node: source.node, filePath: source.filePath, dependencies: lookupOrder(source) })),
            dependencies: lookupOrder(root),
            searchedEverySource: includes.length > 0 && await canSearchEverySource(),
        });
        const gfxDependencies = [
            ...[root, ...sources.values()].flatMap(source => source.explicitDependencies).filter(d => d.type === 'gfx').map(d => d.path),
            ...await getGfxContainerFiles(mios.flatMap(m => Object.values(m.traits)).flatMap(t => t.icon)),
        ];

        return {
            result: {
                mios,
                gfxFiles: uniq([...gfxDependencies, mioGFX, ideaGFX, exclusiveLinkGFX]),
            },
            dependencies: uniq([
                this.file,
                mioGFX,
                ideaGFX,
                exclusiveLinkGFX,
                ...gfxDependencies,
                // An include can be taken over by a file that is added or edited later.
                ...(includes.length > 0 ? [`${mioOrgDir}/*`] : []),
                ...requested,
            ]),
        };
    }

    public override toString() {
        return `[MioLoader ${this.file}]`;
    }
}
