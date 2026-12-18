/**
 * 场景绘制器。
 *
 * 与画布分开的理由：导出缩略图、场景预览、将来小地图都要复用同一套画法，
 * 复制一份必然走样。这里只负责"把数据画出来"，不处理任何输入。
 *
 * 坐标约定：世界坐标 X 向右、Y 向下，1 单位 = 1 像素（与运行时一致）。
 * 尺寸优先级：碰撞体 halfW/halfH > props.w/h > 素材原始尺寸 > 一格。
 */

import type { AssetEntry, Project, SceneObject, SceneModel } from "../core/model.ts";
import { RUNTIME_VIEW_H, RUNTIME_VIEW_W, runtimeViewRect, scenePixelSize, totalFrames, uiSafeArea, visibleFrames } from "../core/model.ts";
import { loadFrame } from "../data/assets.ts";
import { canvasPalette } from "../ui/palette.ts";
import { text } from "../core/i18n.ts";
import type { LightSourceSpec } from "./lightMath.ts";

/** 色板里的颜色是 `#rrggbb`；非法输入退回缺省，避免无效 `fillStyle` 静默变黑。 */
function safeHex(color: unknown, fallback: string): string {
  const s = String(color ?? "").trim();
  return /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(s) ? s.slice(0, 7) : fallback;
}

export interface PaintCtx {
  project: Project;
  zoom: number;
  tileSize: number;
  showGrid: boolean;
  showColliders: boolean;
  showZones: boolean;
  /**
   * 是否画「运行时视口取景框」（1280×720 窗口在编辑器里的位置）。
   *
   * 缺省 false（= 不画）：导出缩略图、小地图等复用本绘制器的地方不需要它；
   * 只有画布会按工具条开关传 true。
   */
  showViewport?: boolean;
  showNames: boolean;
  time: number;
  selectedIds: Set<string>;
  overrides: Map<string, { x: number; y: number }>;
  /**
   * true = 当前场景是 UI 场景。
   *
   * 差别只有一处：UI 对象里的「文字（label）」要按字号/对齐真正渲染成文字，
   * 而不是画成灰块占位 —— 否则用户在 UI 场景里摆文字等于盲摆。
   */
  ui?: boolean;
  /**
   * 是否绘制**编辑态光照近似预览**（压暗 + 各光源径向渐变）。
   *
   * 缺省 false（= 不画）。两个条件必须同时满足才会真的画：
   *   1. `pctx.showLighting === true`（画布工具条的「光照预览」开关）；
   *   2. `scene.lighting?.enabled === true`。
   * 任一不满足 ⇒ 光照预览**一行都不画**，无光照工程的渲染与改动前逐像素一致
   * （契约 §0.5 零回归）。所以这里绝不能"有 lighting 字段就画一层半透明黑"。
   */
  showLighting?: boolean;
}

/** 文字对象的判定：tags 含 `label`（与运行时 TopDownRuntime.drawActor 同一判据）。 */
export function isLabelObject(o: { tags: string[] }): boolean {
  return Array.isArray(o.tags) && o.tags.indexOf("label") >= 0;
}

function propOf(o: SceneObject, key: string): string {
  const v = o.props?.[key];
  return v == null ? "" : String(v).trim();
}

function numPropOf(o: SceneObject, key: string, def: number): number {
  const v = Number(propOf(o, key));
  return Number.isFinite(v) && v > 0 ? v : def;
}

/**
 * 文字对象在**设计分辨率**里的近似绘制尺寸。
 *
 * 用一块离屏 canvas 实测（委托给浏览器自己的字体度量），而不是按字符数估算 ——
 * 中英文混排、字重都会让估算偏得很远，选择框和行内对齐就会跟着错。
 * 编辑器与运行时各自的度量略有差异是可以接受的：运行时按真实字体渲染，
 * 这里只用于**选中框 / 命中测试 / 框选**，不参与导出数据。
 */
let measureCtx: CanvasRenderingContext2D | null = null;

function labelSize(o: SceneObject): { w: number; h: number } {
  const content = propOf(o, "text") || text("文字", "Text");
  const size = numPropOf(o, "textSize", 24);
  if (!measureCtx) {
    const c = document.createElement("canvas");
    measureCtx = c.getContext("2d");
  }
  let w = content.length * size * 0.62;
  let h = size * 1.35;
  if (measureCtx) {
    measureCtx.font = `${size}px "Microsoft YaHei UI", "Microsoft YaHei", sans-serif`;
    const m = measureCtx.measureText(content);
    w = Math.max(4, m.width);
    h = Math.max(4, size * 1.35);
  }
  return { w, h };
}

export type ToScreen = (x: number, y: number) => { x: number; y: number };

/** 图片就绪后的回调，用于触发一次重绘（首次加载完成时） */
let onPictureReady: (() => void) | null = null;

export function setPictureReadyHandler(fn: () => void): void {
  onPictureReady = fn;
}

interface Picture {
  /** canvas 的 drawImage 接受 ImageBitmap / HTMLImageElement / HTMLCanvasElement 等 */
  image: CanvasImageSource;
  w: number;
  h: number;
}

const pictures = new Map<string, Picture>();
const pending = new Set<string>();

function pictureOf(asset: AssetEntry, frame: number): Picture | null {
  const key = `${asset.id}#${frame}`;
  const hit = pictures.get(key);
  if (hit) return hit;
  if (!pending.has(key)) {
    pending.add(key);
    void loadFrame(asset, frame).then((img) => {
      pending.delete(key);
      if (img) {
        pictures.set(key, { image: img.bitmap, w: img.width, h: img.height });
        trimPictures();
        onPictureReady?.();
      }
    });
  }
  return null;
}

/**
 * 绘制用的位图引用表。
 *
 * 这里**只持引用、不持所有权**：真正的 ImageBitmap 由 data/assets.ts 的 loadFrame 缓存负责，
 * 也由它负责 close。所以这里淘汰时只能删键，绝不能 close —— 关掉别人还在用的位图，
 * 画布就会在 drawImage 上抛 InvalidStateError。
 * 加容量上限只是防止「滑过很多素材的很多帧」时这张表无限涨（每个键很小，但条目多了也占内存）。
 */
const MAX_PICTURES = 600;

export function forgetPicture(assetId: string): void {
  for (const k of Array.from(pictures.keys())) if (k.startsWith(assetId + "#")) pictures.delete(k);
}

/** 超上限按最久未用淘汰（Map 插入顺序即访问顺序）。 */
function trimPictures(): void {
  while (pictures.size > MAX_PICTURES) {
    const oldest = pictures.keys().next();
    if (oldest.done) break;
    pictures.delete(oldest.value);
  }
}

/** 素材的像素尺寸；没有图片信息时返回 null，由调用方决定兜底值。 */
export function assetPixelSize(asset: AssetEntry | undefined): { w: number; h: number } | null {
  if (!asset) return null;
  if (asset.kind === "ATLAS" && asset.cellW && asset.cellH) {
    return { w: asset.cellW, h: asset.cellH };
  }
  if (asset.width > 0 && asset.height > 0) {
    return { w: asset.width, h: asset.height };
  }
  const cached = pictures.get(`${asset.id}#0`);
  if (cached) return { w: cached.w, h: cached.h };
  return null;
}

/** 对象在世界坐标中的绘制尺寸。 */
export function sizeOf(o: SceneObject, project: Project): { w: number; h: number } {
  // ★ 文字对象优先按真实字形度量：它没有素材、通常也不设 halfW，
  //   落到兜底分支会变成「一格大小」的方块，用户摆好的文字一选中框就对不上。
  if (isLabelObject(o)) {
    const s = labelSize(o);
    return { w: s.w * o.scaleX, h: s.h * o.scaleY };
  }
  if (o.halfW > 0 || o.halfH > 0) {
    const w = o.halfW > 0 ? o.halfW * 2 : 16;
    const h = o.halfH > 0 ? o.halfH * 2 : 16;
    return { w: Math.max(4, w), h: Math.max(4, h) };
  }
  const propW = Number(o.props.w);
  const propH = Number(o.props.h);
  if (Number.isFinite(propW) && propW > 0 && Number.isFinite(propH) && propH > 0) {
    return { w: propW * o.scaleX, h: propH * o.scaleY };
  }
  const asset = project.assets.find((a) => a.id === o.assetId);
  const px = assetPixelSize(asset);
  if (px) return { w: px.w * o.scaleX, h: px.h * o.scaleY };
  const t = project.tileSize;
  return { w: t * o.scaleX, h: t * o.scaleY };
}

export function boundsOf(o: SceneObject, project: Project): { x: number; y: number; w: number; h: number } {
  const s = sizeOf(o, project);
  return { x: o.x - s.w / 2, y: o.y - s.h / 2, w: s.w, h: s.h };
}

// ---------------- 网格 ----------------

/**
 * UI 场景底板：设备画框 + 安全区 + 可选 8px 参考网格。
 *
 * 为什么不复用 paintGrid：UI 的坐标系不是「格 × tileSize」，
 * 它的「地图」就是设计分辨率本身（1280×720 这种）。用瓦片网格画 UI
 * 会让用户以为「一格 32 像素」仍然生效，摆位时按格吸附就会和运行时的
 * 等比 contain 变换对不上。这里改成：外框 = 设计分辨率的 100%，
 * 内框 = 5% 安全区，网格线斜率不变但间距按 8 像素（对齐常用倍数）。
 */
export function paintUiFrame(
  g: CanvasRenderingContext2D,
  scene: SceneModel,
  pctx: PaintCtx,
  toScreen: ToScreen
): void {
  const size = scenePixelSize(scene, pctx.tileSize);
  const a = toScreen(0, 0);
  const b = toScreen(size.w, size.h);
  const zoom = pctx.zoom;

  g.save();
  // 设计分辨率底板：比编辑器背景再深一档，明确「这是画面区域」
  // 颜色来自主题色板（Canvas 2D 不认 CSS 变量，见 ui/palette.ts 的说明）
  g.fillStyle = canvasPalette().uiPlate;
  g.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);

  if (pctx.showGrid && zoom > 0.15) {
    // 8px 参考网格：UI 里 8 的倍数是通用节奏（间距 8/16/24），比 32 更有用。
    const step = 8;
    g.lineWidth = 1;
    // 浅底主题下白色叠加等于不可见，网格颜色必须跟着主题走
    g.strokeStyle = canvasPalette().uiGrid;
    g.beginPath();
    for (let x = 0; x <= size.w; x += step * (zoom < 0.5 ? 8 : 2)) {
      const p0 = toScreen(x, 0);
      const p1 = toScreen(x, size.h);
      g.moveTo(Math.round(p0.x) + 0.5, p0.y);
      g.lineTo(Math.round(p1.x) + 0.5, p1.y);
    }
    for (let y = 0; y <= size.h; y += step * (zoom < 0.5 ? 8 : 2)) {
      const p0 = toScreen(0, y);
      const p1 = toScreen(size.w, y);
      g.moveTo(p0.x, Math.round(p0.y) + 0.5);
      g.lineTo(p1.x, Math.round(p1.y) + 0.5);
    }
    g.stroke();
  }

  // 安全区（四周 5%）：手机刘海 / 圆角 / 系统手势区常在这里，摆关键 UI 别越线
  const safe = uiSafeArea(scene);
  const sa = toScreen(safe.x, safe.y);
  const sb = toScreen(safe.x + safe.w, safe.y + safe.h);
  g.strokeStyle = "rgba(46,204,143,0.55)";
  g.lineWidth = 1.2;
  g.setLineDash([5, 4]);
  g.strokeRect(sa.x, sa.y, sb.x - sa.x, sb.y - sa.y);
  g.setLineDash([]);
  g.fillStyle = "rgba(46,204,143,0.85)";
  g.font = '11px "Microsoft YaHei UI", sans-serif';
  g.fillText(text("安全区 Safe Area", "Safe Area"), sa.x + 4, sa.y + 13);

  // 设计分辨率外框：这是运行时等比 contain 的真实边界，越界的内容会被裁掉
  g.strokeStyle = "rgba(76,141,255,0.8)";
  g.lineWidth = 1.5;
  g.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
  g.fillStyle = "rgba(76,141,255,0.9)";
  g.font = '11px "Microsoft YaHei UI", sans-serif';
  g.fillText(text(`${size.w} × ${size.h}（设计分辨率）`, `${size.w} × ${size.h} (design resolution)`), a.x + 4, a.y - 5);
  g.restore();
}

export function paintGrid(
  g: CanvasRenderingContext2D,
  _ctx: CanvasRenderingContext2D | undefined,
  scene: SceneModel,
  pctx: PaintCtx,
  toScreen: ToScreen
): void {
  const t = pctx.tileSize;
  const w = scene.widthTiles * t;
  const h = scene.heightTiles * t;
  const a = toScreen(0, 0);
  const b = toScreen(w, h);
  const zoom = pctx.zoom;

  // 地图底板：与画布背景区分开，让"地图之外"一眼可辨
  g.save();
  g.fillStyle = canvasPalette().plate;
  g.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
  g.restore();

  if (pctx.showGrid && zoom > 0.3) {
    const step = zoom < 0.5 ? 4 : 1;
    g.save();
    g.lineWidth = 1;
    // 细网格
    g.strokeStyle = canvasPalette().grid;
    g.beginPath();
    for (let x = 0; x <= scene.widthTiles; x += step) {
      const p0 = toScreen(x * t, 0);
      const p1 = toScreen(x * t, h);
      g.moveTo(Math.round(p0.x) + 0.5, p0.y);
      g.lineTo(Math.round(p1.x) + 0.5, p1.y);
    }
    for (let y = 0; y <= scene.heightTiles; y += step) {
      const p0 = toScreen(0, y * t);
      const p1 = toScreen(w, y * t);
      g.moveTo(p0.x, Math.round(p0.y) + 0.5);
      g.lineTo(p1.x, Math.round(p1.y) + 0.5);
    }
    g.stroke();
    // 每 8 格一根主线，便于目测距离
    g.strokeStyle = canvasPalette().gridMajor;
    g.beginPath();
    for (let x = 0; x <= scene.widthTiles; x += 8) {
      const p0 = toScreen(x * t, 0);
      const p1 = toScreen(x * t, h);
      g.moveTo(Math.round(p0.x) + 0.5, p0.y);
      g.lineTo(Math.round(p1.x) + 0.5, p1.y);
    }
    for (let y = 0; y <= scene.heightTiles; y += 8) {
      const p0 = toScreen(0, y * t);
      const p1 = toScreen(w, y * t);
      g.moveTo(p0.x, Math.round(p0.y) + 0.5);
      g.lineTo(p1.x, Math.round(p1.y) + 0.5);
    }
    g.stroke();
    g.restore();
  }

  // 地图边界：淡蓝描边，明确"可放置区域"
  g.save();
  g.strokeStyle = "rgba(76,141,255,0.55)";
  g.lineWidth = 1.5;
  g.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
  g.restore();

  // 运行时视口取景框
  if (pctx.showViewport) paintRuntimeViewport(g, scene, pctx, toScreen);
}

/**
 * 运行时视口取景框（编辑器里那块「玩家眼前看到的画面」）。
 *
 * 为什么需要画：编辑器画布是**无限画布**，地图画得再大都能滚着看，
 * 但打包后的游戏只开一个 1280×720 的窗口（`TopDownRuntime.viewW/viewH`）。
 * 玩家挂了 `fx.cameraFollow` 时相机 1:1 跟人走，窗口里恒等于
 * `1280 × 720` 世界单位的一块 —— 用户在编辑器里摆 HUD、提示、关键物件时
 * 完全没有参照物判断「它在游戏里到底在不在画面里」，只能反复 试跑(F6) 看，
 * 一次一个来回。这就是用户报的「视口的范围没显示到编辑器里面」。
 *
 * 几何：1:1 世界单位（不是按 fit 缩放后的矩形）。
 *   - 选中一个对象时，框住它 —— 对应"玩家站在那儿时看到的范围"；
 *   - 没选中时放在地图中心作静态参照。
 * `wholeMapVisible` 为 true 时（地图本来就比窗口小、并且没有跟随相机时）
 * 标签会换一句提示，避免用户以为"框外面那些内容会被裁掉"。
 */
export function paintRuntimeViewport(
  g: CanvasRenderingContext2D,
  scene: SceneModel,
  pctx: PaintCtx,
  toScreen: ToScreen
): void {
  const sel = pctx.selectedIds.size === 1
    ? scene.objects.find((o) => pctx.selectedIds.has(o.id)) ?? null
    : null;
  const focus = sel ? { x: sel.x, y: sel.y } : null;
  const rect = runtimeViewRect(scene, pctx.tileSize, focus);
  const a = toScreen(rect.x, rect.y);
  const b = toScreen(rect.x + rect.w, rect.y + rect.h);
  const dash = 8;
  g.save();
  g.strokeStyle = "rgba(86,214,255,0.7)";
  g.lineWidth = 1.5;
  g.setLineDash([dash, dash * 0.6]);
  g.strokeRect(Math.round(a.x) + 0.5, Math.round(a.y) + 0.5, Math.round(b.x - a.x), Math.round(b.y - a.y));
  g.setLineDash([]);

  // 四角短脚：虚线框在深色底图上容易被物件盖住，角标让它始终可辨识。
  // 框比画布大时四角都在屏幕外 —— 跳过短脚（线还在，标签也钉在画布内说明尺寸）。
  const cornersVisible = a.x > -20 && a.y > -20 && b.x < (g.canvas.clientWidth || 0) + 20
    && b.y < (g.canvas.clientHeight || 0) + 20;
  if (cornersVisible) {
    const len = Math.min(18, Math.max(8, Math.min(b.x - a.x, b.y - a.y) * 0.08));
    g.strokeStyle = "rgba(86,214,255,0.95)";
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(a.x, a.y + len); g.lineTo(a.x, a.y); g.lineTo(a.x + len, a.y);
    g.moveTo(b.x - len, a.y); g.lineTo(b.x, a.y); g.lineTo(b.x, a.y + len);
    g.moveTo(b.x, b.y - len); g.lineTo(b.x, b.y); g.lineTo(b.x - len, b.y);
    g.moveTo(a.x + len, b.y); g.lineTo(a.x, b.y); g.lineTo(a.x, b.y - len);
    g.stroke();
  }

  // 标签。
  //
  // 把「载入时会不会整图缩到窗口里」也写出来：运行时的默认视角是
  // `fitWholeMap()`（整图 contain），只有玩家挂了 `fx.cameraFollow` 才是 1:1 取景。
  // 不说明这一点，用户看到框比地图大/小会以为画错了 —— 这类
  // 「看起来像 bug 的正确行为」必须用文案消化掉。
  const pct = Math.round(rect.fitZoom * 100);
  const base = rect.wholeMapVisible
    ? text(
        `${RUNTIME_VIEW_W} × ${RUNTIME_VIEW_H} 窗口 · 整图可见（${pct}%）`,
        `${RUNTIME_VIEW_W} × ${RUNTIME_VIEW_H} window · whole map visible (${pct}%)`
      )
    : text(
        `${RUNTIME_VIEW_W} × ${RUNTIME_VIEW_H} 视口（1:1，跟随相机时可见范围）`,
        `${RUNTIME_VIEW_W} × ${RUNTIME_VIEW_H} viewport (1:1 camera-follow view)`
      );
  // 放大到 1:1 看小物件时，1280×720 的视口框会比画布本身还大，四边都在屏外。
  // 这时必须**说出来**：否则用户会以为"视口框又不见了"（这正是被报的那个 bug 的观感）。
  const cw = g.canvas.clientWidth || 800;
  const chh = g.canvas.clientHeight || 600;
  const offCanvas = a.x < -2 || a.y < -2 || b.x > cw + 2 || b.y > chh + 2;
  const label = offCanvas
    ? text(`${base} · 已超出当前视图（缩小可看全）`, `${base} · extends beyond the current view (zoom out to see all)`)
    : base;
  // 框的左上角跑到画布外时（放大到 100% 看小物件，1280×720 的框比画布还大），
  // 标签不能跟着框一起飘出屏幕 —— 钉在画布内的可见位置，否则用户既看不到框
  // 也看不到标签，等于这个图层消失了。这就是"放大之后视口框不见了"的实际原因。
  const lx = Math.min(Math.max(a.x + 4, 6), Math.max(6, cw - 300));
  const ly = Math.min(Math.max(a.y - 6, 18), Math.max(18, chh - 8));
  g.font = '11px "Microsoft YaHei UI", sans-serif';
  const tw = g.measureText(label).width;
  g.fillStyle = "rgba(8,26,34,0.78)";
  roundRect(g, lx - 3, ly - 11, tw + 7, 15, 4);
  g.fill();
  g.fillStyle = "rgba(120,224,255,0.98)";
  g.fillText(label, lx, ly);
  g.restore();
}

// ---------------- 对象 ----------------

export function paintObject(
  g: CanvasRenderingContext2D,
  o: SceneObject,
  pctx: PaintCtx,
  toScreen: ToScreen,
  zoom: number
): void {
  const ov = pctx.overrides.get(o.id);
  const ox = ov ? ov.x : o.x;
  const oy = ov ? ov.y : o.y;
  const centered = toScreen(ox, oy);
  const s = sizeOf(o, pctx.project);
  const w = s.w * zoom;
  const h = s.h * zoom;
  const left = centered.x - w / 2;
  const top = centered.y - h / 2;

  const selected = pctx.selectedIds.has(o.id);
  const isZone = o.kind === "ZONE";
  const asset = pctx.project.assets.find((a) => a.id === o.assetId);

  g.save();

  // ★ 文字对象（tags 含 label）：按 props 真正渲染成文字。
  //
  // 与运行时 TopDownRuntime.drawLabel 保持同一套字段与对齐语义：
  //   props.text / textSize / textColor / textAlign（left | center | right）
  // 位置 (x, y) 是**文字块的垂直中心**，这样在编辑器里拖起来最直观。
  // 唯一的差异：这里按屏幕缩放（zoom）换算字号，运行时按设计分辨率换算。
  if (isLabelObject(o)) {
    const content = propOf(o, "text") || text("（空文字）", "(empty text)");
    const sizePx = numPropOf(o, "textSize", 24);
    const color = propOf(o, "textColor") || "#e6edf7";
    const align = (propOf(o, "textAlign") || "left").toLowerCase();
    const fontPx = Math.max(4, sizePx * zoom * o.scaleX);
    g.font = `${fontPx}px "Microsoft YaHei UI", "Microsoft YaHei", sans-serif`;
    g.textBaseline = "middle";
    g.textAlign = align === "center" || align === "middle" ? "center" : align === "right" || align === "end" ? "right" : "left";
    const anchorX = align === "center" || align === "middle"
      ? centered.x
      : align === "right" || align === "end"
        ? centered.x + w / 2
        : centered.x - w / 2;
    g.fillStyle = color;
    g.fillText(content, Math.round(anchorX), Math.round(centered.y));
    g.textAlign = "left";
    g.textBaseline = "alphabetic";

    // 选中：只在四角画 6px 的小标记，不画整框 —— 文字框会遮住字，反而看不清
    if (selected) {
      g.strokeStyle = "#4c8dff";
      g.lineWidth = 1.5;
      g.strokeRect(Math.round(left) + 0.5, Math.round(top) + 0.5, Math.round(w), Math.round(h));
      g.fillStyle = "rgba(76,141,255,0.10)";
      g.fillRect(left, top, w, h);
    }
    g.restore();
    return;
  }

  /**
   * 触发区 / 碰撞体。
   *
   * ⚠ 两个开关原来被混用了：非触发区对象的碰撞体也走 `pctx.showZones`，
   * 于是工具条上「显示触发区」会连带把一切碰撞体藏起来，而「显示碰撞体」只对
   * **选中**的那一个生效 —— 用户按哪个开关都得不到「显示/隐藏所有碰撞体」的效果。
   * 现在分开：ZONE 是玩法数据（始终画），其余对象的 halfW/halfH 是碰撞体（跟 showColliders）。
   *
   * ⚠ 几何必须用 `centered ± size/2`：对象是围绕 (x, y) 居中的。历史实现里
   * 选中时那一遍用 `toScreen(±halfW, ±halfH)` 算矩形，**丢掉了对象自己的 x/y**，
   * 于是不管选中谁，黄色虚线都画在地图左上角 —— 这就是用户报的
   * 「黄色虚线出现在错误的位置」。
   *
   * ⚠ 绘制顺序也是缺陷的一部分：半透明底必须在精灵**之下**（否则把美术盖住），
   * 而虚线框必须在精灵**之上**（否则永远看不见）。所以这里只画底，
   * 虚线框留到精灵与选中框之后（见本函数后半段的 `if (drawBody)`）。这也是原来
   * 「碰撞体框只有选中才看得见」的观感来源 —— 那一遍恰好画在精灵之后。
   */
  const hasCollider = o.halfW > 0 && o.halfH > 0;
  const drawBody = isZone || (hasCollider && pctx.showColliders);
  const bodyColor = isZone ? "#2ecc8f" : "#f0a92b";
  if (drawBody) {
    g.fillStyle = hexA(bodyColor, 0.16);
    g.fillRect(left, top, w, h);
  }

  // 精灵本体
  const frame = pickFrame(o, asset, pctx.time);
  const pic = asset ? pictureOf(asset, frame) : null;
  if (pic && !isZone) {
    g.imageSmoothingEnabled = false;
    if (o.rotation) {
      g.translate(centered.x, centered.y);
      g.rotate((o.rotation * Math.PI) / 180);
      g.drawImage(pic.image as CanvasImageSource, -w / 2, -h / 2, w, h);
      g.setTransform(g.getTransform());
    } else {
      g.drawImage(pic.image as CanvasImageSource, Math.round(left), Math.round(top), Math.round(w), Math.round(h));
    }
  } else if (!isZone) {
    paintPlaceholder(g, o, left, top, w, h, zoom);
  }

  // 出生点 / 传送口 / 光源：用固定符号标出，避免与普通物件混淆
  if (o.kind === "SPAWN" || o.kind === "PORTAL" || o.kind === "LIGHT") {
    paintMarker(g, o.kind, centered.x, centered.y, Math.max(w, h));
  }

  // 选中框与缩放控制点。
  //
  // 选中框往外让 1px：碰撞体虚线（下面那段）就画在对象**精确的**矩形上，
  // 两条线如果完全重合，1.5px 的实线会把 1.2px 的虚线整条吃掉 —— 真机上
  // 表现为"选中之后黄色虚线消失"（`getImageData` 取样 count=0 正是这个）。
  // 选中框本来就是"高亮提示"，让出 1px 不影响任何语义，却让两种信息同时可读。
  if (selected) {
    g.strokeStyle = "#4c8dff";
    g.lineWidth = 1.5;
    g.strokeRect(Math.round(left) - 2.5, Math.round(top) - 2.5, Math.round(w) + 4, Math.round(h) + 4);
    g.fillStyle = "rgba(76,141,255,0.10)";
    g.fillRect(left, top, w, h);
  }

  /**
   * 触发区 / 碰撞体的虚线框 —— 画在精灵之上、对象**精确**矩形上。
   *
   * 三个历史缺陷都在这条绘制顺序上：
   *   1. 原来这一段在精灵**之前**，于是它被美术盖住，只有选中时那一遍
   *      （恰好画在精灵之后）才看得见 —— 「碰撞体框只有选中才出现」的观感来源；
   *   2. 选中时那一遍用 `toScreen(±halfW, ±halfH)` 算矩形，**丢掉了对象自己的
   *      x/y**，所以不管选中谁，黄色虚线都出现在地图左上角 —— 用户报的
   *      「黄色虚线出现在错误的位置」；
   *   3. 与选中框共用同一个矩形且先于它画时，实线会把虚线盖掉（见上）。
   *
   * 现在：单一来源（`left/top/w/h`，与精灵同一套几何）+ 精灵之后绘制 +
   * 精确落在对象边界上（不再往外偏，否则看起来像"框比物件大一圈"）。
   */
  if (drawBody) {
    g.strokeStyle = hexA(bodyColor, isZone ? 0.95 : 1);
    g.lineWidth = 1.2;
    g.setLineDash([4, 3]);
    g.strokeRect(Math.round(left) + 0.5, Math.round(top) + 0.5, Math.round(w), Math.round(h));
    g.setLineDash([]);
  }

  // 名称与模块数量角标
  if (pctx.showNames && zoom > 0.42) {
    const label = o.name || text("(未命名)", "(Untitled)");
    g.font = '11px "Microsoft YaHei UI", sans-serif';
    const tw = g.measureText(label).width;
    const lx = centered.x - tw / 2;
    const ly = top + h + 13;
    g.fillStyle = canvasPalette().labelPlate;
    roundRect(g, lx - 4, ly - 11, tw + 8, 15, 4);
    g.fill();
    g.fillStyle = canvasPalette().labelText;
    g.fillText(label, lx, ly);
  }
  const badge = o.modules.filter((m) => m.enabled).length;
  if (badge > 0 && zoom > 0.5) {
    const bx = left + w - 16;
    const by = top - 3;
    g.fillStyle = canvasPalette().badgeBg;
    roundRect(g, bx, by, 17, 14, 7);
    g.fill();
    g.fillStyle = canvasPalette().badgeText;
    g.font = '700 10px "Microsoft YaHei UI", sans-serif';
    const t = String(badge);
    g.fillText(t, bx + 8.5 - g.measureText(t).width / 2, by + 10.5);
  }

  g.restore();
}

function pickFrame(o: SceneObject, asset: AssetEntry | undefined, time: number): number {
  if (!asset) return 0;
  const total = totalFrames(asset);
  if (total <= 1 || o.animMode === "只显示首帧") return 0;
  const frames = asset.kind === "SEQUENCE" ? visibleFrames(asset) : Array.from({ length: total }, (_, i) => i);
  if (!frames.length) return 0;
  const fps = o.animFps > 0 ? o.animFps : 8;
  const idx = Math.floor((time / 1000) * fps) % frames.length;
  return frames[idx];
}

function paintPlaceholder(
  g: CanvasRenderingContext2D,
  o: SceneObject,
  left: number,
  top: number,
  w: number,
  h: number,
  zoom: number
): void {
  // props.color 优先：UI 面板 / 色块对象靠它表达视觉语义（与运行时 drawFallback 同一条规则）。
  // 没有这个键时仍按 kind 取色，世界场景的表现完全不变。
  const custom = propOf(o, "color");
  const color = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(custom) ? custom.slice(0, 7) : kindColor(o.kind);
  g.fillStyle = hexA(color, 0.88);
  roundRect(g, left, top, w, h, Math.min(8, Math.min(w, h) * 0.22));
  g.fill();
  g.strokeStyle = canvasPalette().placeholderStroke;
  g.lineWidth = 1.2;
  g.stroke();
  if (zoom > 0.5) {
    g.fillStyle = canvasPalette().placeholderText;
    g.font = '11px "Microsoft YaHei UI", sans-serif';
    const t = kindShort(o.kind);
    g.fillText(t, left + w / 2 - g.measureText(t).width / 2, top + h / 2 + 4);
  }
}

function paintMarker(g: CanvasRenderingContext2D, kind: SceneObject["kind"], cx: number, cy: number, size: number): void {
  const r = Math.max(5, size / 2 + 3);
  const color = kindColor(kind);
  g.save();
  g.strokeStyle = color;
  g.lineWidth = 2;
  if (kind === "SPAWN") {
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    g.moveTo(cx, cy - r - 5);
    g.lineTo(cx, cy - r + 2);
    g.moveTo(cx - 3, cy - r - 1);
    g.lineTo(cx, cy - r + 2);
    g.lineTo(cx + 3, cy - r - 1);
    g.stroke();
  } else if (kind === "PORTAL") {
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    g.arc(cx, cy, r * 0.5, 0, Math.PI * 2);
    g.stroke();
  } else {
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.setLineDash([3, 3]);
    g.stroke();
    g.setLineDash([]);
  }
  g.restore();
}

function kindColor(kind: SceneObject["kind"]): string {
  switch (kind) {
    case "ACTOR": return "#4c8dff";
    case "PROP": return "#66708a";
    case "TILE": return "#4a5a72";
    case "ZONE": return "#2ecc8f";
    case "SPAWN": return "#2ecc8f";
    case "PORTAL": return "#a274ff";
    case "LIGHT": return "#f0a92b";
    default: return "#66708a";
  }
}

function kindShort(kind: SceneObject["kind"]): string {
  switch (kind) {
    case "ACTOR": return text("角色", "Actor");
    case "PROP": return text("物件", "Prop");
    case "TILE": return text("地块", "Tile");
    case "ZONE": return text("触发区", "Trigger Area");
    case "SPAWN": return text("出生点", "Spawn Point");
    case "PORTAL": return text("传送口", "Portal");
    case "LIGHT": return text("光源", "Light");
    default: return text("对象", "Object");
  }
}

// ---------------- 光照近似预览 ----------------

/**
 * 编辑态光照预览：**整图压暗 + 每盏光一个径向渐变**。
 *
 * 与烘焙数学的关系：这是**近似**，不是同一套公式 ——
 *   - 烘焙（`lightMath.ts`）逐纹素算衰减/聚光锥/遮挡/柔化，结果准确但慢（秒级）；
 *   - 预览要在拖动画布时每帧重画，所以只用 `createRadialGradient` 表达"亮度中心 + 衰减到 0"，
 *     拿不到聚光锥、遮挡阴影、柔化；
 *   - 两者的**光照参数**（半径 / 颜色 / 强度 / 位置）来自同一套 `props`，所以用户调参数时
 *     看到的位置与范围是对的，只是边缘更"圆滑"（这是刻意的取舍，面板上的「一键烘焙」
 *     才是准的）。
 *
 * 性能纪律：每帧最多画 {@link MAX_PREVIEW_LIGHTS} 盏。按"亮度"（intensity × 半径）排序取前 32，
 * 其余不画 —— 100 盏灯的夜景图逐帧建 100 个渐变 + 100 次 fillRect 会明显掉帧，
 * 而人眼在同一位置看不到第 33 盏灯的差别。截断时画面右上角明确提示，不让用户以为丢光了。
 */
export const MAX_PREVIEW_LIGHTS = 32;

/** 画在画布右上角（屏幕坐标）的"预览只画前 N 个光源"提示。 */
export function paintLightPreviewNotice(g: CanvasRenderingContext2D, cw: number, shown: number, total: number): void {
  if (total <= shown) return;
  const notice = text(
    `光照预览只画了最亮的 ${shown} / ${total} 盏（完整效果请用「一键烘焙」看）`,
    `Preview shows the brightest ${shown} / ${total} lights (use Bake Now for the full result)`
  );
  g.save();
  g.font = '11px "Microsoft YaHei UI", sans-serif';
  const tw = g.measureText(notice).width;
  const x = Math.max(8, cw - tw - 18);
  const y = 10;
  g.fillStyle = "rgba(8,10,14,0.72)";
  roundRect(g, x - 8, y - 4, tw + 16, 20, 5);
  g.fill();
  g.fillStyle = "#ffd166";
  g.fillText(notice, x, y + 11);
  g.restore();
}

/**
 * 在画布上画一层光照近似。调用方负责"要不要画"的判断（`showLighting && scene.lighting?.enabled`）。
 *
 * 顺序（与运行时 §6 的绘制顺序一致）：先压暗，再加光。
 *   1. 整图压暗：`darkness` 作为纯黑 alpha；`darkness <= 0` 时不压（白天）。
 *   2. 逐光源径向渐变：颜色 = 光色，alpha 中心 = intensity（夹到 0..1），
 *      半径按 `lightRadius` 换算成屏幕像素。用 `"lighter"` 合成模式叠加，
 *      语义与运行时的 `glBlendFunc(GL_SRC_ALPHA, GL_ONE)`（加光）一致。
 *
 * 只画场景矩形内（不画到"地图之外"的空白画布上）：地图外压黑会让人以为地图边界变了。
 */
export function paintLightingPreview(
  g: CanvasRenderingContext2D,
  scene: SceneModel,
  pctx: PaintCtx,
  toScreen: ToScreen,
  cw: number,
  lights: LightSourceSpec[]
): void {
  const lighting = scene.lighting;
  if (!lighting || lighting.enabled !== true) return;

  const t = Math.max(4, pctx.tileSize || 32);
  const size = scenePixelSize(scene, t);
  const a = toScreen(0, 0);
  const b = toScreen(size.w, size.h);
  const w = b.x - a.x;
  const h = b.y - a.y;
  if (w <= 0 || h <= 0) return;

  const zoom = pctx.zoom;

  g.save();

  // ---- 1) 压暗 ----
  const darkness = Number.isFinite(lighting.darkness) ? Math.max(0, Math.min(1, lighting.darkness)) : 0.35;
  if (darkness > 0) {
    g.fillStyle = `rgba(0,0,0,${darkness})`;
    g.fillRect(a.x, a.y, w, h);
  }

  // ---- 2) 加光 ----
  // 光源集合由调用方（画布）用 `lightMath.collectSceneLighting` 采好再传进来：
  // 这样 painter 不 import lightMath，`lightMath` 反过来要 import `painter.sizeOf`
  // 复用尺寸真相 —— 两边互相 import 会绕出一个循环依赖，esbuild 打包后
  // 初始化顺序一变就可能在运行时拿到 undefined（编辑器会白屏，且很难查）。
  const all = lights;
  if (all.length) {
    // 亮度排序：intensity × 半径 大者优先（照亮范围贡献最大）。同分时保持原顺序（稳定）。
    const rank = (l: { intensity?: number; radius?: number }) => {
      const i = Number(l.intensity);
      const r = Number(l.radius);
      return (Number.isFinite(i) ? i : 1) * (Number.isFinite(r) ? r : 140);
    };
    const sorted = all
      .map((l, idx) => ({ l, idx, k: rank(l) }))
      .sort((x, y) => (y.k - x.k) || (x.idx - y.idx))
      .slice(0, MAX_PREVIEW_LIGHTS)
      .map((x) => x.l);

    // 加光合成模式：与运行时的 GL_SRC_ALPHA/GL_ONE 同语义（叠亮，而不是遮挡）
    g.globalCompositeOperation = "lighter";
    for (const light of sorted) {
      const intensity = Math.max(0, Math.min(1, Number.isFinite(Number(light.intensity)) ? Number(light.intensity) : 1));
      const radius = Number.isFinite(Number(light.radius)) ? Number(light.radius) : 140;
      if (intensity <= 0 || radius <= 0) continue;
      const color = safeHex(light.color, "#FFC978");
      const c = toScreen(Number(light.x) || 0, Number(light.y) || 0);
      const r = radius * zoom;
      if (r < 1) continue;
      // 渐变从 alpha=intensity 中心衰减到 0；制造 3 个色标让亮度曲线更像平方衰减（合同 falloff=2 的手感）
      const grad = g.createRadialGradient(c.x, c.y, 0, c.x, c.y, r);
      grad.addColorStop(0, hexA(color, intensity));
      grad.addColorStop(0.45, hexA(color, intensity * 0.42));
      grad.addColorStop(0.78, hexA(color, intensity * 0.1));
      grad.addColorStop(1, hexA(color, 0));
      g.fillStyle = grad;
      g.beginPath();
      g.arc(c.x, c.y, r, 0, Math.PI * 2);
      g.fill();
    }
    g.globalCompositeOperation = "source-over";

    paintLightPreviewNotice(g, cw, sorted.length, all.length);
  }

  g.restore();
}

// ---------------- 绘图小工具 ----------------

export function hexA(hex: string, alpha: number): string {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
  const r = (n >> 16) & 255;
  const gg = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r},${gg},${b},${alpha})`;
}

export function roundRect(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rr = Math.max(0, Math.min(r, Math.min(w, h) / 2));
  g.beginPath();
  g.moveTo(x + rr, y);
  g.arcTo(x + w, y, x + w, y + h, rr);
  g.arcTo(x + w, y + h, x, y + h, rr);
  g.arcTo(x, y + h, x, y, rr);
  g.arcTo(x, y, x + w, y, rr);
  g.closePath();
}

/** 画一个素材缩略图到指定 canvas 上（素材列表、序列帧编辑器共用）。 */
export async function drawThumb(
  canvas: HTMLCanvasElement,
  asset: AssetEntry,
  frame: number,
  maxSize: number
): Promise<void> {
  const img = await loadFrame(asset, frame);
  const g = canvas.getContext("2d");
  if (!g) return;
  const dpr = window.devicePixelRatio || 1;
  const boxW = maxSize;
  const boxH = maxSize;
  if (!img) {
    canvas.width = boxW * dpr;
    canvas.height = boxH * dpr;
    canvas.style.width = boxW + "px";
    canvas.style.height = boxH + "px";
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, boxW, boxH);
    g.fillStyle = "#f0a92b";
    g.font = '11px "Microsoft YaHei UI", sans-serif';
    g.fillText(text("读不到", "Unavailable"), boxW / 2 - 30, boxH / 2);
    return;
  }
  const scale = Math.min(boxW / img.width, boxH / img.height, 1) * (img.width < boxW ? 2 : 1);
  const w = Math.max(1, Math.round(img.width * Math.min(scale, boxW / img.width)));
  const h = Math.max(1, Math.round(img.height * Math.min(scale, boxH / img.height)));
  canvas.width = boxW * dpr;
  canvas.height = boxH * dpr;
  canvas.style.width = boxW + "px";
  canvas.style.height = boxH + "px";
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.imageSmoothingEnabled = false;
  g.clearRect(0, 0, boxW, boxH);
  g.drawImage(img.bitmap as CanvasImageSource, (boxW - w) / 2, (boxH - h) / 2, w, h);
}
