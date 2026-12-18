/**
 * BWE Web 播放器 · 渲染内核
 *
 * 这是一份「消费同一份 Build 产物」的 WebGL2 渲染器，不是把 Java 塞进浏览器。
 * 渲染语义以 TopDownRuntime.java 为准：尺寸公式、序列帧、图集、旋转、瓦片平铺、
 * 颜色回退与 texture 生命周期都尽量保持一致。
 *
 * 三条空间约定：
 *   1. Y 轴向下，原点左上；
 *   2. 对象 x,y 是中心点；
 *   3. 绘制顺序 layer → z → y。
 */

import { parseColorOrNull, type Rgba } from "./api";

export interface AssetDef {
  id: string;
  name: string;
  kind: string;
  path: string;
  head: string;
  frames: number;
  cols: number;
  rows: number;
  cellW: number;
  cellH: number;
  zeroBased: boolean;
}

export interface SceneObject {
  id: string;
  name: string;
  kind: string;
  x: number;
  y: number;
  layer: number;
  z: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
  halfW: number;
  halfH: number;
  assetId: string;
  animMode: string;
  animFps: number;
  visible: boolean;
  props?: Record<string, unknown>;
  tags?: string[];
  modules?: unknown[];
}

export interface BootManifest {
  project: string;
  tileSize: number;
  masterVolume: number;
  /** boot.json 的全局变量表。GameData 只存字符串，缺省是空对象。 */
  variables?: Record<string, string>;
  assets: AssetDef[];
  scripts: { name: string; lang: string; file: string; source?: string }[];
  scenes: { name: string; file: string; width: number; height: number }[];
}

export interface TextureMetrics {
  w: number;
  h: number;
  def?: AssetDef;
}

interface Texture {
  tex: WebGLTexture;
  frames?: WebGLTexture[];
  w: number;
  h: number;
  def: AssetDef;
}

type DecodedImage = ImageBitmap | HTMLImageElement;

const EMPTY_ASSET: AssetDef = {
  id: "",
  name: "",
  kind: "IMAGE",
  path: "",
  head: "frame",
  frames: 1,
  cols: 1,
  rows: 1,
  cellW: 0,
  cellH: 0,
  zeroBased: false,
};

const VERT = `#version 300 es
precision highp float;
layout(location=0) in vec2 aPos;
layout(location=1) in vec2 aUV;
uniform vec2 uResolution;
uniform vec2 uCamPos;
uniform float uZoom;
uniform vec2 uCenter;
uniform vec2 uSize;
uniform float uRotation;
uniform vec2 uUVMin;
uniform vec2 uUVMax;
out vec2 vUV;
void main() {
  // 单位方块 -> 尺寸 -> 旋转（Y 向下时正角度为顺时针）-> 世界坐标。
  vec2 local = aPos * uSize;
  float c = cos(uRotation);
  float s = sin(uRotation);
  vec2 rotated = vec2(local.x * c - local.y * s, local.x * s + local.y * c);
  vec2 world = uCenter + rotated;
  vec2 screen = (world - uCamPos) * uZoom;
  vec2 ndc = vec2(
     (screen.x / uResolution.x) * 2.0 - 1.0,
    -(screen.y / uResolution.y) * 2.0 + 1.0
  );
  gl_Position = vec4(ndc, 0.0, 1.0);
  vUV = mix(uUVMin, uUVMax, aUV);
}`;

const FRAG = `#version 300 es
precision mediump float;
in vec2 vUV;
uniform sampler2D uTex;
uniform vec4 uTint;
uniform float uHasTex;
out vec4 outColor;
void main() {
  vec4 c = uHasTex > 0.5 ? texture(uTex, vUV) : vec4(1.0);
  outColor = c * uTint;
  if (outColor.a < 0.004) discard;
}`;

// 6 个顶点共用一个静态单位方块，drawObject 只改 uniform，不再每对象上传 buffer。
const UNIT_QUAD = new Float32Array([
  -0.5, -0.5, 0, 0,
   0.5, -0.5, 1, 0,
   0.5,  0.5, 1, 1,
  -0.5, -0.5, 0, 0,
   0.5,  0.5, 1, 1,
  -0.5,  0.5, 0, 1,
]);

function finite(value: unknown, fallback = 0): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function positiveNumber(value: unknown): number {
  const n = finite(value, 0);
  return n > 0 ? n : 0;
}

function normalizedKind(kind: unknown): string {
  return String(kind ?? "IMAGE").toUpperCase();
}

function assetPixelSize(def: AssetDef | undefined, texW: number, texH: number): { w: number; h: number } {
  if (!def) return { w: 0, h: 0 };
  if (normalizedKind(def.kind) === "ATLAS") {
    const cols = Math.max(1, Math.trunc(finite(def.cols, 1)));
    const rows = Math.max(1, Math.trunc(finite(def.rows, 1)));
    return {
      w: def.cellW > 0 ? def.cellW : texW > 0 ? Math.floor(texW / cols) : 0,
      h: def.cellH > 0 ? def.cellH : texH > 0 ? Math.floor(texH / rows) : 0,
    };
  }
  return { w: Math.max(0, texW), h: Math.max(0, texH) };
}

/**
 * 与 TopDownRuntime.sizeOf 一致的完整显示尺寸（不是半宽高）。
 *
 * 优先级：halfW/halfH -> props.w/h * scale -> 素材像素尺寸 * scale -> tileSize * scale。
 * halfW/halfH 分支与 Java 一样不乘 scale。
 */
export function objectSize(
  o: SceneObject,
  metrics?: TextureMetrics | null,
  tileSize = 32,
): { w: number; h: number } {
  const scaleX = finite(o.scaleX, 1);
  const scaleY = finite(o.scaleY, 1);
  const halfW = finite(o.halfW, 0);
  const halfH = finite(o.halfH, 0);
  if (halfW > 0 || halfH > 0) {
    return {
      w: Math.max(4, halfW > 0 ? halfW * 2 : 16),
      h: Math.max(4, halfH > 0 ? halfH * 2 : 16),
    };
  }

  const propW = positiveNumber(o.props?.w);
  const propH = positiveNumber(o.props?.h);
  if (propW > 0 && propH > 0) {
    return { w: propW * scaleX, h: propH * scaleY };
  }

  const pixel = assetPixelSize(metrics?.def, metrics?.w ?? 0, metrics?.h ?? 0);
  return {
    w: pixel.w > 0 ? pixel.w * scaleX : finite(tileSize, 32) * scaleX,
    h: pixel.h > 0 ? pixel.h * scaleY : finite(tileSize, 32) * scaleY,
  };
}

function fallbackColor(kind: string): Rgba {
  switch (normalizedKind(kind)) {
    case "ZONE":
    case "PORTAL":
      return { r: 0.35, g: 0.55, b: 0.95, a: 0.25 };
    case "SPAWN":
      return { r: 0.35, g: 0.9, b: 0.55, a: 0.55 };
    case "LIGHT":
      return { r: 1, g: 0.85, b: 0.35, a: 0.35 };
    case "ACTOR":
      return { r: 0.3, g: 0.62, b: 1, a: 1 };
    default:
      return { r: 0.45, g: 0.5, b: 0.62, a: 1 };
  }
}

function isTileActor(o: SceneObject): boolean {
  for (const tag of o.tags ?? []) {
    const t = String(tag).toLowerCase();
    if (t === "tile" || t === "ground") return true;
  }
  const name = String(o.name ?? "").toLowerCase();
  return name.startsWith("tile-") || name.startsWith("tile ");
}

function releaseImage(src: DecodedImage | null | undefined): void {
  if (!src) return;
  const maybe = src as { close?: () => void };
  if (typeof maybe.close === "function") {
    try { maybe.close(); } catch { /* 已关闭或不支持 */ }
  }
}

export class Renderer {
  readonly gl: WebGL2RenderingContext;
  private prog: WebGLProgram | null = null;
  private quadVbo: WebGLBuffer | null = null;
  private texs = new Map<string, Texture>();
  private defsById = new Map<string, AssetDef>();
  private textureDefs = new Map<string, { baseUrl: string; def: AssetDef }>();
  private canvasSources = new Map<string, { src: HTMLCanvasElement | OffscreenCanvas; def?: AssetDef }>();
  private logicalWidth = 1;
  private logicalHeight = 1;
  private contextLost = false;
  private disposed = false;

  private uResolution: WebGLUniformLocation | null = null;
  private uCamPos: WebGLUniformLocation | null = null;
  private uZoom: WebGLUniformLocation | null = null;
  private uCenter: WebGLUniformLocation | null = null;
  private uSize: WebGLUniformLocation | null = null;
  private uRotation: WebGLUniformLocation | null = null;
  private uUVMin: WebGLUniformLocation | null = null;
  private uUVMax: WebGLUniformLocation | null = null;
  private uTex: WebGLUniformLocation | null = null;
  private uTint: WebGLUniformLocation | null = null;
  private uHasTex: WebGLUniformLocation | null = null;

  /** 本帧实际发出的 draw call 数（性能面板要读） */
  drawCalls = 0;
  /** 本帧实际绘制的对象数 */
  drawnObjects = 0;
  /** 没有素材且对象也没写 props 尺寸时的场景格子回退尺寸。 */
  tileSize = 32;

  private readonly onContextLost = (event: Event): void => {
    event.preventDefault();
    this.contextLost = true;
    this.texs.clear();
    this.prog = null;
    this.quadVbo = null;
  };

  private readonly onContextRestored = (): void => {
    if (this.disposed) return;
    this.contextLost = false;
    try {
      this.initGpuResources();
      for (const [id, item] of this.textureDefs) {
        if (!this.canvasSources.has(id)) {
          void this.loadTexture(item.baseUrl, item.def).catch((e) => {
            console.warn(`[BWE/Web] 上下文恢复后重新加载素材失败 ${id}:`, e);
          });
        }
      }
      for (const [id, item] of this.canvasSources) {
        this.setTextureFromCanvas(id, item.src, item.def);
      }
    } catch (e) {
      console.error("[BWE/Web] WebGL 上下文恢复失败:", e);
    }
  };

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
    });
    if (!gl) {
      throw new Error("这个浏览器不支持 WebGL2，无法运行导出的游戏。");
    }
    this.gl = gl;
    this.logicalWidth = Math.max(1, canvas.clientWidth || canvas.width || 1);
    this.logicalHeight = Math.max(1, canvas.clientHeight || canvas.height || 1);
    this.initGpuResources();
    canvas.addEventListener("webglcontextlost", this.onContextLost);
    canvas.addEventListener("webglcontextrestored", this.onContextRestored);
  }

  private initGpuResources(): void {
    const gl = this.gl;
    const vs = this.compile(gl.VERTEX_SHADER, VERT);
    const fs = this.compile(gl.FRAGMENT_SHADER, FRAG);
    const prog = gl.createProgram();
    if (!prog) throw new Error("createProgram 失败");
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(prog);
      gl.deleteProgram(prog);
      throw new Error("着色器链接失败: " + log);
    }
    this.prog = prog;

    this.uResolution = gl.getUniformLocation(prog, "uResolution");
    this.uCamPos = gl.getUniformLocation(prog, "uCamPos");
    this.uZoom = gl.getUniformLocation(prog, "uZoom");
    this.uCenter = gl.getUniformLocation(prog, "uCenter");
    this.uSize = gl.getUniformLocation(prog, "uSize");
    this.uRotation = gl.getUniformLocation(prog, "uRotation");
    this.uUVMin = gl.getUniformLocation(prog, "uUVMin");
    this.uUVMax = gl.getUniformLocation(prog, "uUVMax");
    this.uTex = gl.getUniformLocation(prog, "uTex");
    this.uTint = gl.getUniformLocation(prog, "uTint");
    this.uHasTex = gl.getUniformLocation(prog, "uHasTex");

    const vbo = gl.createBuffer();
    if (!vbo) throw new Error("createBuffer 失败");
    this.quadVbo = vbo;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, UNIT_QUAD, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.DEPTH_TEST);
  }

  private compile(type: number, src: string): WebGLShader {
    const gl = this.gl;
    const sh = gl.createShader(type);
    if (!sh) throw new Error("createShader 失败");
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh);
      gl.deleteShader(sh);
      throw new Error("着色器编译失败: " + log);
    }
    return sh;
  }

  private uploadTexture(src: DecodedImage): WebGLTexture | null {
    if (this.contextLost) return null;
    const gl = this.gl;
    const tex = gl.createTexture();
    if (!tex) return null;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    // WebGL2 支持 NPOT REPEAT；普通精灵采样 0..1，瓦片才把 UV 放大到整数倍。
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src as TexImageSource);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return tex;
  }

  private deleteEntry(entry: Texture): void {
    const gl = this.gl;
    for (const tex of entry.frames?.length ? entry.frames : [entry.tex]) {
      try { gl.deleteTexture(tex); } catch { /* 上下文丢失后无需删除 */ }
    }
  }

  /** 加载素材。SEQUENCE 会按契约加载 frame1.png / frame2.png…，失败帧不会阻塞其它帧。 */
  async loadTexture(baseUrl: string, def: AssetDef): Promise<void> {
    if (!def?.id || !def.path) return;
    this.defsById.set(def.id, def);
    this.textureDefs.set(def.id, { baseUrl, def });
    if (this.contextLost || this.disposed) return;

    if (normalizedKind(def.kind) === "SEQUENCE") {
      const count = Math.max(1, Math.trunc(finite(def.frames, 1)));
      const head = def.head || "frame";
      const dir = String(def.path).replace(/\/+$/, "");
      const urls = Array.from({ length: count }, (_, i) => {
        const n = def.zeroBased ? i : i + 1;
        return new URL(`${dir}/${head}${n}.png`, baseUrl).href;
      });
      const loaded = await Promise.all(urls.map(async (url) => {
        try { return await loadImage(url); } catch (e) { console.warn(`[BWE/Web] 序列帧加载失败 ${url}:`, e); return null; }
      }));
      const frames: WebGLTexture[] = [];
      let w = 0;
      let h = 0;
      for (const image of loaded) {
        if (!image) continue;
        if (!w) { w = image.width; h = image.height; }
        const tex = this.uploadTexture(image);
        if (tex) frames.push(tex);
        releaseImage(image);
      }
      if (frames.length === 0) throw new Error(`序列帧素材没有可读取的图片: ${def.id}`);
      if (this.contextLost || this.disposed) {
        for (const tex of frames) this.gl.deleteTexture(tex);
        return;
      }
      const old = this.texs.get(def.id);
      if (old) this.deleteEntry(old);
      this.texs.set(def.id, { tex: frames[0], frames, w, h, def });
      return;
    }

    const url = new URL(def.path, baseUrl).href;
    const image = await loadImage(url);
    const tex = this.uploadTexture(image);
    const w = image.width;
    const h = image.height;
    releaseImage(image);
    if (!tex || this.contextLost || this.disposed) return;
    const old = this.texs.get(def.id);
    if (old) this.deleteEntry(old);
    this.texs.set(def.id, { tex, w, h, def });
  }

  /** 用离屏 canvas 刷成纹理；给 bwe.mine 这类引擎托管模块使用。 */
  setTextureFromCanvas(id: string, src: HTMLCanvasElement | OffscreenCanvas, def?: AssetDef): void {
    this.canvasSources.set(id, { src, def: def ?? this.canvasSources.get(id)?.def });
    if (this.contextLost || this.disposed) return;
    const gl = this.gl;
    const existing = this.texs.get(id);
    let tex = existing?.tex;
    if (!tex) {
      tex = gl.createTexture() ?? undefined;
      if (!tex) return;
    } else if (existing?.frames?.length) {
      for (let i = 1; i < existing.frames.length; i++) gl.deleteTexture(existing.frames[i]);
    }
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src as TexImageSource);
    gl.bindTexture(gl.TEXTURE_2D, null);
    const resolvedDef = def ?? existing?.def ?? { ...EMPTY_ASSET, id };
    this.texs.set(id, { tex, w: src.width, h: src.height, def: resolvedDef });
  }

  hasTexture(id: string): boolean {
    return this.texs.has(id);
  }

  textureCount(): number {
    return this.texs.size;
  }

  getTextureMetrics(id: string): TextureMetrics | null {
    const entry = this.texs.get(id);
    if (entry) return { w: entry.w, h: entry.h, def: entry.def };
    const def = this.defsById.get(id);
    return def ? { w: 0, h: 0, def } : null;
  }

  measureObject(o: SceneObject, tileSize: number): { w: number; h: number } {
    return objectSize(o, this.getTextureMetrics(o.assetId), tileSize);
  }

  resize(w: number, h: number): void {
    const gl = this.gl;
    const canvas = gl.canvas as HTMLCanvasElement;
    this.logicalWidth = Math.max(1, Math.floor(w || 1));
    this.logicalHeight = Math.max(1, Math.floor(h || 1));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const bw = Math.max(1, Math.floor(this.logicalWidth * dpr));
    const bh = Math.max(1, Math.floor(this.logicalHeight * dpr));
    if (canvas.width !== bw || canvas.height !== bh) {
      canvas.width = bw;
      canvas.height = bh;
    }
  }

  beginFrame(camX: number, camY: number, zoom: number): void {
    this.drawCalls = 0;
    this.drawnObjects = 0;
    if (this.contextLost || !this.prog || !this.quadVbo) return;
    const gl = this.gl;
    const canvas = gl.canvas as HTMLCanvasElement;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0.05, 0.06, 0.08, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.prog);
    gl.uniform2f(this.uResolution, this.logicalWidth, this.logicalHeight);
    gl.uniform2f(this.uCamPos, camX, camY);
    gl.uniform1f(this.uZoom, zoom);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadVbo);
  }

  /**
   * 画一个对象。frame 是序列帧/图集帧序号（0 起）。
   * 没有贴图时按 props.color 或 kind 回退色块，和 Java drawFallback 一致。
   */
  drawObject(o: SceneObject, frame: number, tint?: Rgba): void {
    if (this.contextLost || !this.prog || !this.quadVbo) return;
    const gl = this.gl;
    const entry = this.texs.get(o.assetId);
    const metrics = entry ?? this.getTextureMetrics(o.assetId);
    const size = objectSize(o, metrics, this.tileSize);
    if (!(size.w > 0) || !(size.h > 0)) return;

    let tex: WebGLTexture | null = null;
    let u0 = 0;
    let v0 = 0;
    let u1 = 1;
    let v1 = 1;
    const def = entry?.def;
    const kind = normalizedKind(def?.kind);

    if (entry) {
      if (kind === "SEQUENCE") {
        const list = entry.frames?.length ? entry.frames : [entry.tex];
        const idx = Math.max(0, Math.min(list.length - 1, frame | 0));
        tex = list[idx];
      } else {
        tex = entry.tex;
        if (kind === "ATLAS") {
          const cols = Math.max(1, Math.trunc(finite(def?.cols, 1)));
          const rows = Math.max(1, Math.trunc(finite(def?.rows, 1)));
          const total = Math.max(1, Math.trunc(finite(def?.frames, cols * rows)));
          const idx = Math.max(0, Math.min(total - 1, frame | 0));
          const cx = idx % cols;
          const cy = Math.floor(idx / cols);
          u0 = cx / cols;
          v0 = cy / rows;
          u1 = (cx + 1) / cols;
          v1 = (cy + 1) / rows;
        }
      }
    }

    const hasTex = !!tex;
    if (hasTex && kind === "IMAGE" && isTileActor(o)) {
      const texW = Math.max(1, entry?.w ?? 1);
      const texH = Math.max(1, entry?.h ?? 1);
      const rx = size.w / texW;
      const ry = size.h / texH;
      if (rx >= 2) u1 = u0 + Math.ceil(rx) * (u1 - u0);
      if (ry >= 2) v1 = v0 + Math.ceil(ry) * (v1 - v0);
    }

    let color: Rgba;
    if (hasTex) {
      color = tint ?? { r: 1, g: 1, b: 1, a: 1 };
    } else {
      color = tint ?? parseColorOrNull(o.props?.color) ?? fallbackColor(o.kind);
    }

    gl.uniform2f(this.uCenter, finite(o.x, 0), finite(o.y, 0));
    gl.uniform2f(this.uSize, size.w, size.h);
    gl.uniform1f(this.uRotation, finite(o.rotation, 0) * Math.PI / 180);
    gl.uniform2f(this.uUVMin, u0, v0);
    gl.uniform2f(this.uUVMax, u1, v1);
    gl.uniform4f(this.uTint, color.r, color.g, color.b, color.a);

    if (hasTex && tex) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(this.uTex, 0);
      gl.uniform1f(this.uHasTex, 1);
    } else {
      gl.uniform1f(this.uHasTex, 0);
    }

    gl.drawArrays(gl.TRIANGLES, 0, 6);
    this.drawCalls++;
    this.drawnObjects++;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const canvas = this.gl.canvas as HTMLCanvasElement;
    canvas.removeEventListener("webglcontextlost", this.onContextLost);
    canvas.removeEventListener("webglcontextrestored", this.onContextRestored);
    for (const entry of this.texs.values()) this.deleteEntry(entry);
    this.texs.clear();
    this.textureDefs.clear();
    this.canvasSources.clear();
    if (this.quadVbo) this.gl.deleteBuffer(this.quadVbo);
    if (this.prog) this.gl.deleteProgram(this.prog);
    this.quadVbo = null;
    this.prog = null;
  }
}

/** 用 createImageBitmap 解码，失败回退到 Image（兼容老浏览器与本地 file://）。 */
export async function loadImage(url: string): Promise<DecodedImage> {
  if (typeof createImageBitmap === "function") {
    try {
      const res = await fetch(url);
      if (res.ok) {
        const blob = await res.blob();
        return await createImageBitmap(blob);
      }
    } catch {
      /* 落到回退 */
    }
  }
  return await new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("图片加载失败: " + url));
    img.src = url;
  });
}

/**
 * 绘制顺序：layer → z → y（升序，先画小的，被大的盖住）。
 * 完全照 bwe.d.ts 里写明的规则，不自己发明。
 */
export function sortForDraw(objects: SceneObject[]): SceneObject[] {
  return [...objects].sort((a, b) => {
    if (a.layer !== b.layer) return a.layer - b.layer;
    if (a.z !== b.z) return a.z - b.z;
    return a.y - b.y;
  });
}
