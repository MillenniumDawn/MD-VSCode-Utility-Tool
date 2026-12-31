import { HOIEvents, getEvents } from "./schema";
import { Dependency, LoadResultOD, LoaderSession, mergeInLoadResult } from "../../util/loader/loader";
import { parseHoi4File, resolveScriptVariables } from "../../hoiformat/hoiparser";
import { localize } from "../../util/i18n";
import uniq from "lodash/uniq";
import flatten from "lodash/flatten";
import { LocalisationFileLoader } from "../../util/loader/localisation";
import { LocalisationData } from "../../util/localisationIndex";
import { getGfxContainerFiles } from "../../util/gfxindex";
import { LanguageAwareContentLoader } from "../languageloader";

export interface EventsLoaderResult {
    events: HOIEvents;
    mainNamespaces: string[];
    gfxFiles: string[];
    /** The texts of the files that `#!localisation:` markers name, here and in the marked event files. */
    localizationDict: LocalisationData;
}

const eventsGFX = 'interface/eventpictures.gfx';

export class EventsLoader extends LanguageAwareContentLoader<EventsLoaderResult> {

    protected async loadContent(content: string, dependencies: Dependency[], session: LoaderSession): Promise<LoadResultOD<EventsLoaderResult>> {
        const eventsDependencies = dependencies.filter(d => d.type === 'event').map(d => d.path);
        const eventsDepFiles = await this.loaderDependencies.loadMultiple(eventsDependencies, session, EventsLoader);

        const node = resolveScriptVariables(parseHoi4File(content, localize('infile', 'In file {0}:\n', this.file)));
        const events = getEvents(node, this.file);
        const mergedEvents = mergeEvents(events, ...eventsDepFiles.map(f => f.result.events));
        
        const localizationDependencies = dependencies.filter(d => d.type.match(/^locali[sz]ation$/) && d.path.endsWith('.yml')).map(d => d.path);
        const localizationDepFiles = await this.loaderDependencies.loadMultiple(localizationDependencies, session, LocalisationFileLoader);
        const localizationDict = mergeLocalisation([
            ...eventsDepFiles.map(f => f.result.localizationDict),
            ...localizationDepFiles.map(f => f.result),
        ]);

        const gfxDependencies = [
            ...dependencies.filter(d => d.type === 'gfx').map(d => d.path),
            ...flatten(eventsDepFiles.map(f => f.result.gfxFiles)),
            ...await getGfxContainerFiles(flatten(Object.values(events.eventItemsByNamespace)).map(e => e.picture)),
        ];
        const gfxFiles = uniq([...gfxDependencies, eventsGFX]);

        return {
            result: {
                events: mergedEvents,
                mainNamespaces: Object.keys(events.eventItemsByNamespace),
                gfxFiles,
                localizationDict,
            },
            dependencies: uniq([
                this.file,
                ...eventsDependencies,
                ...mergeInLoadResult(eventsDepFiles, 'dependencies'),
                ...localizationDependencies,
                ...flatten(eventsDepFiles.map(f => f.dependencies)),
                ...gfxFiles,
            ])
        };
    }

    public override toString() {
        return `[EventsLoader ${this.file}]`;
    }
}

function mergeEvents(...events: HOIEvents[]): HOIEvents {
    return {
        eventItemsByNamespace: events.map(e => e.eventItemsByNamespace).reduce((p, c) => Object.assign(p, c), {}),
    };
}

function mergeLocalisation(files: LocalisationData[]): LocalisationData {
    const result: LocalisationData = {};
    for (const file of files) {
        for (const [language, texts] of Object.entries(file)) {
            result[language] = Object.assign(result[language] ?? {}, texts);
        }
    }
    return result;
}
