/**
 * 右栏「对象 Inspector」—— 编辑器里停留最久的界面。
 *
 * 结构固定为两块，顺序不乱：
 *   上：这个对象是什么、在哪、长什么样（对应 Unity 的 Transform / Sprite Renderer）
 *   下：模块概览（真正的模块编辑在独立窗口里完成）
 *
 * 为什么模块编辑要拆出去：右侧栏宽度有限，模块参数（滑块 + 数字框 + 素材名）
 * 挤在这里必然互相抢位置。右栏只保留"一眼看清挂了什么"，点一下打开宽屏工作台。
 */

import type { ModuleInstance, SceneObject } from "../core/model.ts";
import { isUiScene, scriptLang, scriptNamesOfLang, findPrefabOf, resetObjectToPrefab, scenePixelSize } from "../core/model.ts";
import {
  parseScriptParams,
  parseOverrides,
  mergeParams,
  serializeOverrides,
  overridesLookStale,
  type ScriptParamField,
  type ScriptParamValue
} from "../core/scriptParams.ts";
import { moduleDef, categoryOf, moduleSummary, makeInstance } from "../data/modules.ts";
import { store } from "../core/store.ts";
import { el, input, button, select, switchToggle, fieldRow, numText, textarea } from "../core/dom.ts";
import { I, iconForKind } from "../ui/icons.ts";
import { KINDS, kindHint, kindLabel, moduleTitle } from "../ui/terms.ts";
import { text } from "../core/i18n.ts";
import { ok, info, warn, confirmDialog, contextMenu } from "../ui/toast.ts";
import { openModuleEditor } from "./moduleEditor.ts";
import { requestOpenScriptPanel } from "./scriptPanel.ts";

export function renderInspector(host: HTMLElement): void {
  host.replaceChildren();
  const wrap = el("div", { class: "col" });
  wrap.style.padding = "10px";

  if (!store.project) {
    wrap.appendChild(el("div", { class: "hint" }, text("还没有打开工程", "No project is open")));
    host.appendChild(wrap);
    return;
  }

  const sel = store.selection;
  if (!sel.length) {
    host.appendChild(emptyInspector());
    return;
  }
  if (sel.length > 1) {
    wrap.appendChild(multiSelectCard(sel));
    host.appendChild(wrap);
    return;
  }

  const obj = sel[0];
  wrap.appendChild(identityCard(obj));
  // 只有「来自预制体」的对象才加这张卡片，普通对象不占位置
  const linkCard = prefabLinkCard(obj);
  if (linkCard) wrap.appendChild(linkCard);
  wrap.appendChild(placeCard(obj));
  // ★ 光源对象：专属卡片放在「位置」之后、「自定义属性」之前。
  //   为什么这个位置：用户点中一盏灯，紧接着要改的就是半径/颜色/强度（不是坐标），
  //   压到 Props 表下面等于让他先滚一屏。而 Props 表是"底层键值"，仍在最后。
  if (obj.kind === "LIGHT") {
    wrap.appendChild(lightCard(obj));
  }
  // ★ UI 场景：先给「文字 / 底色」这类界面专用控件，再给 Props 表。
  //   顺序有意义 —— 用户摆一个文字，第一件想改的就是字与颜色，
  //   把它压在 Props 表下面等于让人先滚一屏才看到。
  if (isUiScene(store.scene)) {
    wrap.appendChild(uiElementCard(obj));
  }
  wrap.appendChild(customPropsCard(obj));
  // UI 元素不该挂世界行为模块（走路 / 巡逻 / 碰撞 / 相机跟随），
  // 这些模块挂在界面元素上要么无效、要么把界面当成角色推着跑。
  // UI 场景里干脆不显示模块卡片，只保留脚本卡片（脚本可以操作界面）。
  if (!isUiScene(store.scene)) {
    wrap.appendChild(modulesCard(obj));
  }
  wrap.appendChild(scriptCard(obj));
  host.appendChild(wrap);
}

function emptyInspector(): HTMLElement {
  const box = el("div", { class: "col" });
  box.style.padding = "10px";
  box.appendChild(
    el(
      "div",
      { class: "empty" },
      (() => {
        const ns = "http://www.w3.org/2000/svg";
        const s = document.createElementNS(ns, "svg");
        s.setAttribute("viewBox", "0 0 24 24");
        s.setAttribute("width", "30");
        s.setAttribute("height", "30");
        s.setAttribute("fill", "none");
        s.setAttribute("stroke", "currentColor");
        s.setAttribute("stroke-width", "1.6");
        s.setAttribute("class", "icon");
        const p = document.createElementNS(ns, "path");
        p.setAttribute("d", I.target);
        s.appendChild(p);
        return s;
      })(),
      el("div", { class: "t" }, text("还没选中对象", "No object selected")),
      el("div", { class: "d" }, text(
        "在画布上点一个角色或物件，这里就会出现它的属性与模块。框选可以一次处理多个。",
        "Click an actor or object on the canvas to inspect its properties and modules. Box-select to edit multiple objects together."
      ))
    )
  );
  // 没选中对象时正好放「场景级」设置：这里比工程设置页更顺手（改场景脚本时通常正在看画布）
  box.appendChild(sceneScriptCard());
  return box;
}

/**
 * 场景脚本入口。
 * 契约见 docs/scripting-api.md §1.2：场景载入完、对象 spawn 完之后调用 onSceneStart。
 * 放在 Inspector 的空状态里（而不是工程设置页），因为这是「这张地图」的属性，
 * 和场景列表、画布在同一个视线里；选中对象时也不会被它占位置。
 */
function sceneScriptCard(): HTMLElement {
  const box = el("div", { class: "col" });
  const scene = store.scene;
  if (!scene) {
    box.appendChild(el("div", { class: "hint" }, text("没有打开场景", "No scene is open")));
    return cardBox(text("场景脚本 Scene Script", "Scene Script"), box, I.script);
  }

  const all = Object.keys(store.project?.scripts ?? {});
  const options = [
    { value: "", label: text("（不运行场景脚本）", "(No scene script)") },
    ...all.map((n) => ({
      value: n,
      label: `${n}（${scriptLang(store.project?.scripts[n]) === "js" ? "JS" : "Yarn"}）`
    }))
  ];
  const sel = select(options, scene.onStartScript ?? "", {
    hint: text(
      "场景载入完成后执行脚本里的 onSceneStart(ctx)",
      "Runs the script's onSceneStart(ctx) after the scene loads"
    ),
    onChange: (v) => {
      scene.onStartScript = v;
      store.markDirty();
      window.dispatchEvent(new CustomEvent("bwe:refresh"));
    }
  });
  box.appendChild(fieldRow(
    text("场景脚本 On Start", "Scene Script On Start"),
    sel,
    text(
      "JS 脚本里写 function onSceneStart(ctx) 就会被调用；适合刷怪、计分、天气这类系统级逻辑",
      "Define function onSceneStart(ctx) in a JS script to run it here; useful for spawning, scoring, weather, and other scene-wide logic"
    )
  ));

  if (!scene.onStartScript) {
    box.appendChild(
      el(
        "div",
        { class: "hint" },
        all.length
          ? text(
            "当前场景没有系统级逻辑。想刷怪 / 计分 / 做全局状态，选一个 JS 脚本挂在这里。",
            "This scene has no scene-wide logic. To handle spawning, scoring, or global state, assign a JS script here."
          )
          : text(
            "还没有脚本。先去「剧本」页切到 JS 语言新建一个，再回来选。",
            "No scripts yet. Create a JS script in the Scripts view, then assign it here."
          )
      )
    );
  }

  const row = el("div", { class: "row tight" });
  row.appendChild(
    button(text("打开剧本面板", "Open Scripts"), () => requestOpenScriptPanel("js", scene.onStartScript || undefined), {
      size: "sm",
      variant: "ghost",
      title: text("在左栏「剧本」页写 / 改 JS 脚本", "Write or edit JS scripts in the Scripts view")
    })
  );
  box.appendChild(row);
  return cardBox(text("场景脚本 Scene Script", "Scene Script"), box, I.script);
}

// ---------------- 预制体链接 ----------------

/**
 * 「来自预制体」卡片。
 *
 * 只在这一对象确实来自某个预制体时才出现，不占普通对象的位置。
 * 卡片职责非常明确：显示链接 + 两个手动操作。
 *
 * **v1 不做自动同步**：改模板不会回头改这里，改这里也不会污染模板。
 * 这一句必须写在卡片上 —— 否则用户会按 Unity 的习惯预期「改模板就全同步」，
 * 然后发现没生效却不知道该点哪个按钮。
 */
function prefabLinkCard(obj: SceneObject): HTMLElement | null {
  const prefab = findPrefabOf(store.project, obj);
  const linkedId = obj.prefabId;

  // 没链接：不显示卡片（普通对象不需要被提醒「你没有预制体」）
  if (!linkedId) return null;

  // 链接指向的模板被删了：显示成明确的失效状态，而不是静默当没链接
  if (!prefab) {
    const box = el("div", { class: "col" });
    box.appendChild(
      el("div", { class: "hint" },
        text(
          `这个对象原先来自预制体 ${linkedId.slice(0, 8)}…，但那个模板已经被删掉了。对象本身完好，可以继续用。`,
          `This object came from prefab ${linkedId.slice(0, 8)}…, but that prefab was deleted. The object itself is intact and can still be used.`
        ))
    );
    box.appendChild(
      button(text("断开这个失效链接", "Clear Broken Link"), () => {
        obj.prefabId = null;
        store.markDirty();
        window.dispatchEvent(new CustomEvent("bwe:refresh"));
      }, { size: "sm", variant: "outline" })
    );
    return cardBox(text("预制体链接 Prefab（已失效）", "Prefab Link (Broken)"), box, I.puzzle);
  }

  const box = el("div", { class: "col" });
  box.appendChild(
    el("div", { class: "hint" },
      text(
        `这个对象是从预制体「${prefab.name}」放出来的。改模板不会自动改它 —— 想回到模板的样子，点下面的「还原为默认值」。`,
        `This object was placed from prefab "${prefab.name}". Editing the prefab does not update it automatically — click Reset to Prefab Defaults below to restore it.`
      ))
  );

  const row = el("div", { class: "row tight" });
  row.appendChild(
    button(text("还原为预制体默认值", "Reset to Prefab Defaults"), () => {
      void confirmDialog(
        text(
          `把「${obj.name || "这个对象"}」恢复成预制体「${prefab.name}」的样子？`,
          `Reset "${obj.name || "this object"}" to match prefab "${prefab.name}"?`
        ),
        text(
          "素材、模块、标签、属性、缩放、碰撞体都会按模板重置。对象自己的名字、位置和图层会保留。这一步不能撤销。",
          "Assets, modules, tags, properties, scale, and colliders will be reset to the prefab. The object's name, position, and layer are preserved. This cannot be undone."
        ),
        text("还原", "Reset"),
        true
      ).then((yes) => {
        if (!yes) return;
        resetObjectToPrefab(obj, prefab);
        store.markDirty();
        ok(text(`已还原成预制体「${prefab.name}」的默认值`, `Reset to prefab "${prefab.name}" defaults`));
        window.dispatchEvent(new CustomEvent("bwe:refresh"));
        window.dispatchEvent(new CustomEvent("bwe:repaint"));
      });
    }, {
      size: "sm",
      iconPath: I.undo,
      title: text(
        "把外观与模块恢复成模板的样子（保留位置、名字、图层）",
        "Restore appearance and modules from the prefab while preserving position, name, and layer"
      )
    })
  );
  row.appendChild(
    button(text("断开链接", "Unlink"), () => {
      obj.prefabId = null;
      store.markDirty();
      info(text(
        "已断开：现在它是普通对象了，改模板不会再和它有半点关系",
        "Unlinked: this is now a regular object and will no longer follow the prefab"
      ));
      window.dispatchEvent(new CustomEvent("bwe:refresh"));
      window.dispatchEvent(new CustomEvent("bwe:repaint"));
    }, {
      size: "sm",
      variant: "ghost",
      title: text("不再跟随这个预制体（对象本身不做任何改动）", "Stop following this prefab without changing the object")
    })
  );
  box.appendChild(row);

  return cardBox(text("预制体链接 Prefab", "Prefab Link"), box, I.puzzle);
}

// ---------------- 身份 ----------------

function identityCard(obj: SceneObject): HTMLElement {
  const box = el("div", { class: "col" });

  const id = el("div", { class: "identity" });
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("width", "16");
  icon.setAttribute("height", "16");
  icon.setAttribute("fill", "none");
  icon.setAttribute("stroke", "currentColor");
  icon.setAttribute("stroke-width", "1.8");
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p.setAttribute("d", iconForKind(obj.kind));
  icon.appendChild(p);
  icon.style.color = "var(--text-2)";
  id.appendChild(icon);
  id.appendChild(el("span", { class: "kind-badge" }, kindLabel(obj.kind)));
  id.appendChild(el("div", { class: "spacer" }));
  box.appendChild(id);

  const nameI = input(obj.name, {
    placeholder: text("对象名称", "Object name"),
    onChange: (v) => {
      const t = v.trim();
      if (t && t !== obj.name) {
        obj.name = t;
        store.markDirty();
        window.dispatchEvent(new CustomEvent("bwe:repaint"));
      }
    }
  });
  box.appendChild(fieldRow(text("名称 Name", "Name"), nameI));

  const kindSel = select(
    (Object.keys(KINDS) as (keyof typeof KINDS)[]).map((k) => ({ value: k, label: kindLabel(k) })),
    obj.kind,
    {
      onChange: (v) => {
        obj.kind = v as SceneObject["kind"];
        store.markDirty();
        info(kindHint(obj.kind));
        window.dispatchEvent(new CustomEvent("bwe:refresh"));
      }
    }
  );
  box.appendChild(fieldRow(text("类型 Type", "Type"), kindSel, kindHint(obj.kind)));

  const tagI = input(obj.tags.join(","), {
    placeholder: text("标签，逗号分开", "Tags, comma separated"),
    hint: text(
      "标签用于批量匹配：给所有敌人打上「敌人」，范围检测就能一次全管",
      "Tags enable batch matching: tag every enemy \"enemy\" and range checks can target them all at once"
    ),
    onChange: (v) => {
      const tags = v
        .split(/[,，、|]/)
        .map((s) => s.trim())
        .filter(Boolean);
      obj.tags = Array.from(new Set(tags));
      store.markDirty();
    }
  });
  box.appendChild(fieldRow(text("标签 Tag", "Tag"), tagI));

  const layerSel = select(
    (store.scene?.layers ?? []).map((l) => ({ value: l.id, label: l.name })),
    obj.layerId,
    {
      onChange: (v) => {
        obj.layerId = v;
        store.markDirty();
        window.dispatchEvent(new CustomEvent("bwe:repaint"));
      }
    }
  );
  box.appendChild(fieldRow(text("图层 Layer", "Layer"), layerSel));

  return cardBox(text("对象 GameObject", "GameObject"), box, iconForKind(obj.kind));
}

// ---------------- 位置与显示 ----------------

/**
 * 「自定义属性 Props」卡片：把 object.props 里的 key/value 全部列出来，可改可增删。
 *
 * 为什么必须有这张卡：脚本大量依赖 props（例如扫雷的 label 文案、棋盘的
 * 行/列/雷数、出生点参数），而这些在编辑器里原本完全不可见 —— 只能改脚本。
 * 有了这张卡，美术/策划能直接改文案与数值。
 */
/**
 * UI 元素专用卡片（只在 UI 场景里出现）。
 *
 * 为什么不复用「自定义属性 Props」那张表：Props 是「脚本读取的键值」，
 * 用户在那里手打 `textColor` 时既没有颜色选择器、也不知道有哪些合法键。
 * 但文字 / 面板的这些键是**运行时硬契约**（TopDownRuntime.drawLabel 直接读
 * props.text / textSize / textColor / textAlign），所以必须给出有约束的控件：
 * 键名固定（错不了），值域受限（颜色是色板、对齐是下拉、字号是数字）。
 *
 * 仍然写回 obj.props —— 单一份数据源，导出链路一行都不用改。
 */
function uiElementCard(obj: SceneObject): HTMLElement {
  const box = el("div", { class: "col" });
  box.style.marginTop = "10px";
  const scene = store.scene;
  const label = Array.isArray(obj.tags) && obj.tags.indexOf("label") >= 0;
  box.appendChild(
    el("div", { class: "hint" }, label
      ? text("文字 Text（运行时按 props 渲染）", "Text (rendered from props at runtime)")
      : text("UI 元素 Element", "UI Element"))
  );

  const setProp = (key: string, value: string) => {
    obj.props = obj.props ?? {};
    obj.props[key] = value;
    store.markDirty();
    window.dispatchEvent(new CustomEvent("bwe:repaint"));
  };
  const getProp = (key: string, def: string) => {
    const v = obj.props?.[key];
    return v == null || String(v).trim() === "" ? def : String(v);
  };

  if (label) {
    // 文字内容：多行框，因为 HUD 文案经常换行
    const ta = textarea(getProp("text", ""), {
      hint: text(
        "显示的文字。支持换行；运行时按这个内容生成字形纹理",
        "Displayed text. Line breaks are supported; the runtime builds a glyph texture from this content"
      ),
      rows: 3,
      onChange: (v) => setProp("text", v)
    });
    box.appendChild(fieldRow(text("文字 Text", "Text"), ta));

    box.appendChild(
      fieldRow(
        text("字号 Size", "Size"),
        input(getProp("textSize", "24"), {
          numeric: true,
          hint: text(
            "像素字号（按设计分辨率计算，1280×720 下 24 是可读的正文大小）",
            "Font size in pixels at the design resolution; 24 is readable body text at 1280×720"
          ),
          onChange: (v) => setProp("textSize", String(Math.max(6, Math.min(200, Number(v) || 24))))
        })
      )
    );

    box.appendChild(
      fieldRow(
        text("颜色 Color", "Color"),
        input(getProp("textColor", "#e6edf7"), {
          hint: text("十六进制颜色，例如 #e6edf7 / #ffd166", "Hex color, for example #e6edf7 or #ffd166"),
          onChange: (v) => setProp("textColor", v.trim() || "#e6edf7")
        })
      )
    );

    // 一排常用色，省得手打色值
    const swatchRow = el("div", { class: "row tight" });
    for (const c of ["#ffffff", "#e6edf7", "#ffd166", "#ff6b6b", "#4cd4a0", "#7aa2ff", "#b79bff", "#101010"]) {
      const sw = el("span");
      sw.style.cssText = `width:18px;height:18px;border-radius:4px;border:1px solid rgba(255,255,255,.2);cursor:pointer;background:${c}`;
      sw.title = c;
      sw.addEventListener("click", () => {
        setProp("textColor", c);
        window.dispatchEvent(new CustomEvent("bwe:refresh"));
      });
      swatchRow.appendChild(sw);
    }
    box.appendChild(swatchRow);

    box.appendChild(
      fieldRow(
        text("对齐 Align", "Align"),
        select(
          [
            { value: "left", label: text("左对齐 left", "Left") },
            { value: "center", label: text("居中 center", "Center") },
            { value: "right", label: text("右对齐 right", "Right") }
          ],
          getProp("textAlign", "left"),
          {
            hint: text(
              "文字块以对象位置为锚点：left = 左边贴住，center = 居中，right = 右边贴住",
              "The object's position anchors the text block: left, center, or right"
            ),
            onChange: (v) => setProp("textAlign", v)
          }
        )
      )
    );
  } else {
    // 面板 / 图片：给一个底色（props.color），运行时无贴图对象走 drawFallback 读它
    box.appendChild(
      fieldRow(
        text("底色 Color", "Background Color"),
        input(getProp("color", "#1b2030"), {
          hint: text(
            "无贴图时的填充色（#rrggbb）。有素材时以素材为准",
            "Fill color used when no sprite is assigned (#rrggbb). An assigned asset takes precedence"
          ),
          onChange: (v) => setProp("color", v.trim() || "#1b2030")
        })
      )
    );
    const swatchRow = el("div", { class: "row tight" });
    for (const c of ["#1b2030", "#2f6dd6", "#ffffff", "#101010", "#ff6b6b", "#4cd4a0"]) {
      const sw = el("span");
      sw.style.cssText = `width:18px;height:18px;border-radius:4px;border:1px solid rgba(255,255,255,.2);cursor:pointer;background:${c}`;
      sw.title = c;
      sw.addEventListener("click", () => {
        setProp("color", c);
        window.dispatchEvent(new CustomEvent("bwe:refresh"));
      });
      swatchRow.appendChild(sw);
    }
    box.appendChild(swatchRow);
  }

  // 位置提示：UI 场景里「在设计稿中的相对位置」比「第几格」有用得多
  if (scene) {
    const size = scenePixelSize(scene, store.project?.tileSize ?? 32);
    const pct = (v: number, total: number) => ((v / Math.max(1, total)) * 100).toFixed(0);
    box.appendChild(
      el(
        "div",
        { class: "hint" },
        text(
          `设计稿位置：左 ${pct(obj.x, size.w)}% · 上 ${pct(obj.y, size.h)}%（${Math.round(obj.x)}, ${Math.round(obj.y)}）`,
          `Design position: ${pct(obj.x, size.w)}% from left · ${pct(obj.y, size.h)}% from top (${Math.round(obj.x)}, ${Math.round(obj.y)})`
        )
      )
    );
  }

  return cardBox(label ? text("文字 Text", "Text") : text("UI 元素 Element", "UI Element"), box, I.module);
}

/**
 * 光源专属卡片（`kind === "LIGHT"`）。
 *
 * 为什么要有：`lightRadius` / `lightColor` 这些键如果只靠下面的「自定义属性」表来编辑，
 * 用户得先知道键名、自己敲 "#FFC978"、还得记住 `lightShadow` 要写 "0"/"1" ——
 * 那不是编辑器，是配置文件。这里把契约 §3.3 的键做成**有约束的控件**：
 * 半径是数字框、颜色是色板、类型是下拉、三态是下拉、动态/遮挡是开关。
 *
 * 全部写回 `obj.props`（**键名逐字按契约 §3.3**）：这是导出/运行时/烘焙三方共同的读取面，
 * 一旦这里另起一套字段名，脚本 `e.setProp("lightRadius", ...)` 就改不动面板上的东西。
 *
 * 模块优先的提醒：挂了 `render.light` / `look.light` 模块时，**模块参数优先于 props**
 * （契约 §3.3）。面板不隐藏这些控件（用户仍要能改基础值），但顶部给一句明确提示 ——
 * 否则"我在这改了半径却没生效"会成为反复被报的怪事。
 */
function lightCard(obj: SceneObject): HTMLElement {
  const box = el("div", { class: "col" });
  box.style.marginTop = "10px";
  box.style.gap = "6px";

  const setProp = (key: string, value: string) => {
    obj.props = obj.props ?? {};
    obj.props[key] = value;
    store.markDirty();
    window.dispatchEvent(new CustomEvent("bwe:repaint"));
    // 撤销快照：延时合并（拖滑块不该压满撤销栈）；面板自身不重建，避免刚聚焦的输入框被换掉
    window.dispatchEvent(new CustomEvent("bwe:commit", {
      detail: { label: text("改光源参数", "Edit Light Settings") }
    }));
  };
  const getProp = (key: string, def: string) => {
    const v = obj.props?.[key];
    return v == null || String(v).trim() === "" ? def : String(v);
  };
  const numProp = (key: string, def: number) => {
    const n = Number(getProp(key, String(def)));
    return Number.isFinite(n) ? n : def;
  };
  const boolProp = (key: string, def: boolean) => getProp(key, def ? "1" : "0") !== "0";

  // ---- 模块优先级提醒 ----
  const mod = (obj.modules ?? []).find(
    (m) => m.enabled !== false && (m.defId === "render.light" || m.defId === "look.light")
  );
  if (mod) {
    box.appendChild(
      el("div", { class: "hint" },
        text(
          `这个对象挂了「点光源」模块（${mod.defId}）：模块里的 半径/颜色/强度 会优先于下面这些值。想按下面的值生效，先去「模块」页把那个模块关掉或删掉。`,
          `This object has the Point Light module (${mod.defId}). Its radius, color, and intensity take priority over the values below. Disable or remove that module to use the values here.`
        ))
    );
  }

  // ---- 半径 ----
  box.appendChild(
    fieldRow(
      text("半径 Radius", "Radius"),
      input(getProp("lightRadius", "140"), {
        numeric: true,
        hint: text("照亮半径（世界像素）。0 或空 = 这盏不发光", "Illumination radius in world pixels. 0 or empty disables this light"),
        onChange: (v) => {
          const n = Number(v);
          setProp("lightRadius", String(Number.isFinite(n) && n >= 0 ? Math.round(n) : 140));
        }
      })
    )
  );

  // ---- 颜色 + 常用色板 ----
  box.appendChild(
    fieldRow(
      text("颜色 Color", "Color"),
      input(getProp("lightColor", "#FFC978"), {
        hint: text(
          "十六进制颜色，例如 #FFC978（暖黄）/ #80CCFF（月光蓝）/ #FF8844（火把橙）",
          "Hex color, for example #FFC978 (warm yellow), #80CCFF (moonlight blue), or #FF8844 (torch orange)"
        ),
        onChange: (v) => setProp("lightColor", v.trim() || "#FFC978")
      })
    )
  );
  const swatchRow = el("div", { class: "row tight" });
  for (const c of ["#FFC978", "#FF8844", "#FF4D4D", "#80CCFF", "#B79BFF", "#4CD4A0", "#FFFFFF"]) {
    const sw = el("span");
    sw.style.cssText = `width:18px;height:18px;border-radius:50%;border:1px solid rgba(255,255,255,.2);cursor:pointer;background:${c}`;
    sw.title = c;
    sw.addEventListener("click", () => {
      setProp("lightColor", c);
      window.dispatchEvent(new CustomEvent("bwe:refresh"));
    });
    swatchRow.appendChild(sw);
  }
  box.appendChild(swatchRow);

  // ---- 强度 ----
  box.appendChild(
    fieldRow(
      text("强度 Intensity", "Intensity"),
      input(getProp("lightIntensity", "1"), {
        numeric: true,
        hint: text("0..4。1 = 标准亮度，>1 会过曝成白（适合灯心）", "0..4. 1 is normal brightness; values above 1 bloom toward white for a hot core"),
        onChange: (v) => {
          const n = Number(v);
          const ok = Number.isFinite(n) ? Math.max(0, Math.min(4, n)) : 1;
          setProp("lightIntensity", String(ok));
        }
      })
    )
  );

  // ---- 类型 ----
  const type = getProp("lightType", "point").toLowerCase() === "spot" ? "spot" : "point";
  box.appendChild(
    fieldRow(
      text("类型 Type", "Type"),
      select(
        [
          { value: "point", label: text("点光 point（四面都亮）", "Point (all directions)") },
          { value: "spot", label: text("聚光 spot（只照一个锥形）", "Spot (cone only)") }
        ],
        type,
        {
          hint: text(
            "点光适合火把/路灯；聚光适合手电筒、探照灯、车灯",
            "Point lights suit torches and street lamps; spot lights suit flashlights, searchlights, and headlights"
          ),
          onChange: (v) => {
            setProp("lightType", v === "spot" ? "spot" : "point");
            // 控件要显隐（角度/方向只对聚光有意义）
            window.dispatchEvent(new CustomEvent("bwe:refresh"));
          }
        }
      )
    )
  );

  // ---- 聚光专用：角度 / 方向 / 锥边软化 ----
  if (type === "spot") {
    box.appendChild(
      fieldRow(
        text("聚光角度 Angle", "Cone Angle"),
        input(getProp("lightAngle", "60"), {
          numeric: true,
          hint: text(
            "锥形的总张角（度）。60 = 常见手电筒；10 = 激光；120 = 很宽的泛光",
            "Total cone angle in degrees. 60 is a typical flashlight, 10 is a laser, and 120 is a wide flood"
          ),
          onChange: (v) => {
            const n = Number(v);
            setProp("lightAngle", String(Number.isFinite(n) ? Math.max(1, Math.min(360, n)) : 60));
          }
        })
      )
    );
    box.appendChild(
      fieldRow(
        text("聚光方向 Dir", "Cone Direction"),
        input(getProp("lightDir", String(Math.round(obj.rotation || 0))), {
          numeric: true,
          hint: text(
            "0 = 朝右(+x)，90 = 朝下(+y)，顺时针。留空则跟随对象旋转",
            "0 points right (+X), 90 points down (+Y), clockwise. Empty follows the object's rotation"
          ),
          onChange: (v) => {
            const n = Number(v);
            setProp("lightDir", String(Number.isFinite(n) ? Math.round(((n % 360) + 360) % 360) : 0));
          }
        })
      )
    );
    box.appendChild(
      fieldRow(
        text("锥边软化 Cone Soft", "Cone Softness"),
        input(getProp("lightConeSoft", "10"), {
          numeric: true,
          hint: text(
            "锥形边缘的过渡角度（度）。0 = 硬边（像舞台灯），10 比较自然",
            "Edge transition angle in degrees. 0 is a hard edge like a stage light; 10 looks natural"
          ),
          onChange: (v) => {
            const n = Number(v);
            setProp("lightConeSoft", String(Number.isFinite(n) ? Math.max(0, Math.min(90, n)) : 10));
          }
        })
      )
    );
  }

  // ---- 衰减指数 ----
  box.appendChild(
    fieldRow(
      text("衰减 Falloff", "Falloff"),
      input(getProp("lightFalloff", "2"), {
        numeric: true,
        hint: text(
          "1..4。1 = 衰减很慢（大范围泛光），2 = 标准，4 = 只在灯心附近亮",
          "1..4. 1 is a slow wide falloff, 2 is standard, and 4 stays bright only near the center"
        ),
        onChange: (v) => {
          const n = Number(v);
          setProp("lightFalloff", String(Number.isFinite(n) ? Math.max(1, Math.min(4, n)) : 2));
        }
      })
    )
  );

  // ---- 被遮挡 / 闪烁 ----
  box.appendChild(
    fieldRow(
      text("会被墙挡住 Shadow", "Cast Shadows"),
      switchToggle(boolProp("lightShadow", true), (v) => {
        setProp("lightShadow", v ? "1" : "0");
        window.dispatchEvent(new CustomEvent("bwe:refresh"));
      }, text(
        "开着 = 墙/遮挡体后面不会被这盏光照到（更真实，也稍慢）；关掉 = 光穿过一切",
        "On: walls and occluders block this light (more realistic, slightly slower). Off: light passes through everything"
      )),
      text("lightShadow：是否被遮挡体挡光（缺省 \"1\"）", "lightShadow: whether occluders block this light (default \"1\")")
    )
  );

  box.appendChild(
    fieldRow(
      text("闪烁 Flicker", "Flicker"),
      input(getProp("lightFlicker", "0"), {
        numeric: true,
        hint: text(
          "0..1。0 = 常亮；0.25 = 火把那种轻微抖动。烘焙贴图里不含抖动（由运行时动态叠加）",
          "0..1. 0 is steady; 0.25 gives a subtle torch flicker. Flicker is applied dynamically at runtime and is not baked"
        ),
        onChange: (v) => {
          const n = Number(v);
          setProp("lightFlicker", String(Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0));
        }
      })
    )
  );

  // ---- 烘焙时排除（动态光）----
  box.appendChild(
    fieldRow(
      text("烘焙时排除（动态光）", "Exclude from Bake (Dynamic Light)"),
      switchToggle(boolProp("lightDynamic", false), (v) => {
        setProp("lightDynamic", v ? "1" : "0");
        window.dispatchEvent(new CustomEvent("bwe:refresh"));
      }, text(
        "开着 = 这盏光不进烘焙贴图，由运行时每帧动态计算。会移动/跟随角色的光必须开",
        "On: exclude this light from the baked lightmap and compute it every frame. Required for moving or following lights"
      )),
      text(
        "lightDynamic：1 = 不进烘焙（移动的光必须为 1，否则烘焙图里的光斑会留在原地）",
        "lightDynamic: 1 excludes the light from baking; moving lights must use 1"
      )
    )
  );

  // ---- 遮挡体三态 ----
  // 「不设置」这一态是必须的：不写 lightBlock 时按 tags 判定（wall/occluder/lightblock），
  // 用户把一盏灯也标成 wall 就会变成"灯自己挡自己"，而三态让"我只想让它当灯"有明确表达。
  const blockRaw = obj.props?.lightBlock;
  const blockValue = blockRaw === undefined || String(blockRaw).trim() === "" ? "" : String(blockRaw).trim() === "0" ? "0" : String(blockRaw).trim() === "1" ? "1" : "";
  const tags = Array.isArray(obj.tags) ? obj.tags : [];
  const tagBlocks = tags.indexOf("wall") >= 0 || tags.indexOf("occluder") >= 0 || tags.indexOf("lightblock") >= 0;
  box.appendChild(
    fieldRow(
      text("挡住光线（遮挡体）", "Block Light (Occluder)"),
      select(
        [
          { value: "", label: text("不设置（按标签判定）", "Auto (use tags)") },
          { value: "1", label: text("是 · 挡住光线", "Yes · Block Light") },
          { value: "0", label: text("否 · 光穿过它", "No · Let Light Through") }
        ],
        blockValue,
        {
          hint: text(
            "lightBlock：\"1\" 一定挡光、\"0\" 一定不挡；不设置时看 tags 里有没有 wall / occluder / lightblock",
            "lightBlock: \"1\" always blocks, \"0\" never blocks; when unset, wall / occluder / lightblock tags determine behavior"
          ),
          onChange: (v) => {
            obj.props = obj.props ?? {};
            if (v === "1" || v === "0") obj.props.lightBlock = v;
            else delete obj.props.lightBlock; // 「不设置」= 删掉这个键，回到标签判定
            store.markDirty();
            window.dispatchEvent(new CustomEvent("bwe:repaint"));
            window.dispatchEvent(new CustomEvent("bwe:refresh"));
            window.dispatchEvent(new CustomEvent("bwe:commit", {
              detail: { label: text("改遮挡体标记", "Edit Light Occluder") }
            }));
          }
        }
      )
    )
  );
  box.appendChild(
    el("div", { class: "hint" },
      blockValue === "" && tagBlocks
        ? text(
          "当前按标签判定：这个对象的 tags 里有 wall / occluder / lightblock → 它会挡光。",
          "Using tags: this object has wall / occluder / lightblock, so it blocks light."
        )
        : blockValue === "" ? text(
          "当前按标签判定：tags 里没有遮挡标记 → 它不挡光。",
          "Using tags: no occluder tag is present, so this object does not block light."
        ) : "")
  );

  // ---- 一键定位 ----
  box.appendChild(
    button(text("在画布中定位这盏光", "Locate Light on Canvas"), () => {
      store.select(obj);
      // zoom: true = 连缩放一起调（这个按钮的名字就是「定位」，用户要看清它）
      window.dispatchEvent(new CustomEvent("bwe:focus-object", { detail: { id: obj.id, x: obj.x, y: obj.y, zoom: true } }));
    }, {
      size: "sm",
      variant: "ghost",
      title: text("选中它，并把画布视图移到它身上（同时缩放以看清）", "Select this light and center the canvas on it")
    })
  );

  return cardBox(text("光源 Light 2D", "Light 2D"), box, I.light);
}

function customPropsCard(obj: SceneObject): HTMLElement {
  const box = el("div", { class: "col" });
  box.style.marginTop = "10px";
  box.appendChild(el("div", { class: "hint" }, text(
    "自定义属性 Props（脚本读取的键值）",
    "Custom Props (key/value data read by scripts)"
  )));

  const table = el("div", { class: "col" });
  table.style.gap = "4px";

  const refresh = () => {
    table.replaceChildren();
    const keys = Object.keys(obj.props ?? {});
    if (!keys.length) {
      table.appendChild(el("div", { class: "hint" }, text("（暂无）", "(None)")));
    }
    for (const key of keys) {
      const row = el("div", { class: "row" });
      row.style.gap = "4px";
      row.style.alignItems = "center";

      // key（可改名）
      const keyInput = input(key, {
        hint: text("属性名", "Property name"),
        onChange: (v) => {
          const nk = String(v).trim();
          if (!nk || nk === key) return;
          if (nk in (obj.props ?? {})) { warn(text("属性名已存在: ", "Property already exists: ") + nk); return; }
          const val = obj.props[key];
          delete obj.props[key];
          obj.props[nk] = val;
          store.markDirty();
          refresh();
        },
      });
      keyInput.style.width = "96px";

      // value
      const valInput = input(String(obj.props[key] ?? ""), {
        hint: text("属性值", "Property value"),
        onChange: (v) => {
          obj.props[key] = String(v);
          store.markDirty();
          window.dispatchEvent(new CustomEvent("bwe:repaint"));
        },
      });
      valInput.style.flex = "1";

      // 删除
      const del = button("×", () => {
        delete obj.props[key];
        store.markDirty();
        window.dispatchEvent(new CustomEvent("bwe:repaint"));
        refresh();
      });
      del.style.width = "24px";

      row.appendChild(keyInput);
      row.appendChild(valInput);
      row.appendChild(del);
      table.appendChild(row);
    }
  };
  refresh();
  box.appendChild(table);

  // 新增一行
  box.appendChild(button(text("+ 添加属性", "+ Add Property"), () => {
    let i = 1;
    const prefix = text("新属性", "NewProperty");
    while ((prefix + i) in (obj.props ?? {})) i++;
    obj.props[prefix + i] = "";
    store.markDirty();
    refresh();
  }));
  return box;
}

function placeCard(obj: SceneObject): HTMLElement {
  const box = el("div", { class: "col" });
  const t = store.project?.tileSize ?? 32;

  const numField = (label: string, value: number, hint: string, set: (v: number) => void, unit?: string) => {
    const i = input(numText(value), {
      numeric: true,
      hint,
      onChange: (v) => {
        const n = Number(v);
        if (Number.isFinite(n)) {
          set(n);
          store.markDirty();
          window.dispatchEvent(new CustomEvent("bwe:repaint"));
        }
      }
    });
    const wrap = el("div", { class: "with-unit" });
    wrap.appendChild(i);
    if (unit) wrap.appendChild(el("span", { class: "unit" }, unit));
    i.style.width = "88px";
    box.appendChild(fieldRow(label, wrap, hint));
  };

  numField(text("位置 X Position", "Position X"), obj.x, text("像素，往右变大（单位 px）", "Pixels; increases to the right"), (v) => (obj.x = v), "px");
  numField(text("位置 Y Position", "Position Y"), obj.y, text("像素，往下变大（俯视角 Y 轴向下）", "Pixels; increases downward (top-down Y axis)"), (v) => (obj.y = v), "px");
  numField(text("旋转 Rotation", "Rotation"), obj.rotation, text("角度，顺时针", "Degrees, clockwise"), (v) => (obj.rotation = v), "°");
  numField(text("缩放 X Scale", "Scale X"), obj.scaleX, text("1 表示原始大小", "1 is the original size"), (v) => (obj.scaleX = Math.max(0.05, v)), "×");
  numField(text("缩放 Y Scale", "Scale Y"), obj.scaleY, "", (v) => (obj.scaleY = Math.max(0.05, v)), "×");
  numField(text("排序层级 Sort Order", "Sort Order"), obj.z, text("数值大的盖住小的", "Higher values draw above lower values"), (v) => (obj.z = Math.round(v)));

  const colliderHead = el("div", { class: "group-label" }, text("碰撞体 Collider 2D", "Collider 2D"));
  box.appendChild(colliderHead);
  numField(text("半宽 Half W", "Half Width"), obj.halfW, text("0 表示不参与碰撞", "0 disables collision"), (v) => (obj.halfW = Math.max(0, v)), "px");
  numField(text("半高 Half H", "Half Height"), obj.halfH, "", (v) => (obj.halfH = Math.max(0, v)), "px");

  const quick = el("div", { class: "row tight" });
  quick.appendChild(
    button(text("按精灵尺寸", "Match Sprite Size"), () => {
      const a = store.findAsset(obj.assetId);
      if (!a) {
        warn(text("这个对象还没有绑定精灵", "This object has no sprite assigned"));
        return;
      }
      obj.halfW = Math.round((a.width || t) / 2);
      obj.halfH = Math.round((a.height || t) / 2);
      store.markDirty();
      window.dispatchEvent(new CustomEvent("bwe:refresh"));
      window.dispatchEvent(new CustomEvent("bwe:repaint"));
    }, { size: "sm" })
  );
  quick.appendChild(
    button(text("一格大小", "One Tile"), () => {
      obj.halfW = Math.round(t / 2);
      obj.halfH = Math.round(t / 2);
      store.markDirty();
      window.dispatchEvent(new CustomEvent("bwe:refresh"));
      window.dispatchEvent(new CustomEvent("bwe:repaint"));
    }, { size: "sm" })
  );
  quick.appendChild(
    button(text("清空碰撞体", "Clear Collider"), () => {
      obj.halfW = 0;
      obj.halfH = 0;
      store.markDirty();
      window.dispatchEvent(new CustomEvent("bwe:refresh"));
      window.dispatchEvent(new CustomEvent("bwe:repaint"));
    }, { size: "sm" })
  );
  box.appendChild(quick);

  const toggles = el("div", { class: "row" });
  toggles.appendChild(
    labeledSwitch(text("显示 Visible", "Visible"), obj.visible, (v) => {
      obj.visible = v;
      store.markDirty();
      window.dispatchEvent(new CustomEvent("bwe:repaint"));
    })
  );
  toggles.appendChild(
    labeledSwitch(text("锁定 Locked", "Locked"), obj.locked, (v) => {
      obj.locked = v;
      store.markDirty();
      window.dispatchEvent(new CustomEvent("bwe:hint", {
        detail: v
          ? text("已锁定，画布上点不到它了（Alt+点击可选中）", "Locked: normal canvas clicks skip it (Alt+Click to select)")
          : text("已解锁", "Unlocked")
      }));
      window.dispatchEvent(new CustomEvent("bwe:repaint"));
      window.dispatchEvent(new CustomEvent("bwe:refresh"));
    })
  );
  box.appendChild(toggles);

  // 锁定状态给一句明确的"怎么回来"，否则用户会以为对象卡死了
  if (obj.locked) {
    const tip = el("div", { class: "hint" });
    tip.style.marginTop = "6px";
    tip.textContent = text(
      "这个对象是锁定的：画布上普通点击点不到它。按住 Alt 在画布上点它就能重新选中；也可以在画布空白处右键「解锁全部对象」。",
      "This object is locked, so normal canvas clicks skip it. Alt+Click to select it, or right-click empty canvas and choose Unlock All Objects."
    );
    box.appendChild(tip);
  }

  // 动画设置
  const sprite = store.findAsset(obj.assetId);
  if (sprite && sprite.kind !== "AUDIO") {
    const animHead = el("div", { class: "group-label" }, text("精灵与动画 Sprite / Animation", "Sprite & Animation"));
    box.appendChild(animHead);
    const modeSel = select(
      [
        { value: "默认", label: text("默认（循环播放）", "Default (Loop)") },
        { value: "只显示首帧", label: text("只显示首帧", "First Frame Only") },
        { value: "单次播放", label: text("单次播放", "Play Once") }
      ],
      obj.animMode,
      {
        onChange: (v) => {
          obj.animMode = v;
          store.markDirty();
          window.dispatchEvent(new CustomEvent("bwe:repaint"));
        }
      }
    );
    box.appendChild(fieldRow(text("播放模式 Mode", "Playback Mode"), modeSel));
    const fps = input(numText(obj.animFps), {
      numeric: true,
      onChange: (v) => {
        const n = Math.max(1, Math.min(60, Number(v) || 8));
        obj.animFps = n;
        store.markDirty();
        window.dispatchEvent(new CustomEvent("bwe:repaint"));
      }
    });
    box.appendChild(fieldRow(text("帧率 Frame Rate", "Frame Rate"), fps, text("每秒播放几帧", "Frames per second")));
  }

  return cardBox(text("变换与显示 Transform", "Transform & Display"), box);
}

function labeledSwitch(label: string, init: boolean, onChange: (v: boolean) => void): HTMLElement {
  const box = el("div", { class: "row tight" });
  box.appendChild(switchToggle(init, onChange));
  box.appendChild(el("span", { class: "hint" }, label));
  return box;
}

// ---------------- 模块概览 ----------------

function modulesCard(obj: SceneObject): HTMLElement {
  const box = el("div", { class: "col" });

  const head = el("div", { class: "row tight" });
  head.appendChild(el("div", { class: "group-label" }, text(`模块 Modules（${obj.modules.length}）`, `Modules (${obj.modules.length})`)));
  head.appendChild(el("div", { class: "spacer" }));
  head.appendChild(
    button(text("编辑模块", "Edit Modules"), () => openModuleEditor(obj), {
      size: "sm",
      variant: "primary",
      iconPath: I.module,
      title: text("打开独立的模块编辑器", "Open the module editor")
    })
  );
  box.appendChild(head);

  if (!obj.modules.length) {
    box.appendChild(
      el(
        "div",
        { class: "hint" },
        text(
          "这个对象还没挂模块，所以不会做任何事。打开模块编辑器，从「玩法」「移动」「渲染」里挑一块。",
          "This object has no modules, so it will not do anything yet. Open the module editor and choose one from Gameplay, Movement, or Rendering."
        )
      )
    );
    box.appendChild(
      button(text("打开模块编辑器", "Open Module Editor"), () => openModuleEditor(obj, { picking: true }), {
        size: "sm",
        variant: "outline",
        iconPath: I.plus
      })
    );
    return cardBox(text("模块 Modules", "Modules"), box);
  }

  const list = el("div", { class: "mod-overview" });
  obj.modules.forEach((inst, idx) => {
    const def = moduleDef(inst.defId);
    const cat = def ? categoryOf(def.category) : null;
    const row = el("div", {
      class: "mod-overview-row" + (inst.enabled ? "" : " off"),
      role: "button",
      tabindex: "0",
      title: text("打开模块编辑器调整参数", "Open the module editor to adjust parameters")
    });
    row.style.setProperty("--cat-color", cat?.color ?? "var(--line)");
    row.appendChild(el("span", { class: "mod-overview-dot" }));
    const textBox = el("div", { class: "mod-overview-text" });
    textBox.appendChild(el("div", { class: "t" }, def ? moduleTitle(def) : inst.defId));
    textBox.appendChild(el("div", { class: "s" }, inst.enabled ? moduleSummary(def, inst) : text("已停用 · 参数保留", "Disabled · values kept")));
    row.appendChild(textBox);
    row.appendChild(el("span", { class: "mod-overview-go" }, text("编辑 ›", "Edit ›")));
    const open = () => openModuleEditor(obj, { selectedIndex: idx });
    row.addEventListener("click", open);
    row.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        open();
      }
    });
    list.appendChild(row);
  });
  box.appendChild(list);
  box.appendChild(
    el("div", { class: "hint" }, text(
      "模块编辑器是独立窗口：左列拖「⠿」排序，右列调参数；滑块和数字框不会再触发拖动。",
      "The module editor is a separate window: drag ⠿ on the left to reorder and edit parameters on the right."
    ))
  );
  return cardBox(text("模块 Modules", "Modules"), box);
}

// ---------------- 脚本 ----------------

/**
 * 对象脚本卡片。
 *
 * 「对象脚本 script.js」模块就是脚本挂到对象上的入口；这里给它一个比模块编辑器
 * 短得多的路径：选脚本 → 去剧本页写。没挂脚本时也不留白，直接给一个能点的动作。
 */
function scriptCard(obj: SceneObject): HTMLElement {
  const box = el("div", { class: "col" });
  const attached = obj.modules.filter((m) => m.defId === "script.js");
  const jsNames = scriptNamesOfLang(store.project, "js");

  if (!attached.length) {
    box.appendChild(
      el(
        "div",
        { class: "hint" },
        jsNames.length
          ? text(
            "这个对象还没挂脚本。挂上之后，移动、攻击、UI 都能在 onStart / onUpdate 里自己写 —— 和模块共存，不互相覆盖。",
            "This object has no script yet. A script can handle movement, attacks, and UI in onStart / onUpdate and coexist with modules."
          )
          : text(
            "这个对象还没挂脚本。先去「剧本」页切到 JS 语言新建一个，回来就能挂了。",
            "This object has no script yet. Create a JS script in the Scripts view, then attach it here."
          )
      )
    );
    const add = button(
      jsNames.length ? text("挂一个 JS 脚本…", "Attach JS Script…") : text("去新建 JS 脚本", "Create JS Script"),
      () => {
        if (!jsNames.length) {
          requestOpenScriptPanel("js");
          return;
        }
        scriptMenu(add, jsNames, (name) => attachScript(obj, name));
      },
      { size: "sm", variant: jsNames.length ? "primary" : "outline", iconPath: I.plus }
    );
    box.appendChild(add);
    return cardBox(text("脚本 Script", "Script"), box, I.script);
  }

  for (const inst of attached) {
    const cur = inst.values["script"] ?? "";
    const lang = cur ? scriptLang(store.project?.scripts[cur]) : "js";
    const row = el("div", { class: "script-slot" });
    row.appendChild(el("span", { class: `js-lang-badge ${lang}` }, lang === "js" ? "JS" : "Yarn"));
    const infoBox = el("div", { class: "grow" });
    infoBox.appendChild(el("div", { class: "name" }, cur || text("（还没选脚本）", "(No script selected)")));
    infoBox.appendChild(
      el(
        "div",
        { class: "sub" },
        cur
          ? lang === "js"
            ? text("JS 脚本 · 事件函数由运行时调用", "JS script · event functions are called by the runtime")
            : text("Yarn 剧本 · 不能当对象脚本运行，请换成 JS 脚本", "Yarn script · cannot run as an object script; choose a JS script")
          : text("点「选择」挑一个 JS 脚本", "Click Select to choose a JS script")
      )
    );
    row.appendChild(infoBox);
    const btns = el("div", { class: "row tight" });
    btns.appendChild(
      button(text("选择", "Select"), () => scriptMenu(btns, jsNames, (name) => {
        inst.values["script"] = name;
        store.markDirty();
        window.dispatchEvent(new CustomEvent("bwe:refresh"));
      }), { size: "sm", variant: "outline" })
    );
    if (cur && store.project?.scripts[cur]) {
      btns.appendChild(
        button(text("编辑", "Edit"), () => requestOpenScriptPanel(undefined, cur), {
          size: "sm",
          variant: "ghost",
          title: text("在左栏「剧本」页打开这段脚本", "Open this script in the Scripts view")
        })
      );
    }
    row.appendChild(btns);
    box.appendChild(row);
    // ★ 公开字段：脚本里 bwe.params({...}) 声明的那些，每个对象各存一份覆盖值。
    //   紧跟在这一行脚本下面 —— 用户点中对象想改的就是「这个脚本在这台怪身上的参数」。
    const params = scriptParamsBlock(inst, cur);
    if (params) box.appendChild(params);
  }

  box.appendChild(
    el(
      "div",
      { class: "hint" },
      text(
        "脚本负责「额外逻辑」，模块负责「默认行为」，两者共存。脚本里 ctx.self 就是左边这个对象；可用能力见「剧本」页的 API 速查。",
        "Scripts handle extra logic while modules provide default behavior; both coexist. In a script, ctx.self is this object. See the API Reference in Scripts for available capabilities."
      )
    )
  );
  return cardBox(text("脚本 Script", "Script"), box, I.script);
}

/**
 * 脚本「公开字段」的编辑区（`bwe.params({...})` 声明的那些）。
 *
 * 数据落在哪：`script.js` 模块实例的 `values.params`（JSON 文本，只存**用户改过的**键）。
 * 为什么不是每个字段一个 values 键：模块参数表是「def.params 里声明的键」的世界，
 * 脚本字段是动态的、随脚本源码变的；塞进平铺键会和模块自己的参数抢名字，导出时也无法
 * 一眼看出「这些是脚本字段」。一个 JSON 字符串把边界划清楚，运行时也只读这一处。
 *
 * 返回 null = 这个脚本没有声明公开字段，卡片里就什么都不加（不留空壳）。
 */
function scriptParamsBlock(inst: ModuleInstance, scriptName: string): HTMLElement | null {
  if (!scriptName) return null;
  const src = store.project?.scripts[scriptName]?.source ?? "";
  const decl = parseScriptParams(src);
  if (!decl.fields.length && !decl.error) return null;

  const box = el("div", { class: "col" });
  box.style.gap = "4px";
  box.style.marginTop = "6px";

  if (decl.error) {
    // 解析失败：只给一行原因，面板其余部分照常工作（不弹窗、不崩、不清空数据）
    box.appendChild(el("div", { class: "hint" }, scriptParamsHintOf(decl)));
    return box;
  }

  const raw = inst.values["params"];
  const overrides = parseOverrides(raw, decl.fields);
  const effective = mergeParams(decl.fields, overrides);

  const head = el("div", { class: "row tight" });
  head.appendChild(el("span", { class: "hint" }, text("公开字段 Params", "Exposed Params")));
  head.appendChild(el("div", { class: "grow" }));
  if (Object.keys(overrides).length) {
    head.appendChild(
      button(text("全部还原", "Reset All"), () => {
        // 「还原」= 删掉整个覆盖表，而不是逐项写回默认值：工程文件里不该留下"等于默认值"的键
        delete inst.values["params"];
        store.markDirty();
        window.dispatchEvent(new CustomEvent("bwe:repaint"));
        window.dispatchEvent(new CustomEvent("bwe:refresh"));
        window.dispatchEvent(new CustomEvent("bwe:commit", {
          detail: { label: text("还原脚本字段", "Reset Script Fields") }
        }));
        ok(text("已还原为脚本里的默认值", "Reset to script defaults"));
      }, { size: "sm", variant: "ghost", title: text("删掉这个对象的全部覆盖值，回到脚本里的默认值", "Remove all overrides for this object and restore script defaults") })
    );
  }
  box.appendChild(head);

  for (const field of decl.fields) {
    box.appendChild(scriptParamRow(inst, decl.fields, field, effective[field.key], overrides));
  }

  if (overridesLookStale(raw, decl.fields)) {
    box.appendChild(
      el("div", { class: "hint" }, text(
        "这个对象的参数覆盖里有脚本已经不认的键（或 JSON 坏了），运行时会被忽略；点「全部还原」清掉。",
        "Some overrides reference keys the script no longer recognizes (or contain invalid JSON). They are ignored at runtime; click Reset All to clear them."
      ))
    );
  }
  if (decl.calls > 1) {
    box.appendChild(el("div", { class: "hint" }, scriptParamsHintOf(decl)));
  }
  return box;
}

/** 一个字段一行：按默认值类型选控件（数字框 / 文本框 / 开关）。 */
function scriptParamRow(
  inst: ModuleInstance,
  fields: ScriptParamField[],
  field: ScriptParamField,
  current: ScriptParamValue,
  overrides: Record<string, ScriptParamValue>
): HTMLElement {
  const dirty = Object.prototype.hasOwnProperty.call(overrides, field.key);
  const label = dirty ? `${field.key} •` : field.key;
  const hintText = [
    field.hint,
    text(`默认值：${displayValue(field)}`, `Default: ${displayValue(field)}`),
    dirty ? text("（已改，存了这个对象的覆盖值）", "(Overridden for this object)") : ""
  ]
    .filter(Boolean)
    .join(" · ");

  const write = (v: ScriptParamValue | undefined): void => {
    // undefined / 与默认值相同 ⇒ 删掉覆盖（保持工程文件干净）
    if (v === undefined || (field.type !== "null" && v === field.def)) {
      delete overrides[field.key];
    } else {
      overrides[field.key] = v;
    }
    const serialized = serializeOverrides(overrides, fields);
    if (serialized) inst.values["params"] = serialized;
    else delete inst.values["params"];
    store.markDirty();
    window.dispatchEvent(new CustomEvent("bwe:refresh"));
    window.dispatchEvent(new CustomEvent("bwe:commit", {
      detail: { label: text("改脚本字段", "Edit Script Fields") }
    }));
  };

  let control: HTMLElement;
  if (field.type === "bool") {
    control = switchToggle(current === true, (v) => write(v), hintText);
  } else if (field.type === "num") {
    control = input(String(current ?? ""), {
      numeric: true,
      hint: hintText,
      onChange: (v) => {
        const n = Number(String(v).trim());
        write(Number.isFinite(n) ? n : undefined);
      }
    });
  } else if (field.type === "null") {
    // null 默认值 = 这个字段就是「没有值」，没有可编辑的控件；给一行说明而不是一个假开关
    control = el("span", { class: "hint" }, text("固定为 null", "Fixed as null"));
  } else {
    control = input(String(current ?? ""), {
      hint: hintText,
      onChange: (v) => write(String(v))
    });
  }
  return fieldRow(label, control, hintText);
}

function displayValue(field: ScriptParamField): string {
  if (field.type === "bool") return field.def === true ? text("开", "On") : text("关", "Off");
  if (field.type === "null") return "null";
  if (field.type === "num") return numText(Number(field.def));
  return `“${String(field.def)}”`;
}

/** 一行提示（错误优先，其次「多处声明」）。 */
function scriptParamsHintOf(decl: ReturnType<typeof parseScriptParams>): string {
  if (decl.error) return text(`公开字段解析失败：${decl.error}`, `Failed to parse exposed params: ${decl.error}`);
  if (decl.calls > 1) return text(
    `脚本里有 ${decl.calls} 处 bwe.params(...)，只读取了第一处`,
    `The script calls bwe.params(...) ${decl.calls} times; only the first declaration is used`
  );
  return "";
}

/** 选择脚本的弹出菜单（只列 JS；Yarn 需要从「对话」模块进入）。 */
function scriptMenu(anchor: HTMLElement, names: string[], onPick: (name: string) => void): void {
  const r = anchor.getBoundingClientRect();
  contextMenu(r.left, r.bottom + 2, [
    ...names.slice(0, 30).map((n) => ({
      label: n,
      hint: store.project?.scripts[n]?.file ?? "",
      onClick: () => onPick(n)
    })),
    { divider: true },
    { label: text("在「剧本」页新建 / 编辑…", "Create / Edit in Scripts…"), onClick: () => requestOpenScriptPanel("js") }
  ]);
}

/** 把 script.js 模块挂到对象上，并把脚本名写进参数。 */
function attachScript(obj: SceneObject, name: string): void {
  const def = moduleDef("script.js");
  if (!def) {
    warn(text("找不到「对象脚本」模块定义", "Object Script module definition was not found"));
    return;
  }
  const inst = makeInstance(def);
  inst.values["script"] = name;
  inst.trigger = "ALWAYS";
  obj.modules.push(inst);
  store.markDirty();
  ok(text(
    `已给「${obj.name || "对象"}」挂上脚本「${name}」`,
    `Attached script "${name}" to "${obj.name || "object"}"`
  ));
  window.dispatchEvent(new CustomEvent("bwe:refresh"));
}

// ---------------- 批量编辑 ----------------

function multiSelectCard(sel: SceneObject[]): HTMLElement {
  const box = el("div", { class: "col" });
  box.appendChild(
    el("div", { class: "hint" }, text(
      `共选中 ${sel.length} 个对象。下面这些改动会同时作用到全部选中对象。`,
      `${sel.length} objects selected. The actions below apply to all selected objects.`
    ))
  );

  const row1 = el("div", { class: "row tight" });
  row1.appendChild(
    button(text("全部显示", "Show All"), () => {
      for (const o of sel) o.visible = true;
      store.markDirty();
      ok(text(`已显示 ${sel.length} 个对象`, `Shown ${sel.length} objects`));
      window.dispatchEvent(new CustomEvent("bwe:repaint"));
    }, { size: "sm" })
  );
  row1.appendChild(
    button(text("全部隐藏", "Hide All"), () => {
      for (const o of sel) o.visible = false;
      store.markDirty();
      ok(text(`已隐藏 ${sel.length} 个对象`, `Hidden ${sel.length} objects`));
      window.dispatchEvent(new CustomEvent("bwe:repaint"));
    }, { size: "sm" })
  );
  box.appendChild(row1);

  const row2 = el("div", { class: "row tight" });
  row2.appendChild(
    button(text("纵向对齐", "Align X"), () => {
      const x = sel[0].x;
      for (const o of sel) o.x = x;
      store.markDirty();
      ok(text("已按第一个对象的 X 对齐", "Aligned X to the first object"));
      window.dispatchEvent(new CustomEvent("bwe:repaint"));
    }, { size: "sm" })
  );
  row2.appendChild(
    button(text("横向对齐", "Align Y"), () => {
      const y = sel[0].y;
      for (const o of sel) o.y = y;
      store.markDirty();
      ok(text("已按第一个对象的 Y 对齐", "Aligned Y to the first object"));
      window.dispatchEvent(new CustomEvent("bwe:repaint"));
    }, { size: "sm" })
  );
  row2.appendChild(
    button(text("按行列排布", "Arrange in Column"), () => {
      const t = store.project?.tileSize ?? 32;
      sel.forEach((o, i) => {
        o.x = sel[0].x;
        o.y = sel[0].y + i * t;
      });
      store.markDirty();
      ok(text("已按纵向一格间距排开", "Arranged vertically at one-tile spacing"));
      window.dispatchEvent(new CustomEvent("bwe:repaint"));
    }, { size: "sm" })
  );
  box.appendChild(row2);

  const row3 = el("div", { class: "row tight" });
  row3.appendChild(
    button(text("一起加模块", "Add Module to All"), () => {
      info(text(
        "去左栏「模块」页，对着积木点右键可以选「加到全部选中对象」",
        "Open Modules in the sidebar, then right-click a module and choose Add to All Selected Objects"
      ));
      window.dispatchEvent(new CustomEvent("bwe:open-modules"));
    }, { size: "sm", iconPath: I.plus })
  );
  row3.appendChild(
    button(text("全部删除", "Delete All"), () => {
      void confirmDialog(
        text(`删除 ${sel.length} 个对象？`, `Delete ${sel.length} objects?`),
        text("这一步不能撤销。", "This cannot be undone."),
        text("全部删除", "Delete All"),
        true
      ).then((yes) => {
        if (!yes || !store.scene) return;
        const kill = new Set(sel);
        store.scene.objects = store.scene.objects.filter((o) => !kill.has(o));
        store.clearSelection();
        store.markDirty();
        ok(text(`已删除 ${kill.size} 个对象`, `Deleted ${kill.size} objects`));
        window.dispatchEvent(new CustomEvent("bwe:repaint"));
      });
    }, { size: "sm", variant: "danger", iconPath: I.trash })
  );
  box.appendChild(row3);

  return cardBox(text(`批量编辑 ${sel.length} 个对象`, `Edit ${sel.length} Objects`), box);
}

/** 统一卡片外壳（与 CSS 的 .card 对应）。 */
function cardBox(title: string, body: HTMLElement, iconPath?: string): HTMLElement {
  const card = el("div", { class: "card" });
  const head = el("header");
  if (iconPath) {
    const ns = "http://www.w3.org/2000/svg";
    const s = document.createElementNS(ns, "svg");
    s.setAttribute("viewBox", "0 0 24 24");
    s.setAttribute("width", "14");
    s.setAttribute("height", "14");
    s.setAttribute("fill", "none");
    s.setAttribute("stroke", "currentColor");
    s.setAttribute("stroke-width", "1.8");
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", iconPath);
    s.appendChild(p);
    head.appendChild(s);
  }
  head.appendChild(el("span", null, title));
  card.appendChild(head);
  card.appendChild(el("div", { class: "body" }, body));
  return card;
}
