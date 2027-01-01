// What is checked, grouped by the folder it needs. A check gives back { ok, got }: ok says whether the
// fixed behavior is there, so every check should be ok with the pull requests and most should not be
// on main.
import fs from "node:fs";
import path from "node:path";
import { sleep, until } from "./editor.mjs";

const text = value => String(value ?? "").replaceAll("\u00a0", " ").replace(/\s+/g, " ").trim();
const badges = () => Object.fromEntries([...document.querySelectorAll(".ev-node")].map(node => [node.dataset.id, [...node.querySelectorAll(".ev-badge")].map(badge => badge.textContent)]).filter(([, list]) => list.length));

/** WCAG contrast of lines, dots and texts with what is behind them, the lowest per selector. */
const contrasts = selectors => {
	const canvas = document.createElement("canvas");
	canvas.width = canvas.height = 1;
	const context = canvas.getContext("2d", { willReadFrequently: true });
	const pixel = layers => {
		context.clearRect(0, 0, 1, 1);
		for (const [color, opacity] of layers) {
			context.globalAlpha = opacity;
			context.fillStyle = color;
			context.fillRect(0, 0, 1, 1);
		}
		return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
	};
	const channel = value => (value /= 255) <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
	const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
	const page = getComputedStyle(document.documentElement).getPropertyValue("--vscode-editor-background").trim();
	const result = {};
	for (const [selector, property] of Object.entries(selectors)) {
		const found = [...document.querySelectorAll(selector)];
		const all = found.map(element => {
			const behind = [];
			let opacity = 1;
			for (let at = element; at; at = at.parentElement) {
				opacity *= Number(getComputedStyle(at).opacity);
				if (at !== element) {
					behind.unshift([getComputedStyle(at).backgroundColor, 1]);
				}
			}
			const under = [[page, 1], ...behind];
			const [high, low] = [luminance(pixel([...under, [getComputedStyle(element)[property], opacity]])), luminance(pixel(under))].sort((a, b) => b - a);
			return Math.round((high + 0.05) / (low + 0.05) * 100) / 100;
		});
		result[selector] = all.length ? Math.min(...all) : "none";
	}
	return result;
};
const bodyText = () => document.body.innerText.replaceAll("\u00a0", " ");

/** The color in the middle of every different picture that can be seen, with how often it is there. */
const pictureColors = async () => {
	const urls = new Map();
	for (const element of document.querySelectorAll("body *")) {
		const box = element.getBoundingClientRect();
		if (box.width <= 0 || box.height <= 0) {
			continue;
		}
		for (const url of [getComputedStyle(element).backgroundImage, element.tagName === "IMG" ? element.src : ""]) {
			for (const [match] of (url ?? "").matchAll(/data:image[^")]+/g)) {
				urls.set(match, (urls.get(match) ?? 0) + 1);
			}
		}
	}
	const colors = {};
	for (const [url, count] of urls) {
		const image = new Image();
		image.src = url;
		await image.decode().catch(() => undefined);
		const canvas = document.createElement("canvas");
		canvas.width = image.width || 1;
		canvas.height = image.height || 1;
		const context = canvas.getContext("2d");
		context.drawImage(image, 0, 0);
		const [r, g, b] = context.getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data;
		const known = { "213,170,24": "yellow", "38,90,200": "blue", "30,160,60": "green", "200,60,40": "red", "150,50,170": "violet" };
		const key = known[`${r},${g},${b}`] ?? `${r},${g},${b}`;
		colors[key] = (colors[key] ?? 0) + count;
	}
	return colors;
};

export function scenes(root, md) {
	const mod = name => path.join(root, "mods", name);
	const list = [];

	list.push({
		id: "times", folder: mod("times"), checks: [
			["#1112 decision times", async vs => {
				await vs.preview("common/decisions/t.txt", { ready: ".ev-badge" });
				const got = await vs.see(badges);
				const all = JSON.stringify(got);
				return { ok: /t_days/.test(all) && /20/.test(all) && !/\b0 ?d/.test(all), got };
			}],
			["#1112 event delays", async vs => {
				await vs.preview("events/t.txt", { ready: ".ev-chip" });
				const got = await vs.see(() => [...new Set([...document.querySelectorAll(".ev-chip")].map(chip => chip.textContent))]);
				const all = JSON.stringify(got);
				return { ok: /105/.test(all) && /wait/.test(all) && /30/.test(all) && /5 ?h/.test(all), got };
			}],
		],
	});

	list.push({
		id: "costs", folder: mod("costs"), settings: { "mdHoi4Utilities.localisationIndex": true }, checks: [
			["#1114 custom costs", async vs => {
				await vs.preview("common/decisions/costs.txt", { ready: ".ev-badge" });
				await until(async () => /power/.test(JSON.stringify(await vs.see(badges))), 8000);
				const got = await vs.see(badges);
				const all = JSON.stringify(got);
				return { ok: /pol power 25/.test(all) && /treasury 1\.5/.test(all) && !/"t_cost(_two)?"/.test(all), got };
			}],
			["#1112 and #1114 no label sticks out of its card", async vs => {
				const got = await vs.see(() => [...document.querySelectorAll(".ev-card")].flatMap(card => {
					const right = card.getBoundingClientRect().right;
					return [...card.querySelectorAll(".ev-badge")].filter(badge => badge.getBoundingClientRect().right > right + 0.5).map(badge => badge.textContent);
				}).concat(["checked"]));
				return { ok: got?.length === 1, got };
			}],
		],
	});

	list.push({
		id: "markers", folder: mod("markers"), checks: [
			["#1120 a #!localisation: line gives the texts", async vs => {
				await vs.preview("events/t.txt", { ready: ".ev-card" });
				const cards = () => vs.see(() => [...document.querySelectorAll(".ev-card")].map(card => card.innerText.replace(/\s+/g, " ")));
				await until(async () => /My title/.test(String(await cards())), 4000);
				const got = await cards();
				return { ok: /My title/.test(String(got)) && /OK/.test(String(got)), got };
			}],
			["#1120 Scan References adds the line", async vs => {
				await vs.closeAll();
				await vs.open("events/u.txt");
				await vs.command("mdhoi4utilities.scanreferences");
				const lines = await until(async () => {
					const all = (await vs.run("return vscode.workspace.textDocuments.find(d => d.fileName.endsWith('u.txt'))?.getText() ?? ''")).split(/\r?\n/);
					return all.some(line => line.startsWith("#!localisation:")) ? all.filter(line => line.startsWith("#!")) : undefined;
				}, 6000);
				const got = { lines, toasts: await vs.toasts() };
				return { ok: !!lines?.length && lines.every(line => !line.includes("\\")) && lines.some(line => line === "#!localisation:localisation/english/t_l_english.yml"), got };
			}],
		],
	});

	const windowParts = name => {
		const chosen = document.getElementById("folderSelector");
		if (chosen.value !== `containerwindow_${name}`) {
			chosen.value = `containerwindow_${name}`;
			chosen.dispatchEvent(new Event("change"));
		}
		const bar = 40;
		return [...document.getElementById(`containerwindow_${name}`).querySelectorAll("*")].filter(element => !element.firstElementChild && element.textContent.trim()).map(element => {
			const range = document.createRange();
			range.selectNodeContents(element);
			const box = range.getBoundingClientRect();
			return { text: element.textContent.replaceAll("\u00a0", " ").trim(), left: Math.round(box.left + scrollX), top: Math.round(box.top + scrollY - bar) };
		});
	};
	list.push({
		id: "corner", folder: mod("corner"), checks: [
			["#1119 a part above the window's corner", async vs => {
				await vs.preview("interface/t96.gui", { ready: "#folderSelector option" });
				const got = await vs.see(windowParts, "t_window");
				return { ok: got?.length === 1 && got[0].top >= 0 && got[0].left >= 0, got };
			}],
			["#1119 a part left of it", async vs => {
				await vs.see(windowParts, "t_far");
				await sleep(400);
				const got = await vs.see(windowParts, "t_far");
				const part = name => got.find(entry => entry.text === name) ?? {};
				return { ok: part("Far left").left >= 0 && part("Far left").top >= 0 && part("Inside").left >= 350 && part("Parked").left < 0, got };
			}],
		],
	});

	const extraSettings = separator => Object.fromEntries(Object.entries({
		"mdHoi4Utilities.decisionGfxFiles": ["custom/dec_setting.gfx"],
		"mdHoi4Utilities.focusOverlayGfxFiles": ["custom/overlay_setting.gfx"],
		"mdHoi4Utilities.inlayWindowGfxRoots": ["custom/inlay_setting"],
		"mdHoi4Utilities.technologyGfxRoots": ["custom/tech"],
	}).map(([key, value]) => [key, value.map(entry => entry.replaceAll("/", separator))]));
	const extraFiles = [["common/decisions/dec97.txt", 3], ["common/ideas/idea97.txt", 1], ["common/national_focus/focus97.txt", 7], ["common/technologies/tech97.txt", 1]];
	const extraPictures = async vs => {
		const got = {};
		for (const [file, expected] of extraFiles) {
			const focusTree = file.startsWith("common/national_focus/");
			// The shell has the checkboxes before the webview installs their listeners.
			await vs.preview(file, focusTree ? { ready: "#focustreeplaceholder [id^=focus_]" } : undefined);
			if (focusTree) {
				await vs.see(() => {
					for (const box of ["show-focus-overlays", "show-inlay-windows"].map(id => document.getElementById(id))) {
						if (box && !box.checked) {
							box.click();
						}
					}
					return true;
				});
			}
			await until(async () => ((await vs.see(pictureColors))?.yellow ?? 0) >= expected, 5000);
			got[file.split("/").pop()] = (await vs.see(pictureColors))?.yellow ?? 0;
		}
		return { ok: extraFiles.every(([file, expected]) => got[file.split("/").pop()] >= expected), got };
	};
	list.push({
		id: "extra", folder: mod("extra"), settings: { "mdHoi4Utilities.gfxIndex": true, ...extraSettings("/") }, checks: [
			["#1117 .gfx files outside interface/ with the index on", extraPictures],
			...(process.platform === "win32" ? [["#1117 the same with backslashes in the settings", async vs => {
				await vs.closeAll();
				await vs.set(extraSettings("\\"));
				return extraPictures(vs);
			}]] : []),
		],
	});

	list.push({
		id: "small-boxes", folder: mod("small-boxes"), checks: [
			["#1127 small boxes and slots of sub-technologies", async vs => {
				await vs.preview("common/technologies/test.txt", { ready: "[data-tech-id]" });
				const got = await vs.see(() => Object.fromEntries([...document.querySelectorAll("[data-tech-id], [data-subtech-id]")].map(element => {
					const window = element.querySelector("[data-window-name]") ?? element;
					return [element.dataset.techId ?? `sub ${element.dataset.subtechId}`, window.dataset.windowName];
				})));
				return { ok: got?.t_forced === "techtree_infantry_folder_small_item" && got.t_plain === "techtree_infantry_folder_item" && got["sub t_sub_a"] === "sub_technology_slot_1" && got["sub t_sub_b"] === "sub_technology_slot_0" && got["sub t_sub_d"] === "sub_technology_slot_2", got };
			}],
			["#1121 the technology toolbar in a narrow pane", async vs => {
				await vs.set({ "mdHoi4Utilities.technologyCountryIcons": true });
				await vs.preview("common/technologies/test.txt", { ready: "[data-tech-id]" });
				const [width, height] = await vs.size();
				await vs.resize(960, height);
				await sleep(700);
				const got = await vs.see(() => {
					const bar = document.querySelector(".toolbar-outer").getBoundingClientRect();
					const controls = [...document.querySelectorAll(".toolbar select, .toolbar input, .toolbar button")].filter(element => element.offsetParent).map(element => element.getBoundingClientRect());
					const tree = document.querySelector("[data-tech-id]").getBoundingClientRect();
					return { pane: innerWidth, controls: controls.length, tops: [...new Set(controls.map(box => Math.round((box.top + box.bottom) / 2)))], bar: Math.round(bar.bottom), lowest: Math.round(Math.max(...controls.map(box => box.bottom))), tree: Math.round(tree.top + scrollY) };
				});
				await vs.shot(`${vs.kind}-${process.platform}-${vs.name}-narrow-technology`);
				await vs.resize(width, height);
				return { ok: got.tops.length === 1 && got.lowest <= got.bar && got.tree >= got.bar, got };
			}],
		],
	});

	// Every preview that shows a picture of its own, with the number of different places it is in.
	const picturesOf = [["events/lv.txt", 1], ["common/decisions/lv.txt", 2], ["common/ideas/lv.txt", 1], ["common/characters/lv.txt", 1], ["common/technologies/lv.txt", 1], ["common/bop/lv.txt", 2], ["common/national_focus/lv.txt", 1], ["common/military_industrial_organization/organizations/lv.txt", 1], ["interface/zz_lv.gui", 1]];
	const textsOf = [["events/lv.txt", "lv.1.t"], ["common/decisions/lv.txt", "lv_dec"], ["common/ideas/lv.txt", "lv_idea"], ["common/characters/lv.txt", "lv_char"], ["common/technologies/lv.txt", "infantry_weapons_1"], ["common/bop/lv.txt", "lv_bop"], ["common/national_focus/lv.txt", "lv_focus"], ["common/military_industrial_organization/organizations/lv.txt", "lv_mio_trait"], ["interface/zz_lv.gui", "LV_GUI_TEXT"]];
	const short = file => file.split("/").slice(-2).join("/");
	const shows = (vs, part, ms) => vs.see(wanted => [document.body.innerText, ...[...document.querySelectorAll("[title]")].map(element => element.title)].join("\n").replaceAll("\u00a0", " ").includes(wanted), part, ms);

	list.push({
		id: "live", folder: mod("live"), checks: [
			["#1118 pictures with the default settings", async vs => {
				const got = {};
				for (const [file, expected] of picturesOf) {
					await vs.preview(file);
					if (file.startsWith("events/")) {
						await vs.f.hover(".event-picture-host", { timeout: 4000 }).catch(() => undefined);
					}
					await until(async () => ((await vs.see(pictureColors))?.yellow ?? 0) >= expected, 4000);
					got[short(file)] = (await vs.see(pictureColors))?.yellow ?? 0;
				}
				return { ok: picturesOf.every(([file, expected]) => got[short(file)] >= expected), got };
			}],
			["#1116 a category icon with a short name", async vs => {
				await vs.preview("common/decisions/short.txt", { ready: ".ev-card" });
				await until(async () => (await vs.see(pictureColors))?.blue, 4000);
				const got = await vs.see(pictureColors);
				return { ok: got?.blue >= 1, got };
			}],
			["#1115 the button that folds a category", async vs => {
				await vs.preview("common/decisions/lv.txt", { ready: ".dec-collapse" });
				const look = () => vs.see(() => {
					const icon = document.querySelector(".dec-collapse i");
					const glyph = getComputedStyle(icon, "::before");
					return { glyph: glyph.content === "none" ? "none" : glyph.content.codePointAt(1).toString(16), font: glyph.fontFamily.slice(0, 7), width: Math.round(icon.getBoundingClientRect().width), decisions: document.querySelectorAll(".dec-card-decision").length };
				});
				const got = [await look()];
				await vs.f.click(".dec-collapse");
				await until(async () => (await look()).decisions === 0, 3000);
				got.push(await look());
				await (await vs.frame()).click(".dec-collapse");
				await until(async () => (await look()).decisions === 1, 3000);
				got.push(await look());
				return { ok: got[0].glyph !== "none" && got[0].width > 8 && got[1].glyph !== got[0].glyph && got[1].glyph !== "none" && got.map(entry => entry.decisions).join() === "1,0,1", got };
			}],
			["#1111 percentages and their colors", async vs => {
				await vs.preview("common/ideas/percent.txt", { ready: '[class*="-mod-value"]' });
				const got = await vs.see(() => [...document.querySelectorAll('[class*="-mod-value"]')].map(value => `${value.parentElement.innerText.replace(/\s+/g, " ").trim()} (${([...value.classList].find(name => /-mod-(good|bad|neutral)$/.test(name)) ?? "none").split("-").pop()})`));
				const wanted = [/-6% \(good\)/, /\+10% \(bad\)/, /-35% \(good\)/, /-10% \(good\)/];
				return { ok: wanted.every(line => got?.some(entry => line.test(entry))) && got.filter(entry => /\+5% \(good\)/.test(entry)).length === 3, got };
			}],
			["#1123 lines and dots in both default themes", async vs => {
				const got = {};
				for (const theme of ["Dark Modern", "Light Modern"]) {
					await vs.theme(theme);
					await vs.preview("events/lv.txt", { ready: ".ev-edge" });
					const events = await vs.see(contrasts, { ".ev-edge": "stroke", ".ev-marker": "backgroundColor" });
					await vs.preview("common/decisions/lv.txt", { ready: ".dec-edge-structural" });
					got[theme] = { ...events, ...await vs.see(contrasts, { ".dec-edge-structural": "stroke" }) };
				}
				return { ok: Object.values(got).every(entry => Object.values(entry).every(value => value >= 3)), got };
			}],
			["#1124 the boxes for a number and a search in the dark theme", async vs => {
				await vs.theme("Dark Modern");
				await vs.preview("common/bop/lv.txt", { ready: "#bop-number" });
				const color = selector => vs.see(wanted => { const element = document.querySelector(wanted); return element && getComputedStyle(element).backgroundColor; }, selector);
				const got = { number: await color("#bop-number") };
				await vs.closeAll();
				await vs.command("mdhoi4utilities.openfocusiconcatalog");
				got.search = await color("#catalog-search");
				const dark = value => value && Math.max(...value.match(/\d+/g).slice(0, 3).map(Number)) < 90;
				return { ok: dark(got.number) && dark(got.search), got };
			}],
			["#1109 pictures that become known while the tree is open", async vs => {
				await vs.preview("common/national_focus/pictures.txt", { ready: "[id^=focus_]" });
				await until(async () => (await vs.see(pictureColors))?.yellow, 5000);
				const got = { start: await vs.see(pictureColors) };
				const waitFor = async (name, color) => {
					await until(async () => (await vs.see(pictureColors))?.[color], 9000);
					got[name] = await vs.see(pictureColors);
				};
				await vs.create("interface/lv_new.gfx", 'spriteTypes = {\n\tspriteType = { name = "GFX_lv_new" texturefile = "gfx/lv/new.dds" }\n}\n');
				await waitFor("a new .gfx file", "violet");
				await vs.set({ "mdHoi4Utilities.installPath": path.join(root, "game") });
				await waitFor("the game folder", "green");
				await vs.set({ "mdHoi4Utilities.userDataPath": path.join(root, "user"), "mdHoi4Utilities.modFile": path.join(mod("live"), "sub.mod") });
				await waitFor("a mod with a parent", "red");
				return { ok: got["a new .gfx file"]?.violet && got["the game folder"]?.green && got["a mod with a parent"]?.red && got["a mod with a parent"].yellow, got };
			}],
			["#1110 texts after an edit of the localisation file", async vs => {
				// The setting says that it needs a reload.
				await vs.closeAll();
				await vs.set({ "mdHoi4Utilities.localisationIndex": true });
				await vs.reload();
				const texts = "localisation/english/lv_l_english.yml";
				const got = {};
				for (const [file, key] of textsOf) {
					await vs.preview(file);
					const before = !!await shows(vs, `${key} ONE`, 8000);
					await vs.edit(texts, "ONE", "TWO");
					const from = Date.now();
					const after = !!await shows(vs, `${key} TWO`, 5000);
					got[short(file)] = before && after ? `${Date.now() - from} ms` : `before ${before}, after ${after}`;
					await vs.edit(texts, "TWO", "ONE", { save: true });
				}
				await vs.closeAll();
				return { ok: Object.values(got).every(value => / ms$/.test(value)), got };
			}],
			["#1128 names in the shortcut panel (light theme)", async vs => {
				await vs.theme("Light Modern");
				await vs.preview("common/national_focus/shortcuts.txt", { ready: "#shortcut-list [data-shortcut-index]" });
				await shows(vs, "Foreign Policy", 8000);
				const got = await vs.see(() => [...document.querySelectorAll("#shortcut-list [data-shortcut-index]")].map(item => {
					const name = [...item.querySelectorAll("div")].find(element => !element.firstElementChild && element.textContent.trim());
					const around = item.getBoundingClientRect();
					const plain = [...item.children].some(child => /rgb\(/.test(getComputedStyle(child).backgroundColor) && child.getBoundingClientRect().height >= around.height - 1);
					return { name: name.textContent.replaceAll("\u00a0", " "), cut: name.scrollHeight - name.clientHeight, plain };
				}));
				await vs.shot(`${vs.kind}-${process.platform}-${vs.name}-shortcuts`);
				await vs.theme("Dark Modern");
				return { ok: got?.length === 5 && got.every(entry => entry.cut <= 2 && entry.plain), got };
			}],
			["#1126 Korean texts", async vs => {
				await vs.set({ "mdHoi4Utilities.previewLocalisation": "Korean" });
				const got = {};
				for (const [file, wanted] of [["events/lv.txt", "대통령 선거가 열립니다"], ["common/national_focus/lv.txt", "국가 중점 과제"], ["common/ideas/lv.txt", "국가 정신"]]) {
					await vs.preview(file);
					got[short(file)] = !!await shows(vs, wanted, 8000);
				}
				await vs.shot(`${vs.kind}-${process.platform}-${vs.name}-korean`);
				await vs.set({ "mdHoi4Utilities.previewLocalisation": null });
				return { ok: Object.values(got).every(Boolean), got };
			}],
		],
	});

	const warningsOf = vs => vs.see(() => [document.querySelector("#warnings-container")?.innerText.replaceAll("\u00a0", " ") ?? "none"]);
	list.push({
		id: "unknown", folder: mod("unknown/mod107"), settings: { "mdHoi4Utilities.installPath": path.join(root, "game") }, checks: [
			["#1130 a focus that does not exist", async vs => {
				const got = {};
				for (const [file, wanted] of [["t.txt", "Prerequisite t_aa of focus t_b does not exist"], ["other.txt", "Mutually exclusive focus o_gone of focus o_b does not exist"], ["country.txt", "Prerequisite s_typo of focus s_next does not exist"]]) {
					await vs.preview(`common/national_focus/${file}`, { ready: "[id^=focus_]" });
					await until(async () => (await warningsOf(vs))[0].includes(wanted), 6000);
					const [warnings] = await warningsOf(vs);
					got[file] = [warnings.includes(wanted), warnings.split("\n").filter(line => /does not exist/.test(line)).length];
				}
				return { ok: Object.values(got).every(([there, count]) => there && count === 1), got };
			}],
			["#1130 the warning goes when the name is corrected", async vs => {
				await vs.preview("common/national_focus/t.txt", { ready: "[id^=focus_]" });
				await until(async () => /t_aa/.test(await warningsOf(vs)), 6000);
				const got = [/t_aa/.test(await warningsOf(vs))];
				await vs.edit("common/national_focus/t.txt", "t_aa", "t_a");
				await until(async () => !/does not exist/.test(await warningsOf(vs)), 6000);
				got.push(/does not exist/.test(await warningsOf(vs)));
				return { ok: got.join() === "true,false", got };
			}],
		],
	});

	list.push({
		id: "small texts", folder: mod("small texts"), checks: [
			["#1129 a file with a #!gui: marker opens on its own window", async vs => {
				await vs.preview("interface/a.gui", { ready: "#folderSelector option" });
				const got = await vs.see(() => document.getElementById("folderSelector").value);
				return { ok: got === "containerwindow_own_window", got };
			}],
			["#1129 the technology preview without the game", async vs => {
				await vs.preview("common/technologies/t.txt", { ready: "#preview-reload" });
				const got = text(await vs.see(() => document.body.innerText));
				return { ok: /Select HOI4 Install Path/.test(got) && !/UserError/.test(got), got };
			}],
			["#1129 the path of a picture", async vs => {
				await vs.preview("interface/a.gfx", { ready: ".spriteTypePreview" });
				const title = () => vs.see(() => [...document.querySelectorAll(".spriteTypePreview")].map(element => [element, ...element.querySelectorAll("[title]")].map(part => part.title).filter(Boolean).join(" / "))[0]);
				await until(async () => /icon\.dds/.test(await title()), 6000);
				const got = await title();
				return { ok: /my icon\.dds/.test(got) && !/file:|%20/.test(got), got };
			}],
			["#1129 the search box after a reload of the window", async vs => {
				await vs.preview("common/national_focus/one.txt", { ready: "#focus-searchbox" });
				await vs.f.click("#focus-searchbox");
				await vs.page.keyboard.type("UKR_Na", { delay: 30 });
				await sleep(9000);
				await vs.reload();
				const got = await vs.see(() => document.querySelector("#focus-searchbox")?.value, undefined, 30000);
				return { ok: got === "UKR_Na", got };
			}],
			["#1129 the focus tree report and its count", async vs => {
				await vs.closeAll();
				await vs.command("mdhoi4utilities.auditfocustrees");
				const report = await until(() => vs.run("return vscode.workspace.textDocuments.find(document => /focus/i.test(document.getText().slice(0, 200)) && document.isUntitled)?.getText()"), 15000);
				const got = String(report).split(/\r?\n/).filter(Boolean).slice(0, 8);
				return { ok: /Files with warnings: 1\. Warnings: 1\./.test(report) && !/1 (files|warnings|trees)/.test(report), got };
			}],
			["#1129 a mod file that is not there", async vs => {
				await vs.clearToasts();
				await vs.set({ "mdHoi4Utilities.modFile": path.join(root, "mods", "gone away.mod") });
				await vs.preview("events/e.txt");
				const got = await until(async () => { const all = await vs.toasts(); return all.length ? all : undefined; }, 8000);
				await vs.set({ "mdHoi4Utilities.modFile": null });
				return { ok: got?.some(line => /The mod file does not exist/.test(line) && !/file:|%20/.test(line)), got };
			}],
			["#1129 the file dialogs say what to pick", async vs => {
				const got = await vs.dialogTitles(["mdhoi4utilities.selecthoifolder", "mdhoi4utilities.selectmodfile"]);
				return { ok: got[0] === "Select the Hearts of Iron IV folder" && got[1] === "Select working mod", got };
			}],
			["#1129 Show Index Status", async vs => {
				await vs.clearToasts();
				await vs.command("mdhoi4utilities.showindexstatus");
				const got = await until(async () => { const all = await vs.toasts(); return all.length ? all : undefined; }, 5000);
				return { ok: got?.some(line => /No index build is running\./.test(line)), got };
			}],
		],
	});

	list.push({
		id: "restricted", folder: mod("restricted"), settings: { "security.workspace.trust.enabled": true, "security.workspace.trust.startupPrompt": "never" }, checks: [
			["#1108 Restricted Mode ignores the paths of the folder", async vs => {
				await vs.open("common/national_focus/a.txt");
				const status = async () => (await vs.statusBar()).filter(item => /first|second|no mod/i.test(item)).join(" / ");
				await until(async () => await status(), 8000);
				const got = { trusted: await vs.run("return vscode.workspace.isTrusted"), status: await status() };
				await vs.command("mdhoi4utilities.auditfocustrees");
				await sleep(4000);
				got.wrote = fs.existsSync(path.join(root, "elsewhere"));
				await vs.clearToasts();
				vs.command("mdhoi4utilities.selectmodfile").catch(() => undefined);
				got.pick = await until(async () => { const all = await vs.toasts(); return all.length ? all : undefined; }, 5000) ?? "a list";
				await vs.page.keyboard.press("Escape");
				return { ok: got.trusted === false && /first/i.test(got.status) && !/second/i.test(got.status) && !got.wrote && /Restricted Mode/.test(String(got.pick)), got };
			}],
			["#1108 the paths count once the folder is trusted", async vs => {
				await vs.clearToasts();
				await vs.command("workbench.trust.manage");
				await vs.page.click(".workspace-trust-editor .monaco-button:has-text('Trust')", { timeout: 10000 });
				const status = async () => (await vs.statusBar()).filter(item => /first|second|no mod/i.test(item)).join(" / ");
				await until(async () => /second/i.test(await status()), 10000);
				const got = { trusted: await vs.run("return vscode.workspace.isTrusted"), status: await status() };
				return { ok: got.trusted === true && /second/i.test(got.status), got };
			}],
		],
	});

	if (!md) {
		return list;
	}

	// The real mod. The numbers are printed for both builds, to compare them.
	const mdFiles = [["common/national_focus/05_russia.txt", "[id^=focus_]", 800], ["events/France.txt", ".ev-card", 300], ["common/decisions/05_CHI_decisions.txt", ".ev-card", 300], ["common/ideas/99_CHI_ideas.txt", ".ev-card, [class*='idea-card']", 50], ["common/characters/CHI.txt", "[class*='card']", 100], ["common/military_industrial_organization/organizations/MD_CHI_organizations.txt", "[class*='trait']", 10], ["common/technologies/infantry.txt", "[data-tech-id]", 20], ["common/bop/CHI.txt", "#bop-number", 1], ["interface/countrypoliticsview.gui", "#folderSelector option", 5], ["interface/MD_decisions.gfx", ".spriteTypePreview", 1000]];
	const drawn = () => {
		const urls = new Set();
		let places = 0;
		for (const element of document.querySelectorAll("body *")) {
			const url = element.tagName === "IMG" ? element.src : getComputedStyle(element).backgroundImage;
			if (/data:image/.test(url ?? "") && element.getBoundingClientRect().width > 0) {
				places++;
				urls.add(url);
			}
		}
		return { places, different: urls.size };
	};
	const sweep = async (vs, tag) => {
		const got = {};
		let ok = true;
		for (const [file, card, least] of mdFiles) {
			const from = Date.now();
			await vs.preview(file, { ready: card, ms: 60000 });
			const ms = Date.now() - from;
			let last;
			await until(async () => {
				const now = JSON.stringify(await vs.see(drawn));
				const same = now === last && !/"places":0/.test(now);
				last = now;
				return same;
			}, file.startsWith("events/") ? 1500 : 15000, 1200);
			const cards = await vs.see(selector => document.querySelectorAll(selector).length, card);
			const failed = vs.pageLogs().filter(line => /PAGE ERROR|UserError|TypeError/.test(line) && !/Can't find file/.test(line));
			got[file.split("/").pop()] = { cards, ...JSON.parse(last ?? "{}"), ms, ...(failed.length ? { failed } : {}) };
			ok &&= cards >= least && !failed.length;
			await vs.shot(`${vs.kind}-${process.platform}-${vs.name}-md-${tag}-${file.split("/").pop()}`);
		}
		return { ok, got };
	};
	list.push({
		id: "md", folder: md, checks: [
			["Millennium Dawn, one file of each kind, default settings", vs => sweep(vs, "default")],
		],
	});
	list.push({
		id: "md-indexes", folder: md, settings: { "mdHoi4Utilities.gfxIndex": true, "mdHoi4Utilities.localisationIndex": true }, checks: [
			["#1113 Cancel on the indexing", async vs => {
				await vs.closeAll();
				await vs.open("common/national_focus/05_russia.txt");
				await vs.command("mdhoi4utilities.preview");
				const button = vs.page.locator(".notification-list-item .monaco-button", { hasText: "Cancel" }).first();
				const found = await until(() => button.isVisible(), 20000, 20);
				await button.click({ timeout: 3000 }).catch(() => undefined);
				await sleep(5000);
				const lines = vs.log().split("\n").filter(line => /\[Index\]/.test(line)).map(line => line.replace(/^\S+ /, ""));
				const at = lines.findIndex(line => /cancel/i.test(line));
				await vs.clearToasts();
				await vs.command("mdhoi4utilities.showindexstatus");
				const status = await until(async () => { const all = await vs.toasts(); return all.length ? all : undefined; }, 5000);
				const got = { found, canceled: at >= 0, startedAgain: lines.slice(at + 1).filter(line => /build started/.test(line)).length, status };
				return { ok: found && at >= 0 && got.startedAgain === 0 && /canceled/.test(String(status)), got };
			}],
			["#1113 a preview starts it again, and the open one gets its names", async vs => {
				await vs.clearToasts();
				const name = () => vs.see(() => /Reign of Yeltsin|Yeltsin/.test(document.body.innerText));
				const before = !!await vs.see(() => [/Yeltsin/.test(document.body.innerText)]).then(answer => answer?.[0]);
				await vs.open("common/national_focus/05_poland.txt");
				await vs.command("mdhoi4utilities.preview");
				await sleep(1000);
				await until(async () => vs.log().split("\n").filter(line => /localisationIndex: build done/.test(line)).length, 60000, 300);
				await vs.open("common/national_focus/05_russia.txt");
				await vs.command("mdhoi4utilities.preview");
				const after = !!await until(name, 20000);
				return { ok: !before && after, got: { before, after } };
			}],
			["Millennium Dawn, one file of each kind, indexes on", vs => sweep(vs, "indexes")],
		],
	});
	const mapText = async (vs, region) => {
		await vs.see(() => {
			if (!window.e2eTexts) {
				window.e2eTexts = [];
				const original = CanvasRenderingContext2D.prototype.fillText;
				CanvasRenderingContext2D.prototype.fillText = function (value, x, y, ...rest) {
					const at = this.getTransform();
					window.e2eTexts.push([String(value), Math.round(at.d * y + at.f), this.canvas.clientHeight, this.canvas.height]);
					return original.call(this, value, x, y, ...rest);
				};
			}
			return true;
		});
		const frame = await vs.frame();
		await frame.selectOption("#viewmode", "strategicregion");
		await sleep(600);
		await frame.fill("#searchbox", String(region));
		await frame.press("#searchbox", "Enter");
		await sleep(1500);
		await vs.see(() => { window.e2eTexts.length = 0; return true; });
		const box = await (await frame.$("#main-canvas")).boundingBox();
		await vs.page.mouse.move(box.x + box.width / 2 - 4, box.y + box.height / 2);
		await vs.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 3 });
		await sleep(900);
		return vs.see(() => window.e2eTexts.slice());
	};
	list.push({
		id: "map", folder: md, checks: [
			["#1125 the hover box of a big strategic region", async vs => {
				await vs.closeAll();
				await vs.command("mdhoi4utilities.previewworld");
				await vs.see(() => document.querySelector("#viewmode")?.options.length > 1 && document.querySelector("#main-canvas"), undefined, 60000);
				await sleep(process.env.CI ? 20000 : 12000);
				const texts = await mapText(vs, 120);
				await vs.shot(`${vs.kind}-${process.platform}-${vs.name}-map-region`);
				const lines = texts.filter(([value]) => value.trim());
				const highest = Math.min(...lines.map(([, y]) => y));
				const got = { lines: lines.length, highest, lowest: Math.max(...lines.map(([, y]) => y)), canvas: lines[0]?.slice(2), first: lines.slice(0, 3).map(([value]) => value), more: lines.map(([value]) => value).filter(value => /more|\+ ?\d+/.test(value)).slice(0, 3) };
				return { ok: lines.length > 5 && highest > 0, got };
			}],
			["#1129 the map says when an ID does not exist", async vs => {
				const frame = await vs.frame();
				await frame.selectOption("#viewmode", "province");
				await frame.fill("#searchbox", "99999");
				await frame.press("#searchbox", "Enter");
				await sleep(500);
				const got = [await frame.evaluate(() => document.querySelector("#searchbox").validationMessage)];
				await frame.fill("#searchbox", "600");
				await frame.press("#searchbox", "Enter");
				await sleep(500);
				got.push(await frame.evaluate(() => document.querySelector("#searchbox").validationMessage));
				return { ok: got[0] === "ID 99999 does not exist." && got[1] === "", got };
			}],
			["#1122 the map's toolbar in a narrow pane", async vs => {
				const [width, height] = await vs.size();
				await vs.command("workbench.action.closeSidebar");
				await vs.resize(1000, height);
				await vs.command("workbench.action.splitEditorRight").catch(() => undefined);
				await sleep(300);
				await vs.command("workbench.action.joinAllGroups").catch(() => undefined);
				await sleep(1200);
				const got = await vs.see(() => {
					const bar = document.querySelector(".toolbar-outer");
					const outer = bar.getBoundingClientRect();
					const search = document.getElementById("searchbox").getBoundingClientRect();
					const actions = document.querySelector(".toolbar-actions").getBoundingClientRect();
					const boxes = [...document.querySelectorAll("#topbar select, #topbar input")].filter(element => element.offsetParent).map(element => element.getBoundingClientRect());
					const scrollbar = bar.offsetHeight - bar.clientHeight;
					return { pane: innerWidth, bar: Math.round(outer.height), scrollbar, scrolls: bar.scrollWidth - bar.clientWidth, lowest: Math.round(Math.max(...boxes.map(box => box.bottom)) - outer.top), search: [Math.round(search.left), Math.round(search.right)], actions: Math.round(actions.left) };
				});
				await vs.shot(`${vs.kind}-${process.platform}-${vs.name}-narrow-map`);
				await vs.resize(width, height);
				return { ok: got && got.lowest <= got.bar - got.scrollbar + 1 && (got.search[1] <= got.actions + 1 || got.scrolls > 0), got };
			}],
		],
	});

	return list;
}
