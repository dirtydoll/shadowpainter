# Wall Shadow Lamp

Browser-based 3D planner for a wall-mounted shadow lamp with a movable LED and four removable side panels.

## 3D in Blender

The [Blender version](blender/README.md) builds four separate panel meshes around the light. The wall render includes the rear plate, mounting gap, panel thickness and finite LED size. The included butterfly demo and a custom silhouette use the same scene builder.

## What the browser version does

- Imports a silhouette or high-contrast image.
- Renders the lamp and its projected light from the front or a freely rotated angle. The projection uses the same panel masks as the manufacturing exports.
- Calculates separate top, right, bottom and left panel masks.
- Models the body-to-wall gap, LED position, light colour, source radius and panel thickness.
- Inverts panel cutouts within the drawing field and previews the front cover and rear plate independently.
- Lets you shift the image with sliders or by dragging it in the preview.
- Flags panels with detached material regions using a red outline.
- Exports SVG contours for CNC/laser cutting, STL meshes for slicers and OpenSCAD sources.
- Prints full-scale paper templates for manual marking and cutting.

## Run locally

The browser version uses static files and has no build step or external libraries.

```bash
python -m http.server 8765 --bind 127.0.0.1
```

Then open `http://127.0.0.1:8765/index.html`. The 3D view uses WebGL 2, with a front projection fallback when WebGL is unavailable. Image processing runs in the browser. Opening `index.html` directly also works, and serving it over HTTP enables a background worker for panel generation.

## Manufacturing notes

For an FDM prototype, see the [printing and fit guide](PRINTING.md). The web app checks for detached pieces and narrow connections, and exports a four-slot calibration gauge.

The generated masks are design aids, not a finished production drawing. Before cutting, verify the material thickness, cutter diameter/kerf, mounting tolerances, heat dissipation for the LED, and electrical safety. A red panel indicates a disconnected segment that cannot be manufactured as a single piece without changing the image or panel geometry.

## License

Add a license before redistributing or accepting outside contributions.
