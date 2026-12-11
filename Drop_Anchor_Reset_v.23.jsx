// Center Anchor Reset — designed by Mike Foran and Mike Ricca
// Resets the anchor point to the geometric center of each selected layer
// while offsetting the Position path so the layer stays visually stationary.
//
// Source math extracted from Drop Anchor by Mike Foran and Mike Ricca.

var VERSION = "21"; // ← edit version number here

(function centerAnchorReset() {

    var comp = app.project.activeItem;
    if (!(comp && comp instanceof CompItem)) {
        alert("Center Anchor Reset: Please open a composition first.");
        return;
    }
    if (comp.selectedLayers.length === 0) {
        alert("Center Anchor Reset: Please select at least one layer.");
        return;
    }

    // ─────────────────────────────────────────────
    // Offset every keyframe (or the static value) of a Position property
    // by [dx, dy] for 2D or [dx, dy, dz] for 3D. dz defaults to 0.
    // ─────────────────────────────────────────────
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

    // ─────────────────────────────────────────────
    // Transform a delta vector [dx, dy, dz] from anchor/layer-local space
    // through the layer's scale and full 3D rotation stack to get the
    // equivalent world-space displacement.
    // AE rotation order: Orientation (ZYX applied to vector), then Rx * Ry * Rz.
    // ─────────────────────────────────────────────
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

        // 1. Orientation (Rz innermost → Ry → Rx)
        var ori = layer.transform.orientation.valueAtTime(t, false);
        var v = rotZ(x, y, z,          ori[2] * Math.PI / 180);
            v = rotY(v[0], v[1], v[2], ori[1] * Math.PI / 180);
            v = rotX(v[0], v[1], v[2], ori[0] * Math.PI / 180);

        // 2. Individual rotation properties (Rz → Ry → Rx)
        v = rotZ(v[0], v[1], v[2], layer.transform.zRotation.valueAtTime(t, false) * Math.PI / 180);
        v = rotY(v[0], v[1], v[2], layer.transform.yRotation.valueAtTime(t, false) * Math.PI / 180);
        v = rotX(v[0], v[1], v[2], layer.transform.xRotation.valueAtTime(t, false) * Math.PI / 180);

        return v;
    }

    // ─────────────────────────────────────────────
    // Convert a layer-local point to its parent's space (one level).
    // For 3D: scale → rotate → translate. For 2D: same minus Z.
    // ─────────────────────────────────────────────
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

        // 3D
        var rz0 = (pt[2] || 0) - (anchor[2] || 0);
        var w   = anchorDeltaToWorld(layer, rx0, ry0, rz0, t);
        return [pos[0] + w[0], pos[1] + w[1], (pos[2] || 0) + w[2]];
    }

    // ─────────────────────────────────────────────
    // Walk the full parent chain to get a world-space point.
    // ─────────────────────────────────────────────
    function layerToWorld(layer, pt, t) {
        var result  = layerToParent(layer, pt, t);
        var current = layer;
        while (current.parent) {
            current = current.parent;
            result  = layerToParent(current, result, t);
        }
        return result;
    }

    // ─────────────────────────────────────────────
    // Compute the Position delta (in Position-property space, accounting for
    // parent hierarchy) needed to keep a 3D layer stationary when its anchor
    // moves from oldAnchor to newAnchor (both layer-local).
    // Uses a numerical Jacobian — works at any nesting depth.
    // ─────────────────────────────────────────────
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
        // Build a numerical Jacobian of the parent's local→world transform
        // and project the world delta onto the parent's local axes.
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

    // ─────────────────────────────────────────────
    // Get layer content bounds in layer-local space using sourceRectAtTime,
    // falling back to layer width/height if unavailable.
    // ─────────────────────────────────────────────
    function getLayerBounds(layer, t) {
        try {
            var rect = layer.sourceRectAtTime(t, false);
            if (rect) {
                return {
                    left:   rect.left,
                    top:    rect.top,
                    width:  rect.width,
                    height: rect.height
                };
            }
        } catch (e) {}
        return {
            left:   0,
            top:    0,
            width:  layer.width  || 0,
            height: layer.height || 0
        };
    }

    // ─────────────────────────────────────────────
    // MAIN LOOP
    // ─────────────────────────────────────────────

    app.beginUndoGroup("Center Anchor Reset");

    var t = comp.time;

    // Snapshot selected layers — iterating comp.selectedLayers live causes
    // AE to deselect layers mid-loop.
    var layers = [];
    for (var i = 0; i < comp.selectedLayers.length; i++) {
        layers.push(comp.selectedLayers[i]);
    }

    var errored = [];

    for (var i = 0; i < layers.length; i++) {

        var layer = layers[i];

        try {
            var anchorProp = layer.property("Anchor Point");
            var posProp    = layer.property("Position");
            if (!anchorProp || !posProp) continue;

            var oldAnchor = anchorProp.value;
            var bounds    = getLayerBounds(layer, t);

            // Center of the layer's content rectangle
            var centerX = bounds.left + bounds.width  / 2;
            var centerY = bounds.top  + bounds.height / 2;

            if (layer.threeDLayer) {
                // ALT+center: snap X and Y to geometric center, preserve current Z.
                // Right-click center: reset Z to 0, leave X and Y.
                // Combined here: snap X and Y to center AND reset Z to 0.
                var newAnchor = [centerX, centerY, 0];
                var delta     = compute3DPositionDelta(layer, oldAnchor, newAnchor, t);

                anchorProp.setValue(newAnchor);
                offsetPosition(posProp, delta[0], delta[1], delta[2]);

            } else {
                // 2D layer: snap anchor to geometric center.
                // Transform the anchor-space delta through the layer's scale+rotation,
                // then — if parented — into parent-local space.
                var ddx = centerX - oldAnchor[0];
                var ddy = centerY - oldAnchor[1];

                var scale  = layer.transform.scale.valueAtTime(t, false);
                var rot    = layer.transform.rotation.valueAtTime(t, false) * Math.PI / 180;
                var sx     = scale[0] / 100;
                var sy     = scale[1] / 100;

                var sdx    = ddx * sx;
                var sdy    = ddy * sy;
                var compDx = sdx * Math.cos(rot) - sdy * Math.sin(rot);
                var compDy = sdx * Math.sin(rot) + sdy * Math.cos(rot);

                // If the layer has a parent, Position is in parent-local space —
                // rotate+scale the world-space delta into parent-local space.
                if (layer.parent) {
                    var parentScale = layer.parent.transform.scale.valueAtTime(t, false);
                    var parentRot   = layer.parent.transform.rotation.valueAtTime(t, false) * Math.PI / 180;
                    var psx  = (parentScale[0] / 100) || 1;
                    var psy  = (parentScale[1] / 100) || 1;
                    var cosP = Math.cos(-parentRot);
                    var sinP = Math.sin(-parentRot);
                    var rx   = compDx * cosP - compDy * sinP;
                    var ry   = compDx * sinP + compDy * cosP;
                    compDx = rx / psx;
                    compDy = ry / psy;
                }

                anchorProp.setValue([centerX, centerY]);
                offsetPosition(posProp, compDx, compDy);
            }

        } catch (e) {
            errored.push(layer.name + ": " + e.toString());
        }
    }

    app.endUndoGroup();

    if (errored.length > 0) {
        alert("Center Anchor Reset — some layers were skipped:\n\n" + errored.join("\n"));
    }

})();
