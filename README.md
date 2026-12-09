# RamenRouter

I built this for a very specific reason.

How small can I make a PCB, how much can I cram onto it, and how cheaply can I get it made?

Extra layers cost money. Finer traces cost money. Smaller holes cost money.
So let's fix those parameters and do some algorithmic gymnastics.

So, if you care more about making it fit AND work than making it pretty, meet Ramen Router.
100% vibe-coded. Ready to eat.

Runs in your browser. Everything is processed on your computer.

Nothing to install. Just load your DSN, let it cook, and export your SES.

[Open RamenRouter](https://effishen.github.io/RamenRouter/)

## Let's route a board

1. Place your components and set the board rules in your PCB editor, then export a **.dsn** file.
2. [Open RamenRouter](https://effishen.github.io/RamenRouter/) in a desktop browser and load that file. Or try the included example first.
3. Open **Routing rules** if you want to change the routing options or give individual nets their own rules.
4. Click **Start routing**.
5. Download the **SES routing session** and import it back into the editor that exported your board.

You can also download a routed DSN, a check report and the job log.

### Check the board size

**Board scale**, below the filename, shows the board's width and height. Open it to check the via copper diameters too.

**Automatic** recognises EasyEDA Standard exports, including its older flattened layout, and uses the correct 10-mil coordinate scale. EasyEDA Pro and other files declared in mil keep their declared units, unless their vias would then be too small to make (under 0.15 mm) while 10-mil coordinates give ordinary vias; such files, including some EasyEDA Pro exports, use the 10-mil scale. Other CAD formats keep their declared units. This also gives physical rules such as the board-edge gap the correct size.

Compare the displayed sizes with your PCB editor. You can still choose **EasyEDA Standard** manually, or use **DSN units** to keep the sizes declared in the file.

Changing the scale updates the measurements and keeps your current routes. The coordinates sent back to your PCB editor stay the same. This choice applies only to the loaded board; a DSN saved from RamenRouter keeps it for next time.

![RamenRouter showing a routed example board](images/demo.png)

## Want to use it offline?

Download the [current RamenRouter folder](https://github.com/effishen/RamenRouter/archive/refs/heads/main.zip), extract the whole folder, and double-click **index.html**.

Keep all the files together. Once you've downloaded the app, you don't need an internet connection.

## See what it's doing

Scroll to zoom, drag to pan, and press **F** to fit the board. **Visible layers** lets you show or hide layers. **Airwires** are guide lines for connections that still need routing; they aren't copper traces.

During a run, a small chart under the counters shows how many connections are left in each saved result, and says when there has been no improvement for a while.

Keyboard shortcuts (also listed under **?**):

| Keys | Does |
|---|---|
| **Ctrl/⌘ + Enter** | Start routing |
| **Ctrl/⌘ + S** | Save the routing session (the best result so far while routing) |
| **F** or **0** | Fit the board |
| **+** / **−** | Zoom in or out |
| **1**–**9** | Show or hide that layer; with **Shift**, show only that layer |
| **A** / **P** | Airwires, or pads and vias, on or off |
| **Esc** | Clear the picked net |

The job overview shows **Attempt #**, **Time left**, **Refinement** and **Finishing repairs**, including how many rounds are still available. Those are limits, so a run can finish before using them all. The time shown is the remaining job budget, rather than a prediction of when your board will be done. It stays still while routing is paused for your decision and resumes when you continue.

The activity line and log explain what RamenRouter is working on. **Live work** highlights the pads, vias, search paths and checks happening on the board. Trial paths are shown separately from completed tracks. The preview shows a sample of the work, so you won't see every search. Turn it off if you prefer a quiet display. Reduced-motion settings keep the highlights still.

## Keep routes away from the board edge

In **Routing rules → Routing options**, turn on **Avoid board edge** and enter the **Minimum gap** in millimetres, for example **0.2 mm**. The gap is measured from the outside copper of each trace or via to the outline, including board cutouts. A 0.2 mm wide trace needs its centre at least 0.3 mm from the edge when the gap is 0.2 mm. Routing, pad escapes, refinement and flexible finishing use the same distance.

Leave the option off to use the imported file's edge rule, or its general clearance when no separate edge rule is available. Component and pad positions stay as imported. Existing traces and vias are checked against your choice; violations are reported. Turn on **Rework existing routes** to let ordinary imported routing change, or use **Clear routing & start over** if you want to remove all routing first.

The choice is saved for your next run and recorded in routed DSN exports for reuse in RamenRouter. The SES contains the resulting routes; it does not transfer this setting into your PCB editor's rule setup.

## More time, more attempts, or refine the best

When the time limit runs out, the job pauses at the next safe point. Choose extra minutes and **Extend time** to carry on from there. This also works if it was still preparing the board and hadn't drawn any traces yet. Keep the page open while it's paused.

When routing attempts run out, choose more attempts and **Add attempts** to keep searching from the same job. The attempt count continues where it stopped, and the best checked result stays available.

You can also choose **Refine current best** to work on the result already shown. This cleans up unused copper, tries shorter paths and checks for redundant vias. It doesn't spend more full-board routing attempts. Useful escape traces on unfinished nets and fixed or protected copper are kept.

For the last four missing connections, **Try flexible finishing** looks for paths with flexible bends and tries small moves of blocking traces. Turn on **Rework existing routes** to let imported routing change during a routing job. Choosing **Try flexible finishing** directly on the best result also permits ordinary imported traces to move. It keeps component positions, trace widths and routing rules, checks that existing pad connections remain intact, and keeps only an improvement that passes its checks. It can make snake-like paths with bends beyond 45° and 90°; completing every board isn't guaranteed.

The prompt suggests one of these, based on what's left and whether the run was still improving: flexible finishing for the last few pad connections, more attempts or time while connections are still dropping, or ending the run when it has stalled. While the run waits, the preview shows the best checked result and lists its missing connections, with advice next to each net where there is some.

These choices are available from the budget prompt and the best-result controls. You can refine or try flexible finishing after stopping, too. Each action keeps the previous checked result available if you stop it or a trial fails.

**Stop routing** keeps the best checked attempt available. Choose **View best result** to see the missing connections and placement advice, or **Keep stopped** to leave it alone. Looking at the result doesn't restart anything. The timer and counts stay where you stopped.

If the board is complete, the export button gets a gentle highlight. If something needs attention, the app points you towards the relevant advice instead.

## Finish a partly routed board

Load the partly routed **DSN**, then turn on **Routing rules → Routing options → Rework existing routes**. Ordinary imported traces and vias can be rerouted to make room. Components, pads, fixed or protected copper, widths and clearance rules stay in place. Leave this off when you want the imported routing held fixed during the routing job.

Keep **Smart search** on. The router can carry a checked trial layout forward even if moving a blocking route temporarily leaves more connections to repair. Your best checked result stays separate, so stopping or running out of time keeps that result available. Refinement also checks redundant segments inside completed routes; useful copper on unfinished nets is kept.

For a tight board with several missing connections, enable **Ramen SMD escape** too. With **Rework existing routes** and **Smart search** on, the router can rebuild ordinary routing, learn which pads lost their way out, and keep space for their escapes in the next layout. It tries repairs after each group of up to 12 routing attempts. Attempts and time belong to the whole job, including these new layouts. Fixed or protected copper stays in place, and a rebuilt layout must preserve your original pad connections before it can replace your best result.

Set **Avoid board edge** to your required gap, leave **Prefer alternating layer directions** off, and enable **Flexible finishing** for the last four connections. Keep **Optimize after routing** on to clean up redundant copper. Give difficult boards more than 12 attempts so the router can try another layout. Add time or attempts when prompted if you want it to keep searching. These options give it more ways to finish; they do not guarantee completion.

## Start over with an already routed board

Load your partly or fully routed DSN, then choose **Clear routing & start over** below the filename.

Save any result you want to keep first. After confirmation, this removes all traces and routing vias, including fixed or protected ones. Components, pads, connections, imported copper, the board outline and board rules stay in place. The original file on your computer is unchanged.

Check the cleared board, then click **Start routing** when you're ready.

## Choose how it routes

Open **Routing rules → Routing options**. **Apply rules** saves your changes; **Cancel** discards them.

- **Smart search** gives difficult connections more attention and tries focused repairs when only a few remain. More **Routing attempts** gives it more chances. It keeps the best checked result along the way.
- **Rework existing routes** lets the main routing search change ordinary imported traces and vias. Fixed or protected copper and component positions stay put. It is off by default.
- **Ramen SMD escape** prepares extra short connections from surface-mount pads to nearby vias. With **Smart search** on and **Rework existing routes** off, the first half of the attempts routes without them, so vias appear only where a connection needs one; if connections are still missing, the remaining attempts use the escapes. The better checked result is kept. Connections needed to reach a net's chosen main layers are tried automatically, even with this switch off.
- **Optimize after routing** refines the routes and tries to reduce vias.
- **Flexible finishing** adds an optional stage after refinement for the last four missing connections. Leave it off to use the ordinary routing stages; you can still try it from the best-result controls later.
- **Prefer alternating layer directions** encourages vertical traces on the top layer, horizontal on the next, and alternating directions through the stack. The dialog shows the preference for each layer. It's off by default, can bend where needed, and has no effect on single-layer boards.
- **Allow vias in SMD pads** permits holes in those pads. It doesn't require them. Leave it off and RamenRouter tries to fan out to a via outside the pad when a layer change is needed. Turn it on only if your board can be made that way.
- **Routing attempts** and **Time limit** set the budget for the whole job.

Changing these options keeps your current result and affects the next run.

If connections remain with alternating directions enabled, you can choose to turn that preference off and retry. If vias in SMD pads might help, you can choose **Enable and reroute** or **Keep current rules**. Neither setting changes unless you choose it. Download the current result before retrying if you want to keep it.

Separate vias keep their copper clearance, even when they belong to the same net. Allowing a via in a pad doesn't allow two vias to overlap.

Via circles show the outer copper diameter from your DSN at the same scale as the pads and tracks. Drill-hole sizes aren't guessed. Check the drill sizes and your manufacturer's rules in your PCB editor before ordering.

## Give particular nets their own rules

In **Routing rules → Net rules**, find a net and tick its main routing layers. Pick one layer or several.

Checking a layer means: get to it, then stay there. If a pad sits on another layer, RamenRouter tries to reach the chosen layers with a nearby via. With vias in SMD pads off, it looks for a short, full-width escape to a via outside the pad. With the option on, a via inside the pad is also allowed. This works at either end of the connection, including rules imported with your board.

All layers selected? Routing works as usual. Clearances, trace widths and the other rules still apply. Pads and through vias keep their actual layer spans; these checkboxes don't change how your board is built.

If a pad's centre is blocked, RamenRouter also looks for a legal connection elsewhere inside it. If no escape fits, the log names the affected pads. Check their spacing, the via size, obstacles and your layer choices.

Tick **Prefer shorter routes** for nets where length matters. They get earlier access to space and more attention to shorter paths, even if that needs more vias. With **Smart search**, RamenRouter can keep looking for a shorter result after connecting the board. Finishing the board and following its rules still come first. This doesn't guarantee the shortest possible route or match trace lengths.

**Reset** restores a net's layer and shorter-route choices from your imported file. **Visible layers** only changes the preview.

Recognised EasyEDA layers are shown as **Top Layer**, **Inner1**, **Inner2** and **Bottom Layer**, from top to bottom, with their original numbers in brackets.

### Change a bunch of nets at once

Use a column's header checkbox to tick or untick every net shown in the table. No filter means all nets. With a filter, only the matching nets change.

Use **\*** as a wildcard:

| Search | Finds |
| --- | --- |
| **USB\*** | Names starting with USB |
| **\*CLK** | Names ending with CLK |
| **\*CLK\*** | Names containing CLK |

Search ignores capitalisation. Plain text finds any part of a name.

### Keep your result before applying net rules

Applying per-net changes returns the board to its input routing, including its imported traces and vias. Download the current result first if you want it.

If existing traces conflict with your layer choices, change the selection or use **Clear routing & start over**. Check any warnings, then start a new run.

Exported DSN files keep your layer choices, SMD-via rule and shorter-route preferences for reopening in RamenRouter.

## Same board, another revision?

When you load a similar board, RamenRouter can ask **Reuse previous routing rules?** It checks that the nets, connected pins and layer names and order match.

Choose **Reuse previous rules** to bring over your main-layer and shorter-route choices. The new file still supplies its own layout, traces, vias, widths and other board rules.

Your overall routing options stay as you set them.

Choose **Use imported rules**, close the dialog or press Escape to keep the new file's choices. Routing waits for you to decide. If the old choices can't be applied, the new input is kept and you can try again or use its imported rules.

The latest board's net choices are remembered in this browser when local storage is available. If saving is blocked, they're available only while the page stays open. This remembers matching details, the filename and per-net choices. It doesn't save the board geometry, copper or routed result. Nothing is uploaded.

## Save the best result while it runs

Every result RamenRouter keeps has passed the full rule check, so you don't have to wait for the end. While routing runs or waits for your decision, **Routing session** saves the best result so far (its file name ends in `-best-so-far`). Routing carries on; save again later for a newer result.

## Fix one net

Click a trace, pad or via on the board to pick its net. Its copper is highlighted, and the panel shows its traces, vias and missing connections.

- **Rip up this net** removes the net's movable traces and vias. Choose **Route again**, and RamenRouter routes the missing connections while keeping every other route as it is.
- **Keep its routes fixed** marks the net's traces and vias as protected, so they stay put even with **Rework existing routes** on. **Allow rerouting** undoes it. Fixed copper is kept in DSN exports.

## Earlier runs

RamenRouter keeps the last few results for the board you have loaded, including refinements. **Earlier runs** lists them with their connections left, vias, length and time. Choose **Use this** to view an earlier result again and export it. Loading another board clears the list.

## KiCad boards and copper zones

KiCad's Specctra export loads directly. Its pad-to-pad clearance (`smd_smd`) is used only to check the imported pads, since routing never moves them, and part-number labels on components are ignored.

KiCad writes each copper zone as an outline, not as the filled copper. When a zone outline covers pads of other nets, RamenRouter treats it as a pour your editor refills: routes may cross it, and its net is connected with traces and vias like any other. Refill the zones after importing the session. Copper areas that don't cover other nets' pads are still treated as real copper.

If you plan to rely on the zone for a net such as GND, turn on **Leave zone nets to their zones**. Pads and vias inside the zone outline then count as joined by the zone, so RamenRouter only routes that net to pads outside it. Your editor makes that connection when it refills the zone, so refill it and run your editor's connection check: other routes can cut a zone into separate pieces.

## Routes ready for your PCB editor

RamenRouter connects your nets with traces and vias. It only counts copper already present in your imported board; it does not create copper fills to stand in for missing routes.

If your file contains copper areas, use **Imported copper** to show or hide them in the preview. DSN keeps your imported copper. SES contains tracks and vias, so import it back into the same board in your PCB editor.

## Board won't finish?

Open **Placement advice** and choose **Show area** to find the problem spot. It can point out overlapping pads and suggest changes to try in your PCB editor. If the file doesn't include component names, you'll see pad and net labels instead.

Make the changes in your editor, export a new DSN and try again. Advice gives you somewhere to start; it doesn't promise that moving one part will finish the board.

## See how the run went

Open **Run report** after routing. See how long it took, when the first complete checked result appeared, and where the time went. The report also shows progress, attempts, repairs, remaining connections, rule issues, trace length and via count.

Paused time is kept separate. If you stopped early, the report shows only the measurements received up to that point.

Want to compare computers? Turn on **Fixed-work benchmark** in **Routing rules** before starting. It gives difficult fanout searches a fixed amount of work so the computers have a fairer task to compare. You can still stop or extend the run. Leave it off for everyday routing.

Use **Export benchmark** to save a report, then **Compare benchmark** on another computer to compare it with that machine's run. Give each machine a device label. The report includes a board fingerprint and settings, but no board geometry or net names.

Use the same board file, rules, RamenRouter version and **Live work** setting. A speed comparison needs finished, fully checked benchmark runs with matching work and results; the comparison points out mismatches.

Power settings, browser versions and other things running on your computer affect the time. Repeat a run if something looks odd. This measures RamenRouter's browser routing workload, rather than every processor core at once.

## For developers: checks

`node tests/run-tests.js` runs the engine checks without a browser: DSN import of KiCad and EasyEDA Pro details, copper zones, the board-outline index against a full scan, and a full route of the demo board with its exports.

`node tools/route-headless.js board.dsn '{"timeoutMinutes":3}'` routes any DSN in Node and prints one line of results. `node tests/regression.js <PCBench folder>` routes a fixed set of public KiCad boards from the freerouting repository and compares them with `tests/regression-baseline.json`; add `--update` to accept new numbers. GitHub runs both on every push and pull request (see `.github/workflows/checks.yml`) and shows a table in the run summary.

## Before you close the page or order the board

Download anything you want to keep **before another run, a refresh or closing the page**. Results aren't saved automatically.

Import the session into your PCB editor, review the routes, refill any copper pours and run the editor's checks. Some connections may need finishing by hand. Check the completed board before sending it for manufacture.

[License](LICENSE)
