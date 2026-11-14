# Editing SVG artwork inside a figure

Select an imported SVG or a placed library icon, open **Style → Edit artwork**, or double-click it on the figure canvas. Unlock locked objects first. Artwork inside a figure group no longer needs ungrouping: double-click the group (or choose **Edit inside group**) to open it, then select or double-click the artwork; nested groups open one level per double-click, and the Layers tree selects a nested drawing directly. A drawing inside a hidden or locked group cannot be edited until that group is shown and unlocked.

The artwork editor opens an independent draft. Click a visible part or choose it from the searchable Parts list. Groups can be selected in the list and moved together. Gradient stops appear in the same list; clipping definitions are retained without exposing their geometry as ordinary parts.

- Change fill, outline, outline width and opacity. Color values accept the same safe paints as SVG import, including existing local gradient references. Group color edits reach painted descendants while preserving parts explicitly set to no fill or no stroke.
- Drag parts, nudge with arrow keys (Shift moves 10 units), or edit offsets and dimensions. Dimensions use the part's own coordinates and transform, before any enclosing group transform. Rotate in 15-degree steps or flip horizontally and vertically.
- Duplicate, delete, hide, show, raise or lower a part. Ordering operates inside its current parent group. Add a rectangle, ellipse or text label using the toolbar.
- Edit plain text labels and their font size. Styled text spans retain their structure and remain available for styling and transforms; this version does not rewrite their text.
- Expand **Path geometry** to edit SVG path commands. Invalid paths and unsafe content are rejected before becoming the draft.
- **Points** edits a path's anchors and Bézier handles in the path's own coordinates. All SVG path commands are accepted, absolute and relative: quadratics are shown as their exact cubic equivalents and arcs as cubic pieces of at most 90 degrees. Drag an anchor (Shift keeps 45-degree directions), drag a handle (Shift keeps it on 45-degree directions from its anchor; a smooth anchor turns its other handle too; hold Alt to move one handle only, which makes the anchor a corner), drag on the empty canvas to select anchors with a marquee or Shift-click to add one, and use the arrow keys (Shift for ten units) to nudge the selected anchors. Esc during a drag cancels it and records nothing. Where a handle covers an anchor the handle is picked first, and a double-click on an anchor or handle adds nothing. An anchor whose two handles point opposite ways along one line reads as smooth (as S and T commands draw them); Smooth or Corner chosen without changing geometry holds until the path next changes. Double-click a segment to add an anchor there by exact subdivision; Delete removes the selected anchor. Smooth and Corner set the anchor type, Split opens a closed path or cuts an open one at the selected anchor, and Join connects two selected open endpoints that coincide within 0.001. The anchor's X and Y fields keep full precision. Each drag, nudge or button is one artwork undo step. The path data is rewritten only where geometry changed: untouched commands keep their exact text, closed subpaths stay closed, fill and clip rules are unchanged, and changed segments are written with as many decimals as their geometry needs (a split of a 0.01-unit curve keeps its midpoint 0.0078, never rounded to 0.008). Anything that cannot be represented exactly is refused with a message and the path stays as it was. Applying an edited path gives the artwork the usual modification note and removes its reviewed status.

**Undo/Redo** within the artwork editor affects the draft. Ctrl/Cmd+Z, Shift+Ctrl/Cmd+Z and Ctrl/Cmd+Y operate on artwork when focus is outside a text field. Input fields retain their normal text-editing shortcuts. Draft history is bounded to 50 changes and approximately 16 MB in each direction.

**Apply to figure** creates an independent asset for the selected copy. Other placed copies and the library original are preserved. The edited artwork fits the selected object's existing overall width and height; its position, rotation, opacity, layer and object identity remain intact. Inside a group, the edited artwork takes the same place among its siblings with the same position, scale and rotation in the group, while the group's own bounds and the other members stay exactly where they were, however the group is moved, rotated or scaled; replacing a nested image works the same way. A shared color from the Styles tab applied to a drawing is a recolor like any other: it adds the modification note and follows the same reviewed-status rules, and credits still list the drawing wherever it is nested. This means changing the artwork's outer bounds refits its contents to that placed size. Existing whole-icon fill/stroke overrides are incorporated into the draft so subsequent part colors remain visible.

Source, creator, license and existing attribution notes are retained. Edited artwork gains a modification note and loses the original's reviewed status. The project embeds both original and edited SVG data. Apply is one figure-history change and triggers normal local autosave. Cancel or Escape asks before discarding unapplied changes. Drafts themselves are not autosaved: apply before closing or refreshing the browser.

The editor uses the existing strict SVG validation and DOMPurify pipeline before rendering and committing. Scripts, remote resources and unsupported elements remain rejected. It uses no additional server, dependency, network access or project-format change. SVG icons remain vector artwork; bitmap editing is outside this feature.

## Validation

With the production build served by `npm start`:

```sh
npm test
npm run typecheck:domain
npm run build
npm run test:artwork-browser
npm run test:browser
```

The focused browser check covers copy isolation, cancel/undo/redo, gradient and clipping retention, dragging, geometry validation, text edits, placement/size preservation, attribution, autosave, portable reopen, SVG export and PNG pixel equality after reopening. Reports and screenshots are written to `reports/artwork` and bind their results to the tested build identifier.
