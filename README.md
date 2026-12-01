# Wall Shadow Lamp

Browser-based 3D planner for a wall-mounted shadow lamp with a movable LED and four removable side panels.
The standard format uses four identical **120 × 80 × 2 mm** blanks around a square housing. Each side has its own stencil.

## 3D in Blender

The [Blender demo](blender/README.md) shows the original lamp and butterfly scene. Use the browser version for the square kit and angled-aperture exports.

## What the browser version does

- Imports a silhouette or high-contrast image.
- Renders the lamp and its projected light from the front or a freely rotated angle. The projection uses the same panel masks as the manufacturing exports.
- Calculates four panels with equal outer dimensions and solid seating edges.
- Aims STL apertures along the LED rays through the panel thickness. Select straight openings for a matching flat SVG or CNC cut.
- Models the body-to-wall gap, LED position, light colour, source radius and panel thickness.
- Inverts panel cutouts within the drawing field and previews the front cover and rear plate independently.
- Lets you shift the image with sliders or by dragging it in the preview.
- Searches nearby positions and prefers fewer detached parts and point contacts.
- Flags panels with detached pieces, point contacts or narrow material connections.
- Exports SVG contours for CNC/laser cutting, STL meshes for slicers and OpenSCAD sources.
- Prints full-scale paper templates for manual marking and cutting.
- Downloads a kit ZIP with four named panels, a grooved end plate to print twice, a calibration gauge and the dimensions/settings.

## Run locally

The browser version uses static files and has no build step or external libraries.

```bash
python -m http.server 8765 --bind 127.0.0.1
```

Then open `http://127.0.0.1:8765/index.html`. The 3D view uses WebGL 2, with a front projection fallback when WebGL is unavailable. Image processing runs in the browser. Opening `index.html` directly also works, and serving it over HTTP enables a background worker for panel generation.

## Manufacturing notes

For an FDM prototype, see the [printing and fit guide](PRINTING.md). The web app checks for detached pieces and narrow connections, and exports a four-slot calibration gauge.

Before cutting, verify the material thickness, cutter diameter and kerf, mounting tolerances, heat dissipation for the LED, and electrical safety. A red panel flags detached material, a missing panel, or material that meets only at a point.

## License

Add a license before redistributing or accepting outside contributions.
