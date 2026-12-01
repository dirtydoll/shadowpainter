"""ShadowPainter scene builder and Blender 4.5 add-on."""

import argparse
from collections import defaultdict, deque
from pathlib import Path
import sys

import bpy
from bpy.props import BoolProperty, EnumProperty, FloatProperty, FloatVectorProperty, PointerProperty, StringProperty
from mathutils import Vector
from mathutils.geometry import delaunay_2d_cdt
import numpy as np

bl_info = {
    "name": "ShadowPainter",
    "blender": (4, 5, 0),
    "version": (1, 0, 0),
    "location": "3D View > Sidebar > ShadowPainter",
    "category": "Object",
}

SIDES = ("Верхняя", "Правая", "Нижняя", "Левая")
COLLECTION = "ShadowPainter · модель"
STEP = 0.22  # mm, contour sampling on the side panels
# Edges of a cell in top/right/bottom/left order (in grid coordinates).
MIDPOINTS = ((1, 0), (2, 1), (1, 2), (0, 1))
SEGMENTS = (
    (), ((3, 0),), ((0, 1),), ((3, 1),), ((1, 2),), ((3, 0), (1, 2)),
    ((0, 2),), ((3, 2),), ((2, 3),), ((0, 2),), ((0, 1), (2, 3)),
    ((1, 2),), ((3, 1),), ((0, 1),), ((3, 0),), (),
)


class SPSettings(bpy.types.PropertyGroup):
    source: StringProperty(name="Картинка", subtype="FILE_PATH")
    polarity: EnumProperty(
        name="Тёмные пиксели",
        items=(
            ("LIGHT", "Пропускают свет", "Тёмный рисунок на входе станет световым рисунком"),
            ("SHADOW", "Дают тень", "Тёмный рисунок на входе останется тенью"),
        ),
    )
    threshold: FloatProperty(name="Порог", default=0.5, min=0.02, max=0.98)
    span: FloatProperty(name="Поле рисунка, мм", default=1080, min=180, max=1500)
    offset_x: FloatProperty(name="Смещение вправо, мм", default=0, min=-600, max=600)
    offset_z: FloatProperty(name="Смещение вверх, мм", default=0, min=-600, max=600)
    width: FloatProperty(name="Квадрат внутри, мм", default=120, min=50, max=220)
    depth: FloatProperty(name="Глубина панели, мм", default=80, min=30, max=180)
    gap: FloatProperty(name="Зазор до стены, мм", default=40, min=30, max=50)
    led: FloatProperty(name="LED от задней стенки, мм", default=32, min=8, max=75)
    thickness: FloatProperty(name="Толщина панели, мм", default=0.8, min=0.35, max=6)
    radius: FloatProperty(name="Радиус LED, мм", default=0.55, min=0, max=4, precision=2)
    color: FloatVectorProperty(
        name="Цвет LED", subtype="COLOR", size=3, default=(1.0, 0.31, 0.083), min=0, max=1,
    )
    oblique: BoolProperty(name="Под углом", default=False)
    fast_render: BoolProperty(name="Быстрый рендер", default=True)


def image_sampler(settings):
    if not settings.source:
        return demo_mask
    with_path = Path(bpy.path.abspath(settings.source))
    if not with_path.is_file():
        raise ValueError(f"Файл не найден: {with_path.name}")
    image = bpy.data.images.load(str(with_path), check_existing=False)
    try:
        width, height = image.size
        if not width or not height:
            raise ValueError("Blender не смог прочитать изображение.")
        values = np.empty(width * height * 4, dtype=np.float32)
        image.pixels.foreach_get(values)
        pixels = values.reshape((height, width, 4))
        rgb = np.clip(pixels[..., :3], 0, 1)
        # Blender supplies float images in linear light and byte images in their file space.
        if image.is_float and image.colorspace_settings.name in {"Linear Rec.709", "sRGB"}:
            rgb = np.where(rgb <= 0.0031308, 12.92 * rgb, 1.055 * rgb ** (1 / 2.4) - 0.055)
        alpha = pixels[..., 3]
        gray = (rgb @ np.array((0.2126, 0.7152, 0.0722))) * alpha + 1 - alpha
    finally:
        bpy.data.images.remove(image)

    def sample(x, z):
        scale = max(width, height)
        px = np.floor(x * scale + width / 2).astype(np.int32)
        pz = np.floor(z * scale + height / 2).astype(np.int32)
        valid = (px >= 0) & (px < width) & (pz >= 0) & (pz < height)
        return valid & (gray[np.clip(pz, 0, height - 1), np.clip(px, 0, width - 1)] < settings.threshold)

    return sample


def demo_mask(x, z):
    def oval(cx, cz, width, height, angle):
        dx, dz = x - cx, z - cz
        c, s = np.cos(angle), np.sin(angle)
        return ((dx * c + dz * s) / width) ** 2 + ((dz * c - dx * s) / height) ** 2 < 1

    x = abs(x)
    top = oval(0.247, 0.180, 0.240, 0.111, 0.52)
    bottom = oval(0.226, -0.162, 0.147, 0.079, -0.53)
    accents = oval(0.30, -0.30, 0.039, 0.017, -0.55) | oval(0.20, 0.38, 0.066, 0.015, 0.87)
    veins = oval(0.424, 0.224, 0.135, 0.016, 0.45) | oval(0.313, -0.205, 0.102, 0.012, -0.64)
    # Keep the arcs separated from the four physical corner joints.
    return ((top | bottom) & ~veins | accents) & (abs(x - abs(z)) > 0.013)


def panel_stock(settings, sample, side):
    radius = (settings.width + settings.thickness) / 2
    across, rows = int(np.ceil(2 * radius / STEP)), int(np.ceil(settings.depth / STEP))
    u = ((np.arange(across)[None, :] + 0.5) / across * 2 - 1) * radius
    height = (np.arange(rows)[:, None] + 0.5) / rows * settings.depth
    # Reverse a ray from the LED through the centre of each panel sample onto the wall.
    # Samples at or beyond the LED face into the room and have no shadow on this wall.
    scale = (settings.gap + settings.led) / np.maximum(settings.led - height, 0.01)
    u, r = u * scale, np.broadcast_to(radius * scale, (rows, across))
    wall_x, wall_z = ((u, r), (r, -u), (-u, -r), (-r, u))[side]
    stamp = sample((wall_x - settings.offset_x) / settings.span, (wall_z - settings.offset_z) / settings.span)
    dark = stamp if settings.polarity == "SHADOW" else ~stamp
    return np.where(height < settings.led, dark, True)


def solid_region(stock, width, depth):
    """Contour edges at half cells, followed by a constrained triangulation."""
    h, w = stock.shape
    m = np.pad(stock.astype(np.uint8), 1)
    cases = m[:-1, :-1] + 2 * m[:-1, 1:] + 4 * m[1:, 1:] + 8 * m[1:, :-1]
    vertices, indices, segments = [], {}, []
    for row, col in np.argwhere((cases > 0) & (cases < 15)):
        for start, end in SEGMENTS[cases[row, col]]:
            edge = []
            for position in (start, end):
                dx, dy = MIDPOINTS[position]
                key = (int(2 * col + dx - 1), int(2 * row + dy - 1))
                if key not in indices:
                    indices[key] = len(vertices)
                    vertices.append(Vector((key[0] * width / (2 * w), key[1] * depth / (2 * h))))
                edge.append(indices[key])
            segments.append(tuple(edge))
    if not vertices:
        return [], [], [], 0

    points, edges, faces, _, original_edges, _ = delaunay_2d_cdt(vertices, segments, [], 0, 0.00005)
    constraints = {tuple(sorted(edge)) for edge, origins in zip(edges, original_edges) if origins}
    adjacent = defaultdict(list)
    for i, face in enumerate(faces):
        for a, b in zip(face, face[1:] + face[:1]):
            adjacent[tuple(sorted((a, b)))].append(i)
    graph = defaultdict(list)
    for edge, neighbours in adjacent.items():
        a = neighbours[0]
        b = neighbours[1] if len(neighbours) == 2 else -1
        crossing = edge in constraints
        graph[a].append((b, crossing))
        graph[b].append((a, crossing))
    state, queue = {-1: False}, deque([-1])
    while queue:
        item = queue.popleft()
        for neighbour, crossing in graph[item]:
            if neighbour not in state:
                state[neighbour] = state[item] ^ crossing
                queue.append(neighbour)

    kept = {i for i in range(len(faces)) if state[i]}
    components, pending = 0, kept.copy()
    while pending:
        components += 1
        queue.append(pending.pop())
        while queue:
            for neighbour, crossing in graph[queue.popleft()]:
                if not crossing and neighbour in pending:
                    pending.remove(neighbour)
                    queue.append(neighbour)

    front, boundary = [], []
    for i in sorted(kept):
        a, b, c = faces[i]
        ab, ac = points[b] - points[a], points[c] - points[a]
        if ab.x * ac.y - ab.y * ac.x < 0:
            b, c = c, b
        front.append((a, b, c))
        for start, end in ((a, b), (b, c), (c, a)):
            if sum(j in kept for j in adjacent[tuple(sorted((start, end)))]) == 1:
                boundary.append((start, end))
    return points, front, boundary, components


def material(name, color, roughness=0.5, metallic=0):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.diffuse_color = (*color, 1)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    return mat


def link(obj, collection):
    for current in list(obj.users_collection):
        current.objects.unlink(obj)
    collection.objects.link(obj)
    return obj


def box(name, centre, dimensions, mat, collection, bevel=0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=tuple(v * 0.001 for v in centre))
    obj = link(bpy.context.object, collection)
    obj.name = name
    obj.dimensions = tuple(v * 0.001 for v in dimensions)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(mat)
    if bevel:
        edge = obj.modifiers.new("Скругление", "BEVEL")
        edge.width, edge.segments = bevel * 0.001, 3
        normal = obj.modifiers.new("Нормали", "WEIGHTED_NORMAL")
        normal.keep_sharp = True
    return obj


def build_panel(settings, stock, i, mat, collection):
    inner, t = settings.width / 2, settings.thickness
    across = settings.width + t
    points, faces, edges, count = solid_region(stock, across, settings.depth)
    if not faces:
        return None, count
    vertices = []
    for radial in (inner + t, inner):
        for u, depth in points:
            x = u - across / 2
            horizontal, vertical = ((x, radial), (radial, -x), (-x, -radial), (-radial, x))[i]
            vertices.append((horizontal * 0.001, (settings.gap + depth) * 0.001, vertical * 0.001))
    n = len(points)
    polygons = faces + [(c + n, b + n, a + n) for a, b, c in faces]
    polygons += [(b, a, a + n, b + n) for a, b in edges]
    mesh = bpy.data.meshes.new(f"Панель · {SIDES[i]}")
    mesh.from_pydata(vertices, [], polygons)
    mesh.validate()
    mesh.update()
    obj = bpy.data.objects.new(mesh.name, mesh)
    collection.objects.link(obj)
    obj.data.materials.append(mat)
    obj["Связных частей материала"] = count
    return obj, count


def camera(name, location, target, span, collection):
    data = bpy.data.cameras.new(name)
    obj = bpy.data.objects.new(name, data)
    collection.objects.link(obj)
    obj.location = location
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat("-Z", "Y").to_euler()
    data.type, data.ortho_scale = "ORTHO", span
    data.clip_start = 0.005
    return obj


def lamp(name, kind, location, power, color, collection):
    data = bpy.data.lights.new(name, kind)
    data.energy, data.color = power, color
    obj = bpy.data.objects.new(name, data)
    collection.objects.link(obj)
    obj.location = location
    return obj


def clear_collection(collection):
    for obj in list(collection.all_objects):
        data = obj.data
        blocks = {"MESH": bpy.data.meshes, "LIGHT": bpy.data.lights, "CAMERA": bpy.data.cameras}
        block = blocks.get(obj.type)
        bpy.data.objects.remove(obj, do_unlink=True)
        if data and not data.users and block is not None:
            block.remove(data)
    for child in list(collection.children):
        bpy.data.collections.remove(child)
    bpy.data.collections.remove(collection)


def build_scene(scene):
    settings = scene.shadowpainter
    if not 3 < settings.led < settings.depth - 3:
        raise ValueError("Положение LED должно быть внутри корпуса, с запасом 3 мм до передней крышки.")
    sample = image_sampler(settings)
    previous = next((c for c in scene.collection.children if c.get("ShadowPainter")), None)
    collection = bpy.data.collections.new(COLLECTION)
    collection["ShadowPainter"] = True
    scene.collection.children.link(collection)
    panels = bpy.data.collections.new("04 сменные панели")
    collection.children.link(panels)
    status = []
    try:
        wall = material("Штукатурка", (0.50, 0.47, 0.41), 0.93)
        nodes = wall.node_tree.nodes
        if not nodes.get("Wall bump"):
            noise = nodes.new("ShaderNodeTexNoise")
            noise.inputs["Scale"].default_value = 380
            noise.inputs["Detail"].default_value = 2
            bump = nodes.new("ShaderNodeBump")
            bump.name = "Wall bump"
            bump.inputs["Strength"].default_value = 0.19
            bump.inputs["Distance"].default_value = 0.00025
            wall.node_tree.links.new(noise.outputs["Fac"], bump.inputs["Height"])
            wall.node_tree.links.new(bump.outputs["Normal"], nodes.get("Principled BSDF").inputs["Normal"])
        panel_mat = material("Непрозрачная панель", (0.055, 0.063, 0.072), 0.58, 0.25)
        cover = material("Крышка · графит", (0.083, 0.103, 0.117), 0.4, 0.27)
        trim = material("Кромка · матовая бронза", (0.31, 0.16, 0.071), 0.39, 0.54)
        electronics = material("Электроника · макет", (0.021, 0.085, 0.055), 0.54)
        warning = material("Несвязные части · красный", (0.7, 0.06, 0.04))
        size = settings.width + 2 * settings.thickness
        end = settings.gap + settings.depth
        box("Стена", (0, -6, 0), (3600, 12, 3600), wall, collection)
        box("Задняя стенка корпуса", (0, settings.gap - 1.5, 0), (size, 3, size), panel_mat, collection)
        box("Передняя крышка", (0, end + 2, 0), (size + 5, 4, size + 5), cover, collection, 1.3)
        box("Лицевая накладка", (0, end + 4.6, 0), (size - 3, 1.2, size - 3), trim, collection, 0.45)
        box("Лицевая вставка", (0, end + 5.3, 0), (size - 6, 1.8, size - 6), cover, collection, 0.6)
        interior = settings.gap + settings.led
        for x in (-settings.width * 0.3, settings.width * 0.3):
            for z in (-settings.width * 0.3, settings.width * 0.3):
                box("Настенная проставка", (x, settings.gap / 2, z), (9, settings.gap, 9), cover, collection)
        board_depth = interior + min(12, (end - interior) / 2)
        box("БП · габаритный макет", (0, board_depth, 0), (54, 4, 32), electronics, collection, 0.5)
        for i, name in enumerate(SIDES):
            obj, count = build_panel(settings, panel_stock(settings, sample, i), i, panel_mat, panels)
            if count != 1:
                status.append(f"{name}: {count} частей")
                if obj:
                    obj.color = warning.diffuse_color
        led = lamp("LED · точечный источник", "POINT", (0, interior * 0.001, 0), 155, settings.color, collection)
        led.data.shadow_soft_size = settings.radius * 0.001
        fill = lamp("Мягкий свет для обзора корпуса", "AREA", (-0.45, 0.85, 0.72), 5, (0.65, 0.77, 1), collection)
        fill.data.shape, fill.data.size = "DISK", 0.85
        fill.rotation_euler = (-fill.location).to_track_quat("-Z", "Y").to_euler()
        scale = (settings.span + 2 * max(abs(settings.offset_x), abs(settings.offset_z))) / 1000
        front = camera("01 · Проекция прямо", (0, 1.8, 0), (0, 0, 0), scale * 1.48, collection)
        angle = camera("02 · Корпус под углом", (0.96, 1.26, 0.53), (0, 0, 0), scale * 1.30, collection)
    except Exception:
        clear_collection(collection)
        raise
    if previous:
        clear_collection(previous)
    collection.name = COLLECTION
    scene.camera = angle if settings.oblique else front
    scene["Проверка панелей"] = " · ".join(status) if status else "На каждой панели одна связная область."
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.length_unit = "MILLIMETERS"
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 10 if settings.fast_render else 24
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 3
    scene.render.resolution_x, scene.render.resolution_y = 1400, 1050
    scene.render.resolution_percentage = 50 if settings.fast_render else 100
    if scene.world is None or not scene.world.get("ShadowPainter"):
        scene.world = bpy.data.worlds.new("ShadowPainter · окружающий свет")
        scene.world["ShadowPainter"] = True
    scene.world.use_nodes = True
    scene.world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.39, 0.49, 0.66, 1)
    scene.world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.021
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.exposure = 0.45
    bpy.ops.object.select_all(action="DESELECT")
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                area.spaces.active.region_3d.view_perspective = "CAMERA"
                area.spaces.active.region_3d.view_camera_zoom = 8
                area.spaces.active.overlay.show_overlays = False
                area.spaces.active.shading.color_type = "OBJECT"
                area.spaces.active.show_region_ui = True


class SP_OT_build(bpy.types.Operator):
    bl_idname = "shadowpainter.build"
    bl_label = "Перестроить 3D-модель"

    def execute(self, context):
        try:
            build_scene(context.scene)
        except ValueError as exc:
            self.report({"ERROR"}, str(exc))
            return {"CANCELLED"}
        self.report({"INFO"}, context.scene["Проверка панелей"])
        return {"FINISHED"}


class SP_OT_render(bpy.types.Operator):
    bl_idname = "shadowpainter.render"
    bl_label = "Показать проекцию"

    def execute(self, context):
        if bpy.ops.shadowpainter.build() != {"FINISHED"}:
            return {"CANCELLED"}
        bpy.ops.render.render("INVOKE_DEFAULT")
        return {"FINISHED"}


class SP_PT_sidebar(bpy.types.Panel):
    bl_label = "ShadowPainter"
    bl_idname = "SP_PT_sidebar"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "ShadowPainter"

    def draw(self, context):
        layout, settings = self.layout, context.scene.shadowpainter
        col = layout.column(align=True)
        col.label(text="Пустое поле — демо «Бабочка»")
        for key in ("source", "polarity", "threshold", "span", "offset_x", "offset_z"):
            col.prop(settings, key)
        col = layout.column(align=True)
        for key in ("width", "depth", "gap", "led", "thickness", "radius", "color", "oblique"):
            col.prop(settings, key)
        shadow = (settings.width + 2 * settings.thickness) * (settings.gap + settings.led) / settings.led
        layout.label(text=f"Тень задней стенки ≈ {shadow:.0f} мм")
        layout.prop(settings, "fast_render")
        layout.operator("shadowpainter.build")
        layout.operator("shadowpainter.render", icon="RENDER_STILL")
        status = context.scene.get("Проверка панелей", "")
        for message in status.split(" · "):
            if message:
                layout.label(text=message, icon="ERROR" if ": " in message else "CHECKMARK")


CLASSES = (SPSettings, SP_OT_build, SP_OT_render, SP_PT_sidebar)


def register():
    for cls in CLASSES:
        bpy.utils.register_class(cls)
    bpy.types.Scene.shadowpainter = PointerProperty(type=SPSettings)


def unregister():
    del bpy.types.Scene.shadowpainter
    for cls in reversed(CLASSES):
        bpy.utils.unregister_class(cls)


def main():
    args = argparse.ArgumentParser()
    args.add_argument("--out", type=Path, required=True)
    args.add_argument("--image", type=Path)
    args.add_argument("--render", action="store_true")
    args.add_argument("--preview", action="store_true", help="Render a smaller image for checking the scene")
    options = args.parse_args(sys.argv[sys.argv.index("--") + 1:])
    bpy.ops.wm.read_factory_settings(use_empty=True)
    register()
    scene = bpy.context.scene
    if options.image:
        scene.shadowpainter.source = str(options.image.resolve())
    build_scene(scene)
    out = options.out.resolve()
    out.mkdir(parents=True, exist_ok=True)
    scene.render.filepath = "//projection.png"
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(out / "ShadowPainter.blend"), compress=True)
    if options.render or options.preview:
        if options.render and not options.preview:
            scene.render.resolution_percentage = 100
            scene.cycles.samples = 24
        for name, path in (("01 · Проекция прямо", "projection.png"), ("02 · Корпус под углом", "housing.png")):
            scene.camera = next(obj for obj in scene.objects if obj.name.startswith(name))
            scene.render.filepath = str(out / path)
            bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    main()
