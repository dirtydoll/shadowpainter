// Ray casting against the wall, the closed body, and the same panel masks used for exports.
(() => {
  const vertexSource = `#version 300 es
  void main() {
    vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
    gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
  }`;

  const fragmentSource = `#version 300 es
  precision highp float;
  precision highp sampler2DArray;
  uniform sampler2DArray stock;
  uniform vec2 pixels, angle;
  uniform vec4 body; // half inner width, depth, gap, thickness
  uniform float led, radius, span;
  uniform vec3 lightColor;
  uniform bool frontLid, rearPlate, aimed;
  out vec4 result;

  vec3 planeNormal(int side) {
    if (side == 0) return vec3(0, 1, 0);
    if (side == 1) return vec3(1, 0, 0);
    if (side == 2) return vec3(0, -1, 0);
    return vec3(-1, 0, 0);
  }

  float planeDistance(vec3 start, vec3 ray, vec3 normal, float radial) {
    float speed = dot(ray, normal);
    if (abs(speed) < 0.00001) return -1.0;
    return (radial - dot(start, normal)) / speed;
  }

  bool materialAt(vec3 p, vec3 normal, int side) {
    vec3 along = vec3(normal.y, -normal.x, 0.0);
    float width = body.x * 2.0 + body.w;
    float pivot = body.x + body.w;
    float tangent = dot(p, along);
    float depth = p.z - body.z;
    if (tangent + pivot < 0.0 || tangent + pivot > width || depth < 0.0 || depth > body.y) return false;
    if (aimed) {
      float ratio = (body.x + body.w * 0.5) / dot(p, normal);
      tangent *= ratio;
      depth = led + (depth - led) * ratio;
    }
    float u = (tangent + pivot) / width;
    float v = depth / body.y;
    return u < 0.0 || u > 1.0 || v < 0.0 || v > 1.0 || texture(stock, vec3(u, v, float(side))).r > 0.5;
  }

  float transmittance(vec3 source, vec3 wall) {
    vec3 ray = wall - source;
    vec2 rear = (source + ray * (1.0 - (body.z + 2.0) / source.z)).xy;
    if (rearPlate && max(abs(rear.x), abs(rear.y)) <= body.x + body.w + 2.5) return 0.0;
    for (int side = 0; side < 4; side++) {
      vec3 normal = planeNormal(side);
      if (dot(ray, normal) <= 0.0) continue;
      for (int j = 0; j < 3; j++) {
        float radial = body.x + float(j) * 0.5 * body.w;
        float t = planeDistance(source, ray, normal, radial);
        if (t > 0.0 && t < 1.0 && materialAt(source + ray * t, normal, side)) return 0.0;
      }
    }
    return 1.0;
  }

  vec3 wallColor(vec3 p) {
    vec3 source = vec3(0.0, 0.0, body.z + led);
    float light = transmittance(source, p);
    if (radius > 0.0) {
      light += transmittance(source + radius * vec3(1, 0, 0.32), p);
      light += transmittance(source + radius * vec3(-1, 0, -0.32), p);
      light += transmittance(source + radius * vec3(0, 1, 0.32), p);
      light += transmittance(source + radius * vec3(0, -1, -0.32), p);
      light *= 0.2;
    }
    float d = length(source - p);
    float flux = 720000.0 * source.z / (d * d * d);
    float exposure = 1.0 - exp(-flux * light);
    float textureNoise = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
    float vignette = 0.007 + 0.025 * exp(-length(p.xy) / 360.0);
    vec3 base = vec3(0.155, 0.169, 0.189) + vignette + 0.013 * textureNoise;
    return mix(base, mix(vec3(0.98, 0.98, 0.96), lightColor, 0.64), exposure);
  }

  void boxHit(vec3 origin, vec3 ray, vec3 center, vec3 halfSize, vec3 paint, inout float nearest, inout vec3 color) {
    vec3 inv = sign(ray + vec3(1e-8)) / max(abs(ray), vec3(1e-8));
    vec3 t0 = (center - halfSize - origin) * inv;
    vec3 t1 = (center + halfSize - origin) * inv;
    vec3 entry = min(t0, t1);
    vec3 exit = max(t0, t1);
    float t = max(entry.x, max(entry.y, entry.z));
    if (t <= 0.0 || t >= nearest || t > min(exit.x, min(exit.y, exit.z))) return;
    vec3 contact = abs((origin + ray * t - center) / halfSize);
    float shade = contact.y >= max(contact.x, contact.z) ? 1.28 : contact.x >= contact.z ? 0.88 : 1.0;
    float edge = 1.0 - smoothstep(0.0, 0.022, 1.0 - min(1.0, min(max(contact.x, contact.y), max(contact.y, contact.z))));
    color = paint * shade + 0.032 * edge;
    nearest = t;
  }

  void main() {
    vec3 forward = vec3(sin(angle.x) * cos(angle.y), sin(angle.y), cos(angle.x) * cos(angle.y));
    vec3 right = vec3(cos(angle.x), 0.0, -sin(angle.x));
    vec3 up = cross(forward, right);
    vec2 uv = (gl_FragCoord.xy - pixels * 0.5) * (span / pixels.y);
    vec3 origin = forward * 4000.0 + uv.x * right + uv.y * up;
    vec3 ray = -forward;
    float nearest = origin.z / -ray.z;
    vec3 wall = origin + nearest * ray;
    float r = body.x + body.w;
    float end = body.z + body.y;
    vec3 color = vec3(0.19, 0.211, 0.236);
    bool hitObject = false;
    for (int side = 0; side < 4; side++) {
      vec3 normal = planeNormal(side);
      for (int j = 0; j <= 1; j++) {
        float radial = body.x + float(j) * body.w;
        float t = planeDistance(origin, ray, normal, radial);
        if (t <= 0.0 || t >= nearest || !materialAt(origin + ray * t, normal, side)) continue;
        nearest = t;
        hitObject = true;
        float shade = side == 0 ? 1.42 : side == 1 ? 1.21 : 0.78;
        color = vec3(0.127, 0.149, 0.174) * shade + lightColor * 0.075 * float(j == 0);
      }
    }
    float wallDistance = origin.z / -ray.z;
    if (rearPlate) {
      boxHit(origin, ray, vec3(0, 0, body.z - 0.5), vec3(r + 2.5, r + 2.5, 2.5), vec3(0.11, 0.129, 0.151), nearest, color);
    }
    if (frontLid) {
      boxHit(origin, ray, vec3(0, 0, end + 2.0), vec3(r + 2.5, r + 2.5, 2.0), vec3(0.14, 0.16, 0.184), nearest, color);
      boxHit(origin, ray, vec3(0, 0, end + 4.5), vec3(r - 1.4, r - 1.4, 0.65), vec3(0.36, 0.225, 0.137), nearest, color);
      boxHit(origin, ray, vec3(0, 0, end + 5.2), vec3(r - 3.2, r - 3.2, 0.64), vec3(0.105, 0.12, 0.142), nearest, color);
    } else {
      boxHit(origin, ray, vec3(0.0, -r * 0.53, min(end - 2.0, body.z + led + 8.0)),
        vec3(min(r / 2.2, 27.0), min(r * 0.25, 15.0), 1.4), vec3(0.15, 0.24, 0.2), nearest, color);
      boxHit(origin, ray, vec3(0, 0, body.z + led), vec3(2.4, 2.4, 1.3),
        mix(vec3(1), lightColor, 0.6), nearest, color);
    }
    if (!hitObject && nearest >= wallDistance - 0.001) color = wallColor(wall);
    result = vec4(color, 1);
  }`;

  function compile(gl, kind, text) {
    const shader = gl.createShader(kind);
    gl.shaderSource(shader, text);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    return shader;
  }

  function create(canvas) {
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false });
    if (!gl) return null;
    const program = gl.createProgram();
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, vertexSource));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, fragmentSource));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    const uniform = Object.fromEntries(["stock", "pixels", "angle", "body", "led", "radius", "span", "lightColor",
      "frontLid", "rearPlate", "aimed"]
      .map(name => [name, gl.getUniformLocation(program, name)]));
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform1i(uniform.stock, 0);
    let activeModel;
    return (settings, model, view, span) => {
      if (model !== activeModel) {
        const layers = new Uint8Array(model.cols * model.rows * 4);
        model.masks.forEach((mask, i) => layers.set(mask, mask.length * i));
        gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.R8, model.cols, model.rows, 4,
          0, gl.RED, gl.UNSIGNED_BYTE, layers);
        activeModel = model;
      }
      const ratio = Math.min(window.devicePixelRatio || 1, 1.5, 1050 / canvas.clientWidth);
      const w = Math.max(1, Math.round(canvas.clientWidth * ratio));
      const h = Math.max(1, Math.round(canvas.clientHeight * ratio));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
      const s = settings;
      gl.uniform2f(uniform.pixels, w, h);
      gl.uniform2f(uniform.angle, view.yaw, view.pitch);
      gl.uniform4f(uniform.body, s.body / 2, s.depth, s.gap, s.thickness);
      gl.uniform1f(uniform.led, s.led);
      gl.uniform1f(uniform.radius, s.radius);
      gl.uniform1f(uniform.span, span);
      gl.uniform3fv(uniform.lightColor, s.color);
      gl.uniform1i(uniform.frontLid, s.frontLid ? 1 : 0);
      gl.uniform1i(uniform.rearPlate, s.rearPlate ? 1 : 0);
      gl.uniform1i(uniform.aimed, s.aimed ? 1 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
  }

  function fallback(canvas, settings, model, span) {
    const width = 400;
    const height = Math.max(1, Math.round(width * canvas.clientHeight / canvas.clientWidth));
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    const frame = context.createImageData(width, height);
    const s = settings;
    const z = s.gap + s.led;
    for (let row = 0; row < height; row++) {
      const y = (height / 2 - row - 0.5) * span / height;
      for (let col = 0; col < width; col++) {
        const x = (col + 0.5 - width / 2) * span / height;
        const index = (row * width + col) * 4;
        const extent = Math.max(Math.abs(x), Math.abs(y));
        const box = s.frontLid ? extent < s.body / 2 + s.thickness + 2.5
          : (s.rearPlate && extent < s.body / 2 + s.thickness + 2.5) ||
            (extent >= s.body / 2 && extent < s.body / 2 + s.thickness);
        const emitter = !s.frontLid && Math.hypot(x, y) < 3;
        const flux = 720000 * z / (x * x + y * y + z * z) ** 1.5;
        const lit = !box && ShadowModel.isLit(x, y, s, model) ? 1 - Math.exp(-flux) : 0;
        for (let channel = 0; channel < 3; channel++) {
          const base = (box ? 32 : 46) + 3 * channel;
          frame.data[index + channel] = base + (255 * (0.36 + 0.64 * s.color[channel]) - base) * (emitter ? 1 : lit);
        }
        frame.data[index + 3] = 255;
      }
    }
    context.putImageData(frame, 0, 0);
  }

  window.ShadowView = { create, fallback };
})();
