// Drop Anchor – Crosshair Only (non-UI)
// Extracted from Drop Anchor by Mike Foran and Mike Ricca
//
// HOW TO USE
// ----------
// Run this script from File > Scripts > Run Script File…  (or assign a keyboard shortcut)
//
//   • First run  (no crosshair in the comp):
//       Select the layer(s) whose anchor you want to move, then run the script.
//       A guide-only crosshair shape layer is created at the current anchor position.
//       Drag the crosshair anywhere in the Comp viewer.
//
//   • Second run  (crosshair already exists):
//       Run the script again – the anchor of every originally-selected layer is moved to
//       the crosshair's position, Position is compensated so the layer stays visually
//       identical, and the crosshair is removed.
//
// Works with 2-D and 3-D layers, parented layers, and keyframed Position/Anchor.

var VERSION = "23"; // ← edit version number here

(function dropAnchorCrosshair() {

    // ─────────────────────────────────────────────────────────────────────────
    // CONSTANTS
    // ─────────────────────────────────────────────────────────────────────────

    var CROSS_NAME = "\uD83C\uDFAF Anchor Crosshair \u2013 drag me";
    // The target-layer names are stored in the crosshair layer's comment so they
    // survive between the two script runs without a persistent global variable.
    var TARGETS_COMMENT_PREFIX = "targets:";

    // ─────────────────────────────────────────────────────────────────────────
    // MATH HELPERS
    // ─────────────────────────────────────────────────────────────────────────

    // Offset every keyframe (or the static value) of a Position property.
    function offsetPosition(prop, dx, dy, dz) {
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

    // Transform an anchor-space delta [dx, dy, dz] through a 3-D layer's
    // scale and full rotation stack to obtain the world-space displacement.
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

        var ori = layer.transform.orientation.valueAtTime(t, false);
        var v = rotZ(x, y, z,          ori[2] * Math.PI / 180);
            v = rotY(v[0], v[1], v[2], ori[1] * Math.PI / 180);
            v = rotX(v[0], v[1], v[2], ori[0] * Math.PI / 180);

        v = rotZ(v[0], v[1], v[2], layer.transform.zRotation.valueAtTime(t, false) * Math.PI / 180);
        v = rotY(v[0], v[1], v[2], layer.transform.yRotation.valueAtTime(t, false) * Math.PI / 180);
        v = rotX(v[0], v[1], v[2], layer.transform.xRotation.valueAtTime(t, false) * Math.PI / 180);

        return v;
    }

    // Convert a layer-local point to parent space (one level).
    function layerToParent(layer, pt, t) {
        var pos    = layer.transform.position.valueAtTime(t, false);
        var anchor = layer.transform.anchorPoint.valueAtTime(t, false);
        var scale  = layer.transform.scale.valueAtTime(t, false);
        var sx = scale[0] / 100;
        var sy = scale[1] / 100;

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

        var rz0 = (pt[2] || 0) - (anchor[2] || 0);
        var w   = anchorDeltaToWorld(layer, rx0, ry0, rz0, t);
        return [pos[0] + w[0], pos[1] + w[1], (pos[2] || 0) + w[2]];
    }

    // Walk the full parent chain to get a world-space point.
    function layerToWorld(layer, pt, t) {
        var result  = layerToParent(layer, pt, t);
        var current = layer;
        while (current.parent) {
            current = current.parent;
            result  = layerToParent(current, result, t);
        }
        return result;
    }

    // World-space position of a layer's anchor point.
    function layerAnchorInWorld(layer, t) {
        var anchor = layer.transform.anchorPoint.valueAtTime(t, false);
        return layerToWorld(layer, anchor, t);
    }

    // Position delta needed to keep a 3-D layer stationary when its anchor
    // moves from oldAnchor to newAnchor (both in layer-local space).
    function compute3DPositionDelta(layer, oldAnchor, newAnchor, t) {
        var oldWorld = layerToWorld(layer, [oldAnchor[0], oldAnchor[1], oldAnchor[2] || 0], t);
        var newWorld = layerToWorld(layer, [newAnchor[0], newAnchor[1], newAnchor[2] || 0], t);

        var wdx = newWorld[0] - oldWorld[0];
        var wdy = newWorld[1] - oldWorld[1];
        var wdz = (newWorld[2] || 0) - (oldWorld[2] || 0);

        if (!layer.parent) return [wdx, wdy, wdz];

        // Child layer: project the world delta into parent-local space via Jacobian.
        var parentLayer = layer.parent;
        var a  = parentLayer.transform.anchorPoint.valueAtTime(t, false);
        var pa = [a[0], a[1], a[2] || 0];
        var eps = 1.0;

        var o0 = layerToWorld(parentLayer, pa, t);
        var ox = layerToWorld(parentLayer, [pa[0] + eps, pa[1],       pa[2]      ], t);
        var oy = layerToWorld(parentLayer, [pa[0],       pa[1] + eps, pa[2]      ], t);
        var oz = layerToWorld(parentLayer, [pa[0],       pa[1],       pa[2] + eps], t);

        var ex = [(ox[0]-o0[0])/eps, (ox[1]-o0[1])/eps, ((ox[2]||0)-(o0[2]||0))/eps];
        var ey = [(oy[0]-o0[0])/eps, (oy[1]-o0[1])/eps, ((oy[2]||0)-(o0[2]||0))/eps];
        var ez = [(oz[0]-o0[0])/eps, (oz[1]-o0[1])/eps, ((oz[2]||0)-(o0[2]||0))/eps];

        var exMag2 = ex[0]*ex[0] + ex[1]*ex[1] + ex[2]*ex[2];
        var eyMag2 = ey[0]*ey[0] + ey[1]*ey[1] + ey[2]*ey[2];
        var ezMag2 = ez[0]*ez[0] + ez[1]*ez[1] + ez[2]*ez[2];

        return [
            (exMag2 > 0) ? (wdx*ex[0] + wdy*ex[1] + wdz*ex[2]) / exMag2 : 0,
            (eyMag2 > 0) ? (wdx*ey[0] + wdy*ey[1] + wdz*ey[2]) / eyMag2 : 0,
            (ezMag2 > 0) ? (wdx*ez[0] + wdy*ez[1] + wdz*ez[2]) / ezMag2 : 0
        ];
    }

    // Convert a world-space 3-D point to a 3-D layer's local space (numerical Jacobian).
    function worldPointToLayerLocal3D(layer, worldPt, t) {
        var anchor = layer.transform.anchorPoint.valueAtTime(t, false);
        var a = [anchor[0], anchor[1], anchor[2] || 0];

        var O = layerToWorld(layer, a, t);
        O = [O[0], O[1], O[2] || 0];

        var D = [
            (worldPt[0]    ) - O[0],
            (worldPt[1]    ) - O[1],
            (worldPt[2]||0) - O[2]
        ];

        var eps = 1.0;
        var ox = layerToWorld(layer, [a[0]+eps, a[1],     a[2]    ], t);
        var oy = layerToWorld(layer, [a[0],     a[1]+eps, a[2]    ], t);
        var oz = layerToWorld(layer, [a[0],     a[1],     a[2]+eps], t);

        var ex = [(ox[0]-O[0])/eps, (ox[1]-O[1])/eps, ((ox[2]||0)-O[2])/eps];
        var ey = [(oy[0]-O[0])/eps, (oy[1]-O[1])/eps, ((oy[2]||0)-O[2])/eps];
        var ez = [(oz[0]-O[0])/eps, (oz[1]-O[1])/eps, ((oz[2]||0)-O[2])/eps];

        var exMag2 = ex[0]*ex[0] + ex[1]*ex[1] + ex[2]*ex[2];
        var eyMag2 = ey[0]*ey[0] + ey[1]*ey[1] + ey[2]*ey[2];
        var ezMag2 = ez[0]*ez[0] + ez[1]*ez[1] + ez[2]*ez[2];

        var dxLocal = (exMag2 > 0) ? (D[0]*ex[0] + D[1]*ex[1] + D[2]*ex[2]) / exMag2 : 0;
        var dyLocal = (eyMag2 > 0) ? (D[0]*ey[0] + D[1]*ey[1] + D[2]*ey[2]) / eyMag2 : 0;
        var dzLocal = (ezMag2 > 0) ? (D[0]*ez[0] + D[1]*ez[1] + D[2]*ez[2]) / ezMag2 : 0;

        return [a[0] + dxLocal, a[1] + dyLocal, a[2] + dzLocal];
    }

    // Convert a comp-space 2-D point to a layer's local space.
    //
    // Uses a numerical Jacobian built from layerToWorld so the full ancestor
    // chain is automatically accounted for. This is consistent with the forward
    // transform and correctly handles rotated/scaled parent chains — the previous
    // analytical chain-inversion produced wrong results in those cases.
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

        // Numerical Jacobian: step 1 px along each local axis and measure the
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

    // Compensate Position of a 2-D layer to keep it visually stationary after
    // its anchor moves by [dx, dy] in layer-local space.
    //
    // Position is the anchor expressed in the PARENT's local frame (or comp
    // space for a top-level layer).  The correct delta is:
    //   posNew = posOld + R(layerRotation) * S(layerScale) * anchorDelta
    // No ancestor walk is needed — the parent's transform is applied uniformly
    // to the whole parent-local frame and already "comes along for free."
    //
    // Iterates per-keyframe so the correct delta is computed at each keyframe's
    // own time (a single delta at current time is wrong when the layer's own
    // rotation/scale is animated).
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

    // ─────────────────────────────────────────────────────────────────────────
    // CROSSHAIR LAYER HELPERS
    // ─────────────────────────────────────────────────────────────────────────

    function findCrosshairLayer(comp) {
        for (var i = 1; i <= comp.layers.length; i++) {
            if (comp.layers[i].name === CROSS_NAME) return comp.layers[i];
        }
        return null;
    }

    function removeCrosshairLayer(comp) {
        var layer = findCrosshairLayer(comp);
        if (layer) { try { layer.remove(); } catch (e) {} }
    }

    // Build the visual crosshair shape layer and position it at the target
    // layer's current anchor point (world space for 2-D; parent-local for 3-D).
    function createCrosshairLayer(comp, targetLayer) {
        removeCrosshairLayer(comp);

        var sl    = comp.layers.addShape();

        // addShape() creates the layer with its anchor at comp center (e.g. [960, 540]),
        // which would offset the rendered crosshair graphic away from the Position we're
        // about to set. Zero it immediately so Position == the visual location of the crosshair.
        sl.property("Anchor Point").setValue([0, 0]);

        sl.name       = CROSS_NAME;
        sl.label      = 1;
        sl.guideLayer = true;

        var contents = sl.property("Contents");
        var maxDim   = Math.max(comp.width, comp.height);
        var r        = maxDim * 0.024;
        var sw       = 1;
        var ext      = maxDim * 2;

        function addLine(name, x1, y1, x2, y2) {
            var g    = contents.addProperty("ADBE Vector Group");
            g.name   = name;
            var path = g.property("Contents").addProperty("ADBE Vector Shape - Group");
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
            // 3-D: parent the crosshair to the target so dragging stays on the layer plane.
            sl.threeDLayer = true;
            sl.parent      = targetLayer;

            var anchorVal = targetLayer.transform.anchorPoint.valueAtTime(comp.time, false);
            sl.property("Position").setValue([anchorVal[0], anchorVal[1], anchorVal[2] || 0]);

            sl.transform.orientation.setValue([0, 0, 0]);
            sl.transform.xRotation.setValue(0);
            sl.transform.yRotation.setValue(0);
            sl.transform.zRotation.setValue(0);
        } else {
            // 2-D: position crosshair at world-space anchor of the target layer.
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

    // Encode the selected layer indices into the crosshair's comment so the
    // second run knows which layers to update (no globals required).
    function encodeTargetIndices(layers) {
        var indices = [];
        for (var i = 0; i < layers.length; i++) {
            indices.push(layers[i].index);
        }
        return TARGETS_COMMENT_PREFIX + indices.join(",");
    }

    function decodeTargetLayers(comp, crosshairLayer) {
        var comment = crosshairLayer.comment || "";
        if (comment.indexOf(TARGETS_COMMENT_PREFIX) !== 0) return [];
        var raw = comment.substring(TARGETS_COMMENT_PREFIX.length);
        var parts = raw.split(",");
        var result = [];
        for (var i = 0; i < parts.length; i++) {
            var idx = parseInt(parts[i], 10);
            if (!isNaN(idx)) {
                try {
                    var l = comp.layers[idx];
                    if (l && l.name !== CROSS_NAME) result.push(l);
                } catch (e) {}
            }
        }
        return result;
    }

    // Read the crosshair's comp-space (world-space) position.
    // For 3-D crosshairs parented to a target layer, convert from parent-local to world.
    function getCrosshairCompPoint(comp) {
        var layer = findCrosshairLayer(comp);
        if (!layer) return null;

        var pos = layer.property("Position").valueAtTime(comp.time, false);

        if (layer.threeDLayer && layer.parent) {
            var parent   = layer.parent;
            var worldPt  = layerToWorld(parent, [pos[0], pos[1], pos[2] || 0], comp.time);
            return worldPt;
        }

        return [pos[0], pos[1]];
    }

    // ─────────────────────────────────────────────────────────────────────────
    // MAIN ENTRY POINT
    // ─────────────────────────────────────────────────────────────────────────

    var comp = app.project.activeItem;
    if (!(comp && comp instanceof CompItem)) {
        alert("Please open a composition and try again.");
        return;
    }

    var crosshairExists = !!findCrosshairLayer(comp);

    // ── RUN 1: Create the crosshair ──────────────────────────────────────────
    if (!crosshairExists) {

        var selectedLayers = [];
        for (var i = 0; i < comp.selectedLayers.length; i++) {
            selectedLayers.push(comp.selectedLayers[i]);
        }

        if (selectedLayers.length === 0) {
            alert("Select the layer(s) you want to move the anchor on, then run the script.");
            return;
        }

        app.beginUndoGroup("Create Anchor Crosshair");

        var firstLayer   = selectedLayers[0];
        var crosshairLyr = createCrosshairLayer(comp, firstLayer);

        // Store target indices in the crosshair comment for retrieval on run 2.
        crosshairLyr.comment = encodeTargetIndices(selectedLayers);

        app.endUndoGroup();

        // Deselect everything and select only the crosshair so it's easy to drag.
        for (var d = 0; d < comp.selectedLayers.length; d++) {
            try { comp.selectedLayers[d].selected = false; } catch (e) {}
        }
        crosshairLyr.selected = true;



    // ── RUN 2: Apply the crosshair position ─────────────────────────────────
    } else {

        var crosshairLyr2 = findCrosshairLayer(comp);
        var targets       = decodeTargetLayers(comp, crosshairLyr2);

        if (targets.length === 0) {
            alert("Could not find original target layers.\nPlease remove the crosshair manually, reselect your layer(s), and run the script again.");
            return;
        }

        var pickerVal = getCrosshairCompPoint(comp);
        if (!pickerVal) {
            alert("Could not read the crosshair position. Please try again.");
            return;
        }

        app.beginUndoGroup("Move Anchor To Crosshair");

        // Remove the crosshair AFTER reading its position.
        removeCrosshairLayer(comp);

        for (var j = 0; j < targets.length; j++) {

            var layer       = targets[j];
            var anchorProp  = layer.property("Anchor Point");
            var positionProp = layer.property("Position");
            if (!anchorProp || !positionProp) continue;

            var t2        = comp.time;
            var oldAnchor = anchorProp.value;

            if (layer.threeDLayer) {
                // ── 3-D layer ──
                var newAnchorLocal = worldPointToLayerLocal3D(layer, pickerVal, t2);
                var posDelta       = compute3DPositionDelta(layer, oldAnchor, newAnchorLocal, t2);

                anchorProp.setValue(newAnchorLocal);
                offsetPosition(positionProp, posDelta[0], posDelta[1], posDelta[2]);

            } else {
                // ── 2-D layer ──
                // Convert the crosshair's comp-space point into this layer's local space.
                var newAnchorLocal2D = compPointToLayerLocal(layer, pickerVal);
                var cDdx = newAnchorLocal2D[0] - oldAnchor[0];
                var cDdy = newAnchorLocal2D[1] - oldAnchor[1];
                anchorProp.setValue(newAnchorLocal2D);
                compensate2DPosition(layer, positionProp, cDdx, cDdy, t2);
            }
        }

        // Reselect the target layers.
        while (comp.selectedLayers.length > 0) {
            try { comp.selectedLayers[0].selected = false; } catch (e) {}
        }
        for (var m = 0; m < targets.length; m++) {
            try { targets[m].selected = true; } catch (e) {}
        }

        app.endUndoGroup();
    }

})();
