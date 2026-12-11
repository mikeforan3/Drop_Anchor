# Drop Anchor v.23
A versatile anchor placement tool for After Effects

Designed by Mike Foran and Mike Ricca

------------------------------------------------------------------------

OVERVIEW

Drop Anchor is an After Effects ScriptUI panel that lets you reposition a layer's anchor point to any location — while automatically offsetting all Position keyframes to preserve the layer's visual registration. It works on 2D and 3D layers, supports parented layers at any nesting depth, and can operate on multiple selected layers simultaneously. A headless script with just the core Crosshair function is also available for those who run tool managers like Kbar.

------------------------------------------------------------------------

INSTALLATION

1. Copy Drop_Anchor.jsx into your After Effects scripts folder:
 macOS: Applications/Adobe After Effects <version>/Scripts/ScriptUI Panels/
 Windows: Program Files\Adobe\Adobe After Effects <version>\Support Files\Scripts\ScriptUI Panels\
2. Restart After Effects (or use File > Scripts > Run Script File for a one-time run).
3. Open the panel via Window > Drop_Anchor.jsx.

------------------------------------------------------------------------

PANEL LAYOUT

The panel contains a 3x3 directional arrow pad, a bottom control row, and a help button.

 ↖ ↑ ↗  
 ← ⊗ →  
 ↙ ↓ ↘  
 ⌖ ◻ ?

Arrow buttons (↖ ↑ ↗ ← → ↙ ↓ ↘) Nudge or snap the anchor point
Center button (⊗) Snap anchor to center, or reset Z on 3D layers (right-click)
Crosshair toggle (⌖ then ⚓) Place and apply the Anchor Crosshair
Mask toggle (◻) Toggle mask-aware bounds for grid snapping
Help button (?) Open the built-in help window

------------------------------------------------------------------------

FEATURES

1. Nudge

Left-click any arrow button to move the anchor point in that direction. The Position property (and all its keyframes) is automatically updated so the layer does not shift visually. Helpful for precise control of the anchor coordinates.

Step size modifiers (hold while clicking):

 No modifier 5 px
 Shift 1 px
 Ctrl + Shift 10 px

------------------------------------------------------------------------

2. Grid Snap (Alt + Click)

Hold Alt and click any arrow button (or the center ⊗ button) to snap the anchor point directly to one of nine grid positions defined by the layer's bounding rectangle. When the Mask toggle is active, bounds are further tightened to the union of all enabled Add-mode masks on the layer.

------------------------------------------------------------------------

3. Anchor Crosshair

The crosshair workflow lets you drag the anchor point to an exact position in the Composition viewer.

Step 1 — Place:
 1. Select the target layer(s) in the Timeline.
 2. Click the ⌖ button. The button changes to ⚓ and a guide shape
 layer named "Anchor Crosshair – drag me" is created in the comp.
 3. Drag the crosshair layer in the Viewer to the desired position.

Step 2 — Apply:
 4. Click the ⚓ button. The crosshair is removed and the anchor point
 of every originally-selected layer is moved to the crosshair's
 position. Position keyframes are compensated automatically.

Note: Any nudge or snap operation while the crosshair is live will discard the crosshair and reset the button to ⌖.

3D layer behavior: When the first selected layer is a 3D layer, the crosshair is itself made a 3D guide layer, and the anchor can be placed on the Z axis as well.

The default Nudge and Snap buttons only apply to X,Y cordinates. However, if the user Right-clicks the center ⊗ button it will reset the Z coordinates of the anchor point to 0 on all selected 3D layers, leaving X and Y unchanged.

------------------------------------------------------------------------

4. Mask-Aware Bounds Toggle (◻)

Click the ◻ button to toggle mask-aware bounds on or off. When active, Grid Snap uses the bounding box of enabled Add-mode masks rather than the full layer rectangle, allowing precise snapping within a masked region.

------------------------------------------------------------------------

NOTES AND LIMITATIONS

- The crosshair layer is a guide layer and will not appear in renders. However, it is recommended to complete dropping the anchor, or deleting the crosshairs. It can be deleted mid-action without error.
- Mask-aware snapping recognizes only Add-mode masks. Subtract, Intersect, and Difference masks are ignored in bounds calculations.
- Grid Snap skips layers that throw errors (e.g., layers whose Anchor Point or Position properties are inaccessible) and reports skipped layer names in an alert.

------------------------------------------------------------------------

HEADLESS SCRIPTS

For those who run managers like KBar, assign a keyboard shortcut, or other Non-UI reason, there are headless scripts for just the core Crosshair function. Run DropAnchor_Headless.jsx once to place the crosshairs, and run it a second time to drop the anchor at the crosshair coordinates. As with the UI version, you can delete the crosshairs if you do not wish to complete the operation. Additionally, the script Drop_Anchor_Reset.jsx will reset the Z coordinate to 0. 
