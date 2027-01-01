Unreleased

v1.1.58

  Functionality:
- [ Previews ] Preview Localization offers Korean, so the previews can show the texts from `localisation/korean`. Issue #1103.
- [ Focus Tree Previewer ] The preview and Check All Focus Trees now warn when a `prerequisite` or `mutually_exclusive` names a focus that does not exist. They stay quiet while the game folder or a mod yours depends on cannot be found, since the focus may be in there. Issue #1107.

  Bugfixes:
- In Restricted Mode, the paths and file lists in the opened folder's own `.vscode/settings.json` are now ignored until you trust the folder. Before, a folder from somebody else could choose where the extension reads files and where it saves the focus tree report. Issue #1085.
- [ Focus Tree Previewer ] An open focus tree now shows new icons after you pick the game folder or another mod file, or add a .gfx file, instead of keeping blank or old ones until you reopen it. A picture replaced outside VS Code shows after the next edit of the tree. Issue #1086.
- [ Previews ] An open preview now shows a localisation text about a second after you edit it, instead of keeping the old one until you also edit the previewed file. Issue #1088.
- [ Previews ] Percentages such as `attack_bonus_against`, `send_volunteer_divisions_required` and everything in an `equipment_bonus` read as `+5%`, no longer as `+0.05`. Issue #1089.
- [ Previews ] Modifiers are now green when they help you: less division training time, fewer air accidents, cheaper equipment, more recruitable population. Many were colored the wrong way round. Issue #1089.
- [ Decision Previewer ] A time read from a variable now shows the variable's name, instead of `Runs 0d` or `0 day mission`, and a time or cost set by an `@constant` in the file shows its value. Issue #1090.
- [ Events Previewer ] The delay on an arrow is now complete: it shows the value of an `@constant`, the name of a variable, a delay that is only random, and hours written next to the days. Before, such a delay was missing or cut short. Issue #1090.
- [ Previews ] A label that is wider than its card, such as a variable's name or a long list of target countries, now wraps onto a second line instead of sticking out. Issue #1090.
- [ Indexing ] Cancel on the indexing notification now stops the indexing. Before, it started again at once. Opening a preview starts it again, and every open preview then shows its names and pictures. Issue #1087.
- [ Decision Previewer ] A decision with a custom cost now shows what it costs, such as `treasury 1.5, pol power 25`, instead of the name of that text. Hovering shows the name, and the search box finds both. Issue #1091.
- [ Balance of Power Previewer ] Two costs of one decision are now set apart with a comma. Issue #1091.
- [ Decision Previewer ] The button on each category card that folds its decisions is visible now. It is an arrow at the end of the title. Issue #1093.
- [ Decision Previewer ] A category whose icon is written with a short name, such as `icon = generic`, now shows its own icon instead of none or that of a decision. Issue #1094.
- [ Previews ] Icons from a .gfx file outside `interface/` are now also found with the GFX index on, when a setting, the `.mod` file or a `#!gfx:` marker names that file. Issue #1097.
- [ Previews ] With the GFX index off, which is the default, every preview now finds pictures in all .gfx files under `interface/`. Idea, decision, character, event, technology, balance of power and GUI previews only searched a few of them, so most of a mod's pictures were missing. Issue #1095.
- [ GUI Previewer ] Parts of a window above or left of its corner are shown. They were cut off or hidden under the toolbar, and some windows looked empty. Issue #1096.
- [ Decision Previewer ] A category card shows the whole custom GUI. Parts outside the window's own size were cut off.
- [ Events Previewer ] A `#!localisation:` line in an event file works again. The cards show the titles and option names of the file it names, also with the localisation index off. **Scan references** now finds these files in subfolders such as `localisation/english` too. Issue #1092.
- [ Technology Previewer ] The technology folder, name and country selectors stay in one row in a narrow editor pane instead of covering the tree. The row scrolls sideways like the toolbars of the other previews when it does not fit. Issue #1099.
- [ World Map ] In a narrow editor pane the scrollbar of the toolbar no longer covers the boxes, and the boxes get narrower first, so the search box stays clear of the buttons on the right. Issue #1098.
- [ Previews ] The lines that connect an event with its options and a category with its decisions are clearly visible in the default themes, and so are the dots in front of the options. The current search hit and the **Loop** badge are easier to read. Issue #1100.
- [ Previews ] The search box of the Focus Icon Catalog and the number box of the balance of power preview are dark in dark themes. The Show localisation checkbox of the balance of power preview lines up with the buttons next to it. Issue #1101.
- [ World Map ] The hover box of a big strategic region no longer runs off the top of the map. It lists the first 50 provinces and counts the rest, and it always starts where you can read it. The hover box of a state with resources no longer runs off the bottom. Issue #1102.
- [ Technology Previewer ] A technology with `force_use_small_tech_layout = yes` has the small box, and `sub_tech_index` picks the slot of a sub-technology, as in the game. Issue #1104.
- [ Technology Previewer ] The slot for a sub-technology is only drawn where there is one. Before, every infantry weapon in Millennium Dawn had the picture of a vehicle next to it. Issue #1104.
- [ Focus Tree Previewer ] Long names in the shortcut panel are no longer cut off. When the game's button picture is missing, the names get a plain background, so you can read them over the focus icons. Issue #1105.
- [ World Map ] Searching for an ID that does not exist now says so instead of doing nothing. Issue #1106.
- [ GUI Previewer ] A file with a `#!gui:` marker now opens on its own first window instead of on one of the other file. Issue #1106.
- [ Technology Previewer ] When the interface files of the game cannot be found, the preview now says that it needs them and which command picks the game folder. Issue #1106.
- [ Previews ] Text in a search box keeps its upper and lower case after the window is reloaded. Issue #1106.
- [ Indexing ] Show Index Status now says what is being indexed and how many files are done, without internal names. Issue #1106.
- [ Settings ] The file dialogs of Select HOI4 Install Path and Select Mod File now say what to pick. Issue #1106.
- [ Previews ] Warnings, messages and setting descriptions are corrected: the grammar, counts such as "1 files", and file paths, which are no longer shown as `file:///` addresses. Issue #1106.

v1.1.57

  Functionality:
- [ Focus Tree Previewer ] A large focus tree redraws in about half the time after an edit when the GFX index is off, because finding each icon no longer checks every .gfx file again.
- [ Decision Previewer ] Opening another decision file no longer rereads every decision category and scripted GUI in the mod.
- [ Previews ] Icons and portraits are converted for display in about half the time.

  Bugfixes:
- [ Focus Tree Previewer ] Syntax errors show the parser message and keep the last valid tree during edits. Reload retries the error page, and the warning clears when the file parses again. Issue #1065.
- [ Focus Tree Previewer ] Search and its match count appear before the condition selectors, so both stay visible when the two selectors are shown in a split editor. Issue #1062.
- [ Previews ] Localised text no longer shows colour codes, icon names, `\n` or `\"` as they are written in the file, and `$KEY$` shows that key's text. An icon beside a bare number is named in words, such as `command power 10`. Issue #1057.
- [ Previews ] Interface window previews no longer reload, and technology previews no longer redraw, when an edit changes nothing they show, such as an unrelated sprite in a .gfx file they use.
- [ Focus Tree Previewer ] Moving an inlay window in the focus file now moves it in the open preview too. Other edits to a tree with an inlay window also show faster, because they no longer send every icon again.
- [ Events Previewer ] Conditions, effects and arrows no longer show an internal `{event_target}` name, and events no longer get an `EVENT_TARGET` badge when the file names no scope. Issue #1058.
- [ Previews ] A condition or effect in a nested scope no longer starts with a stray dot, so a decision shows `random_owned_controlled_state` instead of `.random_owned_controlled_state`.
- [ Focus Tree Previewer ] Shortcut button names now wrap between words instead of in the middle of one. Without the game's button art, they use your theme's text color, so they are readable in a light theme. Issue #1063.
- [ Focus Tree Previewer ] The search box and condition dropdowns shrink in narrow previews to make room for the full result count. Issue #1062.
- [ MIO Previewer ] Organization and condition dropdowns shrink to leave room for the toolbar toggles. Long trace names are shortened in both previews, with the full name on hover.
- [ Previews ] Long names in focus tree and MIO previews are no longer printed over their neighbors. They wrap onto a second line and are cut short after that, and hovering still shows the full name. Issue #1066.
- [ Previews ] Technology zoom tooltips now translate in Russian, Korean and Chinese. Technology, GUI and GFX previews load their translation tables without console errors. Issue #1060.
- [ GUI Previewer ] Renaming or removing the window picked in the dropdown no longer leaves the preview blank. It now shows the first window instead. Issue #1059.
- The status bar now names the `.mod` file picked from your workspace when the window loads or the mod file setting is cleared, instead of saying `(No mod descriptor)` until you open a preview. Late results from checking a descriptor no longer replace newer status messages. Issue #1061.
- [ World Map ] An edit made while the map tab is hidden now shows when you come back to it, instead of the map keeping the old data until you press Refresh. Closing a map file you only read also no longer reloads the map. Issue #1064.

v1.1.56

  Bugfixes:
- [ MIO Previewer ] The toolbar toggles have space between them, instead of each label running into the next checkbox.
- [ Previews ] Large .gfx files are read in the background, so opening a focus tree that looks through them for an icon, or previewing one, no longer freezes the editor for over half a second. Issue #1041.
- [ Focus Tree Previewer ] A file of shared or joint focuses that ends with an extra closing brace is now read. The base game has one, so the Liangguang Incident branch was missing from its Chinese warlord focus tree. Issue #1038.

v1.1.55

  Functionality:
- [ World Map ] The editor stays responsive while the map works out what an edit to `map/definition.csv` changed. Issue #1014.
- [ MIO Previewer ] The warnings panel now names an organization whose `include` points at an organization that no file defines, which usually means a typo. It stays quiet when the game folder or a mod yours depends on cannot be found, since the target could be there. Issue #1016.
- [ Character Previewer ] Character files open much faster and use far less memory, because portraits now load as their cards scroll into view.
- [ Focus Icon Catalog ] Pictures for the icons on screen now load first when you scroll quickly through a large catalog, and icons you have already passed no longer hold them up. Issue #893.
- [ World Map ] The editor stays responsive while the map loads province borders and rivers. Closing the map stops that work early. Issue #951.
- [ MIO Previewer ] Military industrial organization previews open with less memory, and only read other organization files when an `include` needs them. Without one, editing another organization file no longer refreshes the preview. Issue #945.
- [ Previews ] Previews with thousands of pictures spend less time on bookkeeping while they load. Issue #892.
- [ Previews ] Large .gfx files open much faster and use far less memory, because pictures now load as you scroll to them. Issue #937.
- [ World Map ] The map uses much less memory for province shapes, both in the editor and in the preview. Issue #933.
- [ Focus Tree Previewer ] Every focus name now sits on a name bar as in game and wraps to fit it, clear of the mutually exclusive marker. The new Name bars toggle, on by default, replaces Custom titlebars. Issue #996.
- [ Localisation ] After a localisation file is added, changed or removed, the next start only reads the changed files again instead of all of them. Issue #942.
- [ Localisation ] The localisation index now only holds English and your preview language, so it builds faster and uses much less memory. Changing the preview language reads that language's files then. Issue #948.
- [ Events Previewer ] Event files with many pictures open faster. Each picture now loads the first time you hover its event, with a placeholder until it arrives. Issue #938.
- [ Previews ] Panning a preview and opening large character files do less repeated work, and card and graph previews no longer keep their first contents in memory after an edit. Issue #947.
- [ Previews ] Many edits to a previewed file now update picture-heavy previews with much less work, because they no longer send all of the pictures again. Issue #939.

  Bugfixes:
- [ Previews ] When the picture decoder cannot start, previews stop trying a new copy of it for every picture and decode the pictures directly, so a preview with many pictures opens much sooner. Issue #1013.
- [ MIO Previewer ] Saving an organization file without changing what the preview shows no longer redraws the whole preview, because its traits now come out in the same order every time. Issue #1017.
- [ Previews ] A preview showing a large animated picture, such as a strip with many frames, no longer freezes the editor for about a second while it cuts the frames. Issue #1026.
- [ Focus Tree Previewer ] Shortcut buttons no longer cover one another or clip long names, and the fold arrow sits under the list as in game. Issue #997.
- [ Previews ] When a sprite names a .png or .tga that does not exist and the preview shows the .dds of the same name instead, editing that .dds now updates the picture, and adding the missing .png or .tga later replaces the stand-in. Before, the old picture stayed for up to 10 minutes. Issue #1015.
- [ Previews ] Text you close without saving no longer comes back in previews after a restart.
- [ Previews ] A folder load that fails while combining results is retried instead of showing stale data. Issue #982.
- [ Focus Tree Previewer ] A failed rebuild no longer prevents retrying a layout change. Issue #983.
- [ Focus Tree Previewer ] Three or more mutually exclusive focuses in a row are now joined neighbor to neighbor, as in game. Before, extra lines ran through the names in between. Issue #1018.
- [ Focus Icon Catalog ] Ctrl+click reports when the editor cannot open an icon definition and offers to refresh. Issue #986.
- [ Focus Icon Catalog ] Page reloads and file refreshes share one running build and one pending refresh. Issue #987.
- [ World Map ] A syntax error in terrain or resource definitions shows a warning without reloading the folder on every check. Editing the file retries it. Issue #981.
- [ Previews ] The editor stays responsive while many pictures load in the browser version, or after the background image decoding has stopped working. Issue #894.
- [ Decision Previewer ] Four base game decision windows, such as Australia's cabinet trust, are now drawn. Their files leave out the last closing brace, which the game accepts but previews did not. Issue #1029.
- [ Previews ] Numbers written with a plus sign, such as `+0.10`, are now read. One of them used to keep the whole file from being previewed, including the base game's Ethiopian decisions. Issue #1034.

v1.1.54

  Functionality:
- [ Focus Tree Previewer ] Focus tree icons now resolve in parallel, so the icon styles arrive sooner. Issue #935.
- [ Previews ] Opening a large file in a preview uses less memory. Issue #946.
- [ Character Previewer ] Refreshing a character preview no longer re-reads every trait and modifier file, and no longer pushes other previews' files out of the cache. An edited trait file still shows on the next refresh. Issue #936.
- [ World Map ] An open world map uses much less memory once it has loaded. Issue #934.
- [ Previews ] Uncompressed DDS pictures decode faster. Issue #944.
- [ Character Previewer ] Opening a character preview, or refreshing it after a trait file changes, no longer pushes other previews' files out of the cache. Issue #960.
- [ Focus Tree Previewer ] Editing a large focus tree updates its preview faster. Issue #941.
- [ Focus Icon Catalog ] Saving several .gfx files or changing settings in quick succession no longer starts a full catalog reload for each change, only one more after the last. Issue #863.
- [ Focus Icon Catalog ] Ctrl+clicking an icon whose definition can no longer be found now says so and offers to refresh the catalog, instead of doing nothing. Issue #868.
- [ Focus Tree Previewer ] A focus tree render that is stopped early, such as when a newer edit replaces it, no longer keeps searching for inlay window sprites in the background. Issue #887.

  Bugfixes:
- [ Localisation ] The extension no longer writes an error to its output when the editor's language has no translation of its own, such as Korean with a region. A translation that is broken still does. Issue #869.
- [ Previews ] A file replaced with different content of a different size but the same modified time is now re-read after a restart instead of showing stale data. Issue #880.
- [ Previews ] When two folders link to the same directory, a directory walk now always picks the same path and warning, whichever one the disk resolves first. Issue #929.
- [ World Map ] Editing a province now updates the state, strategic region and supply area overlays when the map reloads, instead of leaving them unchanged. Issue #861.
- [ Previews ] After a preview fails to load a file, for example on a syntax error, refreshing it without an edit, such as by saving, no longer shows the file as it was before the error. Issue #975.

v1.1.53

  Bugfixes:
- [ World Map ] The world map no longer copies every message from its page into a debug string that release builds never print. Exporting a large map image no longer pays for that copy. Issue #940.
- [ Previews ] Files that write `-[PP]` inside a `meta_effect`, or a name with an apostrophe such as `FRA_d'estienne_d'orves_class`, now open instead of failing to parse. Issue #918.
- [ Previews ] Two links in the same folder that point at one place are now indexed the same way every time, instead of through whichever link the disk answered first. Issue #890.
- [ Previews ] A damaged index cache is now rebuilt instead of making the index fail to build every time. Issue #879.
- [ Previews ] If the folder for the index cache cannot be created at startup, the extension now tries again instead of giving up until the window is reloaded. Issue #878.
- [ Previews ] A mod or game folder that cannot be read now shows up as an error in the extension's output instead of passing for an empty folder. Issue #888.
- [ World Map ] Lines in `railways.txt` and `supply_nodes.txt` that start with `#` are no longer read as railways or supply nodes, and a malformed line now gives a warning with its line number. Issue #857.
- [ Focus Icon Catalog ] An icon whose texture changed no longer shows its old picture again after a refresh. Issue #864.
- [ Focus Icon Catalog ] Closing the catalog while it is still loading no longer logs errors. Issue #865.
- [ Focus Icon Catalog ] The catalog now says an icon name was copied only when it was, and tells you when it was not. Issue #866.
- [ Focus Tree ] The audit still checks your mod if the setting to include the base game is invalid. Only `true` includes the game files. Issue #949.

v1.1.52

  Bugfixes:
- Scan References and the focus tree audit now report an error instead of doing nothing when the editor fails to show their progress notification. Issue #870.

v1.1.51

  Functionality:
- [ Events Previewer ] The preview builds long chains of event calls faster.
- [ Technology Previewer ] Trees with many technology grids take less time to build.
- [ World Map ] Checking whether the states in a large supply area are connected takes less time.
- [ Ideas Previewer ] Following swaps takes less time when one idea can turn into many others.

  Bugfixes:
- [ Previews ] An unreadable DLC archive no longer hides the base game's focus icons or files from other DLCs.

v1.1.50

  Functionality:
- [ Previews ] Filtering large event and decision trees and collapsing decision tabs now take less time.
- [ Focus Tree Previewer ] Checking the layout of trees with long `relative_position_id` chains or many shared branches now takes less time.

  Bugfixes:
- [ Previews ] Idea, decision and character previews no longer warn twice about the same missing modifier format file or empty folder.

v1.1.49

  Bugfixes:
- [ Localisation ] Invalid host locale configuration now safely falls back to English. Issue #846.
- [ World Map ] Railway warnings now point to the correct railway when a province is missing or disconnected. Issue #814.
- [ File Listings ] Large folders and DLC archives no longer omit files when listings contain many entries. Issue #815.

v1.1.48

  Functionality:
- [ Pre-release Builds ] Pre-release updates now ship once a day when there are new changes, instead of after each merge.
- [ Focus Tree Previewer ] Search for a focus by the translated name on its card or by its ID. Issue #826.
- [ Mod Tools ] Removed the Run Mod Tool command and the Mod tools settings page. No mod ever shipped a tool, so the command never had anything to run. Issue #667.
- [ World Map ] The warnings report now lists the files involved, including both definitions when two regions use the same ID. Issue #827.
- [ Focus Icon Catalog ] Find an icon by its texture filename or path as well as its sprite name. Issue #828.

  Bugfixes:
- [ Decision Preview ] Selecting Custom GUI alone now shows only tabs with a custom GUI and their decisions. Issue #821.
- [ GUI Previewer ] Selecting a widget from an included GUI file now opens its definition in that file instead of jumping to the same position in the current file. Issue #822.
- [ GUI Previewer ] Hiding a child window no longer hides unrelated siblings with the same name or a shared prefix. Issue #823.

v1.1.47

v1.1.46

  Functionality:
- [ Focus Icon Catalog ] New Focus Icon Catalog shows every focus icon from the game, parent mods and the mod, with search and source filters. Click an icon to copy its GFX_ name, Ctrl+click to open its definition. Open it from the command palette, the title bar of a focus file or the focus tree preview toolbar; extra .gfx files can be added with the focusIconCatalogGfxFiles setting or a focus_icon_gfx list in the .mod file.
- [ Previews ] Hovering a card in the event or decision preview now dims the other cards and labels immediately instead of fading them, so large files respond faster. Issue #696.

  Bugfixes:
- [ GUI Previewer ] Windows without a matching GFX file no longer produce missing-file errors. Explicitly listed GFX dependencies are still checked.
- [ Indexes ] External edits, additions and deletions now refresh sprite, localisation, shared-focus and idea-swap indexes, including parent mods, game files and DLC archives. Issue #705.
- [ Indexing ] Creating, renaming or deleting folders now refreshes their indexed files, removing old paths and finding files in new locations. Issue #706.
- [ Indexing ] Changing the game installation or DLC loading setting now refreshes vanilla definitions without reloading the editor. Issue #709.
- [ Indexes ] Duplicate sprite names and localisation keys now use a consistent file order, including after reloading or editing files. Issue #708.
- [ Indexes ] Removing a duplicate definition restores the remaining sprite or localisation entry. Issue #707.
- [ Indexing ] Retrying failed or cancelled indexing no longer keeps entries for files deleted between attempts. Issue #711.
- [ Indexing ] Files that temporarily cannot be read are retried on the next index build, while successfully cached files remain available. Issue #710.
- [ MIO Previewer ] Organization files now load without false circular dependency errors. Includes across files retain inherited traits and warn about real circular includes. Issue #780.
- [ World Map Preview ] Province warnings stay attached to the right province after duplicate or malformed IDs are reassigned. Issue #781.
- [ MIO Previewer ] Trait availability requirements now appear separately from visibility and can be checked with the condition controls. Locked traits stay visible, including inherited and overridden traits. Issue #727.
- [ Previews ] Indexes now use the same file as previews when workspace folders contain matching paths. Issue #712.
- [ Build ] VSIX packages can now be built from worktrees whose folder names contain a UUID. Issue #759.
- [ Previews ] Documentation and backup files in script folders no longer cause parsing errors in decision and world map previews.
- [ Events Previewer ] Scan References now ignores documentation and backup files instead of reading them as events or localisation.
- [ Previews ] Event and decision calls inside a random = { chance = ... } or a while = { limit = { ... } } effect are discovered again and listed with their guard. The chance is shown as written, and a while reads as a repeating block instead of one guaranteed call. Issue #714.
- [ Loading ] Linked mod descriptors and install folders are now accepted as files and folders instead of being treated as missing. Dangling links are still rejected. Issue #769.
- [ Loading ] On Linux, reading a file no longer substitutes the open buffer of another file whose name differs only in case. Windows aliases still use the open buffer. Issue #718.
- [ World Map Preview ] Turning the supply-area setting on or off now updates an open world map in place, and Refresh keeps its controls and its data in the same mode. Issue #739.
- [ Events Previewer ] Event calls inside scope blocks such as every_country now show their limit conditions instead of appearing unconditional. The limit itself is no longer shown as an effect. Issue #716.
- [ Previews ] Variable-weight random_list branches now keep their effects and event links. Their weights are shown as written rather than guessed or discarded. Issue #715.
- [ Loading ] Files and folders reached through a symbolic link are now included in folder listings, so a mod reached through a junction is indexed in full wherever the native walk cannot run. Issue #719.
- [ MIO Previewer ] Trait bonus overrides now show icons for newly added bonus categories while keeping the inherited categories that still apply. Issue #728.
- [ MIO Previewer ] Include chains now keep inherited traits regardless of declaration order. Circular includes produce a warning instead of silently showing an incomplete tree. Issue #713.
- [ Decisions Previewer ] A targeted decision's target_root_trigger restrictions on the decision-taking country now show in the preview as their own condition panel and count in the conditions filter. Issue #758.
- [ World Map Preview ] Malformed province, state, strategic region and supply area IDs now produce warnings and keep their entries instead of crashing the preview or silently losing map data. Issue #721.
- [ World Map Preview ] Resource icons now update after their GFX definitions or textures change, without requiring a forced Refresh. Issue #737.
- [ Previews ] Statements inside a scope block or a hidden_effect no longer jump ahead of the statements written before them, so effect lists follow the order of the file. Issue #722.
- [ World Map Preview ] Province borders and adjacency lines now attach to the right provinces after duplicate or malformed province IDs are reassigned, instead of pointing at the old IDs. Issue #775.
- [ Loading ] Files inside DLC archives now appear in folder listings and index builds, including files in subfolders. Issue #717.

v1.1.45

  Bugfixes:
- [ MIO Previewer ] An override_trait can now clear inherited parameters such as relative_position_id or a bonus with delete_included_values. Issue #729.
- [ World Map Preview ] Adjacency lines now attach to the right provinces when province IDs skip numbers or are listed out of order. Issue #735.
- [ Decisions Previewer ] Targeted decisions now show their target_trigger restrictions and appear in the conditions filter. Issue #730.
- [ Image Preview ] DDS textures with padded rows now display their colors correctly. Issue #734.

v1.1.44

  Bugfixes:
- [ Previews ] Count conditions now read as minimum thresholds rather than exact counts. Issue #726.
- [ Previews ] A preview that cannot open now closes its empty tab and reports the error. Issue #740.
- [ World Map Preview ] Duplicate province warnings now show the ID assigned to each displaced province. Issue #738.
- [ Events Previewer ] Event calls now include months in their delay, adding them to days and hours. Issue #723.
- [ Image Preview ] Translucent premultiplied TGA colors no longer appear too dark. Issue #733.
- [ Balance of Power Preview ] Changing the decision GFX settings now refreshes icons in open previews. Issue #731.
- [ Image Preview ] Packed TGA colors and transparency now use their full range. Issue #732.
- [ World Map Preview ] Unknown province colors and missing region IDs no longer leave map loading stuck. Issue #703.
- [ World Map Preview ] Adjacency lines stay visible when the map wraps across the edge. Issue #736.
- [ World Map Preview ] River edits now refresh the drawn rivers along with their warnings. Issue #720.

v1.1.43

  Functionality:
- [ Previews ] Moving the pointer or keyboard focus from one card to the next in the event and decision previews no longer restyles every card on the canvas, so large event files respond faster. Issue #675.
- [ World Map Preview ] The world map prepares province borders faster when it opens. Issue #695.
- [ Focus Tree Previewer ] Focus tree icons fill in without drawing the rest of the tree again. Issue #664.
- [ Previews ] Opening one frame of a multi-frame sprite no longer builds the unused frames first. Issue #673.
- [ Previews ] Rapidly editing a previewed file now redraws once for the newest state instead of stacking a redraw per delivered change, and the redraw still forces a full reload when a dependency changed. Issue #670.
- [ Loading ] A warm index build where nothing changed no longer writes the index cache back, which saves a copy of the whole index on every unchanged reload. Issue #661.
- [ World Map Preview ] Each redraw of the world map now classifies province borders once instead of once per color, which makes redrawing a little faster. Issue #554.
- [ World Map Preview ] The world map prepares province borders a little faster when it opens. Issue #555.
- [ Focus Tree Previewer ] Search now shows the match count, reports when nothing matches, and updates when text is pasted or cut. A search restored on reopen is highlighted right away, and hits use the editor's find colors. Issue #547.
- [ Previews ] Loading many textures at once no longer fails the ones that were only waiting for a free decoder, and closing a texture view drops its decode if it has not started. Issue #674.
- [ World Map Preview ] Opening the world map uses less temporary memory while it builds province borders, and finishes them a little sooner. Issue #663.
- [ CI ] Share the identical Git helpers used by release scripts. Issue #562.
- [ Testing ] Load the four world map page modules in the module-load test. Issue #532.
- [ Testing ] Move the schema tests into the pure suite. Issue #565.
- Let shared navigation make preview cards keyboard-focusable. Issue #561.
- [ Focus Tree ] Avoid cross-row comparisons when checking focus overlaps. Issue #540.
- [ Testing ] Check world-map loader results with exact assertions. Issue #566.

  Bugfixes:
- [ Previews ] Cornered sprites with invalid border sizes no longer break previews or draw misaligned tiles. Issue #699.
- [ Previews ] Condition and effect text now preserves quotation marks and backslashes inside strings. Issue #725.
- [ Events Previewer ] Mean time to happen now adds days, months and years together instead of using only the first unit. Issue #724.
- [ Previews ] Opening a file with long comments no longer freezes balance-of-power preview detection. Commented-out initial values no longer enable the preview. Issue #702.
- [ World Map Preview ] Rivers no longer disappear when the map reloads. Issue #704.
- [ Build ] Packaging the extension no longer includes local scratch files kept under `.tmp/`. Issue #680.
- [ Previews ] Updating a focus tree or MIO organization now redraws the preview once instead of once more for every condition filter it refreshes. Issue #669.
- [ World Map Preview ] Hiding the map while it is loading now releases the loaded data after pending responses finish, instead of keeping it until the panel changes again. Issue #662.
- [ Previews ] Closing a preview during an update no longer starts follow-up work for the closed panel. Issue #672.
- [ Focus Tree Previewer ] A focus tree that takes too long to render, is replaced by a newer render, or has its preview closed now stops building in the background instead of finishing unseen. It also no longer shows "No focus tree." when the render was merely stopped. Issue #671.
- [ Build ] Building the extension from scratch is faster, while CI still checks production types. Issue #610.
- [ Previews ] Opening a folder that contains mods now activates their previews, just as opening a mod folder directly does. Issue #621.
- [ World Map Preview ] Panning and zooming with province edges shown no longer repeats the border search for sea crossings on every redraw. Issue #553.
- [ Loading ] On Linux, files in folders whose names differ only by case no longer use the wrong open document. Issue #634.
- [ Image Preview ] Grayscale TGA files with 16-bit pixels now keep their gray value and transparency when decoded. Issue #487.
- [ World Map Preview ] Province images with more than 65,536 distinct colors now stop loading with an error that says so, instead of using up the editor's memory. Issue #575.
- [ DDS ] Signed and floating-point texture channels outside the display range now clamp to its nearest endpoint instead of wrapping. Issue #529.
- [ Previews ] Replacing a dropdown while its menu is open now closes the old menu and restores canvas zoom correctly. Issue #635.
- [ CI ] Version checks now update their existing note even on pull requests with more than 30 comments, and workflow checkouts no longer retain their credentials. Issue #564.
- [ Previews ] Opening a mod workspace with only MIO organization files or `.gui` files under `interface/` now activates the preview button without opening another file first. Issue #481.
- [ CI ] The release workflow now gives the registry tokens only to the publish step, and no longer mistakes a fork's pull request for its own release or fix pull request. Issues #573, #574.
- [ Previews ] The idea, decision, event and character previews now refresh when you edit a `.gfx` file they use. The MIO preview now refreshes when an organization file is added or removed. Issues #479, #544.
- [ Previews ] A focus label, an inlay slot name or a text box `format` holding quotes, `<` or `</style>` can no longer add elements to a preview, and previews no longer submit forms. Issue #572.
- [ Previews ] Clicking a preview link can no longer copy a file into a hidden folder in your workspace, such as `.git` or `.vscode`. Issue #571.
- [ GFX ] A PNG texture that is interlaced or larger than the supported size is now skipped instead of decoded, so a small malformed file can no longer use up the editor's memory. Issue #570.
- [ CI ] Workflow warnings and notices now safely display multiline text without triggering extra workflow commands. Issue #577.
- [ Character Previewer ] Pressing Enter or Space on a trait pill now expands its details instead of opening the trait file; Ctrl/Meta navigation still works. Issue #548.
- [ Focus Tree Previewer ] Editing an inlay window's `.gui` file, or adding its missing sprite to a `.gfx` file, now refreshes an open focus tree. Before, the preview kept the old window until the focus file itself changed. Issue #608.
- [ DDS ] Legacy textures with unused bits before their color channels now show the correct colors. Issue #530.
- [ Cleanup ] The previews take their toolbar height from one place instead of four. Issue #557.
- [ Cleanup ] Parent mods, the mod registry and the index cache now share one rule for when two spellings of a path are the same folder. Issue #558.
- [ Cleanup ] Message placeholders, `else_if` and `else` conditions, and GUI icons and buttons each have one implementation instead of two. Issue #559.
- [ Cleanup ] The world map walks its provinces, states, regions, railways and supply nodes through one loop, and decides when edges, labels and rivers show through one check. Issue #560.
- [ Previews ] The character and idea previews no longer keep drawing the old cards under "No characters to show." or "No ideas to show." when an edit or a filter empties a long list that is still appearing. Issue #491.
- [ Cleanup ] The previews' dropdowns, the focus tree and MIO condition lists, and the in-place refresh of the MIO, technology and GFX previews each have one implementation instead of several. Issue #491.
- [ Cleanup ] The GFX, shared focus, localisation and idea swap indexes are built and kept up to date by one shared routine instead of four copies. A game `.gfx` file that fails to parse is now labeled `[Vanilla]` in the output, not `[Mod]`. Issue #489.
- [ Testing ] The GFX, shared focus and localisation index tests run without the editor and share one setup, and the behavior every index shares is tested once for all four. Issue #567.
- [ Testing ] File discovery and release-history tests now share their setup, and all idea swap tests run without the editor.
- [ Cleanup ] The DDS decoder, the focus tree's two condition lists and the in-place refresh of the technology and GFX previews each drop a leftover copy of their code. Issue #633.
- [ CI ] Release notes are worded by a free model again. The old free model was withdrawn, so every seeded bullet had fallen back to its pull request title. Issue #534.
- [ Testing ] Keep registry publishing tokens off the command line. Issue #578.
- [ Testing ] Keep index cache writes out of later tests. Issue #636.
- [ Build ] Keep agent scratch files out of extension packages. Issue #644.

v1.1.42

  Functionality:

- [ World Map Preview ] Opening the world map reads the province colors of `provinces.bmp` about four times faster. Issue #555.
- [ Performance ] Converting a DDS or TGA image for a preview now uses less temporary memory. The peak while the preview image is written out is unchanged. Issue #556.
- [ Focus Tree Previewer ] Checking all focus trees no longer freezes the editor while the trees are checked, Cancel works during the whole check, and the check uses less time and memory. Issues #537, #538, #539.

  Bugfixes:
- [ CI ] Empty release-note seeds no longer add placeholder text. Issue #535.
- [ Previews ] A dependency marker with spaces or tabs after its path now loads its file instead of being ignored. Issue #546.
- [ Previews ] A malformed `#!` marker line no longer stalls the editor, however long it is. Issue #576.
- [ Previews ] An unfinished quoted string containing backslashes no longer freezes the editor. Issues #569, #592.
- [ DDS ] A corrupt or unsupported image is no longer decoded twice. Issue #550.
- [ GFX ] The sprite filter now updates right away after a right-click paste or cut, instead of showing results for the old text. Issue #549.
- [ Performance ] An older failed or empty file read no longer removes the newer result after a file changes. Issue #552.
- [ Loading ] When one file fails while previews or file lists are loading, the rest of that batch is no longer read in the background after the failure. Issue #551.
- [ Technology Previewer ] New equipment files in the equipment folder and its immediate subfolders now refresh an open technology tree. Issue #545.
- [ DDS ] DXT5 textures no longer lose part of their soft edges. Half-transparent pixels beside fully clear or fully solid ones were drawn more transparent than the game draws them.
- [ DDS ] Textures saved as sRGB R8G8B8A8 no longer show too dark, and B4G4R4A4 textures now show instead of going missing.
- [ Previews ] A `count_triggers` block whose triggers are all `always = yes` now reads as met instead of never met.
- [ Previews ] Switching to or typing in a file that is not a `.txt`, such as a large localisation file, no longer scans its whole text to look for an event, technology, idea, character or balance of power preview. Only `.txt` files offer those previews now. Issue #488.

v1.1.41

  Functionality:

- [ Browser support ] The README explains how workspace access affects vanilla and DLC assets in vscode.dev. Issue #495.

- [ Mod Tools ] Mods can now ship tools of their own, run with the new Run Mod Tool command. They are off until you turn them on under Settings > Mod tools, only appear while their mod is open, and each mod gets its own settings page to choose which of its tools are shown. Mod tools are maintained by their mods, not by this extension: when one fails, the error says which mod team to report it to.
- [ MIO ] The MIO preview now shows its warnings like the focus tree does: a warnings list, markers on the traits involved and a button to copy them. It also warns about a parent that does not exist, is not above its trait, or a `parent` block needing more parents than it lists, and about `mutually_exclusive` traits that do not exist or are not on the same row. Shift+click a trait to trace its parent lines. Issue #512.
- [ Testing ] Add explicit read-only guards to the install-path provider. Issue #484.
- Remove no-op telemetry and stale exports. Issue #483.
  
  Bugfixes:
- [ CI ] Automatic checks for fixed bug reports now stop when the model takes too long, leaving unchecked reports open for the next run. Issue #493.
- [ Event Previewer ] [ MIO Preview ] Editing a file used by an open preview now refreshes it instead of showing cached content. Issue #490.
- [ Previews ] Filtering or collapsing a chain no longer forgets decisions or events already hidden along its arrows. Issue #492.
- [ World Map ] Supply nodes with leading spaces or tabs now load at the correct province and level. Issue #494.
- [ DDS ] PNG images saved with a .dds extension now show in previews and the DDS viewer instead of going missing. Issue #504.
- [ Focus Tree Previewer ] Overlap warnings now account for an `offset` triggered by `has_focus_tree` for the tree on screen, so a shared branch moved aside in one tree is no longer reported as colliding with that tree's own focuses. Issue #514.
- [ Focus Tree Previewer ] Shared focuses placed or unlocked relative to a `joint_focus` of the same file are now drawn at the right spot and no longer reported as overlapping, and a tree that imports the joint focus now shows the shared focuses that follow from it. Issue #515.
- [ Focus Tree Previewer ] Focuses under different `allow_branch` gates, such as flags set by rival events, are no longer reported as overlapping: mods stack alternative branches on the same spot, and only one of them is ever shown. Overlaps are still reported for focuses that can show without such a gate, for gates that test something in common, and for gates that start open, like `NOT = { has_completed_focus = X }`. Issue #516.
- [ Focus Tree Previewer ] In a file of shared focuses, focuses that no single `shared_focus` import brings in together are no longer checked against each other, so placeholder shared focuses that no tree uses stop raising overlap warnings. Issue #517.

v1.1.40

  Functionality:

- [ Balance of Power Previewer ] Added a preview for `common/bop` files that draws the game's own balance of power window from `powerbalanceview.gui`, with each balance of power's title and side icons. A slider and step buttons in the toolbar stand in for `add_power_balance_value`: the needle, the bar fill and the active range follow the value the way they do in game, and clicking a range opens it in the file. A file with several balances of power gets a dropdown to pick one, and overlapping or missing ranges are flagged. Issue #434.
- [ Balance of Power Previewer ] The balance of power window now lists the decisions of its `decision_category` the way the game does, each with its icon, name and cost, and clicking one opens it in its decisions file. A category with no decisions is flagged. Issue #442.
- [ Focus Tree Previewer ] The focus tree preview now shows the tree's `shortcut` blocks as the game's shortcut buttons in its lower left corner, with their localised name and the icon of their `target` focus, drawn from `nationalfocusview.gui`; clicking one scrolls to that focus, and the arrow beside them folds them away. Issue #439.
- [ Focus Tree Previewer ] Prerequisite lines are drawn with the game's own focus link textures, dashed for alternative prerequisites, instead of thin blue lines. With the `gui` focus tree layout the texture and its position come from `nationalfocusview.gui`. Issue #396.
- [ Focus Tree Previewer ] A new toolbar toggle lets you drag the continuous focus box into place; dropping it writes the new `continuous_focus_position` into the file, adding the line if the tree has none. Issue #438.
- [ Focus Tree Previewer ] A new Auditor section in the settings checks every focus tree file in the mod at once and gives one Markdown report of the warnings per file, ready to paste into a GitHub issue, and the focus tree preview has a button that copies the warnings of the tree on screen. Issue #444.
- [ Previews ] Toolbar buttons now sit in a fixed group at the right end of the toolbar, in the same order in every preview. Each icon shows what the button does, toggles look different when on, and tooltips say what a click does, or why a greyed-out button cannot be clicked. The mod file in the status bar now says "(cannot read)" when it cannot be read. Issue #446.
- [ Decision Previewer ] The "Collapse categories" checkbox is now two toolbar buttons, Collapse all categories and Expand all categories, and each one also resets any tab opened or closed from its own card. Issue #437.
- Errors from previews and file loading now appear in the HOI4 Modding output channel, not only in the developer console. Issue #370.
- [ Focus Tree Previewer ] With the gui focus tree layout, a focus grid whose `format` is `DOWN`, `LEFT` or `RIGHT` now previews the tree growing that way, prerequisite lines and mutually exclusive links included, instead of always top-down. Issue #399.
- [ Focus Tree Previewer ] With the focus tree layout set to `gui`, a focus tree preview now opens centred on the tree's `initial_show_position`, the way the game does, using `national_focus_center` from `nationalfocusview.gui`. Issue #400.
- [ Focus Tree Previewer ] With the focus tree layout set to `gui`, the continuous focus box now takes its size from `continuous_focus_window` in `nationalfocusview.gui` instead of always being 770 by 380. Issue #398.
- [ Focus Tree Previewer ] With the focus tree layout set to `gui`, the mutually exclusive link now also moves sideways with `exclusive_offset`, `exclusive_offset_left` and the x of `national_focus_exclusive_item` in nationalfocusview.gui. Issue #397.
- [ Focus Tree Previewer ] A new setting, Focus tree: prerequisite line colour, picks whether prerequisite lines are drawn blue, as for focuses not yet completed, or green, as for completed ones. Blue is the default. Issue #443.
- [ Idea Previewer ] A mod sets how a game modifier is shown in its ideas, decisions and character traits with files named in the new Modifier format files setting, or with a `modifier_format_files = { "common/my_modifier_formats.txt" }` list in its `.mod` file, written like `common/modifier_definitions`. Issue #453.
- [ Focus Tree Previewer ] A mod names the `.gfx` files that define its focus overlays in the new Focus overlay GFX files setting, or with a `focus_overlay_gfx = { "interface/goals_overlays.gfx" }` list in its `.mod` file, so a submod picks up the overlays of the mod it extends. Issue #448.
- [ Decision Previewer ] A mod names the `.gfx` files that define its decision icons in the new Decision GFX files setting, or with a `decision_gfx = { "interface/MD_decisions.gfx" }` list in its `.mod` file. Issue #449.
- [ Idea Previewer ] A mod names the image drawn for an idea whose `picture` does not resolve in the new Idea placeholder icon setting, or with an `idea_placeholder_icon = "gfx/interface/ideas/WIP_idea.dds"` line in its `.mod` file. Issue #450.
- [ Focus Tree Previewer ] A mod names the folders holding its focus inlay window sprites in the Focus inlay window GFX roots setting, or with an `inlay_window_gfx_roots = { "interface/scripted_gui" }` list in its `.mod` file. Issue #451.
- [ Character Previewer ] A mod names the keys it writes on its character traits that are not modifiers in the new Character trait structural keys setting, or with a `character_trait_structural_keys = { my_key }` list in its `.mod` file, so they stay off the trait cards. Issue #452.
- [ Build ] The build now rejects a method that no longer overrides anything and a parameter that is never read, so renaming a shared loader or preview method can no longer leave a stale copy behind unnoticed. Issue #376.
- [ World Map ] Share one skeleton between the state, supply area and strategic region loaders. Issue #375.
- Read feature flags through an accessor instead of mutable exports. Issue #377.
- Check the extension against the base game's layout and real mods in CI. Issue #457.

  Bugfixes:

- A parent mod path that points at the mod you have open no longer loads that mod a second time, which doubled load times. The mod file and parent mod path settings now say they belong in workspace settings. Issue #454.
- [ Parent mods ] A submod's `dependencies` now resolve when Windows keeps Documents in OneDrive, and when the game's user data folder can't be found at all a warning now says so and points at the `userDataPath` setting, instead of the parent mod's icons and text silently going missing. Issue #456.
- A preview no longer keeps showing an older version of the file when an edit arrives while the previous one is still loading. Issue #369.
- [ Focus Tree Previewer ] [ MIO Preview ] Changing several options in quick succession no longer leaves an older version of the tree on screen; the latest change always wins. Issue #367.
- Previews no longer re-check unchanged files over and over while one preview loads, which made opening large previews slower than needed. Issue #368.
- [ Focus Tree Previewer ] Focuses drawn on the same spot, or too close on one row, no longer get an overlap warning when their `allow_branch` conditions mean only one of them can ever be shown, such as alternatives gated on `has_country_flag = X` and `NOT = { has_country_flag = X }`, along with everything below them.
- [ Focus Tree Previewer ] The "Focus tree:" picker lists only a file's own focus trees and appears only when there is more than one. Shared focuses show inside the country's tree instead of as a separate `<Shared focuses>` entry. Issue #460.
- [ Focus Tree Previewer ] The mutually exclusive marker now sits on the focus name bars, in the gap between the two focuses, as it does in the game. The `<!>` is drawn in front of its line instead of the line showing through it. Issue #461.
- [ Focus Tree Previewer ] Inlay windows are drawn where the focus tree places them, instead of a screen height lower when their window is anchored to the bottom, and a ticked inlay now shows outside condition mode instead of staying hidden until its `visible` trigger is met. Issue #436.
- [ Focus Tree Previewer ] Ticking "Inlay windows" no longer stretches the toolbar: the inlay conditions dropdown lists only the conditions that change what the inlay shows, and both condition boxes keep a fixed width. Issue #436.
- [ Focus Tree Previewer ] Selecting inlay conditions now changes the inlay window's scripted images, such as the leader portrait in China's inlay; the first image was always shown before.
- [ Focus Tree Previewer ] Focus overlays now show in base-game focus trees, which define them in `interface/goals.gfx`, and a mod without `interface/goals_overlays.gfx` no longer logs an error for it on every render. Millennium Dawn's overlays need that file named in the new setting or the `.mod` file. Issue #448.
- [ Idea Previewer ] An idea whose `picture` does not resolve now shows the game's placeholder icon outside Millennium Dawn, instead of no icon. Millennium Dawn's own `WIP_idea.dds` placeholder needs to be named in the new setting or the `.mod` file. Issue #450.
- [ Idea Previewer ] Base-game modifiers such as `non_core_manpower`, `mobilization_speed` and `command_power_gain_mult` now show as percentages, and ones where less is better, such as `send_volunteers_tension` and `license_purchase_cost`, are coloured the way the game colours them. Issue #453.
- [ Character Previewer ] Base-game commander traits such as `trait_cautious` no longer show `leader_default_proximity_offset` as a modifier, and politician traits no longer show a `custom_modifier_tooltip` line. Issue #452.
- [ Decision Previewer ] A mod without `interface/MD_decisions.gfx` no longer logs an error for it, and editing a decision `.gfx` file refreshes an open decision preview. Millennium Dawn's decision icons that the GFX index cannot place need that file named in the new setting or the `.mod` file. Issue #449.
- [ Focus Tree Previewer ] Base-game focus trees with inlay windows no longer log a path warning for `interface/scripted_gui`, which only Millennium Dawn has; that folder is no longer the default. Issue #451.
- [ GFX ] Sprites defined as `progressBarType` now show, and a `.gfx` file whose last block is never closed, such as the game's own `powerbalanceview.gfx`, is read the way the game reads it instead of losing every sprite in it.
- [ Decision Previewer ] Clicking an element of a scripted-GUI window in a decision card now opens it in its `.gui` file, instead of jumping to an unrelated spot in the decision file.
- [ Decision Previewer ] A scripted-GUI window placed away from the top-left corner is no longer cut off on its right and bottom edges in its decision card. Issue #365.
- Icons and buttons that share a sprite but are drawn at different scales now each show their background at the right size, instead of all taking the size of the first one drawn. Issue #366.
- [ GUI ] Showing or hiding a container window no longer affects a sibling whose name starts with the same text, such as `battle` and `battleplan`. Issue #363.
- The "Select working mod" list now marks your current mod when the mod file setting is written in quotes, instead of listing it a second time as a workspace setting. Issue #455.
- When the same mod file appears more than once in the "Select working mod" list, the selected entries now keep a fixed order at the top instead of one that could change between VS Code versions. Issue #374.
- [ GFX ] Sprites whose texture width does not divide evenly by `noofframes` no longer lose pixels at the edge of each frame, and a `noofframes` of 0 or larger than the texture width no longer breaks the preview. Issue #371.
- DDS textures using the DX10 pixel format alongside extra flags now open correctly. Previously they were misread because the DX10 header was skipped, causing pixel data to be read too early. Issue #364.
- DDS textures with fewer than 8 bits per pixel, such as a 4-bit alpha mask, now show every pixel instead of repeating half of them. Issue #372.
- Grayscale (luminance) DDS textures now show at their real brightness instead of almost black. Issue #433.
- [ DDS ] BC7-compressed DDS textures are now identified as BC7 instead of BC6H, so the error shown for them names the right format. Issue #373.

v1.1.39

  Bugfixes:

- [ DDS ] A DX10 .dds texture whose pixel format carries extra flags besides FourCC now opens instead of failing with a "dxt10Header should be provided" error. Issue #364.
- [ Decision Previewer ] The "filtered out" count and tooltip on a bridged arrow now name only the decisions on that arrow's own path, instead of every decision the filter removed along other branches of the chain. Issue #362.
- [ Idea Previewer ] An idea whose chain continues into another category is no longer drawn a second time as a loose card in that category, so it is counted and found by search only once. Issue #361.
- Dates written without quotes, such as `date > 1936.1.1` or a `1939.1.1 = { ... }` history block, are now read whole instead of losing their day to a stray `.1` entry. Issue #360.
- [ World Map Previewer ] Province colours and the hover and selection highlights now line up with the border lines drawn around them, instead of sitting up to a couple of pixels up and to the left, most visibly with fast rendering on or when zoomed out. Issue #277.
- [ MIO Preview ] An `override_trait` in an organisation that uses `include` no longer changes that trait in the included organisation's own tree as well. Issue #248.
- [ DDS ] Opening a .dds or .tga file shows the texture again instead of a broken image icon.
- [ World Map Previewer ] Drawing province borders no longer slows down sharply as more provinces are on screen. Issue #230.
- The Preview button now appears or disappears as soon as you add or remove previewable content in a file, instead of only after switching tabs. Issue #239.
- Previews no longer fall back to older content when you keep typing while they are still updating; every preview now finishes one update before starting the next, as the focus tree already did. Issue #237.

- [ World Map Previewer ] A failed map data request now shows its error instead of leaving the preview stuck on the loading message. Issue #241.
- Index updates now wait for an overdue build to finish instead of changing the index while it is still being built. Issue #233.
- Editing or deleting localisation files now removes old entries from every language they contain, even when the filename does not name the language. Issue #235.
- Jumping to a vanilla file no longer asks which folder to copy it into when only one workspace folder is open. Issue #240.
- [ World Map Previewer ] A workspace setting whose value is not what the extension expects can no longer break out of a preview's page script; the world map and focus tree previews and the mouse-wheel setting now embed settings values safely. Issue #220.
- [ CI ] A merge landing after a release whose publish failed no longer opens a second release pull request for the same version, one that could never publish once the fix was merged and left the version stuck. Issue #222.
- [ World Map Previewer ] The warning for a state whose provinces all fail to resolve now reads "State 12 doesn't have valid provinces." instead of the garbled "State 12 in doesn't have valid provinces.". Issue #244.
- Changing a setting now repaints every preview that depends on it. The focus tree, MIO and GUI previews ignored settings changes entirely, and in the event, idea, decision and character previews the preview localisation and index settings redrew the page from a cache, so they appeared to do nothing. Issue #203.
- [ Technology Previewer ] The technology tree no longer paints a black backdrop on light themes, and [ MIO Previewer ] the MIO grid lines are no longer invisible there. Issue #203.
- Selecting a mod file or an install path now reports it when the setting cannot be saved, instead of showing the new one in the status bar as though it had been. Issue #203.
- Seven settings showed English text whatever the display language, and the two world map settings did not mention that the preview has to be reopened before they take effect. Issue #203.
- [ CI ] Webview state is now replaced instead of merged during testing. Issue #246.
- [ Testing ] Replace the assertion-free world map loader tests. Issue #243.
- Show the texture in the DDS/TGA viewer instead of a broken image icon.
- [ Testing ] Give the previewmanager context-keys fake the required displayName.
- [ Testing ] Isolate webview test listeners and fail on unexpected runtime errors. Issue #351.
- [ CI ] No changelog bullet: CI-only, nothing changes for users.

  Functionality:

- [ CI ] A changelog model that stalls can no longer hold up the release pull request for hours: bullets it has not reworded within a few minutes keep their pull request titles, and a large release now asks for a reply long enough to hold every bullet instead of falling back to one call per bullet. Issue #223.
- A preview no longer assembles its whole page for an edit that changes nothing on screen (a comment, whitespace) or that is applied in place; the page is only built when the panel needs to reload it, which matters most for a `.gfx` file whose textures are inlined. Issue #224.
- After an edit, the technology, event, decision, idea, character, MIO and GFX previews decide whether anything changed without first serialising the whole preview a second time, so a large file responds sooner after each pause in typing. Issue #225.
- [ World Map Previewer ] Rivers are drawn much faster: each river is prepared once and painted in one step instead of pixel by pixel on every redraw, so panning and zooming with rivers shown stays smooth. Issue #229.
- [ World Map Previewer ] The world map loads faster: while it is still arriving, the preview redraws a few times a second instead of on every frame, and the finished map still appears the moment the last piece arrives. Issue #231.
- [ World Map Previewer ] The world map loads faster and with less memory churn: tracing province borders no longer creates millions of short-lived objects and text keys along the way. Issue #228.
- [ Testing ] Texture decoding is now tested on DXT1, DXT3 and DXT5 files, on textures with mipmaps and on sizes that are not a multiple of four, the formats nearly every mod sprite uses. Issue #245.
- You can now right-click a file in the explorer or the editor and choose **Preview HOI4 file**, or press `Ctrl+Shift+Alt+V`. Issue #203.
- **Scan References** now shows how far it has got and can be cancelled, and says so when it fails instead of finishing silently. Issue #203.
- A preview that fails to render now offers a Retry button, so a passing problem no longer leaves a dead page until you edit the file or reopen the preview. Issue #203.
- "Can't preview this file" now names the folders each preview reads, such as `common/national_focus/*.txt`, instead of listing internal names. Issue #203.
- The extension is easier to find on the Marketplace: it is listed under Visualization, searchable for "hoi4", and no longer describes itself as being for "Heart of Iron IV". Issue #203.
- The extension is smaller to download and the previews are quicker to draw. The world map stops re-measuring its tooltip and rebuilding its supply overlays on every frame you move the mouse, exporting the map no longer copies the image three times on its way to disk, searching a focus tree only touches the nodes whose highlight changed, and the event and decision graphs lay their arrow labels out in one pass. Issue #200.
- [ World Map ] No user-facing changes; this is test-only work. Issue #242.
- [ CI ] Pass the release bot's client id instead of the deprecated app id. Issue #273.
- [ Testing ] Let webview tests assert what the page posts to the host. Issue #247.
- [ Focus Tree Previewer ] A new "Focus tree: layout" setting can take the focus tree's layout from the mod's `interface/nationalfocusview.gui` (falling back to parent mods and the game): focus spacing, the grid offset, where the icon, title bar, name and overlay sit in a focus, the ends of prerequisite lines, and the mutually exclusive link. The default "standard" layout is unchanged. Issue #276.

v1.1.38

  Bugfixes:

- [ CI ] A release the VS Code Marketplace answers with a server error is retried five, ten and fifteen minutes later, as Open VSX already was, instead of failing the release at once; the fix pull request a failed release opens now lists only the jobs that failed.
- After zooming a preview, the page could only be scrolled as far as the previous zoom level reached, so the bottom of a large focus tree was out of reach until something else redrew it. The scroll range now follows every zoom step. Issue #344.
- Version 1.1.37 is republished to the VS Code Marketplace after the previous release failed to reach that target.

v1.1.37

  Functionality:

- [ CI ] The extension package no longer ships developer files (contributor notes, lint and duplication configuration, stray log and temp files), and every CI job now has a time limit so a stuck publish cannot block later releases for hours. Issue #202.
- The extension's own interface — preview toolbars, filters, warnings and the settings descriptions — is now fully translated into Korean, Russian and Simplified Chinese, where the newer previews (characters, decisions, ideas, index status) had been showing English. Issue #191.
- Previews drop a malformed message from their own page instead of acting on it, the condition filters in the focus tree and MIO previews show a trigger as the text it is written as, and the loading page carries a content security policy like the finished preview. Issue #201.
- A DLC archive entry that claims an unreasonable size is refused before it is unpacked. Issue #201.
- Indexing and file listings read mod, game and DLC folders several directories at a time instead of one after another, and the DLC archives are checked together instead of one by one, so a large mod indexes and its previews open faster. Issue #200.
- Previews do less work on every refresh: an unchanged document is recognised without re-hashing it, effects are grouped under their conditions without rescanning, and translated text no longer rebuilds its placeholder pattern per message. Issue #200.
- [ World Map Previewer ] A folder of files such as `history/states` or the country files behind `common/country_tags` is read a few files at a time instead of all at once, so a large mod no longer holds every file in memory during a load, and a single file that cannot be read is skipped and listed under the map's warnings instead of failing the whole preview. Issue #193.
- Scan references on a mod with thousands of events no longer freezes the editor for minutes and no longer holds every event and localisation file in memory at once; an event or localisation file that cannot be read is now reported in the output log instead of being skipped silently. Issue #194.
- The trigger and effect evaluators behind every preview now have their own tests, so a wrong branch shown for an `if`/`else`, `NOT` or `count_triggers` block is caught before release. Issue #199.
- Checkbox labels are read through the input's label property with a document query fallback. Drag-panning coalesces mouse moves into one scroll per animation frame. Decision bridging memoises its traversal per removed node.
- Greyscale and colour-mapped TGA images now decode in the previews and the image viewer instead of being refused as unsupported.
- The decision preview can collapse its categories: a "Collapse categories" toggle in the toolbar folds every tab down to its category card, and a chevron on each card opens or closes that one on its own, so a large file can be folded up and read one tab at a time. Issue #272.
- The extension's settings are grouped into sections — Game and mod, Previews, World map, Indexes and performance — each its own page in the Settings editor, instead of one long list. Issue #335.

  Bugfixes:

- [ CI ] The GitHub release and its version tag are only created once the build reached the VS Code Marketplace or Open VSX, so a release that reached neither no longer burns its version number. Issue #197.

- A sprite whose name contains quotes or braces no longer breaks the page styling of the GUI, focus tree, technology and MIO previews that draw it. Issue #218.
- [ World Map Previewer ] A provinces or rivers BMP with a small, top-down, compressed or unusual-depth header is reported as a clear error instead of failing the preview or reading colours no province has. Issue #201.
- A mod key named `__proto__` or `constructor` no longer vanishes from a parsed file or from a MIO's trait list. Issue #201.
- [ World Map Previewer ] Exporting the map no longer leaves mouse handlers behind that made panning heavier after every export, hovering the selected province no longer paints the hover highlight over the selection, resource icons load once per map instead of on every progress update, and the warnings list is only rebuilt when the warnings change. Issue #200.
- Dragging to pan a preview scrolls once per frame instead of once per mouse event, and a decision chain routed through several hidden decisions is bridged without repeating the same walk. Issue #200.
- Closing VS Code while a DDS or TGA image is still being decoded no longer leaves that decode waiting forever, and a decode that hangs is abandoned after 30 seconds instead of stalling the preview that asked for it. Issue #195.
- An image decode worker that crashes while starting no longer logs a second "exited with jobs in flight" error after its jobs were already reported failed. Issue #190.
- An empty or comment-only localisation file no longer stops "Scan references" with a YAML error.
- [ CI ] A release no longer fails outright when Open VSX is briefly unavailable: the publish is retried for up to half an hour, and a fix pull request is only opened once that has given up too.
- The release run retries a transient Open VSX outage before opening a fix pull request, so a momentary service outage no longer triggers a fix pull request.
- The development toolchain installs cleanly again after a dependency update broke it. Dependency updates that are incompatible with the supported Node and Visual Studio Code versions are held back until those support windows move.
- With a filter selected, the decision preview kept dropping the "Not defined in this file" placeholder a surviving decision called, and the arrow with it; the placeholder now stays as long as something on the canvas points at it.
- The DDS and TGA image viewer now limits the files its page may load to the extension's own folder, like the other previews, instead of the whole workspace. Issue #317.
- A plain mouse wheel scrolls the focus tree, technology, MIO, event and decision previews again. It had zoomed instead, which shrank the tree until it fit the pane, took the scrollbar with it and left the wheel doing nothing. Zoom with Ctrl+wheel, the zoom buttons or the +/- keys, or set `mdHoi4Utilities.previewWheel` to `auto` or `zoom` to have the wheel zoom. Issue #336.

v1.1.36

  Functionality:

- Navigate preview definitions with Tab, Enter or Space. Issue #192.
- New `mdHoi4Utilities.parentModPaths` setting for submods: list the folders of the mods the workspace extends, and every preview and index reads shared files from them before falling back to the game install and DLCs, and a parent's own `replace_path` hides vanilla files the way it does in the game. The status bar mod item shows how many parents are active. Issue #291.
- Extension builds now type-check province map, loader and parser data without unsafe casts. Issue #52.
- Coverage reports now list every extension source file, including the activation entry point, instead of leaving out files no test imports. Issue #188.
- The mods named in the selected `.mod` file's `dependencies` are found through the launcher's mod registry and read as parent mods, so a submod no longer needs `mdHoi4Utilities.parentModPaths` on every machine it is checked out on. An entry in that setting still wins for the same mod, and a name the registry does not know is listed in the status bar tooltip. The new `mdHoi4Utilities.userDataPath` setting points at the game's user data folder when it is not found automatically. Issue #292.
- The `.mod` dependencies are read again when a workspace folder is added or removed, the status bar tooltip follows the names that stopped or started resolving, and a `mod` folder with a `dlc_load.json` inside the workspace itself is never taken for the game's user data folder, so a checked-out repository cannot point the parent mods at an arbitrary folder. Issue #292.
- [ CI ] The release pull request and the publish are one workflow, so a push to main is one run in the Actions list, and one manual run either publishes the pending version or opens the release pull request with the bump size you pick.
- [ CI ] Release v1.1.35 failed to publish.
- [ CI ] The release pull request and the publish are one workflow, so a push to main is one run.
- Rewrite the README as a user-facing page: what each preview does, no release internals.
- [ World Map Previewer ] The country colour set pans and zooms smoothly on a full-size map. Each province's owner colour was searched through every country tag on every redraw; the table is now built once per redraw. Issue #214.
- [ World Map Previewer ] State, strategic region and supply area labels no longer stall panning on a full-size map. The province under each label was searched through every province on every redraw; provinces are now indexed by position once per map load. Issue #215.
- [ World Map Previewer ] The warnings colour set and the hover tooltip no longer stall panning on a map with many warnings. Every province used to be checked against every warning on every redraw; warnings are now indexed by province, state, strategic region, supply area and river once per map load. Issue #216.
- [ Focus Tree Previewer ] Refreshing a focus tree or decision preview no longer re-reads every file under `interface/` each time: the window names and sprites each file defines are remembered between refreshes, and the search stops as soon as the ones the preview needs are found. Issue #178.
- Opening a large DDS or TGA texture uses far less memory: the decoded image is handed to the viewer as raw bytes instead of being embedded in the page as base64 text. Issue #176.
- [ Focus Tree Previewer ] Focus tree, technology tree and MIO previews position each node and connection line directly on the element instead of through a one-off CSS rule, so a large tree ships far less CSS and opens faster. Issue #179.
- An error inside a focus tree or MIO preview control (tree selector, condition filters, completed-focus checkboxes, the in-place refresh) is now logged and reported instead of being silently lost. Issue #181.
- [ CI ] The integration tests run against a pinned VS Code version that is cached between runs, so a pull request no longer downloads the latest release every time or turns red when VS Code ships a regression. Issue #183.
- [ CI ] A pull request builds and type-checks the extension once instead of twice: the integration smoke test now runs in the same job as the unit tests, against the packaged build. Issue #184.
- [ CI ] Every release and version-check job now runs on the same pinned Node version as the tests, read from one `.nvmrc`, instead of whatever the GitHub runner image happens to ship. Issue #185.
- [ CI ] Every pull request is now checked for test coverage on the lines it changes, on top of the whole-suite thresholds, which have been raised to the real figures. Issue #187.

  Bugfixes:

- Closing a preview panel now releases everything the preview subscribed to on it, so a closed preview no longer keeps its cached data alive for as long as the panel object lives. Issue #180.
- The image cache now counts the base64 data of each image and the split frames and tiles of each sprite towards its 128 MB limit, and sprites have a byte limit of their own, so memory is released when the limit is reached instead of growing to several times that. Issue #177.
- Preview and world map panels can now only load the extension's own files, not files from the opened mod folder, closing a way for a crafted mod to run scripts inside a preview. Issue #175.
- An event file with a `#!localisation:` dependency comment failed to preview: the localisation file was loaded and then rejected as "not iterable". Its keys now reach the event titles and descriptions again. Issue #85.
- Opening a DDS or TGA file whose header claims an absurd size (for example 65535x65535) no longer freezes or crashes the extension: the image viewer now refuses it with a message instead of trying to allocate gigabytes of pixels. Issue #174.
- A focus id, MIO trait id, GUI window name or country tag containing `</script>` can no longer break out of the preview page or inject markup into it: the focus tree, MIO, GUI and technology previews now escape their data the way the other previews already did. Issue #209.
- A misspelled or empty folder in `mdHoi4Utilities.technologyGfxRoots` or `mdHoi4Utilities.inlayWindowGfxRoots`, an interface `.gui` or `.gfx` file that fails to parse, a broken `00_titlebar_styles.txt` or a failed idea-swap index now leave a message naming the file or folder in the HOI4 Modding output channel, instead of silently missing icons or windows. Issue #182.
- A GUI container-window name or technology folder name containing quotes or angle brackets can no longer break out of the folder selector or inject markup into the GUI and technology previews. Issue #210.
- A truncated or corrupt provinces.bmp, rivers.bmp or TGA texture is reported with a readable message instead of an internal read error or a garbled image. Issue #189.
- A MIO trait token or a localisation value containing quotes or angle brackets can no longer inject markup into the MIO and technology previews. Issue #211.
- [ CI ] A merged pull request labelled bug, or one closing an issue labelled bug, is now filed under Bugfixes in the release changelog instead of always landing under Functionality. Issue #212.
- [ Focus Tree Previewer ] Ticking a completed-focus checkbox on a large tree no longer freezes the preview for seconds; the completed-focus conditions are indexed once per redraw instead of rescanned for every focus. Issue #213.
- [ CI ] Installing the project's dependencies from source no longer ends with a warning about unreviewed install scripts. Issue #90.
- A preview that failed with something other than a proper error no longer shows a blank "Error: Error"; the value that was thrown is shown instead. A YAML file that cannot be parsed now reports the error at the line in your file rather than in an internally rewritten copy, and a "Can't find file" error keeps the underlying reason attached. Issue #186.

  Bugfixes:

- [ World Map ] Exporting a map writes the image only once, even if the webview repeats its response, and failed exports can be retried. Issue #196.

  Bugfixes:

- Treat changes to `.vscodeignore` as extension changes that trigger a release. Issue #198.
- [ CI ] A local `npm test` no longer runs tests for source files that were deleted: the compiled test output is purged before every compile, so a local run covers the same code CI does. Issue #217.

  Bugfixes:

- [ World Map ] Province definitions with color zero no longer produce duplicate provinces or missing-definition warnings. Issue #166.

v1.1.35

  Functionality:

- New extension icon: the Millennium Dawn logo with "HOI4 Utilities", shown on the Marketplace, Open VSX and the README.
- New extension icon.

v1.1.34

  Functionality:

- [ CI ] Actually publish to Open VSX, and give each publish target its own job.
- A plain mouse wheel zooms the previews again.

  Bugfixes:

- A plain mouse wheel zooms the previews again. Zoom moved to Ctrl+wheel so that a two-finger trackpad swipe could scroll the canvas, which left desktop users with no wheel zoom at all; the wheel now scrolls only when the gesture came from a trackpad, and the new `mdHoi4Utilities.previewWheel` setting forces it either way. Ctrl+wheel, the zoom buttons and the +/- keys are unchanged. Issue #250.
- The extension is now actually published to Open VSX. Publishing there quietly skipped itself when its access token was missing, and the release still reported success, so nothing ever reached the registry.
- [ CI ] Fail the build when the test sources do not type-check. The step that compiles them reported success no matter what the compiler said, so a broken build could be released. Issue #173.
- [ CI ] Run the test suite on Windows. `npm test` found no test files there and stopped before the first one.

v1.1.33

  Functionality:

- Pan the previews with the trackpad and zoom with buttons or the +/- keys. Issue #250.
- Read one DLC zip entry without reading the whole archive. Issue #172.
- [ CI ] Refuse a package.json version that is not a plain three-part number, so release automation cannot be made to run it as code. Issue #170.
- Refuse mod-relative paths that escape the mod, and ignore path settings in untrusted workspaces. Issue #168.
- [ GFX ] Open large .gfx files without loading every texture at once or repeating a shared texture for each sprite. Issue #171.
- Show the technology tree from a chosen country's point of view, with that country's own technology icons. Issue #256.
- Escape mod-supplied ids before they reach the preview HTML. Issue #169.
- There is now a pre-release channel. Every push to `main` is built and published to the Marketplace and Open VSX automatically, so "Switch to Pre-Release Version" in the extension view gets you the newest build without waiting for a release.
- [ CI ] Publish a pre-release build to both registries on every push to main.
- Releases and pre-releases on GitHub are now published by the Millennium Dawn release bot rather than a generic actions account.
- [ CI ] Publish releases and pre-releases as the Millennium Dawn release bot.

v1.1.32

  Functionality:

- Reject preview copy targets that escape the workspace through symlinks (#205). Issue #205.
- [ World Map ] Adjacency rows with an empty type or rule column are now kept instead of being discarded. The world map previously showed only a handful of adjacencies because most vanilla rows leave those columns empty. Issue #232.
- Deleting a .gfx file no longer removes a GFX_* entry that another .gfx file still defines, so the preview keeps the correct sprite when two files declare the same name and one is deleted. Issue #234.
- [ Previewer ] Stop assigning webview html after the panel is disposed (#236). Issue #236.
- Fix the idea, event, character and decision previews showing nothing but a toolbar, and make character trait pills readable.

v1.1.31

  Functionality:

- Add a character preview showing portraits, roles and the modifiers each trait grants. Issue #8.
- [ World Map ] Split the world map renderer into per-layer modules. Issue #53.
- Tell a reporter when their bug is filed against an outdated extension version. Issue #149.
- [ Testing ] Cover the world map sub-loaders' merge and validation paths. Issue #88.
- [ Build ] Update @types/mocha to ^10 and move rxjs to 7. Issue #47.
- The MIO preview's toolbar no longer has its scrollbar drawn across the dropdown, and it remembers the show grid toggle.
- Close outdated-version bug reports whose fix already shipped, judged by a model. Issue #150.

v1.1.30

  Functionality:

- [ CI ] Ask extension questions in the issue templates instead of mod questions.
- Flag misplaced shared and joint focuses in the tree that merges them in. Issue #146.
- workflow.
- Update task.yml.
- Changing workspace folders now waits for any in-progress preview build to finish before resetting and rebuilding, so the old build can no longer overwrite the fresh one. Issue #100.
- [ World Map ] Address remaining pi-lens findings in worldmap loaders. Issue #98.
- Expected image lookup failures, such as a missing file or an unsupported image type, no longer log full error objects to the console. Only genuine errors are still reported at error level. Issue #103.
- [ Testing ] Restore image decoder worker state in test after() hooks. Issue #102.
- Fix image worker filename case so the tsc test build can spawn the worker. Issue #101.
- [ Testing ] Remove unused eslint-disable directive in miooverlap.test.ts. Issue #84.
- [ Build ] Cover webview code in c8 reports.
- Cover shipped webview entrypoints and world map loading paths.

v1.1.29

  Functionality:

- Recover from an index build that fails or overruns instead of hanging on it.
- Keep the editor responsive while indexing, and show progress you can cancel.
- Keep a separate index cache per mod, and reuse the parts of it that are still current.
- Speed up previews and indexing, and remove the duplicated index and preview scaffolding.
- [ Focus Tree ] Run layout validation on shared and joint focus trees. Issue #82.
- Focus tree and idea previews no longer crash when a container element is missing.
- [ Focus Tree ] Share the focus tree preview's update machinery with every other preview. Issue #140.
- [ CI ] Run the test suite on the release pull request.
- Share the graph, search and toolbar code the decision, event and idea previews each had a copy of. Issue #139.
- [ Focus Tree ] Fix joint-focus layout warnings not reaching the live previewer.

v1.1.28

  Functionality:

- Fix a joint focus branch vanishing while its file is edited, and a false prerequisite warning on a mutually exclusive row. Issue #126.
- [ Focus Tree ] Shift+click a focus to isolate its prerequisite lines. Issue #127.

v1.1.27

  Functionality:

- Preview a decisions file as a graph of categories, decisions and missions. Issue #123.

v1.1.26

  Functionality:

- Opening a `common/ideas` file now previews every idea as a card, grouped by category, showing the idea's icon, cost, traits, modifiers and `allowed`/`available` conditions. Ideas that swap into one another are drawn as a chain of cards joined by arrows, and clicking an arrow opens the file that performs the swap. Issue #5.
- [ Event Tree ] Show what an event's after block does in the event preview.

v1.1.25

  Functionality:

- Filter the event preview by kind, and say what each event is. Issue #117.

v1.1.24

  Functionality:

- [ Event Tree ] Hovering an option now shows what it does, and hovering an event shows the effects it runs immediately. Effects under an `if` or inside a `random_list` are listed under the condition or the weight that decides them. A small dot in the corner of a box marks the boxes that have any.
- [ Event Tree ] Two more toggles: `Show event picture` turns the picture that appears when you hover an event on and off, and `Show effects` does the same for the effect panel. Both start on, and your choices are remembered like the other toggles.
- [ Event Tree ] You can now drag the preview around with the mouse, the way the focus tree preview already works: press anywhere on the empty canvas and move, and the chain follows the cursor. Hover panels stay out of the way until you let go.
- [ Event Tree ] A search box in the toolbar finds an event by its id or its title. Matching events are highlighted where they are, nothing moves, and `Enter` jumps to each match in turn — `Shift+Enter` walks back. The counter next to the box says how many matches are on the canvas.
- [ Event Tree ] A new `Only event chains` toggle hides every event that does not lead to, or come from, another event. Events that are part of a chain keep all of their options, including the ones that lead nowhere. It starts off.
- [ Event Tree ] The toolbar no longer offers a toggle that cannot do anything for the file you have open. `Show localisation` is gone when the localisation index is off, `Show event picture` when none of the events have a picture, and the same for `Show effects`, `Show hidden & immediate` and `Only event chains`.

  Bugfixes:

- [ Event Tree ] Events in the preview no longer land on top of each other. An event whose trigger panel is open is taller than the events it leads to, and the extra height was not reserved, so it covered whatever was beside it — which is why the preview looked worst with `Show triggers` and `Show event conditions` on. Overlapping is now impossible whatever the toggles do.
- [ Event Tree ] An event can no longer be drawn above the top of the preview, where the toolbar hid it.
- [ Event Tree ] The labels on the arrows now sit in a lane of their own, which widens to fit the longest condition, so a label never covers an event box. Two labels between the same pair of columns are spread apart instead of printed on top of each other.
- [ Event Tree ] An arrow leaving an event with many calls now starts on the event box instead of below it.
- [ Event Tree ] The hovered event picture is now drawn at the zoom level of the preview, instead of always at full size next to a zoomed-out event box.
- [ Event Tree ] The preview toolbar is tall enough for its own contents again: the search box, the toggle labels and the checkboxes are no longer cut off along the bottom. The toggles also sit closer together, so more of them fit before the strip has to scroll.
- Stop drawing the red line under the exclusive link, and reuse it for MIO.

v1.1.23

  Functionality:
  
- [ CI ] Releasing no longer depends on remembering the version bump. A merge to `main` that changed anything outside documentation and CI now opens a release pull request by itself, carrying the version bump and a `CHANGELOG.md` section with one bullet per pull request released since the last version. Reword those bullets, merge, and the extension is published.
- [ CI ] Merging several pull requests in a row now publishes once instead of once each. The release pull request stays open and collects every merge that lands after it, and nothing reaches the marketplace until you merge it. A branch that bumped the version itself is collected the same way rather than publishing on its own.
- [ CI ] A pull request that leaves the version alone now passes the version check without a comment, because that is the normal way to work. It only gets a note when a branch touched the version and got it wrong.
- [ CI ] A push to `main` that only touched documentation or CI files no longer fails the release workflow for having nothing to publish.
- [ MIO ] Two mutually exclusive traits on the same row are now linked with the game's own arrows and line, the way the focus tree already draws them, instead of a red line. A pair that is not on the same row keeps the plain line.

  Bugfixes:

- [ Focus Tree ] The red line between two mutually exclusive focuses is gone. It was still being drawn over the arrows and line that replaced it, which is why the link looked like it sat below a stray red line.
- Always log focus parse failures, including non-Error throws. Issue #99.

v1.1.22

  Functionality:

- [ Event Tree ] The event preview now draws an event chain as a workflow diagram instead of a grid of boxes, and shows the conditions that decide which way a chain goes. Issue #4.
- [ Event Tree ] Four toggles in the preview toolbar: show localisation, show triggers, show event conditions, and show hidden & immediate events. Your choices are remembered.
- [ Event Tree ] Large event files open quickly. An event that several other events lead to is drawn once instead of being copied for every route into it.

  Bugfixes:

- [ Event Tree ] A group of events that only trigger each other now shows up instead of an empty preview.
- [ Event Tree ] Events fired inside an indexed variable scope, such as `var:influence_array^0`, are no longer missing from the chain.
- [ Event Tree ] Conditions on the arrows now read correctly. A negated or counted condition used to be shown as a plain list, which said the opposite of what the file does.
- [ Event Tree ] A `random_list` chance is now labelled a weight rather than a percentage, because that is what the number in the file is: a 3 next to a 1 means three chances in four, not 3%.
- [ Event Tree ] Turning off hidden events no longer removes events that are still reachable a normal way.
- [ Event Tree ] A call guarded by a condition inside a `random_list` no longer looks unconditional, and two calls to the same event that differ only in delay or weight are no longer merged into one arrow.
- [ Event Tree ] `FROM` now resolves to the event that actually fired the call, and an event reached from several places is placed to the right of all of them instead of getting a backwards arrow.
- [ Event ] An empty or comment-only localisation file no longer blanks the preview.
- [ Security ] Text taken from the workspace is escaped before it is written into the preview page, so a value containing `</script>` cannot break the page.
- [ Accessibility ] The preview toggles report the right state to a screen reader as soon as the preview opens.
- [ Cleanup ] The files this change touches no longer emit `any` type warnings, taking the repository from 62 lint warnings to 51.

v1.1.21

  Bugfixes:

- [ CI ] A merge to `main` that forgets the version bump now fails the release workflow instead of reporting success while publishing nothing. The version check compares `package.json` against the existing tags and, when the tag is already present, every remaining step was skipped -- so the run went green in about ten seconds having built no VSIX, published nothing and created no release, with only a `::warning::` buried in the log to say so. Eight consecutive merges landed that way after v1.1.19 (issues #42, #43, #44, #49, #56, #73, #75 and #80), and all eight sat unreleased until v1.1.20 finally carried a bump. The check now emits `::error::` and exits non-zero, so the branch protection status is red and the failure is visible from the commit list. With the skip path gone, the `should_release` output and the ten `if:` guards that depended on it are removed: the job now either publishes or fails. The consequence is that every push to `main` must carry a version bump, including a documentation- or CI-only change.

v1.1.20

  Functionality:

- [ Focus Tree ] The link between two mutually exclusive focuses is now drawn with the game's own textures instead of a flat red border, composed the way `national_focus_exclusive_item` in `nationalfocusview.gui` composes it: the `GFX_focus_exclusive_line1` strip tiles horizontally between the two focus boxes, and the three `GFX_focus_link_exclusive` frames ride on top of it as the left arrow, the centre icon and the right arrow. The link is sized from focus box edge to focus box edge rather than centre to centre, matching the game's own insets. Only a pair that shares a row is textured; any other pair keeps the existing L-shaped corner connection, which draws borders on two edges of a tall box and where a horizontal texture would be wrong -- and which the layout validator already reports as a mistake. Where both halves of a pair declare the exclusivity, the two identical connections are collapsed to one, since the textures are semi-transparent and would otherwise composite over themselves; the branch visibility classes are carried across, so the link still appears and disappears with its branch. If the textures cannot be resolved -- no install path configured, or a mod that redeclares the sprites without shipping a texture -- and on the structure-only render pass that runs before icons are resolved, the previous plain red line is drawn instead. Issue #62.
- [ Performance ] The shared focus index is built on the first lookup that needs it instead of at activation. Registering it kicked off the full global and workspace index build unconditionally, so every workspace matching the extension's activation patterns paid the build cost even if no focus tree was ever opened; such a session now does no focus index work at all. The build is memoized behind a single promise, so concurrent first lookups share one in-flight build rather than starting several, and the status bar spinner, the completion notification and the telemetry event moved with the build so they fire when it actually runs. Workspace file-event handlers stay inert until a build has started, which is safe because the build reads current file state and therefore covers everything that happened earlier. The on-disk cache layer is untouched, so the first preview opened in a cached workspace stays cheap. Issue #43.
- [ Performance ] The GFX and localisation indexes are now built lazily as well, on the same pattern. Registering them only wires up the file watchers; the build, its status bar message, the completion notification and the telemetry moved into a memoized builder that the first lookup starts and that concurrent lookups share, and the watcher handlers stay inert until a build has begun. A session that never resolves a sprite or a localisation key therefore does none of that work. Reaching the build from the lookups made the localisation readers asynchronous, so `getLocalisedText` and `getLocalisedTextQuick` and their call sites -- the instant text box widget and the focus tree, event, MIO and technology content builders -- are now awaited, with the MIO option, tree header and folder option renderers gathering their results through `Promise.all` the way those files already did elsewhere. Behaviour with the feature flag off is unchanged. Issue #80.
- [ Focus Tree ] `shared_focus` and `joint_focus` blocks that hold nested `focus = { ... }` children are now read. `FocusDef` had no `focus` field, so the children were dropped and the whole block collapsed into a single position-less pseudo focus; separately, `focus_tree`'s own `shared_focus` key used the plain string schema, so the block form `shared_focus = { SH_a SH_b }` converted to undefined for every occurrence -- the same lowercase-key gap as the `OR` blocks fixed in v1.1.18. A container block is now unwrapped recursively into its children and contributes only those children, never itself, while a block with no children still parses as a single focus, so every flat definition -- which is every shared and joint focus in Millennium Dawn today -- behaves exactly as before. A `shared_focus` reference is accepted in both the repeated-symbol and the block form for dependency resolution and for the condition merge. Issue #73.

  Bugfixes:

- [ Focus Tree ] The mutually exclusive layout check asserted a rule the game does not have, and flagged correct trees because of it. It required both halves of a `mutually_exclusive` pair to sit on the same X column, but the standard layout places the two alternatives side by side on one row, two columns apart, and resolves the branch afterwards -- `allow_branch` hides the loser and a triggered `offset` slides the survivor into the vacated slot. On the Millennium Dawn United Kingdom tree alone that produced 31 warnings, every one of them a false positive, on pairs such as `ENG_AS90` / `ENG_M270` and `ENG_challenger_3` / `ENG_mgcs_program`; they drowned out the 17 real overlap warnings in the same file. The check now requires the pair to share a *row* instead, which is what the game actually depends on: the exclusivity marker is drawn as a horizontal link between the two focuses, so a pair split across rows is the case that renders wrong. Differing X no longer warns at any distance. The check is unchanged otherwise -- it still resolves positions through the whole `relative_position_id` chain, still ignores `offset` blocks and focuses from other files, still reports a pair once when both halves declare the exclusivity, and still names both ends so each gets its on-canvas marker.
- [ Performance ] Focus tree inlay references are resolved through a lookup map built once per render instead of a linear scan of every inlay per reference, taking the cost of `resolveInlaysForTree` from the product of reference count and inlay count down to their sum on every focus tree render. The shared `arrayToMap` helper was deliberately not used here: it keeps the last value for a duplicate key while the scan it replaces returned the first match, so the map is built with a first-wins guard and a tree with duplicate inlay ids resolves exactly as it did before. A reference that matches nothing still takes the existing warning path. Issue #44.
- [ World Map ] A cast in the world map's open-file command defeated the compile-time check on localisation keys. Written as `localize('worldmap.openfiletype.' + type as any, type)`, the cast bound to the whole concatenated string rather than to `type`, so the typed key parameter was erased and a renamed or deleted `worldmap.openfiletype.*` key would still compile and only surface as a missing string at runtime. The key is now taken from a record keyed by the file-type union whose values are the literal key strings, so the compiler sees the literal union again and removing any of those keys fails the build at the call site. The strings shown are unchanged. Issue #49.
- [ World Map ] The world map now decides what changed by comparing content hashes instead of deep-comparing every item. `sendDifferences` ran a `lodash` `isEqual` per element across all seven item lists on every debounced change, and province objects carry an `edges` array holding a path point array per border, so a Hearts of Iron IV-scale map deep-compared tens of thousands of provinces on every relevant edit. Each item is now serialized once and hashed with two independent 32-bit FNV-1a passes -- 64 combined bits, so a collision quietly swallowing a real change is not a practical concern -- and the result is cached by object identity in a `WeakMap`. A list that comes back as the same array reference short-circuits on a single identity check, which is the common case: a sub-loader whose dependencies did not change returns its cached result untouched, so editing a states file skips the province sweep entirely, and item objects that survive into a rebuilt list keep their identity and therefore their cached hash. The 30-message abort threshold stays cumulative across all seven lists exactly as before, and the cheap scalar comparisons (warnings, continents, terrains, resources and the count fields) are unchanged. Issue #42.

  Cleanup:

- [ Build ] Cleared the three `npm audit` advisories that remained in the test-runner chain, without the downgrade `npm audit fix --force` proposes. mocha 11.8.0 -- the latest stable, and what the existing `^11.1.0` range already resolves to -- still declares `diff ^7.0.0` and `serialize-javascript ^6.0.2`, both inside the vulnerable ranges of GHSA-73rr-hh4g-fpgx, GHSA-5c6j-r48x-rmvq and GHSA-qj8w-gfj5-8c6v, and npm's suggested fix was to drop mocha back to the 2021-era 8.1.3 line. A scoped `overrides` block now pins mocha's transitive `diff` to `^8.0.3` and `serialize-javascript` to `^7.0.5`, the latter deduplicating with the copy `copy-webpack-plugin` already pulls in. mocha's only use of `diff` is `createPatch` in its base reporter, whose API is unchanged across those major versions, and it never imports `serialize-javascript` directly. `npm audit` now reports no vulnerabilities. Issue #75.
- [ Testing ] The `vscode` test stub gained the webview APIs, unblocking the preview manager for unit testing. Importing `previewmanager.ts` threw a `TypeError` under mocha because the stub had neither `registerWebviewPanelSerializer` nor `createWebviewPanel`, which is the structural reason that module and the preview base, DDS view provider, extension entry point and context carried no coverage at all. The stub now provides minimal fakes for `createWebviewPanel` (a webview with `html`, `options`, `cspSource`, `asWebviewUri`, `postMessage` and the event and lifecycle members), `registerWebviewPanelSerializer`, `registerCustomEditorProvider` and `registerTextDocumentContentProvider`, plus the `openTextDocument`, `visibleTextEditors`, `onDidChangeActiveTextEditor` and `executeCommand` members those pull in, all wired into the existing capture-and-restore guarantee. The second import blocker was webpack's raw-loader imports -- `worldmap.ts` pulls `worldmapview.html` in as a string -- which the require hook now resolves to an inert empty module under plain `tsc` and Node. A new `previewmanager.test.ts` covers serializer installation and teardown through the aggregate disposable, and the three panel-deserialization disposal paths. No production code changed. Issue #56.

v1.1.19

  Functionality:

- [ Focus Tree ] Layout warnings are now readable off the tree itself instead of only out of a text panel. Every focus a warning names -- both ends of a mutually exclusive or overlap pair, every member of a same-position stack, and the focus a prerequisite or relative-position warning is filed under -- is drawn with a red box and a warning badge over its slot, the same treatment overlapping traits already get in the MIO preview. Where several warned focuses resolve to one slot, the badge carries the count, which is the only way to see that a focus is hidden underneath another one; the count is taken over warned focuses only, so shared and joint focuses merged in from another file, which the validator deliberately ignores, cannot produce a marker. Hovering a marked focus lists the warnings that concern it in the tooltip, after the focus id and position it already showed. The markers are drawn inside the focus element rather than over it, so they follow zoom, pan and branch visibility, do not survive a focus being filtered out, and are not erased by the search box writing its own outline and background onto every focus. They are `pointer-events: none`, so a click still reaches the focus underneath and jumps to its definition.
- [ Focus Tree ] The warnings panel is now a list of clickable entries rather than a read-only text box. Activating an entry -- by click, Enter or Space -- closes the panel, scrolls the offending focus to the centre of the canvas and flashes it, so a warning no longer has to be read as coordinates and then hunted for by hand. The wording of each entry is unchanged.
- [ Focus Tree ] New toolbar button next to the warnings button hides and shows the on-canvas markers, for when a marker covers an icon that needs looking at. It appears under exactly the same condition as the warnings button, defaults to on, and is remembered across reloads. Toggling flips the existing markers rather than re-rendering the tree, so it stays instant on large trees.

  Bugfixes:

- [ Focus Tree ] The red outline v1.1.18 announced for warned focuses never actually drew. It was registered in the per-render style table *after* that table had already been serialized into the document, and `StyleTable` snapshots its rules at serialization time, so the class landed on the focus element while no rule for it ever reached the page. The warning styles now live in the shell stylesheet, which is emitted once before any render, and the class names are shared between the content builder and the webview through a single module -- so the ordering that caused this cannot recur, and a test now asserts the markers really appear on the rendered nodes.

v1.1.18

  Functionality:

- [ Focus Tree ] The preview now reports layout mistakes that make a tree render wrong in game. After parsing, every `focus_tree` block is checked for four conditions: a `prerequisite` group in which no option is positioned above the focus that depends on it (a focus on the same row counts as not above, since the game draws the arrow into the row itself); `mutually_exclusive` focuses that are not on the same X column, which the game expects because it draws the exclusivity marker horizontally between them; two or more focuses that resolve to exactly the same position, reported as a single warning naming every focus in the stack; and focuses on the same row less than two columns apart, whose icons overlap because a focus sprite spans two grid columns. Positions are resolved through the whole `relative_position_id` chain, with circular chains cut off (those remain the domain of the existing relative-position warning) and condition-dependent `offset` blocks not applied, so a tree that relies on offsets is judged on its base coordinates. Only focuses defined in the previewed file are considered, so shared focuses merged into a tree from another file, and standalone `shared_focus` and `joint_focus` blocks -- which carry no meaningful coordinates of their own and would otherwise all appear stacked at the origin -- cannot raise a warning. Issue #61.
- [ Focus Tree ] Every focus named by a warning is now outlined in red on the preview canvas, alongside the existing warnings text panel. The outline covers both ends of a pair and every member of a same-position stack, not just the focus the warning is filed under, so an overlap or exclusivity problem can be located without reading coordinates out of the message. Highlights are re-applied on every re-render, including tree switches and condition changes, and the toolbar's warnings toggle now appears as soon as a tree gains its first warning instead of only when the preview was first opened with warnings present.

  Bugfixes:

- [ Focus Tree ] Explicit `OR = { ... }` blocks inside `prerequisite` and `mutually_exclusive` were silently discarded. The schema declared the key in upper case while file keys are matched lower-cased, so it never matched anything, and it was declared as a list of strings, which cannot represent a block in the first place. A focus written as `prerequisite = { OR = { focus_a focus_b } }` therefore parsed as having no prerequisites at all: the preview drew no prerequisite arrows into it, `mutually_exclusive = { OR = { ... } }` drew no exclusivity markers, and the completion propagation behind the focus checkboxes treated the focus as unconditionally reachable. Both spellings the game accepts are now read -- bare ids (`OR = { focus_a focus_b }`) and `focus = ...` entries (`OR = { focus = focus_a focus = focus_b }`) -- as well as the single-value form.
- [ Security ] Identifiers taken from mod files are now escaped before they are written into preview HTML. Focus ids, technology and sub-technology ids and MIO trait ids were interpolated unescaped into double-quoted `title`, `data-tech-id` and `data-subtech-id` attributes, so an id containing a quote character could terminate the attribute early and inject further attributes into the preview webview -- reachable simply by opening someone else's mod and running a preview. The escaping helper the GFX preview already carried privately was promoted to a shared `escapeAttr` in `src/util/html.ts` and is now used by the focus tree, technology and MIO content builders as well; unlike the existing `htmlEscape` it leaves spaces and newlines intact and only neutralises `&`, `"`, `<` and `>`, because the previews compare and filter on those ids client-side. Issue #58.
- [ Loading ] A failed index build no longer disappears without a trace. The GFX, localisation and shared-focus index builds, and their rebuilds after a workspace folder change, attached only a success handler to the build task, so a failure surfaced as an unhandled rejection inside the extension host: the progress notification vanished, the "index done" message never arrived, and the index stayed empty for the rest of the session with nothing written anywhere to explain it. All six sites now log the failure with a context naming which index failed, while the completion message and its telemetry still fire only on success.
- [ Loading ] A directory that cannot be listed is now logged instead of silently shortening the file list. Each of the three roots walked when listing mod and game files swallowed its errors completely, so an unreadable workspace, install or DLC folder produced a short listing -- files quietly missing from GFX, localisation and focus scans, and icons resolving to nothing -- with no indication of the cause. Listing still continues across the remaining roots and keeps everything gathered so far, but the failure is now reported with the exact path that could not be read.
- [ Loading ] Cache keys are validated rather than asserted. The file path, parse and file list caches re-parsed their JSON-encoded keys inside the cache factory and cast the result without checking its shape, so a malformed key threw from deep inside a cache factory or an expiry callback instead of producing a clean miss, and the file list cache parsed the same key twice on every lookup. Each key now goes through a validating parser: an unusable file path key resolves to nothing and an unusable list key to an empty list, both without issuing a single filesystem call; an unusable expiry key yields no expiry token instead of throwing during a cache sweep; and the parse cache raises an error naming the offending key. Reading a mod or game file as JSON now resolves the path explicitly and raises a "can't find file" error naming it, instead of failing indirectly.

  Cleanup:

- [ Build ] Enabled TypeScript's `noUncheckedIndexedAccess` and made the `curly`, `eqeqeq`, `no-throw-literal`, and `semi` ESLint rules errors. Indexed access across the extension and webviews now handles missing values explicitly, while `any` usage is reported as a warning.
- [ Testing ] Added a coverage gate, an integration smoke suite and unit coverage for the previews, the GUI widgets and the world map loaders. `c8` now enforces a minimum of 55% lines and 60% branches over the compiled extension sources through the new `test:coverage` script, and CI builds the test output, runs the coverage gate in place of the plain test run and uploads `coverage/lcov.info` as a build artifact. A second CI job launches a real VS Code host through `@vscode/test-electron` under `xvfb-run` (`test:integration`, excluded from the normal unit run) and asserts that the extension is present, that it activates with its four commands registered, and that the DDS and TGA custom editors are contributed. New unit suites cover the focus tree, GUI and technology content builders, the `hoi4gui` widgets (container window, grid box, button, icon, instant textbox and node common) and the world map loaders, including their malformed-input error paths. The periodic cache cleanup timer is now unreferenced where the runtime supports it, so the test run no longer needs mocha's `--exit` -- which had been force-killing the process and could mask unfinished asynchronous work. Both CI jobs moved from Node 20 to Node 24. Issues #54, #55, #57.

v1.1.17

  Functionality:

- [ Performance ] DDS and TGA decoding now spreads across a pool of worker threads instead of a single one. A focus tree queues hundreds of icon decodes at once and every one of them was serialized behind the same worker, so the conversion stayed effectively single-threaded no matter how many cores were available. The pool grows on demand: a single DDS view still spawns exactly one worker, and only a render that saturates the workers already running widens it, up to the configured cap. Each job goes to the least-busy worker and is tracked against it, so a decode error or a crash only affects the jobs that worker was holding.
- [ Settings ] New `mdHoi4Utilities.imageDecodeWorkers` setting (default 4, clamped to 1-16) caps how many decode workers may run at once. Higher values render icon-heavy previews faster at the cost of CPU and memory, since every worker is a full V8 isolate holding its own PNG buffers. Reloading is required after changing it.

  Bugfixes:

- [ Build ] Cleared all 18 advisories `npm audit` reports on the production dependency chain. The direct `js-yaml` dependency moved from the abandoned `3.x` line to `4.3.1` to pick up the fix for CVE-2026-59870 (quadratic CPU consumption in `!!omap` resolution, which `js-yaml` 3.x does not backport); `src/util/yaml.ts` was switched from `safeLoad` to `load(..., { schema: yaml.JSON_SCHEMA })` to preserve the safe-load semantics the 3.x `safeLoad` provided, and all six `util/yaml` unit tests continue to pass against the new line. `adm-zip` moved from `0.4.x` to `0.6.0` (the 0.6 line bundles its own TypeScript types, so `@types/adm-zip` is dropped), closing the crafted-archive 4 GB allocation issue. `copy-webpack-plugin` moved from `9.1.0` to `14.0.0` (it bundles its own types above `10.x`, so `@types/copy-webpack-plugin` is dropped) to clear the dev-chain RCE through `serialize-javascript`. The remaining three advisories `npm audit` still reports (`diff`, `mocha`, and a mocha-nested `serialize-javascript`) are reachable only through the test-runner chain, not from any production code path, and the only "fix" available is to downgrade mocha 11 to the 2021-era 8.1.3 line, which is rejected. Issue #45.
- [ Performance ] A decode that fails in a worker now falls back to the synchronous decoder instead of losing the image. `new Worker` reports a missing or unreadable entry file on the worker's `error` event rather than by throwing, so a build shipped without `imageWorker.js` produced a pool that looked healthy, accepted every queued job and then rejected all of them. Those images came back undefined and drew as blank icons, and the image cache held the failures for its full ten-minute life, so the preview stayed broken long after the render that caused it. The fallback already documented for "no worker could be spawned" now covers a failed job too.
- [ Performance ] The decode workers are terminated when the extension shuts down. Nothing released them before, so up to sixteen idle worker threads, each an isolate retaining its own heap, survived deactivation in a shared extension host until the window was reloaded.
- [ CI ] The release workflow now warns when it skips because the tag for the version in `package.json` already exists. Every step after the version check is conditional on it, so a merge that forgot the version bump produced a fully green run that built and published nothing.

v1.1.16

  Bugfixes:

- [ Settings ] DLC content is now looked for in `<install>/integrated_dlc` as well as `<install>/dlc`. Modern Hearts of Iron IV installs ship four DLCs -- Together for Victory, Death or Dishonor, Waking the Tiger and Man the Guns -- in that sibling folder, and both DLC scanners hardcoded the `dlc` segment, so roughly 1,900 sprite definitions and 1,700 image files belonging to those DLCs could never resolve and any preview referencing one of their sprites drew a blank icon, no matter how the install path was configured. The two scanners (zipped DLCs and loose DLC folders) now share one walk over both roots, keeping the existing `dlcNNN` folder-name filter and the zip-versus-loose split, which apply unchanged because the two layouts are identical. The base `dlc` folder is still scanned first, so resolution order for content that exists in both is unchanged, and an install that has no `integrated_dlc` folder (or neither folder) behaves exactly as before.
- [ Settings ] The `installPath` setting is now normalised the same way `modFile` already was: surrounding whitespace and a matched pair of single or double quotes are stripped before the path is turned into a URI. Windows Explorer's "Copy as path" puts the path on the clipboard wrapped in double quotes, and pasting that value left the quotes inside the path, so every `hoi4installpath:` lookup missed and no vanilla GFX, localisation or script resolved at all -- while mod-local files and the `modFile` setting kept working, which made the cause very hard to spot. The empty-value check now also catches a whitespace-only or `""` setting instead of treating it as a configured path.
- [ Settings ] Install path resolution was moved into a single shared module used by both readers. The DLC zip loader read the raw setting a second time and built its path with `path.join` directly, bypassing the resolver's cache and its not-set check, so a quoted or unset install path surfaced there as an opaque `adm-zip` failure; it now goes through the same resolved URI as every other install-path lookup.
- [ Settings ] A wrong install path no longer fails silently. On activation and whenever the setting changes, the resolved path is checked and an error message naming it is shown if it is not an existing directory (mirroring the existing report for a missing mod descriptor). A path that is simply not set yet stays silent, since that is the normal first-run state. The "install path is not set" error is also localisable now instead of being hardcoded English.

v1.1.15

  Functionality:

- [ MIO ] The trait preview gained a "Show overlapping traits" toggle, on by default. Two traits that resolve to the same grid slot are drawn on top of each other, so all but the last one rendered are invisible and the tree silently appears to lose a trait; every slot holding more than one trait is now marked with a red box carrying the collision count. Collisions are detected on the rendered grid items rather than on the raw trait list, so traits hidden by a branch condition, by `remove_trait` or by the inherited-traits toggle cannot raise a false positive. The markers are anchored like the grid guide (following zoom and pan) and do not intercept clicks, so the trait underneath stays clickable to jump to its definition, and the toggle state persists across in-place preview updates.

v1.1.14

  Functionality:

- [ MIO ] The "Show ingame ui" preview toggle has been replaced with a "Show grid" toggle. Instead of overlaying the in-game industrial-organization window chrome behind the trait tree, the preview now draws a column grid anchored to the same origin as the traits and headers: a faint vertical line at every column boundary (x = 0 through the limit), with the right edge of column 9 emphasized and labelled "x = 9 limit". The in-game MIO tree window only renders columns 0-9, so any trait positioned past x = 9 bugs out; the guide makes that width limit visible while laying out a tree. The overlay scales with zoom, tracks the grid when it shifts for negative-x traits, and its on/off state persists across in-place preview updates.

  Bugfixes:

- [ MIO ] Removed the in-game frame chrome rendering (the loader no longer parses `industrial_organization_detail.gui`, and the frame overlay, its availability probe and the associated localisation strings were dropped) now that the "Show grid" guide replaces it.

v1.1.13

  Functionality:

- [ Performance ] Paradox-script parse trees are now cached by file path and modification time. The parser previously re-tokenized the same unchanged files on every access; a shared cache (keyed the same way as the existing file-content and stat caches) now returns the parsed node tree directly, with a separate entry for the variable-resolved form so the one mutating consumer can never corrupt a shared tree. Files open with unsaved edits bypass the cache so live typing is always reflected. The focus-tree titlebar styles and the focus inlay/GUI/GFX resolution were switched over to it.
- [ Performance ] File path resolution across the workspace, mod and HOI4 install is memoized for 500ms. Resolving a single relative path used to run several `fs.stat` calls, and a focus render resolves hundreds of icons plus their expiry tokens, so this collapses hundreds of multi-stat resolutions per render into far fewer. The memo is cleared whenever the install path, mod file or workspace folders change (the same hook that clears the DLC and file caches), and open documents are still detected within the accepted 500ms staleness window.
- [ Performance ] Opened DLC `.zip` archives now keep only a lightweight per-zip index resident, not the whole archive. The cache that held them was capped at eight entries while a single file or directory lookup loops over every DLC (~30-40 on a current install), so the cap evicted archives mid-loop and each miss re-parsed a whole zip's central directory plus an extra stat. The cap was raised past the DLC count and the retention window lengthened, and every archive now builds a name→isDirectory and directory→contents index once on open (replacing the linear entry scan that ran on every lookup) while dropping the zip buffer, so the larger cache stays cheap in memory. A DLC file read reopens the archive transiently to pull just that entry, and repeated reads are served from the file-content cache.
- [ Performance ] The parser tokenizer no longer rebuilds its regular expression and token tables on every parse (they are invariant and now computed once at module load), and the per-line offset table used only in error messages is computed lazily on the first error instead of eagerly on every successful parse. Both costs multiplied across the thousands of files a full index build parses.
- [ Performance ] The shared focus index (and the optional GFX and localisation indexes) build with bounded parse concurrency instead of firing an unbounded `Promise.all` over every stale file at once. A cold activation no longer spikes memory holding every file buffer and parse tree simultaneously or stalls the extension host with one long synchronous parse burst; warm starts, which only re-parse changed files, are unaffected.
- [ Focus Tree ] Focus trees that reference no inlay windows (the common case) skip the inlay resolution entirely on each edit: parsing every file under `common/focus_inlay_windows` and the associated interface-tree scan are no longer run when there is nothing to resolve, and for trees that do use inlays the inlay/GUI/GFX parses are served from the shared parse cache. The set of GFX files tracked as dependencies is preserved exactly, so focus-icon resolution (which scans that set when the GFX index is off) is unchanged.
- [ Focus Tree ] Each debounced edit now short-circuits on a cheap fingerprint of the parsed tree objects before building any focus HTML. Previously the structure-only pass still rendered every focus to an HTML string just to fingerprint and skip; now a keystroke that changes nothing in the tree structure (ids, positions, prerequisites, icon names, source offsets) skips the whole render, and only a real change falls through to the existing structure/icon fingerprint path. The early-out is disabled while the localisation index is enabled, where resolved display text can change without any structural change.
- [ Technology ] Edits update the open technology preview in place instead of reloading the whole webview, matching the MIO preview. The extension posts the changed tree markup and styles to the running page, which swaps its content in place while preserving scroll position, zoom, the selected folder and the selected name mode, and refreshes the folder dropdown's entries without rebinding it. When the current page cannot accept updates (an error or "no technology tree" page) the next valid render falls back to a full reload, so the preview always recovers.
- [ Event ] The event tree preview gained the same in-place update. The changed grid markup and styles are posted to the running page and swapped in without a reload, preserving scroll and zoom; the event-picture hover handlers are rebound to the new nodes after each swap.
- [ GFX ] The GFX preview no longer reloads its webview when an edit does not change the rendered output. It hashes the rendered content (ignoring the per-render CSP nonces) and skips the reassignment on a match, removing the blank flash and the full re-decode of every inline sprite for no-op edits.
- [ Performance ] The DDS and TGA image viewers decode on a worker thread instead of the extension host, reusing the worker already used for focus-tree icons, with the synchronous path kept as an automatic fallback. Opening a large `.dds` or `.tga` no longer stalls the editor while it decodes and PNG-encodes. Sprite PNG dimensions are also read straight from the file header instead of fully decoding the image just to obtain its width and height.
- [ World Map ] Opening the map no longer re-renders the entire map once per data chunk. During the chunked load the webview previously allocated a fresh map wrapper per 300-item chunk, which defeated the render guard and forced a full offscreen redraw and reverse-map rebuild every chunk (O(chunks x provinces)); chunk emissions are now coalesced through `requestAnimationFrame` with a guaranteed final render, and the per-province reverse lookups the tooltip and renderer use (province to state, strategic region, supply area, railway level and supply node) are built once per map and reused instead of scanning every list on every hover frame. Hover rendering is likewise coalesced through `requestAnimationFrame`.
- [ World Map ] Railways and supply nodes are no longer transferred twice. The initial map summary shipped both arrays in full and the webview then re-requested them in chunks; the summary now omits them so they arrive only through the chunked path, and the chunk sizes were increased to cut the number of request/response round-trips.
- [ World Map ] The province-bitmap validation pass no longer allocates a four-element array and invokes a closure for every pixel of the (~11-million-pixel) province map, reading the four neighbouring province colours as local variables and only building the warning object on an actual invalid crossing. The reported invalid-X-crossing warnings are identical (guarded by new tests).

  Bugfixes:

- [ MIO ] An in-place update could strand the preview shell unstyled. The dragger, content wrapper and ingame-ui frame keep their DOM class names across updates while the update replaces the whole style sheet; those classes carried per-render counters that shifted whenever a tree header was added or removed, so the replaced sheet had no rules for them anymore. The shell now uses stable class names and renders before the per-trait and per-header styles. The new event and technology in-place updates use the same stable shell classes.
- [ Focus Tree ] Inlay-window slot geometry classes are now part of the icon fingerprint, so adding a scripted-image slot that reuses an already-resolved sprite triggers the CSS repush that carries the new slot's position rules. Previously the fresh slot markup could arrive with a class the webview had no rule for, leaving that slot unpositioned until a full reload.

v1.1.12

  Functionality:

- [ Technology ] Special-project technologies now render with the special-project background (issue #3). The schema parses each tech's `categories`, and a tech counts as a special project when its id starts with `SP_` and it carries a `CAT_sp_*` category (requiring both avoids tinting ordinary upgrade techs that only share the category). The previewer tries the `GFX_technology_<folder>_special_project[_small]_available_item_bg` sprites first and always applies a subtle inner-glow tint so SP techs stay distinguishable even when the SP sprite is missing. This covers sub-technologies too, which also fixes a latent bug where the sub-technology background lookup interpolated `[object Object]` instead of the folder name.
- [ MIO ] The previewer now shows `tree_header_text` column headers (issue #16). Each header renders above the trait grid at its declared `x` column, localised through the localisation index with the raw key as fallback, and tracks the selected organisation.
- [ MIO ] Edits now update the open preview in place instead of reloading the whole webview. The extension posts the changed data and styles to the running page, which preserves scroll position, zoom and the selected organisation while typing. The organisation dropdown refreshes its entries in place (and appears or hides when the file goes from one organisation to several or back). When the current page cannot accept updates (an error or "no MIO" page), the next valid render falls back to a full reload, so the preview always recovers.
- [ Previewer ] The event, GUI, technology and MIO previews no longer reload their webview when an edit does not change the rendered output. The four near-identical preview classes were collapsed into one shared `LoaderPreview` base that hashes the rendered content (ignoring the per-render CSP nonces) and skips the update entirely on a match, removing the blank flash and lost scroll position for no-op edits.
- [ Performance ] DDS and TGA icon decoding runs on a worker thread on desktop instead of blocking the extension host, with the previous synchronous path kept as an automatic fallback (web extension, worker failure). Icon-heavy focus trees no longer stall the editor while their textures convert.
- [ Performance ] Province map loading replaces two quadratic edge-joining scans with map lookups, keeping identical output (guarded by new characterization tests). File modification checks made during a render burst are memoized for 500ms, collapsing hundreds of stat calls per preview into one per file; open documents with unsaved edits always bypass the memo.

  Bugfixes:

- [ Focus Tree ] Fixed icons disappearing when the preview tab was hidden and shown again (issue #36). The resolved icon CSS only ever lived in the running webview, so VS Code's reload of a hidden panel restored the placeholder page and nothing re-sent the icons. The extension now caches the last pushed icon CSS and re-sends it whenever the webview signals it is ready or becomes visible, guarded by a generation token so a stale push can never overwrite newer icons.
- [ Focus Tree ] The preview no longer rebuilds all GFX on every edit (issue #37). Each debounced change now renders a cheap structure-only pass and compares two fingerprints: one over the rendered structure, one over the icon identities (names and sources, not pixel data). Unchanged edits post nothing at all, structural changes patch the tree in place, and the expensive icon resolution only runs when an icon is actually added, removed or changed.
- [ Focus Tree ] Seven untranslated toolbar and label strings ("Custom titlebars", "Inlay windows", "<Joint focus tree>" and friends) received real localisation keys, and the ko/ru/zh-cn locale tables were regenerated from the English source (they had drifted and were missing earlier keys too).

  Cleanup:

- [ Build ] The minimum VS Code version is now 1.74 (November 2022). The five `onCommand` activation events that VS Code generates automatically since 1.74 were removed, `@types/vscode` and `@types/node` were brought up to date, and the dead `test-ui` scripts plus their orphaned `@vscode/test-electron` dependency are gone. Telemetry is disabled: the reporter (which only ever had a placeholder key) is no longer constructed and `@vscode/extension-telemetry` was dropped.
- [ Tooling ] ESLint now actually type-checks: the `@typescript-eslint` plugin was added with `no-unused-vars`, `no-duplicate-imports` and typed `no-floating-promises`, and every surfaced violation was fixed (including two progress callbacks that were genuinely missing their `await`). The test tsconfigs were aligned to es2022 and the TS deprecation suppression removed; `noUnusedLocals` is on and the dead code it found was deleted.
- [ Cleanup ] Removed dead code and duplication across the extension: the unused `clearFileListCache` and `scaleCopy` functions, a broken development-only command that required a nonexistent module, two unrunnable helper scripts, an eight-times-duplicated webview script literal (now one helper), the world map's copy of the open-or-copy-file logic (now shared with the previews), and a long-standing `previewContructor` typo. The output channel no longer steals focus on activation, the README documents the correct `mdHoi4Utilities.*` settings prefix, and stale `.vscodeignore` entries were pruned.

v1.1.11

  Bugfixes:

- [ Build ] Fixed the automated Release workflow failing on the *Publish to VS Code Marketplace*

v1.1.10

  Functionality:

- [ World Map ] The state hover tooltip now lists a state's `impassable_ignored_links`. HOI4 1.19.1 added this field to impassable states to name the neighbouring state IDs that are ignored when evaluating the impassable state's ownership and control. The world map loader previously parsed `impassable` but discarded the link list; it is now read as a numeric ID list and shown directly under the red **Impassable** line as `Impassable ignored links=...`. The extra line only appears for impassable states that actually define the field; passable states and impassable states without it are unaffected.
- [ Focus Tree ] Added a topbar button to reset all focus-completion checkboxes. The checkboxes that appear on focuses referenced by an `allow_branch` condition let you preview a tree as if that focus were completed, but if your `allow_branch` logic hides the very focus that owns a ticked checkbox there was no way to untick it again, leaving the preview stuck. The new button clears every checkbox at once (resetting the persisted `checkedFocuses` state and rebuilding the tree, so hidden branches reappear). It is only shown when the file actually uses `allow_branch`, and it does not touch the allow-branch dropdown's manual show/hide selections.

  Bugfixes:

- [ Focus Tree ] The focus tree preview now understands the new dynamic focus icon syntax introduced in HOI4 1.19. Previously only the old `icon = { trigger = { ... } value = GFX_focus_x }` form was parsed; the new form puts every alternate icon in a single block as `GFX_focus_x = { <triggers> }` for conditional icons and `GFX_focus_x = yes` for the default. Focuses using the new syntax produced no icon name at all, so the preview drew a grey box with no icon. The parser now reads both forms (and the plain `icon = GFX_focus_x` string form), supports more than two alternate icons per focus, and preserves source order so the first matching condition wins on the client, with the `= yes` default applied last.
- [ Focus Tree ] Fixed a grey square showing behind focus icons that did load correctly. The two-phase render registers a translucent grey placeholder (`background-color`) during the fast structural pass and then streams the resolved icon (`background-image`) into a separate style element; because those are different CSS properties they stacked, so the placeholder colour kept showing through the transparent parts of the icon. The resolved-icon rule now also sets `background-color: transparent`, clearing the placeholder once the real icon is in place. The grey fallback for genuinely missing or unresolvable icons is unchanged.
- [ Localisation ] Fixed localisation files failing to parse — and a misleading `parsing failed! ... can not read a block mapping entry; a multiline key may not be an implicit key` error logged against an unrelated key — after a window reload. The index built each `.yml` by preprocessing it with a regex and then loading the result through js-yaml. A source line the regex could not match (most commonly a value missing its closing quote, e.g. EaW's `EYE_ALV_fascism_ADJ:0 "Великозёрск`, but also values containing embedded quotes) was emitted into the YAML stream unchanged, where js-yaml treated it as a multi-line scalar that swallowed every following line until it hit the next clean `KEY:` and reported the error there. One malformed entry therefore discarded every entry after it in the same file and blamed an innocent line. Localisation is now parsed line by line instead of round-tripping through js-yaml: each entry is independent, so a malformed line is skipped on its own and all other keys still index, embedded quotes in a value are preserved, and the spurious error no longer appears. (The errors surfaced only after a reload because that is when the full workspace scan re-parses every localisation file, whereas a normal editing session only re-parses files you touch.)
- [ Technology ] Fixed technologies that showed only their raw id in the preview, and replaced the two-state "Show localisation" checkbox with a four-way "Name" dropdown (Id / Short name / Long name / Technology name). Name resolution previously tried the technology's own localisation key and then only the bare equipment id, so techs whose tree name comes from an equipment short name (the form HOI4 actually displays) fell through to the raw id. The previewer now parses `common/units/equipment/*.txt` to read each archetype's `short_name` localisation key (following the `archetype` parent when an equipment declares none) and also honours the `<equipment>_short` naming convention. Each technology renders all four name variants and the dropdown picks which is shown, with per-mode fallback (short→long→tech name→id, long→short→tech name→id, tech name→id); the choice persists across folder switches and reloads. The equipment files are tracked as preview dependencies, so editing a `short_name` refreshes the tree, and the parse is skipped entirely when the localisation index setting is off (everything falls back to ids, with the existing ⚠ warning shown for any non-id mode). The default mode remains Id, so the preview is unchanged until a name mode is chosen.

v1.1.9

  Functionality:

- [ Focus Tree ] The focus tree preview now renders in two phases so a heavy tree appears almost immediately instead of hitting the render timeout. The first phase draws every focus box, its title, position, prerequisites and branches with a neutral placeholder where the icon goes; this pass does no image decoding and is fast even for trees whose icons are slow or unresolvable. The expensive part — one synchronous DDS->PNG conversion per distinct focus icon — then runs in the background and its CSS is streamed into the already-visible preview through a new `iconStyles` message, filling the placeholders in once ready. The 60-second render budget now only guards the cheap structural pass, so slow icon conversion no longer blocks the tree or fails the whole preview; the webview signals readiness before the icon CSS is sent so the update is never dropped.

  Bugfixes:

- [ Focus Tree ] With the GFX index enabled, a focus icon that is not in the index no longer triggers a scan over the whole gfx dependency list (which could repeatedly re-parse large `.gfx` files such as `interface/goals.gfx`): the index is authoritative, so an unindexed sprite returns the grey fallback immediately. When the index is disabled the fallback scan still runs, but an unresolved icon name is now memoised per render so it is searched once instead of for every focus that references it.

v1.1.8

  Functionality:

- [ Previewer ] The animated loading spinner that the focus tree preview showed while building is now a shared, standard part of every preview. While a technology tree, MIO, event, GUI or GFX preview is being built, the panel shows the same centered spinner with a status line instead of the previous plain "Loading..." text. The DDS and TGA image viewers also show it while a (potentially large) texture is read and decoded, replacing it with the rendered image once decoding finishes. The shell still listens for progress updates, so previewers that report progress (the focus tree) keep showing their live message and counter. The spinner markup lives in a single `loadingShellHtml` helper reused by `PreviewBase` and the image viewers, removing the duplicated copy that previously only existed in the focus tree preview.

  Bugfixes:

- [ Build ] Fixed the packaged extension failing to activate in production with `ReferenceError: TelemetryReporter is not defined`, which left every preview command unregistered ("command 'mdhoi4utilities.preview' not found") and the output channel empty. The real `import TelemetryReporter from '@vscode/extension-telemetry'` had been replaced by a `declare const` global that nothing supplied: `EXTENSION_ID`/`VERSION` survived because the webpack DefinePlugin inlines them as string literals, but the reporter class did not, so the production bundle referenced an undefined global. Development builds were unaffected because they use the in-process `DevTelemetryReporter`. Restoring the import lets webpack bundle the class again.

v1.1.7

  Functionality:

- [ Technology ] Added an in-preview "Show technology id" checkbox to the technology tree toolbar, next to the folder selector. It toggles every tech label live between its localised name and its raw id (e.g. `infantry_weapons1`) without reloading the preview, and without shifting the tech icons or positions. The existing "Technology: show raw id instead of localisation" setting now seeds the checkbox's initial state, and the choice is remembered across folder switches and reloads.

  Bugfixes:

- [ Build ] Fixed the development build (`webpack-dev`) failing to compile after the TypeScript 6 upgrade. The world map top bar now types the `vscode` webview API instead of treating it as `any`, and `toBehaviorSubject` is generic over its value type, so the stricter compiler accepts the existing code without behaviour changes.

v1.1.6

  Functionality:

- [ Testing ] Extended the unit test suite to cover the dependency resolver, HTML helpers, style table, schema matcher, sprite type loader and the cache, on top of the existing cache and parser tests. A stubbed `vscode` module lets these pure-function tests load source files that `import * as vscode from 'vscode'` without the extension host.
- [ CI ] Added GitHub Actions workflows: a CI workflow that runs lint and tests on push and pull request, and a release workflow that packages the VSIX and publishes to the Open VSX Registry on a `v*` tag (or manual dispatch). Both pin actions to commit SHAs, and the release workflow verifies the tag matches the package.json version.

  Bugfixes:

- [ HTML ] `htmlEscape` encoded newlines as `&#13;` (carriage return) instead of `&#10;` (line feed). Screen readers and text extraction tools treat the two differently, so newlines are now encoded correctly.
- [ CI ] On a manual (`workflow_dispatch`) release the GitHub Release was named after the branch instead of the version; it now uses the tag or the dispatched input. The VSIX lookup step now fails with a clear error when no `.vsix` was produced instead of passing an empty path downstream, and an unused `VSCE_TOKEN` env var was removed.
- [ Testing ] The `vscode` test stub's `Uri.joinPath` dropped every path segment after the base, returning the base path unchanged; it now joins the segments like the real API. Debounce tests use a larger timing margin so they stay reliable under heavy CI load.

v1.1.5

  Functionality:

- [ MIO ] The ingame UI preview now shows the whole organisation window. You get the left panel (icon, size, points, aggregated bonuses and the policy slot) and the traits/history tabs around the trait tree, instead of just the tree on its own.
- [ Performance ] Previews open faster and use less memory. The same files are no longer read and parsed again and again while a single preview loads. Files you have open in the editor, including unsaved edits, are still read live, so previews always reflect your latest changes.
- [ Performance ] The world map now frees its memory when you switch to another tab and rebuilds it when you come back. New setting "World map: keep webview in memory when hidden" lets you keep it loaded for instant tab switching if you have memory to spare.
- [ Performance ] Image and file caches now have a size limit, so previewing a lot of art no longer keeps piling up memory until a timer clears it. When the limit is hit, the genuinely least recently used entries are dropped first.
- [ Performance ] Building the gfx and focus search index is lighter on memory, and the localisation reader is only loaded when you actually use it.
- [ Technology ] New setting "Technology: show raw id instead of localisation". When on, the technology tree shows each tech's raw id instead of its localised name. It applies to every tech, both those with their own localisation and those that fall back to the name of the equipment they unlock, so you can read the ids straight off the tree while modding. Off by default; localisation is still shown otherwise.
- [ Testing ] Added a unit test suite (cache and HOI4 parser) that runs with "npm test" through a dedicated tsconfig.test.json, so the core logic can be checked without the full webpack build.

  Bugfixes:

- [ Focus Tree ] Focus inlay windows render again. The tool now looks for the scripted GUI window and its art anywhere under interface/, not only interface/scripted_gui (which vanilla does not use), so windows like Germany's inner circle show up.
- [ GUI ] Scripted GUI files that showed nothing now display. Windows that set their size or position with @variables were shrinking to nothing because those values were not read; they are now.
- [ Technology ] A technology with no name of its own now shows the name of the first equipment it unlocks, the same as in game, instead of the raw key.
- [ Technology ] Fixed: the tech tree webview was missing navigator click-to-source, drag-to-scroll, and scroll-position restore because `initCommon()` was imported but never called.
- [ Localisation ] Fixed a regex bug in the localisation file preprocessor that treated `#` characters inside quoted strings as YAML comments. This caused cascading parse failures in files like `country_HLR_l_english.yml`, `country_HYE_l_english.yml`, and others where mod text legitimately contained `#`.
- [ Telemetry ] Fixed: the telemetry source file was accidentally minified to a single line, making it unreadable in version control and removing typed property/measurement signatures.

v1.1.3

  Functionality:

- [ Focus Tree ] Large focus trees now render through a limited concurrency pool, keeping progress updates responsive instead of freezing under memory pressure
- [ Focus Tree ] Added a "still working" indicator and a Reload button so a slow or failed render no longer leaves the preview stuck on a loading spinner
- [ Focus Tree ] Added a render timeout that surfaces a recoverable error panel rather than hanging indefinitely

  Bugfixes:

- [ Focus Tree ] Fixed focuses and inlay windows being rendered twice on the initial preview load

v1.1

  Functionality:

- Changed icon to match compatibility with CWTools
- [ Focus Tree ] Topbar has been made bigger
- [ Focus Tree ] Textbox and overlay checkboxes only apear if found in the file
- [ MIO ] previewer will show included traits
- [ MIO ] previewer also shows the ingame UI

  Bugfixes:

- [ Technology ] Fixed duplicate icon in previewer

v1.0

Functionality:

- Joint Focus trees can now be previed from their file or the linked national focus
- Custom Titlebars can now be shown in the focus tree preview (togglable)
- Custom Focus Overlays can now be shown in the focus tree preview (togglable)
- Focus Inlay Windows can now be shown in the focus tree preview (togglable)
- Changed feature settings to boolean instead of free text
- Add a setting to link technology interface files so the preview can look up other folders for technology icons

Bugfixes:

- Fixed error when copy paste the .mod file location. Now with "" the file will be located.
