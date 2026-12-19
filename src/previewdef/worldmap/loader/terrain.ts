import { CustomMap, DetailValue, Enum, SchemaDef } from "../../../hoiformat/schema";
import { FileLoader, convertColor, LoadResultOD, FolderLoader, loadMapDefinitions, mergeByNameWithDuplicateWarning } from "./common";
import { MapLoaderExtra, Terrain } from "../definitions";
import { LoadResult, LoaderSession } from '../../../util/loader/loader';
import { localize } from '../../../util/i18n';

interface TerrainFile {
    categories: CustomMap<TerrainCategory>
}

interface TerrainCategory {
    color: DetailValue<Enum>;
    naval_terrain: boolean;
}

const terrainFileSchema: SchemaDef<TerrainFile> = {
    categories: {
        _innerType: {
            color: {
                _innerType: "enum",
                _type: "detailvalue",
            },
            naval_terrain: "boolean",
        },
        _type: "map",
    },
};

export class TerrainDefinitionLoader extends FolderLoader<Terrain[], Terrain[]> {
    constructor() {
        super('common/terrain', TerrainFileLoader);
    }

    protected mergeLoadedFiles(fileResults: LoadResult<Terrain[], MapLoaderExtra>[], _session: LoaderSession): Promise<LoadResult<Terrain[], MapLoaderExtra>> {
        const { result: terrainMap, warnings } = mergeByNameWithDuplicateWarning(fileResults, 'first', (terrain, existingTerrain) => ({
            source: [],
            text: localize('worldmap.warnings.terraindefinedtwice', 'Terrain {0} is defined in two files: {1}, {2}.',
                terrain.name, terrain.file, existingTerrain.file),
            relatedFiles: [terrain.file, existingTerrain.file],
        }));

        return Promise.resolve({
            result: Object.values(terrainMap),
            warnings,
            dependencies: [this.folder + '/*'],
        });
    }

    public override toString() {
        return `[TerrainDefinitionLoader]`;
    }
}

class TerrainFileLoader extends FileLoader<Terrain[]> {
    protected async loadFromFile(): Promise<LoadResultOD<Terrain[]>> {
        return loadMapDefinitions<TerrainFile, Terrain>(this.file, terrainFileSchema, data =>
            Object.values(data.categories._map).map(v => ({
                name: v._key,
                color: convertColor(v._value.color),
                isNaval: v._value.naval_terrain ?? false,
                file: this.file,
            })),
        );
    }

    public override toString() {
        return `[TerrainFileLoader ${this.file}]`;
    }
}
