# Wall Shadow Lamp

Browser-based planner for a wall-mounted shadow lamp with a movable LED and four removable side panels.

## What it does

- Imports a silhouette or high-contrast image.
- Shows the fixed projected image on the wall, with the lamp body in the centre.
- Calculates separate top, right, bottom and left panel masks.
- Models the body-to-wall gap and the LED carriage position inside the body.
- Lets you shift the image with sliders or by dragging it in the preview.
- Flags panels with detached material regions using a red outline.
- Exports SVG contours for CNC/laser cutting and OpenSCAD sources for 3D-print workflows.
- Prints full-scale paper templates for manual marking and cutting.

## Run locally

The project is a single static page with no build step.

```bash
python -m http.server 8765
```

Then open `http://127.0.0.1:8765/index.html`.

## Manufacturing notes

The generated masks are design aids, not a finished production drawing. Before cutting, verify the material thickness, cutter diameter/kerf, mounting tolerances, heat dissipation for the LED, and electrical safety. A red panel indicates a disconnected segment that cannot be manufactured as a single piece without changing the image or panel geometry.

## License

Add a license before redistributing or accepting outside contributions.
