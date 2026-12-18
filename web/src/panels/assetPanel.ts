/**
 * 素材库面板 + 序列帧编辑器。
 *
 * 导入三种入口，覆盖真实使用场景：
 *   「导入精灵」  一次多选，一张一条
 *   「导入序列帧」一次多选一组图，自动按名字前缀分组（待机1/待機2/…）
 *   「导入图集」  一张大图按行列切
 * 另外支持把文件从资源管理器直接拖进面板，不强迫用户先点按钮。
 *
 * 序列帧编辑器（用户明确要求）：
 *   逐帧预览、播放/暂停、帧率调整、单帧显隐、帧序调换、首帧标记、图集切法微调。
 *   所有改动即时写入工程数据，不需要"保存"按钮。
 */

import type { AssetEntry } from "../core/model.ts";
import { totalFrames, visibleFrames } from "../core/model.ts";
import { store } from "../core/store.ts";
import {
  importAtlas,
  importFiles,
  importSequenceSet,
  deleteAsset,
  invalidateAsset,
  loadFrame,
  checkAssetHealth
} from "../data/assets.ts";
import { drawThumb, forgetPicture } from "../app/painter.ts";
import { emptyState, el, input, button, iconButton, numText } from "../core/dom.ts";
import { I } from "../ui/icons.ts";
import { error, info, modal, ok, confirmDialog, contextMenu } from "../ui/toast.ts";
import { text } from "../core/i18n.ts";
import { assetKindLabel } from "../ui/terms.ts";

let filterKind: "all" | "IMAGE" | "SEQUENCE" | "ATLAS" | "AUDIO" = "all";
let searchText = "";
let selectedAssetId = "";

/**
 * 上一轮往（常驻的）面板 host 上注册的拖放监听器的撤销句柄。
 *
 * 面板 host 是 Tabbed 里那个**不销毁**的节点，而 renderAssetPanel 会被反复调用。
 * 不撤销旧监听就会出现「拖一次素材 → 导入 N 份」的累积效应（见 renderAssetPanel 里的注释）。
 */
let dropAbort: AbortController | null = null;

export function renderAssetPanel(host: HTMLElement): void {
  host.replaceChildren();

  const wrap = el("div", { class: "col" });
  wrap.style.padding = "10px";
  wrap.style.height = "100%";

  // ---- 导入按钮 ----
  const actions = el("div", { class: "row tight wrap" });

  const filePicker = el("input", { type: "file", multiple: true, accept: "image/*,audio/*" });
  filePicker.style.display = "none";
  filePicker.addEventListener("change", async () => {
    const files = Array.from(filePicker.files ?? []);
    filePicker.value = "";
    if (!files.length || !store.project) return;
    const res = await importFiles(store.project, files);
    afterImport(res.added, res.skipped, res.message);
  });

  const seqPicker = el("input", { type: "file", multiple: true, accept: "image/*" });
  seqPicker.style.display = "none";
  seqPicker.addEventListener("change", async () => {
    const files = Array.from(seqPicker.files ?? []);
    seqPicker.value = "";
    if (!files.length || !store.project) return;
    const res = await importSequenceSet(store.project, files);
    afterImport(res.added, res.skipped, res.message);
  });

  actions.appendChild(
    button(text("导入精灵", "Import Sprites"), () => filePicker.click(), {
      variant: "primary",
      size: "sm",
      iconPath: I.sprite,
      title: text(
        "一次可选多张，每张算一条素材（Ctrl / Shift 多选）",
        "Select multiple images at once; each becomes a separate asset (Ctrl / Shift)"
      )
    })
  );
  actions.appendChild(
    button(text("导入序列帧", "Import Sequence"), () => seqPicker.click(), {
      size: "sm",
      iconPath: I.sheet,
      title: text(
        "选中一组图，例如 待机1.png 待机2.png，会自动合成一条动画",
        "Select a group of images such as idle1.png and idle2.png to combine them into one animation"
      )
    })
  );
  actions.appendChild(
    button(text("导入图集", "Import Atlas"), () => openAtlasImport(), {
      size: "sm",
      iconPath: I.atlas,
      title: text("一张大图按行列切成多帧", "Slice one sprite sheet into frames by columns and rows")
    })
  );
  actions.appendChild(
    button(text("检查完整性", "Check Integrity"), () => checkIntegrity(), {
      size: "sm",
      iconPath: I.health,
      title: text(
        "检测素材文件是否缺失或无法加载",
        "Check whether asset files are missing or fail to load"
      )
    })
  );
  wrap.appendChild(actions);

  // ---- 搜索与筛选 ----
  const s = input(searchText, {
    placeholder: text("搜索素材名 / 类型", "Search asset names or types"),
    onChange: (v) => {
      searchText = v;
      renderGrid(grid);
      void grid;
    }
  });
  s.style.marginTop = "8px";
  s.style.height = "26px";
  wrap.appendChild(s);

  const kinds: { v: typeof filterKind; label: string }[] = [
    { v: "all", label: text("全部", "All") },
    { v: "IMAGE", label: text("精灵", "Sprites") },
    { v: "SEQUENCE", label: text("序列帧", "Sequences") },
    { v: "ATLAS", label: text("图集", "Atlases") },
    { v: "AUDIO", label: text("音频", "Audio") }
  ];
  const seg = el("div", { class: "segmented" });
  seg.style.marginTop = "6px";
  for (const k of kinds) {
    const b = el("button", { type: "button", class: filterKind === k.v ? "active" : "" }, k.label);
    b.addEventListener("click", () => {
      filterKind = k.v;
      Array.from(seg.children).forEach((c) => c.classList.remove("active"));
      b.classList.add("active");
      renderGrid(grid);
    });
    seg.appendChild(b);
  }
  wrap.appendChild(seg);

  const grid = el("div", { class: "asset-grid" });
  grid.style.marginTop = "10px";
  wrap.appendChild(grid);

  host.appendChild(wrap);
  host.appendChild(filePicker);
  host.appendChild(seqPicker);

  // 从资源管理器拖文件进面板
  //
  // ⚠ 这里必须**每次渲染前先摘掉上一轮的监听器**。
  //   `host` 是 Tabbed 里那个常驻的 host 节点（面板重画只换子节点、host 本身不销毁），
  //   而 renderAssetPanel 会被反复调用（切标签、bwe:refresh、导入完成后触发刷新…）。
  //   旧写法每次渲染都往同一个 host 上 addEventListener，监听器只增不减：
  //     首次进入 1 个 → 导入后触发 refresh → 2 个 → 3 个 …
  //   于是「拖一组素材进去」会被同一次 drop 处理 N 次，一次性写出 N 组重复素材；
  //   而每次导入又会再触发一次刷新，N 接着变大 —— 用户看到的就是「拖一次变三组、
  //   越拖越多，指数级膨胀」（实测 3 → 7 → 16，见 .tmp_ui/probe-listeners.json）。
  //   用 AbortController 一次性撤销上一轮注册的三类监听，成对登记、成对撤销。
  dropAbort?.abort();
  const abort = new AbortController();
  dropAbort = abort;
  const sig = { signal: abort.signal };
  host.addEventListener("dragover", (e) => {
    e.preventDefault();
    host.style.outline = "2px dashed var(--accent)";
  }, sig);
  host.addEventListener("dragleave", () => {
    host.style.outline = "";
  }, sig);
  host.addEventListener("drop", async (e) => {
    e.preventDefault();
    host.style.outline = "";
    // 同一次 drop 只处理一次：监听器已经用 AbortController 一对一收敛，
    // 这里再打一道标记 —— 万一将来又有人在祖先节点上挂 drop（事件会冒泡），
    // 语义仍然是「一次拖放 = 一次导入」，而不是「拖一次进两份」。
    const mark = e as DragEvent & { __bweImportDone?: boolean };
    if (mark.__bweImportDone) return;
    mark.__bweImportDone = true;
    const files = Array.from((e as DragEvent).dataTransfer?.files ?? []);
    if (!files.length || !store.project) return;
    // 一次拖多张时按"序列帧"处理更符合直觉（用户通常一次拖一整组图）
    const res = files.length > 1 ? await importSequenceSet(store.project, files) : await importFiles(store.project, files);
    afterImport(res.added, res.skipped, res.message);
  }, sig);

  renderGrid(grid);
}

function afterImport(added: number, skipped: number, message?: string): void {
  if (added > 0) {
    store.markDirty();
    ok(text(
      `导入 ${added} 个素材${skipped > 0 ? `（跳过重复 ${skipped} 个）` : ""}`,
      `Imported ${added} asset${added === 1 ? "" : "s"}${skipped > 0 ? ` (${skipped} duplicate${skipped === 1 ? "" : "s"} skipped)` : ""}`
    ));
  } else if (skipped > 0) {
    info(message ?? text("这些素材已经在素材库里了", "These assets are already in the library"));
  } else {
    error(message ?? text("没有可导入的素材", "No importable assets found"));
  }
  refreshAllPanels();
}

function refreshAllPanels(): void {
  window.dispatchEvent(new CustomEvent("bwe:refresh"));
}

function renderGrid(grid: HTMLElement): void {
  grid.replaceChildren();
  const list = visibleAssets();
  if (!list.length) {
    const hasAny = (store.project?.assets.length ?? 0) > 0;
    grid.appendChild(
      emptyState(
        I.sprite,
        hasAny
          ? text("没有匹配的素材", "No matching assets")
          : text("素材库是空的", "Asset library is empty"),
        hasAny
          ? text(
              "换一个关键词，或点上面的「全部」分类查看。",
              "Try another keyword or select All above to browse every asset."
            )
          : text(
              "点上面的「导入精灵」选几张图，或直接把文件拖到这里。",
              "Click Import Sprites above to choose images, or drag files here."
            ),
        hasAny ? undefined : button(text("导入精灵", "Import Sprites"), () => (document.querySelector('input[type="file"]') as HTMLInputElement)?.click(), { variant: "primary", size: "sm" })
      )
    );
    // 空状态在网格里要横跨整行
    (grid.firstElementChild as HTMLElement).style.gridColumn = "1 / -1";
    return;
  }
  for (const a of list) {
    grid.appendChild(assetCell(a));
  }
}

function visibleAssets(): AssetEntry[] {
  const all = store.assets;
  const q = searchText.trim().toLowerCase();
  return all.filter((a) => {
    if (filterKind !== "all" && a.kind !== filterKind) return false;
    if (q && !a.name.toLowerCase().includes(q) && !a.group.toLowerCase().includes(q)) return false;
    return true;
  });
}

function assetCell(a: AssetEntry): HTMLElement {
  const cell = el("div", { class: "asset-cell" + (a.id === selectedAssetId ? " selected" : "") });
  const thumb = el("div", { class: "thumb" });
  const c = el("canvas");
  thumb.appendChild(c);
  void drawThumb(c, a, 0, 68);

  const nm = el("div", { class: "name" }, a.name);
  nm.title = a.name;
  const meta = el("div", { class: "meta" }, `${assetKindLabel(a.kind, true)}${a.kind === "SEQUENCE" ? text(` ${a.frameCount ?? 1}帧`, ` · ${a.frameCount ?? 1} frames`) : ""}`);

  // 使用统计
  const usedObjs = (store.scene?.objects ?? []).filter((o) => o.assetId === a.id);
  const usedLine = el("div", { class: "meta", style: { marginTop: "2px" } });
  if (usedObjs.length) {
    usedLine.textContent = text(
      `已被 ${usedObjs.length} 个对象使用`,
      `Used by ${usedObjs.length} object${usedObjs.length === 1 ? "" : "s"}`
    );
    usedLine.style.color = "var(--ok)";
    usedLine.style.cursor = "pointer";
    usedLine.title = text(
      "点击选中画布上所有使用这个素材的对象",
      "Click to select all objects in the canvas that use this asset"
    );
    usedLine.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!store.scene) return;
      store.selectMany(usedObjs);
      window.dispatchEvent(new CustomEvent("bwe:open-modules"));
      // 切到左栏场景页并提示
      info(text(
        `已选中 ${usedObjs.length} 个使用「${a.name}」的对象`,
        `Selected ${usedObjs.length} object${usedObjs.length === 1 ? "" : "s"} using "${a.name}"`
      ));
    });
    usedLine.addEventListener("mouseenter", () => { usedLine.style.textDecoration = "underline"; });
    usedLine.addEventListener("mouseleave", () => { usedLine.style.textDecoration = "none"; });
  } else {
    usedLine.textContent = text("未被任何对象使用", "Not used by any object");
    usedLine.style.color = "var(--text-3)";
  }

  cell.appendChild(thumb);
  cell.appendChild(nm);
  cell.appendChild(meta);
  cell.appendChild(usedLine);

  cell.draggable = true;
  cell.addEventListener("dragstart", (e) => {
    const dt = (e as DragEvent).dataTransfer;
    if (!dt) return;
    dt.setData("application/x-bwe-asset", a.id);
    dt.setData("text/plain", a.id);
    dt.effectAllowed = "copy";
  });
  const choose = () => {
    selectedAssetId = a.id;
    store.paintAssetId = a.id;
    renderGrid(cell.parentElement as HTMLElement);
  };
  cell.addEventListener("click", choose);
  cell.addEventListener("dblclick", () => openSpriteEditor(a));
  cell.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    choose();
    const items = [
      { label: text("打开序列帧编辑器", "Open Frame Editor"), onClick: () => openSpriteEditor(a), disabled: a.kind === "AUDIO" },
      { label: text("放大预览", "Preview"), onClick: () => openAssetPreview(a) },
      {
        label: text("用地块画笔连续铺", "Paint Repeatedly with Brush"),
        onClick: () => {
          store.setTool("brush");
          store.paintAssetId = a.id;
          info(text(
            "已切到画笔，在画布上拖动即可连续铺地块",
            "Brush selected — drag on the canvas to paint tiles continuously"
          ));
        },
        disabled: a.kind === "AUDIO"
      },
      { divider: true },
      {
        label: text("删除素材", "Delete Asset"),
        onClick: async () => {
          const used = usedObjs.length > 0;
          if (used) {
            const yes = await confirmDialog(
              text("这个素材正在被地图使用", "This asset is in use"),
              text(
                `「${a.name}」被当前场景的 ${usedObjs.length} 个对象引用了，删掉后这些对象会显示成占位方块。`,
                `"${a.name}" is referenced by ${usedObjs.length} object${usedObjs.length === 1 ? "" : "s"} in the current scene. Those objects will show placeholder boxes after deletion.`
              ),
              text("仍然删除", "Delete Anyway"),
              true
            );
            if (!yes) return;
          }
          if (!store.project) return;
          await deleteAsset(store.project, a.id);
          forgetPicture(a.id);
          invalidateAsset(a.id);
          store.markDirty();
          ok(text(`已删除「${a.name}」`, `Deleted "${a.name}"`));
          refreshAllPanels();
        }
      }
    ];
    contextMenu(e.clientX, e.clientY, items);
  });
  return cell;
}

/** 放大预览素材：在模态框里显示原图/首帧，支持缩放。 */
function openAssetPreview(a: AssetEntry): void {
  modal({
    title: text(`预览 — ${a.name}`, `Preview — ${a.name}`),
    wide: true,
    body: () => {
      const box = el("div", { class: "col" });
      const infoLine = el("div", { class: "hint" }, `${a.width}×${a.height} px · ${assetKindLabel(a.kind, true)}${a.kind === "SEQUENCE" ? text(` · ${a.frameCount ?? 1} 帧`, ` · ${a.frameCount ?? 1} frames`) : ""}`);
      box.appendChild(infoLine);

      const wrap = el("div", { class: "preview-box" });
      wrap.style.minHeight = "400px";
      const canvas = el("canvas");
      canvas.style.maxWidth = "100%";
      canvas.style.maxHeight = "60vh";
      canvas.style.imageRendering = "pixelated";
      wrap.appendChild(canvas);
      box.appendChild(wrap);

      // 简单缩放控制
      const ctrl = el("div", { class: "row tight" });
      ctrl.style.marginTop = "8px";
      let scale = 1;
      const redraw = () => {
        const g = canvas.getContext("2d");
        if (!g) return;
        const dpr = window.devicePixelRatio || 1;
        const drawW = Math.round(a.width * scale);
        const drawH = Math.round(a.height * scale);
        canvas.width = drawW * dpr;
        canvas.height = drawH * dpr;
        canvas.style.width = drawW + "px";
        canvas.style.height = drawH + "px";
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.imageSmoothingEnabled = false;
        g.fillStyle = "#15171d";
        g.fillRect(0, 0, a.width, a.height);
        void loadFrame(a, 0).then((img) => {
          if (img) g.drawImage(img.bitmap, 0, 0);
        });
      };
      ctrl.appendChild(button(text("缩小 −", "Zoom Out −"), () => { scale = Math.max(0.25, scale - 0.25); redraw(); }, { size: "sm" }));
      ctrl.appendChild(button(text("放大 ＋", "Zoom In +"), () => { scale = Math.min(4, scale + 0.25); redraw(); }, { size: "sm" }));
      ctrl.appendChild(el("span", { class: "muted" }, text(`缩放：${Math.round(scale * 100)}%`, `Zoom: ${Math.round(scale * 100)}%`)));
      ctrl.appendChild(el("div", { class: "spacer" }));
      box.appendChild(ctrl);

      window.setTimeout(redraw, 10);
      return box;
    },
    actions: [{ label: text("关闭", "Close"), variant: "primary", onClick: (c) => c() }]
  });
}

// ---------------- 图集导入 ----------------

function openAtlasImport(): void {
  if (!store.project) {
    error(text("先新建或打开一个工程", "Create or open a project first"));
    return;
  }
  const state = { file: null as File | null, cols: 4, rows: 4, cellW: 0, cellH: 0, imgW: 0, imgH: 0 };

  modal({
    title: text("导入图集 Sprite Atlas", "Import Sprite Atlas"),
    body: (close) => {
      const box = el("div", { class: "col" });
      const fileRow = el("div", { class: "row" });
      const fileBtn = button(text("选择图片…", "Choose Image…"), () => picker.click(), { size: "sm", iconPath: I.import });
      const picker = el("input", { type: "file", accept: "image/*" });
      picker.style.display = "none";
      const fileName = el("span", { class: "hint" }, text("未选择文件", "No file selected"));
      fileRow.appendChild(fileBtn);
      fileRow.appendChild(fileName);
      box.appendChild(fileRow);

      const grid2 = el("div", { class: "row-2" });
      const colW = el("div", { class: "field" });
      const rowW = el("div", { class: "field" });
      const cw = el("div", { class: "field" });
      const ch = el("div", { class: "field" });
      colW.appendChild(el("label", null, text("列数 Columns", "Columns")));
      const colsI = input("4", { numeric: true, onChange: (v) => { state.cols = Math.max(1, Number(v) || 1); draw(); } });
      colW.appendChild(colsI);
      rowW.appendChild(el("label", null, text("行数 Rows", "Rows")));
      const rowsI = input("4", { numeric: true, onChange: (v) => { state.rows = Math.max(1, Number(v) || 1); draw(); } });
      rowW.appendChild(rowsI);
      cw.appendChild(el("label", null, text("单帧宽 Cell W（0 = 自动）", "Cell Width (0 = auto)")));
      const cwi = input("0", { numeric: true, onChange: (v) => { state.cellW = Math.max(0, Number(v) || 0); draw(); } });
      cw.appendChild(cwi);
      ch.appendChild(el("label", null, text("单帧高 Cell H（0 = 自动）", "Cell Height (0 = auto)")));
      const chi = input("0", { numeric: true, onChange: (v) => { state.cellH = Math.max(0, Number(v) || 0); draw(); } });
      ch.appendChild(chi);
      grid2.appendChild(colW);
      grid2.appendChild(rowW);
      grid2.appendChild(cw);
      grid2.appendChild(ch);
      box.appendChild(grid2);

      const preview = el("div", { class: "atlas-grid" });
      box.appendChild(preview);

      const infoLine = el("div", { class: "hint" }, text(
        "选一张图后这里会显示切分预览",
        "Choose an image to preview the slicing grid"
      ));
      box.appendChild(infoLine);

      const draw = () => {
        preview.replaceChildren();
        if (!state.file) return;
        void (async () => {
          const bmp = await createImageBitmap(state.file as File);
          state.imgW = bmp.width;
          state.imgH = bmp.height;
          const cols = state.cols;
          const rows = state.rows;
          const cwp = state.cellW || Math.floor(bmp.width / cols);
          const chp = state.cellH || Math.floor(bmp.height / rows);
          const maxW = 520;
          const scale = Math.min(1, maxW / bmp.width);
          const c = el("canvas");
          c.width = Math.round(bmp.width * scale);
          c.height = Math.round(bmp.height * scale);
          c.style.width = c.width + "px";
          c.style.height = c.height + "px";
          const g = c.getContext("2d");
          if (g) {
            g.imageSmoothingEnabled = false;
            g.drawImage(bmp, 0, 0, c.width, c.height);
            g.strokeStyle = "rgba(76,141,255,0.85)";
            g.lineWidth = 1;
            for (let i = 1; i < cols; i++) {
              const x = Math.round((i * cwp * scale)) + 0.5;
              g.beginPath();
              g.moveTo(x, 0);
              g.lineTo(x, c.height);
              g.stroke();
            }
            for (let j = 1; j < rows; j++) {
              const y = Math.round((j * chp * scale)) + 0.5;
              g.beginPath();
              g.moveTo(0, y);
              g.lineTo(c.width, y);
              g.stroke();
            }
          }
          preview.replaceChildren(c);
          infoLine.textContent = text(
            `原图 ${bmp.width}×${bmp.height}　→　切成 ${cols}×${rows}，每帧 ${cwp}×${chp}px，共 ${cols * rows} 帧`,
            `Source ${bmp.width}×${bmp.height} → ${cols}×${rows} grid, ${cwp}×${chp}px per frame, ${cols * rows} frames total`
          );
        })();
      };

      picker.addEventListener("change", () => {
        const f = picker.files?.[0];
        picker.value = "";
        if (!f) return;
        state.file = f;
        fileName.textContent = f.name;
        draw();
      });
      window.setTimeout(draw, 10);

      // 把提交逻辑挂在闭包上，供 footer 按钮调用
      (close as unknown as { __submit?: () => Promise<void> }).__submit = async () => {
        if (!state.file || !store.project) {
          error(text("先选一张图片", "Choose an image first"));
          return;
        }
        const res = await importAtlas(store.project, state.file, state.cols, state.rows, state.cellW, state.cellH);
        if (res.added) {
          store.markDirty();
          ok(text("图集已导入", "Atlas imported"));
          close();
          refreshAllPanels();
        } else {
          error(text("图集导入失败", "Failed to import atlas"));
        }
      };
      return box;
    },
    actions: [
      {
        label: text("导入", "Import"),
        variant: "primary",
        onClick: (close) => {
          const submit = (close as unknown as { __submit?: () => Promise<void> }).__submit;
          void submit?.();
        }
      },
      { label: text("取消", "Cancel"), variant: "ghost", onClick: (close) => close() }
    ],
    wide: false
  });
}

// ---------------- 序列帧编辑器 ----------------

export function openSpriteEditor(asset: AssetEntry): void {
  if (asset.kind === "AUDIO") {
    info(text("音频素材没有帧可以编辑", "Audio assets have no frames to edit"));
    return;
  }
  const total = totalFrames(asset);
  const state = {
    frame: 0,
    playing: true,
    fps: asset.kind === "ATLAS" ? 8 : 8,
    t0: performance.now(),
    timer: 0
  };

  let stripEl: HTMLElement | null = null;
  let previewCanvas: HTMLCanvasElement | null = null;
  let infoEl: HTMLElement | null = null;

  const close = modal({
    title: text(`序列帧编辑器 — ${asset.name}`, `Frame Editor — ${asset.name}`),
    wide: true,
    body: (closeFn) => {
      const box = el("div", { class: "sprite-editor" });

      // 左：属性与统计
      const left = el("div", { class: "col" });
      left.appendChild(el("div", { class: "group-label" }, text("帧信息", "Frame Info")));
      const stat = el("div", { class: "hint" });
      infoEl = stat;
      left.appendChild(stat);

      left.appendChild(el("div", { class: "group-label" }, text("播放", "Playback")));
      const previewBox = el("div", { class: "preview-box" });
      previewCanvas = el("canvas");
      previewBox.appendChild(previewCanvas);
      left.appendChild(previewBox);

      const ctrl = el("div", { class: "row tight" });
      ctrl.appendChild(
        button(text("播放", "Play"), () => {
          state.playing = true;
          state.t0 = performance.now();
        }, { size: "sm", iconPath: I.play })
      );
      ctrl.appendChild(
        button(text("暂停", "Pause"), () => {
          state.playing = false;
        }, { size: "sm", iconPath: I.stop })
      );
      left.appendChild(ctrl);

      left.appendChild(el("div", { class: "field" }));
      const fpsI = input(String(state.fps), {
        numeric: true,
        onChange: (v) => {
          state.fps = Math.max(1, Math.min(60, Number(v) || 8));
        }
      });
      const fpsField = el("div", { class: "field" });
      fpsField.appendChild(el("label", null, text("帧率 Frame Rate (fps)", "Frame Rate (fps)")));
      fpsField.appendChild(fpsI);
      left.appendChild(fpsField);

      if (asset.kind !== "ATLAS") {
        left.appendChild(el("div", { class: "group-label" }, text("序列设置", "Sequence Settings")));
        const flipRow = el("div", { class: "row tight" });
        flipRow.appendChild(
          button(text("整体倒序", "Reverse All"), () => {
            reorderFrames(asset, visibleFrames(asset).reverse());
            ok(text("帧序已倒转", "Frame order reversed"));
            closeFn();
            openSpriteEditor(reloadAsset(asset.id));
          }, { size: "sm", iconPath: I.undo })
        );
        flipRow.appendChild(
          button(text("恢复全部帧", "Restore All Frames"), () => {
            asset.hiddenFrames = [];
            store.markDirty();
            ok(text("已恢复全部帧", "All frames restored"));
            closeFn();
            openSpriteEditor(reloadAsset(asset.id));
          }, { size: "sm" })
        );
        left.appendChild(flipRow);
      }

      // 右：帧条
      const right = el("div", { class: "col" });
      const head = el("div", { class: "row" });
      head.appendChild(el("div", { class: "group-label" }, text("帧 Frames", "Frames")));
      head.appendChild(el("div", { class: "spacer" }));
      head.appendChild(
        el("span", { class: "hint" }, text(
          "单击选中 · 右键单帧操作 · 拖拽可调帧序",
          "Click to select · right-click for frame actions · drag to reorder"
        ))
      );
      right.appendChild(head);

      stripEl = el("div", { class: "frame-strip" });
      right.appendChild(stripEl);

      if (asset.kind === "ATLAS") {
        const atlasRow = el("div", { class: "row tight" });
        atlasRow.appendChild(el("label", { class: "hint" }, text("列数", "Cols")));
        const ci = input(String(asset.cols ?? 1), {
          numeric: true,
          onChange: (v) => {
            asset.cols = Math.max(1, Number(v) || 1);
            store.markDirty();
            invalidateAsset(asset.id);
            forgetPicture(asset.id);
            drawStrip();
          }
        });
        ci.style.width = "56px";
        atlasRow.appendChild(ci);
        atlasRow.appendChild(el("label", { class: "hint" }, text("行数", "Rows")));
        const ri = input(String(asset.rows ?? 1), {
          numeric: true,
          onChange: (v) => {
            asset.rows = Math.max(1, Number(v) || 1);
            store.markDirty();
            invalidateAsset(asset.id);
            forgetPicture(asset.id);
            drawStrip();
          }
        });
        ri.style.width = "56px";
        atlasRow.appendChild(ri);
        atlasRow.appendChild(el("label", { class: "hint" }, text("单帧宽", "Cell W")));
        const wi = input(String(asset.cellW ?? 0), {
          numeric: true,
          onChange: (v) => {
            asset.cellW = Math.max(0, Number(v) || 0);
            store.markDirty();
            invalidateAsset(asset.id);
            forgetPicture(asset.id);
            drawStrip();
          }
        });
        wi.style.width = "64px";
        atlasRow.appendChild(wi);
        atlasRow.appendChild(el("label", { class: "hint" }, text("高", "H")));
        const hi = input(String(asset.cellH ?? 0), {
          numeric: true,
          onChange: (v) => {
            asset.cellH = Math.max(0, Number(v) || 0);
            store.markDirty();
            invalidateAsset(asset.id);
            forgetPicture(asset.id);
            drawStrip();
          }
        });
        hi.style.width = "64px";
        atlasRow.appendChild(hi);
        right.appendChild(atlasRow);
      }

      box.appendChild(left);
      box.appendChild(right);

      window.setTimeout(() => {
        drawStrip();
        startPlayback();
      }, 20);
      return box;
    },
    actions: [
      {
        label: text("完成", "Done"),
        variant: "primary",
        onClick: (c) => {
          if (state.timer) window.clearTimeout(state.timer);
          store.markDirty();
          c();
          refreshAllPanels();
        }
      }
    ],
    onClose: () => {
      if (state.timer) window.clearTimeout(state.timer);
      store.markDirty();
    }
  });

  function reloadAsset(id: string): AssetEntry {
    return store.findAsset(id) ?? asset;
  }

  function startPlayback(): void {
    const tick = () => {
      if (state.playing) {
        const frames = asset.kind === "SEQUENCE" ? visibleFrames(asset) : Array.from({ length: totalFrames(asset) }, (_, i) => i);
        if (frames.length) {
          const dt = performance.now() - state.t0;
          const idx = Math.floor((dt / 1000) * state.fps) % frames.length;
          state.frame = frames[idx];
        }
      }
      drawPreview();
      state.timer = window.setTimeout(tick, Math.max(16, 1000 / Math.max(1, state.fps)));
    };
    tick();
  }

  function drawPreview(): void {
    if (!previewCanvas) return;
    const frames = asset.kind === "SEQUENCE" ? visibleFrames(asset) : Array.from({ length: totalFrames(asset) }, (_, i) => i);
    if (!frames.length) return;
    const f = frames.includes(state.frame) ? state.frame : frames[0];
    state.frame = f;
    void drawThumb(previewCanvas, asset, f, 130);
    if (infoEl) {
      const sz = `${asset.width || "?"}×${asset.height || "?"}px`;
      infoEl.textContent = text(
        `类型 ${assetKindLabel(asset.kind, true)}　共 ${totalFrames(asset)} 帧　可用 ${frames.length} 帧\n` +
          `当前第 ${f + 1} 帧　原图 ${sz}　分组「${asset.group}」`,
        `Type: ${assetKindLabel(asset.kind, true)} · ${totalFrames(asset)} total frames · ${frames.length} visible\n` +
          `Current frame: ${f + 1} · Source: ${sz} · Group: "${asset.group}"`
      );
    }
  }

  function drawStrip(): void {
    if (!stripEl) return;
    stripEl.replaceChildren();
    const totalN = totalFrames(asset);
    const hidden = new Set(asset.hiddenFrames ?? []);
    for (let i = 0; i < totalN; i++) {
      const cell = el("div", {
        class: "frame-cell" + (i === state.frame ? " selected" : "") + (hidden.has(i) ? " hidden" : "")
      });
      const c = el("canvas");
      cell.appendChild(c);
      cell.appendChild(el("span", { class: "idx" }, String(i + 1)));
      void drawThumb(c, asset, i, 56);
      cell.addEventListener("click", () => {
        state.frame = i;
        state.playing = false;
        drawStrip();
        drawPreview();
      });
      cell.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        contextMenu(e.clientX, e.clientY, [
          {
            label: hidden.has(i)
              ? text("显示这一帧", "Show This Frame")
              : text("隐藏这一帧", "Hide This Frame"),
            onClick: () => {
              const set = new Set(asset.hiddenFrames ?? []);
              if (set.has(i)) set.delete(i);
              else set.add(i);
              asset.hiddenFrames = Array.from(set).sort((a, b) => a - b);
              store.markDirty();
              drawStrip();
            }
          },
          {
            label: text("设为第一帧", "Set as First Frame"),
            disabled: i === 0,
            onClick: () => {
              const order = Array.from({ length: totalN }, (_, k) => k);
              const rotated = order.slice(i).concat(order.slice(0, i));
              reorderFrames(asset, rotated);
              state.frame = 0;
              store.markDirty();
              drawStrip();
              ok(text("已设为第一帧", "Set as first frame"));
            }
          },
          { divider: true },
          {
            label: text("只保留这一帧", "Keep Only This Frame"),
            onClick: () => {
              const set = new Set(Array.from({ length: totalN }, (_, k) => k));
              set.delete(i);
              asset.hiddenFrames = Array.from(set).sort((a, b) => a - b);
              store.markDirty();
              state.frame = i;
              drawStrip();
              ok(text(`只保留第 ${i + 1} 帧`, `Kept only frame ${i + 1}`));
            }
          }
        ]);
      });
      stripEl.appendChild(cell);
    }
    drawPreview();
  }

  void close;
}

/**
 * 重排帧序。
 * 浏览器里没有"重命名文件"的能力，所以用 frameDurations 之外的一张映射表实现自定义顺序：
 * 这里把顺序写进 props 式的数组 —— 保持与桌面版一致的语义（帧下标序列）。
 */
function reorderFrames(asset: AssetEntry, order: number[]): void {
  (asset as AssetEntry & { frameOrder?: number[] }).frameOrder = order;
  // 同步隐藏帧：不在顺序表里的帧视为隐藏，保证播放与编辑器一致
  const all = Array.from({ length: totalFrames(asset) }, (_, i) => i);
  const keep = new Set(order);
  asset.hiddenFrames = all.filter((i) => !keep.has(i));
  store.markDirty();
}

async function checkIntegrity(): Promise<void> {
  if (!store.project) {
    error(text("没有打开的工程", "No project is open"));
    return;
  }
  const { ok: okAssets, missing: missingAssets } = await checkAssetHealth(store.project.assets);
  if (missingAssets.length === 0) {
    ok(text(
      `全部 ${store.project.assets.length} 个素材都正常`,
      `All ${store.project.assets.length} asset${store.project.assets.length === 1 ? "" : "s"} are healthy`
    ));
    return;
  }

  modal({
    title: text(
      `发现 ${missingAssets.length} 个缺失素材`,
      `${missingAssets.length} Missing Asset${missingAssets.length === 1 ? "" : "s"} Found`
    ),
    wide: true,
    body: () => {
      const box = el("div", { class: "col" });
      box.style.gap = "8px";
      box.appendChild(
        el("div", { class: "hint" }, text(
          `下面这些素材加载失败，引用它们的对象会显示成占位方块。`,
          `The assets below failed to load. Objects that reference them will show placeholder boxes.`
        ))
      );
      const list = el("div", { class: "item-list" });
      for (const a of missingAssets) {
        const item = el("div", { class: "item" });
        const grow = el("div", { class: "grow" });
        grow.appendChild(el("div", { class: "name" }, a.name));
        grow.appendChild(el("div", { class: "sub" }, `${assetKindLabel(a.kind, true)} · ${a.width}×${a.height}px`));
        const used = (store.scene?.objects ?? []).filter((o) => o.assetId === a.id).length;
        if (used) {
          grow.appendChild(el("div", { class: "sub", style: { color: "var(--warn)" } }, text(
            `被 ${used} 个对象引用`,
            `Referenced by ${used} object${used === 1 ? "" : "s"}`
          )));
        }
        item.appendChild(grow);
        item.appendChild(
          button(text("重新导入", "Reimport"), () => {
            const picker = document.createElement("input");
            picker.type = "file";
            picker.accept = "image/*,audio/*";
            picker.addEventListener("change", async () => {
              const f = picker.files?.[0];
              if (!f) return;
              const res = await importFiles(store.project!, [f], a.group);
              if (res.added > 0) {
                ok(text(
                  `已重新导入「${f.name}」，请在对象面板里把引用指向新素材`,
                  `Reimported "${f.name}". Point affected objects to the new asset in the inspector.`
                ));
                refreshAllPanels();
              }
            });
            picker.click();
          }, { size: "sm", variant: "primary" })
        );
        list.appendChild(item);
      }
      box.appendChild(list);
      return box;
    },
    actions: [{ label: text("关闭", "Close"), variant: "primary", onClick: (c) => c() }]
  });
}

export function assetCountText(): string {
  const n = store.assets.length;
  if (!n) return text("素材库为空", "Asset library is empty");
  const seq = store.assets.filter((a) => a.kind === "SEQUENCE").length;
  const atlas = store.assets.filter((a) => a.kind === "ATLAS").length;
  const audio = store.assets.filter((a) => a.kind === "AUDIO").length;
  return text(
    `${n} 个素材${seq ? ` · 序列帧 ${seq}` : ""}${atlas ? ` · 图集 ${atlas}` : ""}${audio ? ` · 音频 ${audio}` : ""}`,
    `${n} asset${n === 1 ? "" : "s"}${seq ? ` · ${seq} sequence${seq === 1 ? "" : "s"}` : ""}${atlas ? ` · ${atlas} atlas${atlas === 1 ? "" : "es"}` : ""}${audio ? ` · ${audio} audio` : ""}`
  );
}

export function selectedAsset(): string {
  return selectedAssetId;
}

void iconButton;
void numText;
