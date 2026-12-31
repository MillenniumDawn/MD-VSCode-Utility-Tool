import { ContentLoader, Dependency, LoadResultOD } from "./loader";
import { LocalisationData, parseLocalisation } from "../localisationIndex";

/** The texts of one localisation .yml, whichever languages it holds. */
export class LocalisationFileLoader extends ContentLoader<LocalisationData> {
	protected override readDependency = false;

	protected async postLoad(content: string | undefined, _dependencies: Dependency[], error: unknown): Promise<LoadResultOD<LocalisationData>> {
		if (error || content === undefined) {
			throw error;
		}
		return { result: parseLocalisation(content) };
	}

	public override toString() {
		return `[LocalisationFileLoader ${this.file}]`;
	}
}
