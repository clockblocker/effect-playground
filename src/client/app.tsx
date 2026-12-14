import {
	CustomCat,
	CustomWc,
	ReadFile,
	SearchFile,
} from "../shared/protocol.ts";
import { CopyForm } from "./forms/copy.tsx";
import { CountForm } from "./forms/count.tsx";
import { ReadFileForm } from "./forms/read-file.tsx";
import { SearchForm } from "./forms/search.tsx";

export function App() {
	return (
		<main className="panels">
			<ReadFileForm schema={ReadFile.Request} />
			<SearchForm schema={SearchFile.Request} />
			<CopyForm schema={CustomCat.Request} />
			<CountForm schema={CustomWc.Request} />
		</main>
	);
}
