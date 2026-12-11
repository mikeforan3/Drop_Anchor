// Drop Anchor — designed by Mike Foran and Mike Ricca
// This script helps move the anchor point anywhere while maintaining visual position. Select the "?" button for complete directions.

var VERSION = "23"; // ← edit version number here

(function anchorNudgePanel(thisObj) {

    var CROSS_NAME       = "🎯 Anchor Crosshair – drag me";
    var helpWin        = null;
    var pendingTargets = []; // layers captured at crosshair-creation time
    var gToggleBtn     = null; // reference to the crosshair toggle button (for state resets)
    var gMaskBtn       = null; // reference to the mask-bounds toggle button

    // Icon states for the toggle button
    var ICON_SET   = "𖦏"; // ⌖ — crosshair not yet placed
    var ICON_APPLY = "\u2693"; // ⚓ — crosshair is live, ready to apply

    // =========================
    // FUNCTIONS FIRST
    // =========================

    function getStep(dx, dy) {
        var ks = ScriptUI.environment.keyboardState;
        if (ks.ctrlKey && ks.shiftKey) return [dx * 10, dy * 10];
        if (ks.shiftKey) return [dx, dy];
        return [dx * 5, dy * 5];
    }

    function offsetPosition(prop, dx, dy, dz) {
        // dz is optional; defaults to 0 for 2D callers.
        dz = (dz === undefined) ? 0 : dz;
        var v;
        if (prop.numKeys > 0) {
            for (var k = 1; k <= prop.numKeys; k++) {
                v = prop.keyValue(k);
                if (v.length === 2) {
                    prop.setValueAtKey(k, [v[0] + dx, v[1] + dy]);
                } else {
                    prop.setValueAtKey(k, [v[0] + dx, v[1] + dy, v[2] + dz]);
                }
            }
        } else {
            v = prop.value;
            if (v.length === 2) {
                prop.setValue([v[0] + dx, v[1] + dy]);
            } else {
                prop.setValue([v[0] + dx, v[1] + dy, v[2] + dz]);
            }
        }
    }

    function nudgeSelectedLayers(dx, dy) {

        var comp = app.project.activeItem;
        if (!(comp && comp.selectedLayers.length)) return;

        // If a crosshair is live, discard it — any nudge/snap invalidates it.
        if (findCrosshairLayer(comp)) {
            removeCrosshairLayer(comp);
            pendingTargets = [];
            if (gToggleBtn) {
                gToggleBtn.text    = ICON_SET;
                gToggleBtn.helpTip = "Create crosshair \u2013 drag it in the viewer to your target point";
            }
        }

        app.beginUndoGroup("Anchor + Position Sync");

        var t = comp.time;

        // Snapshot selected layers before writing anything — iterating
        // comp.selectedLayers live causes AE to deselect layers mid-loop.
        var layers = [];
        for (var i = 0; i < comp.selectedLayers.length; i++) {
            layers.push(comp.selectedLayers[i]);
        }

        for (var i = 0; i < layers.length; i++) {

            var layer = layers[i];

            var anchor   = layer.property("Anchor Point");
            var position = layer.property("Position");

            if (!anchor || !position) continue;

            var oldAnchor = anchor.value;

            if (layer.threeDLayer) {
                var anchorZ     = oldAnchor[2] || 0;
                var newAnchor3D = [oldAnchor[0] + dx, oldAnchor[1] + dy, anchorZ];
                var delta       = compute3DPositionDelta(layer, oldAnchor, newAnchor3D, t);

                anchor.setValue(newAnchor3D);
                offsetPosition(position, delta[0], delta[1], delta[2]);

            } else {
                // 2D layer: set new anchor then compensate position per-keyframe.
                anchor.setValue([oldAnchor[0] + dx, oldAnchor[1] + dy]);
                compensate2DPosition(layer, position, dx, dy, t);
            }
        }

        app.endUndoGroup();
    }

    // -------------------------------------------------------
    // Transform an anchor-space delta vector [dx, dy, dz] through
    // the layer's scale and full 3D rotation stack to get the
    // equivalent world-space displacement. No expression engine,
    // no temp layers — pure ExtendScript matrix math.
    //
    // AE rotation order (verified): Rx * Ry * Rz applied to column vectors
    // means Rz is innermost (applied first), then Ry, then Rx.
    // Orientation uses the same ZYX convention.
    // -------------------------------------------------------
    function anchorDeltaToWorld(layer, dx, dy, dz, t) {

        var scale = layer.transform.scale.valueAtTime(t, false);
        var x = dx * (scale[0] / 100);
        var y = dy * (scale[1] / 100);
        var z = dz * (scale[2] / 100);

        function rotX(vx, vy, vz, a) {
            var c = Math.cos(a), s = Math.sin(a);
            return [vx, vy * c - vz * s, vy * s + vz * c];
        }
        function rotY(vx, vy, vz, a) {
            var c = Math.cos(a), s = Math.sin(a);
            return [vx * c + vz * s, vy, -vx * s + vz * c];
        }
        function rotZ(vx, vy, vz, a) {
            var c = Math.cos(a), s = Math.sin(a);
            return [vx * c - vy * s, vx * s + vy * c, vz];
        }

        // 1. Orientation (Rz first, then Ry, then Rx on the vector)
        var ori = layer.transform.orientation.valueAtTime(t, false);
        var v = rotZ(x, y, z,               ori[2] * Math.PI / 180);
            v = rotY(v[0], v[1], v[2],      ori[1] * Math.PI / 180);
            v = rotX(v[0], v[1], v[2],      ori[0] * Math.PI / 180);

        // 2. Individual rotation properties — Rz first, then Ry, then Rx.
        v = rotZ(v[0], v[1], v[2],  layer.transform.zRotation.valueAtTime(t, false) * Math.PI / 180);
        v = rotY(v[0], v[1], v[2],  layer.transform.yRotation.valueAtTime(t, false) * Math.PI / 180);
        v = rotX(v[0], v[1], v[2],  layer.transform.xRotation.valueAtTime(t, false) * Math.PI / 180);

        return v;
    }

    // -------------------------------------------------------
    // Convert a point from layer-local space to the layer's PARENT
    // space (one level up), at time t.  This is a single-level
    // transform — call layerToWorld() to walk the full chain.
    // For 3D: applies scale → rotation → translation.
    // -------------------------------------------------------
    function layerToParent(layer, pt, t) {

        var pos    = layer.transform.position.valueAtTime(t, false);
        var anchor = layer.transform.anchorPoint.valueAtTime(t, false);
        var scale  = layer.transform.scale.valueAtTime(t, false);
        var sx = scale[0] / 100;
        var sy = scale[1] / 100;

        // AE forward transform: translate pt relative to anchor, scale, rotate, then
        // place the result at Position in parent space.
        //   parentPt = rotate( scale( pt - anchor ) ) + pos
        var rx0 = pt[0] - anchor[0];
        var ry0 = pt[1] - anchor[1];

        if (!layer.threeDLayer) {
            var rot2D = layer.transform.rotation.valueAtTime(t, false) * Math.PI / 180;
            var sx0 = rx0 * sx;
            var sy0 = ry0 * sy;
            return [
                sx0 * Math.cos(rot2D) - sy0 * Math.sin(rot2D) + pos[0],
                sx0 * Math.sin(rot2D) + sy0 * Math.cos(rot2D) + pos[1]
            ];
        }

        // 3D: the anchor-relative delta goes through scale+rotation via anchorDeltaToWorld.
        var rz0 = (pt[2] || 0) - (anchor[2] || 0);
        var w   = anchorDeltaToWorld(layer, rx0, ry0, rz0, t);
        return [pos[0] + w[0], pos[1] + w[1], (pos[2] || 0) + w[2]];
    }

    // Alias kept for any callers that used the old name (crosshair code).
    function layerToComp(layer, pt, t) {
        return layerToWorld(layer, pt, t);
    }

    // -------------------------------------------------------
    // Walk the full parent chain to get a world-space point.
    // layerToParent() only goes one level; this iterates until
    // there is no more parent.
    // -------------------------------------------------------
    function layerToWorld(layer, pt, t) {
        var result = layerToParent(layer, pt, t);
        var current = layer;
        while (current.parent) {
            current = current.parent;
            result = layerToParent(current, result, t);
        }
        return result;
    }

    // -------------------------------------------------------
    // Return the world-space position of a layer's anchor point.
    // For a child layer this walks the full parent chain instead of
    // reading Position directly (which is parent-local for children).
    // -------------------------------------------------------
    function layerAnchorInWorld(layer, t) {
        var anchor = layer.transform.anchorPoint.valueAtTime(t, false);
        // layerToWorld starts by applying THIS layer's own transform,
        // so pass the anchor as a layer-local point.
        return layerToWorld(layer, anchor, t);
    }

    // -------------------------------------------------------
    // Compute the Position delta needed to keep a 3D layer visually
    // stationary when its anchor moves from oldAnchor to newAnchor
    // (both in layer-local space).
    //
    // Uses layerToWorld to find the world-space displacement of the
    // anchor, then inverts through the parent chain via a numerical
    // Jacobian. Works correctly at any nesting depth.
    // -------------------------------------------------------
    function compute3DPositionDelta(layer, oldAnchor, newAnchor, t) {

        var oldWorld = layerToWorld(layer, [oldAnchor[0], oldAnchor[1], oldAnchor[2] || 0], t);
        var newWorld = layerToWorld(layer, [newAnchor[0], newAnchor[1], newAnchor[2] || 0], t);

        var wdx = newWorld[0] - oldWorld[0];
        var wdy = newWorld[1] - oldWorld[1];
        var wdz = (newWorld[2] || 0) - (oldWorld[2] || 0);

        // Root layer: Position IS world space.
        if (!layer.parent) {
            return [wdx, wdy, wdz];
        }

        // Child layer: Position is in parent-local space.
        // Build a numerical Jacobian of the parent's local→world transform,
        // then project the world delta onto the parent's local axes.
        var parentLayer = layer.parent;
        var a  = parentLayer.transform.anchorPoint.valueAtTime(t, false);
        var pa = [a[0], a[1], a[2] || 0];
        var eps = 1.0;

        var o0 = layerToWorld(parentLayer, pa, t);
        var ox = layerToWorld(parentLayer, [pa[0]+eps, pa[1],     pa[2]    ], t);
        var oy = layerToWorld(parentLayer, [pa[0],     pa[1]+eps, pa[2]    ], t);
        var oz = layerToWorld(parentLayer, [pa[0],     pa[1],     pa[2]+eps], t);

        var ex = [(ox[0]-o0[0])/eps, (ox[1]-o0[1])/eps, ((ox[2]||0)-(o0[2]||0))/eps];
        var ey = [(oy[0]-o0[0])/eps, (oy[1]-o0[1])/eps, ((oy[2]||0)-(o0[2]||0))/eps];
        var ez = [(oz[0]-o0[0])/eps, (oz[1]-o0[1])/eps, ((oz[2]||0)-(o0[2]||0))/eps];

        var exMag2 = ex[0]*ex[0] + ex[1]*ex[1] + ex[2]*ex[2];
        var eyMag2 = ey[0]*ey[0] + ey[1]*ey[1] + ey[2]*ey[2];
        var ezMag2 = ez[0]*ez[0] + ez[1]*ez[1] + ez[2]*ez[2];

        var lx = (exMag2 > 0) ? (wdx*ex[0] + wdy*ex[1] + wdz*ex[2]) / exMag2 : 0;
        var ly = (eyMag2 > 0) ? (wdx*ey[0] + wdy*ey[1] + wdz*ey[2]) / eyMag2 : 0;
        var lz = (ezMag2 > 0) ? (wdx*ez[0] + wdy*ez[1] + wdz*ez[2]) / ezMag2 : 0;

        return [lx, ly, lz];
    }

    // -------------------------------------------------------
    // Build the 4x4 rotation matrix for a 3D layer (world-from-layer,
    // excluding scale and translation). Returns a flat 9-element array
    // representing just the upper-left 3x3 (the rotation part).
    //
    // Column i of this matrix is the world-space direction of the
    // layer's local +X, +Y, +Z axes respectively.
    // -------------------------------------------------------
    function layerRotationMatrix(layer, t) {

        function rotX(a) {
            var c = Math.cos(a), s = Math.sin(a);
            return [[1,0,0],[0,c,-s],[0,s,c]];
        }
        function rotY(a) {
            var c = Math.cos(a), s = Math.sin(a);
            return [[c,0,s],[0,1,0],[-s,0,c]];
        }
        function rotZ(a) {
            var c = Math.cos(a), s = Math.sin(a);
            return [[c,-s,0],[s,c,0],[0,0,1]];
        }
        function mul33(A, B) {
            var R = [[0,0,0],[0,0,0],[0,0,0]];
            for (var r = 0; r < 3; r++)
                for (var c = 0; c < 3; c++)
                    for (var k = 0; k < 3; k++)
                        R[r][c] += A[r][k] * B[k][c];
            return R;
        }
        function applyMat(M, v) {
            return [
                M[0][0]*v[0] + M[0][1]*v[1] + M[0][2]*v[2],
                M[1][0]*v[0] + M[1][1]*v[1] + M[1][2]*v[2],
                M[2][0]*v[0] + M[2][1]*v[1] + M[2][2]*v[2]
            ];
        }

        var ori = layer.transform.orientation.valueAtTime(t, false);
        var rx  = layer.transform.xRotation.valueAtTime(t, false) * Math.PI / 180;
        var ry  = layer.transform.yRotation.valueAtTime(t, false) * Math.PI / 180;
        var rz  = layer.transform.zRotation.valueAtTime(t, false) * Math.PI / 180;
        var ox  = ori[0] * Math.PI / 180;
        var oy  = ori[1] * Math.PI / 180;
        var oz  = ori[2] * Math.PI / 180;

        // Orientation: Rx(ox) * Ry(oy) * Rz(oz)
        var M = mul33(rotX(ox), mul33(rotY(oy), rotZ(oz)));
        // Individual rotations on top: Rx(rx) * Ry(ry) * Rz(rz) * M
        M = mul33(rotX(rx), mul33(rotY(ry), mul33(rotZ(rz), M)));

        return { mat: M, apply: applyMat };
    }


    // -------------------------------------------------------
    // Compensate Position of a 2D layer to keep it visually stationary
    // after its anchor moves by [dx, dy] in layer-local space.
    //
    // Position is the location of the anchor point expressed in the
    // PARENT's local frame (or comp space, for a top-level layer) — i.e.
    // posNew = posOld + R(layerRotation) * S(layerScale) * (anchorDelta).
    // No further walk up the ancestor chain is needed or correct: the
    // parent's own rotation/scale is applied uniformly to the whole
    // parent-local frame (including Position), so it already "comes along
    // for free" and must NOT be re-applied here.
    //
    // Iterates per-keyframe so the correct delta is computed at each
    // keyframe's own time (a single delta at the current time applied
    // uniformly is wrong when the layer's own rotation/scale is animated).
    // -------------------------------------------------------
    function compensate2DPosition(layer, posProp, dx, dy, fallbackTime) {

        function deltaAtTime(t) {
            var lScale = layer.transform.scale.valueAtTime(t, false);
            var lRot   = layer.transform.rotation.valueAtTime(t, false) * Math.PI / 180;
            var lsx    = lScale[0] / 100;
            var lsy    = lScale[1] / 100;
            var wdx    = (dx * lsx) * Math.cos(lRot) - (dy * lsy) * Math.sin(lRot);
            var wdy    = (dx * lsx) * Math.sin(lRot) + (dy * lsy) * Math.cos(lRot);
            return [wdx, wdy];
        }

        if (posProp.numKeys > 0) {
            for (var k = 1; k <= posProp.numKeys; k++) {
                var kt = posProp.keyTime(k);
                var kv = posProp.keyValue(k);
                var d  = deltaAtTime(kt);
                if (kv.length === 2) {
                    posProp.setValueAtKey(k, [kv[0] + d[0], kv[1] + d[1]]);
                } else {
                    posProp.setValueAtKey(k, [kv[0] + d[0], kv[1] + d[1], kv[2]]);
                }
            }
        } else {
            var d0 = deltaAtTime(fallbackTime);
            var sv = posProp.value;
            if (sv.length === 2) {
                posProp.setValue([sv[0] + d0[0], sv[1] + d0[1]]);
            } else {
                posProp.setValue([sv[0] + d0[0], sv[1] + d0[1], sv[2]]);
            }
        }
    }

    // -------------------------------------------------------
    // Get layer bounds in layer-local space.
    // When the mask-bounds button (⛶) is active, the bounds are
    // tightened to the intersection of all ENABLED masks on the layer.
    // -------------------------------------------------------
    function getLayerBounds(layer, comp) {

        var useMasks = (gMaskBtn && gMaskBtn._active);

        // Base bounds from sourceRectAtTime (respects text / shape / footage size).
        var base;
        try {
            var rect = layer.sourceRectAtTime(comp.time, false);
            if (rect) {
                base = {
                    left:   rect.left,
                    top:    rect.top,
                    right:  rect.left + rect.width,
                    bottom: rect.top  + rect.height,
                    width:  rect.width,
                    height: rect.height
                };
            }
        } catch (e) {}

        if (!base) {
            base = {
                left:   0,
                top:    0,
                right:  layer.width,
                bottom: layer.height,
                width:  layer.width,
                height: layer.height
            };
        }

        if (!useMasks) return base;

        // ---- Mask-aware bounds ----
        // Iterate over all masks on the layer; for each ADD/SUBTRACT mask that
        // is enabled, compute its bounding box in layer-local space and
        // intersect (ADD) or ignore (SUBTRACT/INTERSECT handled conservatively)
        // with the running bounds.
        try {
            var masks = layer.property("Masks");
            if (!masks || masks.numProperties === 0) return base;

            var foundAdd = false;
            var ml = base.left, mt = base.top, mr = base.right, mb = base.bottom;

            for (var mi = 1; mi <= masks.numProperties; mi++) {
                var mask = masks.property(mi);
                if (!mask) continue;

                // Skip disabled masks
                var enabledProp = mask.property("Mask Enabled");
                if (enabledProp && !enabledProp.value) continue;

                var modeProp = mask.property("Mask Mode");
                // MaskMode.ADD == 1, NONE == 6
                var mode = modeProp ? modeProp.value : MaskMode.ADD;
                if (mode === MaskMode.NONE) continue;

                // Only tighten on Add masks; others are too complex to model simply.
                if (mode !== MaskMode.ADD) continue;

                var pathProp = mask.property("Mask Path");
                if (!pathProp) continue;
                var shape = pathProp.valueAtTime(comp.time, false);
                if (!shape || !shape.vertices || shape.vertices.length === 0) continue;

                var verts = shape.vertices;
                var vLeft  = verts[0][0], vTop  = verts[0][1];
                var vRight = verts[0][0], vBot  = verts[0][1];
                for (var vi = 1; vi < verts.length; vi++) {
                    if (verts[vi][0] < vLeft)  vLeft  = verts[vi][0];
                    if (verts[vi][1] < vTop)   vTop   = verts[vi][1];
                    if (verts[vi][0] > vRight) vRight = verts[vi][0];
                    if (verts[vi][1] > vBot)   vBot   = verts[vi][1];
                }

                if (!foundAdd) {
                    ml = vLeft; mt = vTop; mr = vRight; mb = vBot;
                    foundAdd = true;
                } else {
                    // Union of all Add masks
                    if (vLeft  < ml) ml = vLeft;
                    if (vTop   < mt) mt = vTop;
                    if (vRight > mr) mr = vRight;
                    if (vBot   > mb) mb = vBot;
                }
            }

            if (foundAdd) {
                // Clamp to base bounds so we never go outside the actual content
                ml = Math.max(ml, base.left);
                mt = Math.max(mt, base.top);
                mr = Math.min(mr, base.right);
                mb = Math.min(mb, base.bottom);

                if (mr > ml && mb > mt) {
                    return { left: ml, top: mt, right: mr, bottom: mb,
                             width: mr - ml, height: mb - mt };
                }
            }
        } catch (e) {}

        return base;
    }

    // -------------------------------------------------------
    // Snap anchor to a 3x3 grid position (alt+click behavior).
    // -------------------------------------------------------
    function snapAnchorToGrid(ax, ay) {

        var comp = app.project.activeItem;
        if (!(comp && comp instanceof CompItem)) return;
        if (comp.selectedLayers.length === 0) return;

        // If a crosshair is live, discard it — any nudge/snap invalidates it.
        if (findCrosshairLayer(comp)) {
            removeCrosshairLayer(comp);
            pendingTargets = [];
            if (gToggleBtn) {
                gToggleBtn.text    = ICON_SET;
                gToggleBtn.helpTip = "Create crosshair \u2013 drag it in the viewer to your target point";
            }
        }

        app.beginUndoGroup("Anchor Grid Snap");

        var t = comp.time;
        var errored = [];

        for (var i = 0; i < comp.selectedLayers.length; i++) {

            var layer = comp.selectedLayers[i];

            try {

                var anchorProp = layer.property("Anchor Point");
                var posProp    = layer.property("Position");
                if (!anchorProp || !posProp) continue;

                var oldAnchor = anchorProp.value;
                var is3D      = layer.threeDLayer;

                var r = getLayerBounds(layer, comp);

                var targetX, targetY;

                if (ax < 0) targetX = r.left;
                else if (ax > 0) targetX = r.left + r.width;
                else targetX = r.left + r.width / 2;

                if (ay < 0) targetY = r.top;
                else if (ay > 0) targetY = r.top + r.height;
                else targetY = r.top + r.height / 2;

                if (is3D) {
                    var anchorZ3D      = oldAnchor[2] || 0;
                    var targetAnchor3D = [targetX, targetY, anchorZ3D];
                    var delta3D = compute3DPositionDelta(layer, oldAnchor, targetAnchor3D, t);

                    anchorProp.setValue(targetAnchor3D);
                    offsetPosition(posProp, delta3D[0], delta3D[1], delta3D[2]);
                } else {
                    var targetLocal = [targetX, targetY];
                    var snapDx = targetLocal[0] - oldAnchor[0];
                    var snapDy = targetLocal[1] - oldAnchor[1];
                    anchorProp.setValue(targetLocal);
                    compensate2DPosition(layer, posProp, snapDx, snapDy, t);
                }

            } catch (e) {
                errored.push(layer.name + ": " + e.toString());
            }
        }

        app.endUndoGroup();

        if (errored.length > 0) {
            alert("Anchor Grid Snap \u2014 some layers were skipped:\n\n" + errored.join("\n"));
        }
    }

    // -------------------------------------------------------
    // Crosshair layer: create / find / remove
    // -------------------------------------------------------
    function findCrosshairLayer(comp) {
        for (var i = 1; i <= comp.layers.length; i++) {
            if (comp.layers[i].name === CROSS_NAME) return comp.layers[i];
        }
        return null;
    }

    function createCrosshairLayer(comp, targetLayer) {

        removeCrosshairLayer(comp); // remove stale one first

        var sl = comp.layers.addShape();

        // addShape() creates the layer with its anchor at comp center
        // (e.g. [960, 540]), which offsets the rendered crosshair graphic
        // away from the Position we're about to set. Zero it immediately
        // so Position == the visual location of the crosshair.
        sl.property("Anchor Point").setValue([0, 0]);

        sl.name       = CROSS_NAME;
        sl.label      = 1;
        sl.guideLayer = true; // won't render

        var contents = sl.property("Contents");
        var maxDim   = Math.max(comp.width, comp.height);
        var r        = maxDim * 0.024;
        var sw       = 1;
        var ext      = maxDim * 2;

        function addLine(name, x1, y1, x2, y2) {
            var g     = contents.addProperty("ADBE Vector Group");
            g.name    = name;
            var path  = g.property("Contents").addProperty("ADBE Vector Shape - Group");
            var shape = new Shape();
            shape.vertices    = [[x1, y1], [x2, y2]];
            shape.inTangents  = [[0,0],[0,0]];
            shape.outTangents = [[0,0],[0,0]];
            shape.closed      = false;
            path.property("Path").setValue(shape);
            var stroke = g.property("Contents").addProperty("ADBE Vector Graphic - Stroke");
            stroke.property("Color").setValue([0.667, 0.667, 0.667, 1]);
            stroke.property("Stroke Width").setValue(sw);
        }

        addLine("H", -ext, 0, ext, 0);
        addLine("V",  0, -ext, 0, ext);

        var cg = contents.addProperty("ADBE Vector Group");
        cg.name = "Circle";
        var ce  = cg.property("Contents").addProperty("ADBE Vector Shape - Ellipse");
        ce.property("Size").setValue([r * 2, r * 2]);
        var cs  = cg.property("Contents").addProperty("ADBE Vector Graphic - Stroke");
        cs.property("Color").setValue([0.667, 0.667, 0.667, 1]);
        cs.property("Stroke Width").setValue(sw);

        if (targetLayer && targetLayer.threeDLayer) {
            // ---- 3D MODE ----
            // Make the crosshair a 3D layer and parent it to the target layer.
            // This locks the crosshair to the layer's plane so drag-in-viewer
            // always stays on the surface — exactly like projection mapping.
            sl.threeDLayer = true;

            // Parent BEFORE positioning so the position we set is in parent space.
            sl.parent = targetLayer;

            // Start the crosshair at the layer's current anchor point position
            // expressed in parent-local space (which equals layer-local space here).
            // Use the anchor's actual Z so that applying without moving the crosshair
            // is a no-op — including in Z.
            var anchorVal = targetLayer.transform.anchorPoint.valueAtTime(comp.time, false);
            sl.property("Position").setValue([anchorVal[0], anchorVal[1], anchorVal[2] || 0]);

            // Zero out rotation so the crosshair lies flat on the layer's plane.
            sl.transform.orientation.setValue([0, 0, 0]);
            sl.transform.xRotation.setValue(0);
            sl.transform.yRotation.setValue(0);
            sl.transform.zRotation.setValue(0);

        } else {
            // ---- 2D MODE ----
            // The crosshair has no parent, so its Position must be in comp/world space.
            // Use the world-space position of the target layer's anchor point so the
            // crosshair starts sitting exactly on top of the existing anchor — even
            // when the target layer is a child (whose own Position is parent-local).
            var startPos = [comp.width / 2, comp.height / 2];
            if (targetLayer) {
                var anchorWorld = layerAnchorInWorld(targetLayer, comp.time);
                startPos = [anchorWorld[0], anchorWorld[1]];
            }
            sl.property("Position").setValue(startPos);
        }

        sl.blendingMode = BlendingMode.NORMAL;

        return sl;
    }

    function removeCrosshairLayer(comp) {
        var layer = findCrosshairLayer(comp);
        if (layer) { try { layer.remove(); } catch (e) {} }
    }

    // -------------------------------------------------------
    // Read the crosshair's comp-space position.
    // For 3D crosshairs (parented to a 3D layer), we must convert
    // from parent-local space to world space using layerToComp on
    // the parent layer, then unparent the result.
    //
    // Returns [x, y] for 2D, [x, y, z] for 3D.
    // -------------------------------------------------------
    function getCrosshairCompPoint(comp) {
        var layer = findCrosshairLayer(comp);
        if (!layer) return null;

        var pos = layer.property("Position").valueAtTime(comp.time, false);

        if (layer.threeDLayer && layer.parent) {
            // pos is in the parent layer's local coordinate space.
            // Convert via the parent's transform to get world-space coordinates.
            var parent = layer.parent;
            var worldPt = layerToComp(parent, [pos[0], pos[1], pos[2] || 0], comp.time);
            return worldPt; // [x, y, z] in world/comp space
        }

        return [pos[0], pos[1]];
    }

    // -------------------------------------------------------
    // Convert a comp-space 2D point to layer-local space.
    //
    // Uses the same numerical-Jacobian approach as worldPointToLayerLocal3D
    // so it is guaranteed to be consistent with layerToWorld (the forward
    // transform).  The previous analytical chain-inversion produced wrong
    // results for rotated parent layers; this approach eliminates that
    // error entirely by using the forward transform to derive the inverse.
    // -------------------------------------------------------
    function compPointToLayerLocal(layer, compPt) {
        var comp = layer.containingComp;
        var t    = comp.time;

        // World-space position of the layer's current anchor — our reference origin.
        var anchor = layer.transform.anchorPoint.valueAtTime(t, false);
        var a = [anchor[0], anchor[1]];

        var O = layerToWorld(layer, a, t);

        // Displacement from that world origin to the target comp point.
        var Dx = compPt[0] - O[0];
        var Dy = compPt[1] - O[1];

        // Numerical Jacobian: step 1px along each local axis and measure the
        // resulting world-space direction. This gives us the world-direction
        // of each local axis, accounting for all ancestor transforms.
        var eps = 1.0;
        var ox = layerToWorld(layer, [a[0] + eps, a[1]      ], t);
        var oy = layerToWorld(layer, [a[0],       a[1] + eps], t);

        var ex = [(ox[0] - O[0]) / eps, (ox[1] - O[1]) / eps];
        var ey = [(oy[0] - O[0]) / eps, (oy[1] - O[1]) / eps];

        var exMag2 = ex[0]*ex[0] + ex[1]*ex[1];
        var eyMag2 = ey[0]*ey[0] + ey[1]*ey[1];

        // Project the world displacement onto each local axis.
        var dxLocal = (exMag2 > 0) ? (Dx*ex[0] + Dy*ex[1]) / exMag2 : 0;
        var dyLocal = (eyMag2 > 0) ? (Dx*ey[0] + Dy*ey[1]) / eyMag2 : 0;

        return [a[0] + dxLocal, a[1] + dyLocal];
    }

    // -------------------------------------------------------
    // Convert a world-space 3D point to a 3D layer's local space.
    //
    // Uses a numerical Jacobian built from layerToWorld so the full
    // ancestor chain is automatically accounted for. This correctly
    // inverts arbitrary rotation, scale, and parent nesting.
    // -------------------------------------------------------
    function worldPointToLayerLocal3D(layer, worldPt, t) {

        // World-space position of the layer's anchor — this is our reference origin.
        var anchor = layer.transform.anchorPoint.valueAtTime(t, false);
        var a = [anchor[0], anchor[1], anchor[2] || 0];

        var O = layerToWorld(layer, a, t);
        O = [O[0], O[1], O[2] || 0];

        // Displacement from anchor-world-origin to target world point.
        var D = [
            (worldPt[0]    ) - O[0],
            (worldPt[1]    ) - O[1],
            (worldPt[2]||0) - O[2]
        ];

        // Build numerical Jacobian: step 1 px along each local axis,
        // transform to world, get the world-space direction of that axis.
        var eps = 1.0;
        var ox = layerToWorld(layer, [a[0]+eps, a[1],     a[2]    ], t);
        var oy = layerToWorld(layer, [a[0],     a[1]+eps, a[2]    ], t);
        var oz = layerToWorld(layer, [a[0],     a[1],     a[2]+eps], t);

        var ex = [(ox[0]-O[0])/eps, (ox[1]-O[1])/eps, ((ox[2]||0)-O[2])/eps];
        var ey = [(oy[0]-O[0])/eps, (oy[1]-O[1])/eps, ((oy[2]||0)-O[2])/eps];
        var ez = [(oz[0]-O[0])/eps, (oz[1]-O[1])/eps, ((oz[2]||0)-O[2])/eps];

        // Project D onto each local axis; divide by |axis|² to get local pixel units.
        var exMag2 = ex[0]*ex[0] + ex[1]*ex[1] + ex[2]*ex[2];
        var eyMag2 = ey[0]*ey[0] + ey[1]*ey[1] + ey[2]*ey[2];
        var ezMag2 = ez[0]*ez[0] + ez[1]*ez[1] + ez[2]*ez[2];

        var dxLocal = (exMag2 > 0) ? (D[0]*ex[0] + D[1]*ex[1] + D[2]*ex[2]) / exMag2 : 0;
        var dyLocal = (eyMag2 > 0) ? (D[0]*ey[0] + D[1]*ey[1] + D[2]*ey[2]) / eyMag2 : 0;
        var dzLocal = (ezMag2 > 0) ? (D[0]*ez[0] + D[1]*ez[1] + D[2]*ez[2]) / ezMag2 : 0;

        return [a[0] + dxLocal, a[1] + dyLocal, a[2] + dzLocal];
    }

    // -------------------------------------------------------
    // Check whether a layer-local point [lx, ly] falls within the
    // layer's bounding rectangle. Returns true if on-layer.
    // -------------------------------------------------------
    function isPointOnLayer(layer, comp, lx, ly) {
        var bounds = getLayerBounds(layer, comp);
        var margin = 0.5; // half-pixel tolerance for floating-point edge cases
        return (
            lx >= bounds.left   - margin &&
            lx <= bounds.right  + margin &&
            ly >= bounds.top    - margin &&
            ly <= bounds.bottom + margin
        );
    }

    // -------------------------------------------------------
    // Reset the anchor Z to 0 on all selected 3D layers while
    // leaving X and Y intact, and compensate Position so the
    // layer remains visually stationary.
    // -------------------------------------------------------
    function resetAnchorZ() {

        var comp = app.project.activeItem;
        if (!(comp && comp instanceof CompItem)) return;
        if (comp.selectedLayers.length === 0) return;

        var t = comp.time;
        var affected = 0;

        var layers = [];
        for (var i = 0; i < comp.selectedLayers.length; i++) {
            layers.push(comp.selectedLayers[i]);
        }

        app.beginUndoGroup("Reset Anchor Z");

        for (var i = 0; i < layers.length; i++) {
            var layer = layers[i];
            if (!layer.threeDLayer) continue;

            var anchorProp   = layer.property("Anchor Point");
            var positionProp = layer.property("Position");
            if (!anchorProp || !positionProp) continue;

            var oldAnchor = anchorProp.value;
            if ((oldAnchor[2] || 0) === 0) continue; // already zero — skip

            var newAnchor = [oldAnchor[0], oldAnchor[1], 0];
            var delta     = compute3DPositionDelta(layer, oldAnchor, newAnchor, t);

            anchorProp.setValue(newAnchor);
            offsetPosition(positionProp, delta[0], delta[1], delta[2]);
            affected++;
        }

        app.endUndoGroup();

    }

    // -------------------------------------------------------
    // TOGGLE: detect state and either set or apply the crosshair.
    // resetZ: when true (Ctrl+click on the center button), the 3D
    //         layer's Z coordinate is reset to 0. Normal clicks
    //         preserve the existing Z value.
    // -------------------------------------------------------
    function toggleCrosshair(btn, resetZ) {

        var comp = app.project.activeItem;
        if (!(comp && comp instanceof CompItem)) return;

        var crosshairExists = !!findCrosshairLayer(comp);

        if (!crosshairExists) {
            // ---- SET: drop the crosshair ----
            pendingTargets = [];

            for (var i = 0; i < comp.selectedLayers.length; i++) {
                pendingTargets.push(comp.selectedLayers[i]);
            }

            if (pendingTargets.length === 0) {
                alert("Select the layer(s) you want to move the anchor on first, then click \u2316.");
                return;
            }

            // Crosshair is always parented/positioned relative to the first target.
            var firstLayer = pendingTargets[0];

            app.beginUndoGroup("Create Anchor Crosshair");
            createCrosshairLayer(comp, firstLayer);
            app.endUndoGroup();

            btn.text    = ICON_APPLY;
            btn.helpTip = "Apply crosshair position as new anchor point";

        } else {
            // ---- APPLY: move anchor to crosshair position ----

            var crosshairLayer = findCrosshairLayer(comp);
            var is3DCrosshair  = crosshairLayer && crosshairLayer.threeDLayer;

            // Get the crosshair position in world/comp space BEFORE removing it.
            var pickerVal = getCrosshairCompPoint(comp);

            if (!pickerVal) {
                btn.text    = ICON_SET;
                btn.helpTip = "Create crosshair \u2013 drag it in the viewer to your target point";
                return;
            }

            var targets = pendingTargets;
            if (!targets || targets.length === 0) {
                alert("No target layers found.\nSelect your layer(s) first, then click \u2316 to create the crosshair.");
                removeCrosshairLayer(comp);
                btn.text    = ICON_SET;
                btn.helpTip = "Create crosshair \u2013 drag it in the viewer to your target point";
                return;
            }

            app.beginUndoGroup("Move Anchor To Crosshair");

            // Remove the crosshair AFTER reading its position
            removeCrosshairLayer(comp);

            for (var j = 0; j < targets.length; j++) {

                var layer = targets[j];

                var anchorProp   = layer.property("Anchor Point");
                var positionProp = layer.property("Position");
                if (!anchorProp || !positionProp) continue;

                var t2 = comp.time;
                var oldAnchor = anchorProp.value;

                if (layer.threeDLayer) {
                    // ---- 3D LAYER ----
                    var newAnchorLocal = worldPointToLayerLocal3D(layer, pickerVal, t2);

                    // Ctrl+click resets Z to 0; normal click preserves whatever Z
                    // worldPointToLayerLocal3D computed (which reflects the crosshair's
                    // actual Z position in the viewer).
                    if (resetZ) {
                        newAnchorLocal[2] = 0;
                    }

                    var posDelta = compute3DPositionDelta(layer, oldAnchor, newAnchorLocal, t2);

                    anchorProp.setValue(newAnchorLocal);
                    offsetPosition(positionProp, posDelta[0], posDelta[1], posDelta[2]);

                } else {
                    // ---- 2D LAYER ----
                    // Convert the crosshair's comp-space point into this layer's local space.
                    var newAnchorLocal2D = compPointToLayerLocal(layer, pickerVal);
                    var cDdx = newAnchorLocal2D[0] - oldAnchor[0];
                    var cDdy = newAnchorLocal2D[1] - oldAnchor[1];
                    anchorProp.setValue(newAnchorLocal2D);
                    compensate2DPosition(layer, positionProp, cDdx, cDdy, t2);
                }
            }

            // Reselect target layers
            while (comp.selectedLayers.length > 0) {
                comp.selectedLayers[0].selected = false;
            }
            for (var m = 0; m < targets.length; m++) {
                try { targets[m].selected = true; } catch (e) {}
            }

            pendingTargets = [];

            app.endUndoGroup();

            btn.text    = ICON_SET;
            btn.helpTip = "Create crosshair \u2013 drag it in the viewer to your target point";
        }
    }

    // =========================
    // HELP WINDOW
    // =========================

    // ── AE-styled ScriptUI colors ────────────────────────────────────────────
    var C = {
        bg:         [0.157, 0.157, 0.157],
        border:     [0.118, 0.118, 0.118],
        text:       [0.820, 0.820, 0.820],
        textDim:    [0.400, 0.400, 0.400],
        btnPrimary: [0.220, 0.420, 0.690],
        btnText:    [1.000, 1.000, 1.000],
    };

    function applyColors(el, fg, bg) {
        try {
            if (fg) el.graphics.foregroundColor = el.graphics.newPen(
                el.graphics.PenType.SOLID_COLOR, fg, 1);
            if (bg) el.graphics.backgroundColor = el.graphics.newBrush(
                el.graphics.BrushType.SOLID_COLOR, bg);
        } catch(e) {}
    }

    function addSeparator(parent) {
        var sep = parent.add("group");
        sep.alignment        = "fill";
        sep.preferredSize.height = 1;
        sep.minimumSize.height   = 1;
        sep.maximumSize.height   = 1;
        sep.margins  = 0;
        sep.spacing  = 0;
        var lineColor = C.border;
        sep.onDraw = function() {
            var g = this.graphics;
            var pen = g.newPen(g.PenType.SOLID_COLOR, lineColor, 1);
            g.newPath();
            g.moveTo(0, 0);
            g.lineTo(this.size.width, 0);
            g.strokePath(pen);
        };
    }

    function showHelpWindow() {

        if (helpWin && !helpWin.closed) {
            helpWin.show();
            helpWin.active = true;
            return;
        }

        helpWin = new Window("dialog", "Drop Anchor \u2014 Help");
        helpWin.preferredSize.width = 420;
        helpWin.spacing = 4;
        helpWin.margins = 12;
        applyColors(helpWin, C.text, C.bg);

        // ── Title row ──────────────────────────────────────────────────────
        var titleRow = helpWin.add("group");
        titleRow.orientation = "row";
        titleRow.alignment   = "fill";
        titleRow.spacing     = 8;
        titleRow.margins     = 0;
        applyColors(titleRow, C.text, C.bg);

        var titleLabel = titleRow.add("statictext", undefined, "DROP ANCHOR");
        titleLabel.alignment = "left";
        applyColors(titleLabel, C.btnPrimary, C.bg);

        var versionLabel = titleRow.add("statictext", undefined, "v." + VERSION);
        versionLabel.alignment = "left";
        applyColors(versionLabel, C.btnText, C.bg);

        var byLine = helpWin.add("statictext", undefined, "Designed by Mike Foran and Mike Ricca");
        byLine.alignment = "left";
        applyColors(byLine, C.textDim, C.bg);

        var descLine = helpWin.add("statictext", undefined,
            "Moves the anchor point of selected layers while offsetting all position keyframes to maintain visual continuity. Nudge, snap to grid, or place with the Anchor Crosshair.",
            { multiline: true });
        descLine.alignment = "fill";
        descLine.preferredSize.width = 388;
        descLine.maximumSize.height = 52;
        applyColors(descLine, C.text, C.bg);

        // Tight 1px separator — onDraw group avoids ScriptUI panel's internal margins
        function makeLine() {
            var g = helpWin.add("group");
            g.alignment = "fill";
            g.margins   = 0;
            g.spacing   = 0;
            g.preferredSize.height = 6;
            g.minimumSize.height   = 6;
            g.maximumSize.height   = 6;
            var lc = C.border;
            g.onDraw = function() {
                var gr = this.graphics;
                var pen = gr.newPen(gr.PenType.SOLID_COLOR, lc, 1);
                gr.newPath();
                gr.moveTo(0, Math.floor(this.size.height / 2));
                gr.lineTo(this.size.width, Math.floor(this.size.height / 2));
                gr.strokePath(pen);
            };
            return g;
        }

        makeLine();

        var sectionLabel = helpWin.add("statictext", undefined, "BUTTON REFERENCE");
        sectionLabel.alignment = "center";
        applyColors(sectionLabel, C.btnPrimary, C.bg);

        makeLine();

        var helpItems = [
            ["\u2316",                          "Spawn an anchor crosshair in the composition viewer. Select your layer(s) first, then drag the crosshair to your target point."],
            ["\u2693",                          "Drop anchor \u2014 apply the crosshair\u2019s current position as the new anchor point on all target layers."],
            ["Arrows (click)",                  "Nudge anchor 5 px in that direction. Position is offset automatically to keep the layer visually stationary."],
            ["Arrows + SHIFT",                  "Nudge anchor 1 px."],
            ["Arrows + CTRL + SHIFT",           "Nudge anchor 10 px."],
            ["Arrows + ALT",                    "Snap anchor to that edge or corner of the layer\u2019s bounding box (9-point grid)."],
            ["\u2297 (right-click)",            "Reset anchor Z to 0 on selected 3D layers while leaving X and Y intact."],
            ["\u25FB",                          "Toggle mask-awareness \u2014 when on, snap targets use the intersection of enabled Add masks instead of the full layer bounds."]
        ];

        for (var hi = 0; hi < helpItems.length; hi++) {
            var itemGroup = helpWin.add("group");
            itemGroup.orientation = "row";
            itemGroup.alignment   = "fill";
            itemGroup.spacing     = 8;
            itemGroup.margins     = 0;
            applyColors(itemGroup, C.text, C.bg);

            var itemLabel = itemGroup.add("statictext", undefined, helpItems[hi][0]);
            itemLabel.preferredSize.width = 110;
            applyColors(itemLabel, C.btnText, C.bg);

            var itemDesc = itemGroup.add("statictext", undefined, helpItems[hi][1], { multiline: true });
            itemDesc.alignment = "fill";
            itemDesc.preferredSize.width = 266;
            applyColors(itemDesc, C.textDim, C.bg);

            if (hi < helpItems.length - 1) makeLine();
        }

        makeLine();

        var closeBtn = helpWin.add("button", undefined, "Close");
        closeBtn.alignment = "right";
        closeBtn.preferredSize = [70, 24];
        applyColors(closeBtn, C.btnText, C.btnPrimary);
        closeBtn.onClick = function() { helpWin.close(); };

        helpWin.onClose = function() { helpWin = null; };

        helpWin.center();
        helpWin.show();
    }

    // =========================
    // UI
    // =========================

    function buildUI(thisObj) {

        var panel = (thisObj instanceof Panel)
            ? thisObj
            : new Window("palette", "Anchor Nudge", undefined, { resizeable: true });

        panel.orientation = "column";
        panel.alignChildren = ["center", "center"];
        panel.margins = 1;
        panel.spacing = 3;

        var left = panel.add("group");
        left.orientation = "column";
        left.alignChildren = ["center", "center"];
        left.spacing = 1;

        function row() {
            var r = left.add("group");
            r.orientation = "row";
            r.spacing = 1;
            return r;
        }

        var BTN = 21;

        function makeBtn(parent, label, dx, dy) {

            var b = parent.add("button", undefined, label);
            b.preferredSize = [BTN, BTN];

            b.addEventListener("mousedown", function (e) {
                if (e.button === 0 && e.altKey) {
                    snapAnchorToGrid(dx, dy);
                } else if (e.button === 0) {
                    var step = getStep(dx, dy);
                    nudgeSelectedLayers(step[0], step[1]);
                }
            });

            return b;
        }

        var r1 = row();
        makeBtn(r1, "\u2196", -1, -1);
        makeBtn(r1, "\u2191",  0, -1);
        makeBtn(r1, "\u2197",  1, -1);

        var r2 = row();
        makeBtn(r2, "\u2190", -1,  0);

        // Center button: normal click = nudge (0,0) / alt+click = snap center,
        // right-click = reset anchor Z to 0 on selected 3D layers.
        var centerBtn = r2.add("button", undefined, "\u2297");
        centerBtn.preferredSize = [BTN, BTN];
        centerBtn.helpTip = "Right-click: reset anchor Z to 0 on selected 3D layers (X and Y unchanged)";
        centerBtn.addEventListener("mousedown", function (e) {
            if (e.button === 2) {
                // Right-click: reset anchor Z to 0 on selected 3D layers.
                resetAnchorZ();
            } else if (e.button === 0 && e.altKey) {
                snapAnchorToGrid(0, 0);
            } else if (e.button === 0) {
                var step = getStep(0, 0);
                nudgeSelectedLayers(step[0], step[1]);
            }
        });

        makeBtn(r2, "\u2192",  1,  0);

        var r3 = row();
        makeBtn(r3, "\u2199", -1,  1);
        makeBtn(r3, "\u2193",  0,  1);
        makeBtn(r3, "\u2198",  1,  1);

        var controlRow = left.add("group");
        controlRow.orientation = "row";
        controlRow.spacing = 1;

        var toggleBtn = controlRow.add("button", undefined, ICON_SET);
        toggleBtn.preferredSize = [BTN, BTN];
        toggleBtn.helpTip = "Create crosshair \u2013 drag it in the viewer to your target point";
        toggleBtn.addEventListener("mousedown", function (e) {
            if (e.button === 0) {
                toggleCrosshair(toggleBtn, false);
            }
        });

        // ⛶ Mask-bounds toggle button
        var maskBtn = controlRow.add("button", undefined, "\u25FB");
        maskBtn.preferredSize = [BTN, BTN];
        maskBtn.helpTip = "Include layer masks when calculating snap boundaries (toggle)";
        maskBtn._active = false;

        // Cache default colors on first paint so we can swap them.
        var _maskDefaultBg = null;
        var _maskDefaultFg = null;

        function applyMaskBtnColors() {
            try {
                if (!_maskDefaultBg) {
                    _maskDefaultBg = maskBtn.graphics.backgroundColor
                        ? maskBtn.graphics.backgroundColor
                        : maskBtn.graphics.newBrush(maskBtn.graphics.BrushType.SOLID_COLOR, [0.2, 0.2, 0.2, 1]);
                }
                if (!_maskDefaultFg) {
                    _maskDefaultFg = maskBtn.graphics.foregroundColor
                        ? maskBtn.graphics.foregroundColor
                        : maskBtn.graphics.newPen(maskBtn.graphics.PenType.SOLID_COLOR, [1, 1, 1, 1], 1);
                }
                if (maskBtn._active) {
                    // Inverted: light background, dark text
                    maskBtn.graphics.backgroundColor = maskBtn.graphics.newBrush(
                        maskBtn.graphics.BrushType.SOLID_COLOR, [0.85, 0.85, 0.85, 1]);
                    maskBtn.graphics.foregroundColor = maskBtn.graphics.newPen(
                        maskBtn.graphics.PenType.SOLID_COLOR, [0.1, 0.1, 0.1, 1], 1);
                } else {
                    maskBtn.graphics.backgroundColor = _maskDefaultBg;
                    maskBtn.graphics.foregroundColor = _maskDefaultFg;
                }
            } catch (e) {
                // Fallback: append marker if graphics API unavailable
                maskBtn.text = maskBtn._active ? "\u29C9" : "\u25FB";
            }
        }

        maskBtn.addEventListener("mousedown", function (e) {
            if (e.button === 0) {
                maskBtn._active = !maskBtn._active;
                maskBtn.text = maskBtn._active ? "\u29C9" : "\u25FB";
                maskBtn.helpTip = maskBtn._active
                    ? "Include layer masks when calculating snap boundaries (ON)"
                    : "Include layer masks when calculating snap boundaries (toggle)";
                applyMaskBtnColors();
            }
        });

        var infoBtn = controlRow.add("button", undefined, "?");
        infoBtn.preferredSize = [BTN, BTN];
        infoBtn.onClick = showHelpWindow;

        // Store global reference so nudge/snap can reset button state
        gToggleBtn = toggleBtn;
        gMaskBtn   = maskBtn;

        panel.layout.layout(true);
        return panel;
    }

    var myPanel = buildUI(thisObj);

    if (myPanel instanceof Window) {
        myPanel.center();
        myPanel.show();
    }

})(this);
