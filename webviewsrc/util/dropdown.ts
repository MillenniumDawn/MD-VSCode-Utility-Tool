import { Disposable, Subscriber, toDisposable } from "./event";
import { feLocalize } from "./i18n";
import { Checkbox } from "./checkbox";
import {
	BehaviorSubject,
	fromEvent,
	Observable,
	Subject,
	Subscription,
} from "rxjs";

const dropdowns: Dropdown[] = [];
export const numDropDownOpened$ = new BehaviorSubject<number>(0);

export function enableDropdowns() {
	dropdowns.forEach((s) => s.dispose());
	dropdowns.length = 0;

	const selects = document.querySelectorAll(".select-container > select");
	for (let i = 0; i < selects.length; i++) {
		const select = selects[i] as HTMLSelectElement;
		dropdowns.push(new Dropdown(select));
	}
}

// What the two dropdowns share: a click or Enter on the control opens the menu or closes the open
// one, and an open menu is counted in numDropDownOpened$ until it closes. A subclass says what the
// menu lists and what a pick does.
abstract class DropdownBase<E extends HTMLElement> extends Subscriber {
	private closeDropdown: (() => void) | undefined = undefined;

	constructor(
		readonly select: E,
		protected readonly multiSelection: boolean = false,
	) {
		super();
		this.addSubscription({ dispose: () => this.closeDropdown?.() });
		this.addSubscription(
			fromEvent<MouseEvent>(this.select, "mousedown").subscribe((e) => {
				e.preventDefault();
				this.select.focus();
				this.toggle();
			}),
		);
		this.addSubscription(
			fromEvent<KeyboardEvent>(this.select, "keydown").subscribe((e) => {
				if (e.code === "Enter") {
					e.preventDefault();
					this.toggle();
				}
			}),
		);
	}

	protected abstract getOptions(): Option[];

	protected abstract pick(options: Option[]): void;

	// Focus goes back to the control once the click that picked has finished.
	protected closeAndRefocus() {
		this.closeDropdown?.();
		setTimeout(() => this.select.focus(), 0);
	}

	private toggle() {
		if (this.closeDropdown) {
			this.closeDropdown();
		} else {
			this.open();
		}
	}

	private open() {
		this.select.classList.add("dropdown-opened");

		const dropdownMenu = new DropdownMenu(this.getOptions(), this.multiSelection);
		const dropdownMenuSubscriptions: Disposable[] = [dropdownMenu];

		dropdownMenuSubscriptions.push(
			toDisposable(dropdownMenu.options$.subscribe((options) => this.pick(options))),
		);

		dropdownMenuSubscriptions.push(
			toDisposable(
				dropdownMenu.close$.subscribe((isKey) => {
					if (isKey) {
						this.select.focus();
					}
					this.closeDropdown?.();
				}),
			),
		);

		this.closeDropdown = () => {
			this.closeDropdown = undefined;
			this.select.classList.remove("dropdown-opened");
			dropdownMenu.hide();
			dropdownMenuSubscriptions.forEach((d) => d.dispose());
			numDropDownOpened$.next(numDropDownOpened$.value - 1);
		};

		dropdownMenu.show(this.select);
		numDropDownOpened$.next(numDropDownOpened$.value + 1);
	}
}

class Dropdown extends DropdownBase<HTMLSelectElement> {
	protected getOptions(): Option[] {
		const options: Option[] = [];
		this.select.querySelectorAll("option").forEach((option) => {
			if (!option.hidden) {
				options.push({
					text: option.textContent ?? "",
					value: option.value,
					selected: option.value === this.select.value,
				});
			}
		});
		return options;
	}

	protected pick(options: Option[]) {
		const selectedOption = options.find((o) => o.selected);
		if (selectedOption) {
			this.select.value = selectedOption.value;
			this.select.dispatchEvent(new Event("change"));
		}
		this.closeAndRefocus();
	}
}

// What the closed combobox reads when nothing is selected. The default announces an empty set,
// which is right for a dropdown that picks things out of a list. A dropdown whose entries are
// *filters* means the opposite -- selecting none of them leaves every item on screen -- so it
// passes its own wording instead.
export interface DivDropdownLabels {
	empty?: string;
}

export class DivDropdown extends DropdownBase<HTMLDivElement> {
	public selectedValues$ = new BehaviorSubject<readonly string[]>([]);

	constructor(
		select: HTMLDivElement,
		multiSelection: boolean = false,
		private labels: DivDropdownLabels = {},
	) {
		super(select, multiSelection);
		// A BehaviorSubject replays its value to a new subscriber, so this also draws the empty selection.
		this.addSubscription(
			this.selectedValues$.subscribe((value) => {
				const options = this.getOptions(value);
				this.updateSelectedValue(options);
			}),
		);

		// If no explicit selection and single‑select mode, default to the first option.
		if (!this.multiSelection && this.selectedValues$.value.length === 0) {
			const first = this.getOptions()[0];
			if (first) {
				first.selected = true;
				this.selectedValues$.next([first.value]);
			}
		}
	}

	public selectAll() {
		const options = this.getOptions();
		const values: string[] = [];
		options.forEach((option) => {
			option.selected = true;
			values.push(option.value);
		});

		this.selectedValues$.next(values);
	}

	protected pick(options: Option[]) {
		this.selectedValues$.next(options.filter((o) => o.selected).map((o) => o.value));
		if (!this.multiSelection) {
			this.closeAndRefocus();
		}
	}

	protected getOptions(selectedValues?: readonly string[]): Option[] {
		if (selectedValues === undefined) {
			selectedValues = this.selectedValues$.value;
		}

		const options = this.select.querySelectorAll(".option");
		const optionForDropdownMenu: Option[] = [];
		options.forEach((option) => {
			if (!option.hasAttribute("hidden")) {
				const value = option.getAttribute("value");
				optionForDropdownMenu.push({
					text: option.textContent ?? "",
					value: value ?? "",
					// null and "" are different answers: no attribute means this list has no glyph
					// column at all, an empty one means this entry leaves its cell blank.
					glyph: option.getAttribute("data-glyph") ?? undefined,
					selected: value !== null ? selectedValues!.includes(value) : false,
				});
			}
		});

		return optionForDropdownMenu;
	}

	private updateSelectedValue(options: Option[]) {
		const selectedOptions = options.filter((o) => o.selected);
		const firstSelected = selectedOptions[0];
		const valueSpan = this.select.querySelector(
			"span.value",
		) as HTMLSpanElement;
		valueSpan.textContent =
			selectedOptions.length === 0
				? (this.labels.empty ?? feLocalize("combobox.noselection", "(No selection)"))
				: selectedOptions.length === options.length
					? feLocalize("combobox.all", "(All)")
					: selectedOptions.length > 1 && firstSelected !== undefined
						? feLocalize(
								"combobox.multiple",
								"{0} (+{1})",
								firstSelected.text,
								selectedOptions.length - 1,
							)
						: (firstSelected?.text ?? "");
	}
}

// glyph is the class list for a small shape drawn in front of the label, taken from the option's
// data-glyph attribute. undefined leaves the item as it was; "" reserves the space without drawing.
type Option = { text: string; value: string; selected: boolean; glyph?: string };
class DropdownMenu extends Subscriber {
	private writableOptions$: Subject<Option[]>;
	public options$: Observable<Option[]>;

	private writableClose$: Subject<boolean>;
	public close$: Observable<boolean>;

	private list: HTMLUListElement;
	private items: HTMLLIElement[] = [];
	private subscriptionWhenOpen: Subscription[] = [];

	constructor(
		private options: Option[],
		private multiSelection: boolean = false,
	) {
		super();
		this.list = this.createList();
		this.writableOptions$ = new Subject();
		this.options$ = this.writableOptions$;
		this.writableClose$ = new Subject();
		this.close$ = this.writableClose$;

		this.addSubscription({
			dispose: () => {
				this.list.remove();
			},
		});
	}

	public show(host: Element) {
		this.hide();
		const bbox = host.getBoundingClientRect();
		this.list.style.left = bbox.left + "px";
		this.list.style.top = bbox.bottom + "px";
		// The box can be narrower than its options, so the menu may be wider than the box.
		this.list.style.minWidth = bbox.width + "px";
		this.list.style.maxWidth = "400px";
		this.list.style.overflowWrap = "anywhere";
		this.registerEventHandlerWhenOpen(host);
		document.body.appendChild(this.list);

		const selectedOptionIndex = this.multiSelection
			? 0
			: Math.max(
					0,
					this.options.findIndex((o) => o.selected),
				);
		this.items[selectedOptionIndex]?.focus();
	}

	public hide() {
		this.list.parentElement?.removeChild(this.list);
		this.subscriptionWhenOpen.forEach((s) => s.unsubscribe());
	}

	private createList(): HTMLUListElement {
		const options = this.options;
		const list = document.createElement("ul");
		list.classList.add("select-dropdown");

		const items = this.items;

		for (const [i, option] of options.entries()) {
			const item = this.createDropdownItem(option, i, items);
			list.appendChild(item);
		}

		return list;
	}

	private createDropdownItem(
		option: Option,
		index: number,
		items: HTMLLIElement[],
	): HTMLLIElement {
		const item = document.createElement("li");
		item.setAttribute("role", "option");
		item.tabIndex = -1;

		if (this.multiSelection) {
			const checkbox = document.createElement("input");
			checkbox.type = "checkbox";
			checkbox.checked = option.selected;

			item.appendChild(checkbox);
			const checkboxItem = new Checkbox(checkbox, option.text, option.glyph);
			this.addSubscription(checkboxItem);

			fromEvent(checkbox, "change").subscribe(() => {
				option.selected = checkbox.checked;
				this.writableOptions$.next(this.options);
			});

			fromEvent<MouseEvent>(item, "click").subscribe((e) => {
				if (e.target === item) {
					checkbox.click();
				}
			});

			fromEvent<KeyboardEvent>(item, "keydown").subscribe((e) => {
				if (e.target === item && (e.code === "Enter" || e.code === "Space")) {
					e.preventDefault();
					checkbox.click();
				}
			});
		} else {
			item.textContent = option.text;
			const updateValue = () => {
				this.options.forEach((o) => (o.selected = false));
				option.selected = true;
				this.writableOptions$.next(this.options);
			};

			fromEvent(item, "click").subscribe(updateValue);

			fromEvent<KeyboardEvent>(item, "keydown").subscribe((e) => {
				if (e.code === "Enter") {
					e.preventDefault();
					updateValue();
				}
			});
		}

		fromEvent(item, "mouseenter").subscribe(() => {
			item.focus();
		});

		fromEvent<KeyboardEvent>(item, "keydown").subscribe((e) => {
			if (e.code === "ArrowDown" && index < items.length - 1) {
				const nextItem = items[index + 1];
				if (nextItem !== undefined) {
					e.preventDefault();
					nextItem.focus();
				}
			} else if (e.code === "ArrowUp" && index > 0) {
				const previousItem = items[index - 1];
				if (previousItem !== undefined) {
					e.preventDefault();
					previousItem.focus();
				}
			}
		});

		items.push(item);

		return item;
	}

	private registerEventHandlerWhenOpen(host: Element) {
		const closeDropdown = (escapeKey: boolean = false) => {
			this.writableClose$.next(escapeKey);
			this.hide();
		};

		this.subscriptionWhenOpen.push(
			fromEvent(window, "blur").subscribe(() => {
				closeDropdown();
			}),
		);

		this.subscriptionWhenOpen.push(
			fromEvent<MouseEvent>(window, "focusin").subscribe((e) => {
				if (
					!(
						this.list.contains(e.target as any) ||
						host.contains(e.target as any)
					)
				) {
					closeDropdown();
				}
			}),
		);

		this.subscriptionWhenOpen.push(
			fromEvent<MouseEvent>(window, "mousedown").subscribe((e) => {
				if (
					!(
						this.list.contains(e.target as any) ||
						host.contains(e.target as any)
					)
				) {
					closeDropdown();
				}
			}),
		);

		this.subscriptionWhenOpen.push(
			fromEvent<KeyboardEvent>(window, "keydown").subscribe((e) => {
				if (e.code === "Escape") {
					closeDropdown(true);
				}
			}),
		);
	}
}
