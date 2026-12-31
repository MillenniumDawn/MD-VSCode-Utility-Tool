// pictures.mjs <folder> <pattern>: prints the matching screenshots into the log, because the
// artifact store cannot be reached from everywhere.
import fs from "node:fs";
import path from "node:path";

const [folder, pattern] = process.argv.slice(2);
if (pattern && fs.existsSync(folder)) {
	for (const name of fs.readdirSync(folder).filter(file => new RegExp(pattern).test(file))) {
		const data = fs.readFileSync(path.join(folder, name)).toString("base64");
		for (let i = 0, part = 0; i < data.length; i += 6000, part++) {
			console.log(`PICTURE ${name.replaceAll(" ", "_")} ${part} ${data.slice(i, i + 6000)}`);
		}
	}
}
