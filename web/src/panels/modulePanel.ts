/**
 * 模块库面板（左栏「模块」页）。
 *
 * 两个区，从上到下：
 *   规则包 Packs —— 已经调好的一整组积木（拼接结果）。脱到对象上整包生效，
 *                   这是"模块组合/拼接"给用户的入口。
 *   所有积木 Modules —— 单个模块的货架，按八类分组。
 *
 * 货架上只回答"这块是干什么的"；参数在独立的「模块编辑器」里调
 * （选中对象后点工具栏「模块」，或按 M）。
 */

import type { ModuleCategoryId, ModuleDef, RulePack } from "../core/model.ts";
import { MODULE_CATEGORIES, categoryOf, searchModules, makeInstance, moduleDef } from "../data/modules.ts";
import { applyPack, packFromModules, packIssues, packSummary } from "../data/packs.ts";
import { store } from "../core/store.ts";
import { el, input, button, emptyState } from "../core/dom.ts";
import { I } from "../ui/icons.ts";
import { info, warn, ok, error, contextMenu, modal, confirmDialog } from "../ui/toast.ts";
import { categoryBlurb, categoryLabel, kindName, moduleBlurb, moduleDetail, moduleTitle } from "../ui/terms.ts";
import { text } from "../core/i18n.ts";

let searchText = "";
let filterCat: ModuleCategoryId | null = null;

export function renderModulePanel(host: HTMLElement): void {
  host.replaceChildren();
  const wrap = el("div", { class: "col" });
  wrap.style.padding = "10px";

  // ---------- 规则包区 ----------
  const packHead = el("div", { class: "row" });
  packHead.appendChild(el("div", { class: "group-label" }, text(
    `规则包 Packs（${store.project?.packs.length ?? 0}）`,
    `Rule Packs (${store.project?.packs.length ?? 0})`
  )));
  packHead.appendChild(el("div", { class: "spacer" }));
  packHead.appendChild(
    button(text("把当前对象打包", "Pack Current Object"), () => packSelected(), {
      size: "sm",
      iconPath: I.pack,
      title: text(
        "把选中对象的全部模块存成一个包，之后可以一键套到别的对象上",
        "Save all modules from the selected object as a reusable rule pack"
      )
    })
  );
  wrap.appendChild(packHead);
  wrap.appendChild(
    el(
      "div",
      { class: "hint" },
      text(
        "包 = 一整组调好的积木。拖到画布上的对象，或双击套到当前选中对象。",
        "A pack is a tuned set of modules. Drag it onto an object on the canvas, or double-click to apply it to the current selection."
      )
    )
  );

  const packBox = el("div", { class: "col" });
  packBox.style.marginTop = "6px";
  renderPacks(packBox);
  wrap.appendChild(packBox);

  // ---------- 所有积木 ----------
  const modHead = el("div", { class: "row" });
  modHead.appendChild(el("div", { class: "group-label" }, text("所有积木 Modules", "All Modules")));
  modHead.appendChild(el("div", { class: "spacer" }));
  wrap.appendChild(modHead);

  const s = input(searchText, {
    placeholder: text("搜索模块：移动 / 点击 / 范围 / 血量…", "Search modules: movement, click, range, health…"),
    onChange: (v) => {
      searchText = v;
      renderList(listBox);
    }
  });
  wrap.appendChild(s);

  const chips = el("div", { class: "row tight wrap" });
  chips.style.marginTop = "8px";
  const allChip = el("button", { type: "button", class: "btn sm" + (filterCat === null ? " primary" : " ghost") }, text("全部", "All"));
  allChip.addEventListener("click", () => {
    filterCat = null;
    refreshChips();
    renderList(listBox);
  });
  chips.appendChild(allChip);
  for (const c of MODULE_CATEGORIES) {
    const b = el("button", { type: "button", class: "btn sm" + (filterCat === c.id ? " primary" : " ghost") }, categoryLabel(c.id));
    b.title = `${categoryLabel(c.id)} | ${categoryBlurb(c.id)}`;
    b.dataset.cat = c.id;
    b.addEventListener("click", () => {
      filterCat = filterCat === c.id ? null : c.id;
      refreshChips();
      renderList(listBox);
    });
    chips.appendChild(b);
  }
  wrap.appendChild(chips);

  const listBox = el("div", { class: "col" });
  listBox.style.marginTop = "10px";
  listBox.style.gap = "0";
  wrap.appendChild(listBox);
  host.appendChild(wrap);

  renderList(listBox);

  function refreshChips(): void {
    for (const b of Array.from(chips.children) as HTMLButtonElement[]) {
      if (b === allChip) {
        b.className = "btn sm" + (filterCat === null ? " primary" : " ghost");
        continue;
      }
      const on = b.dataset.cat === filterCat;
      b.className = "btn sm" + (on ? " primary" : " ghost");
    }
  }
}

// ---------------- 规则包 ----------------

function renderPacks(box: HTMLElement): void {
  box.replaceChildren();
  if (!store.project) return;
  const packs = store.project.packs;
  if (!packs.length) {
    box.appendChild(
      emptyState(
        I.pack,
        text("还没有自己的规则包", "No custom rule packs yet"),
        text(
          "先在某个对象上调好一组积木，然后点上面的「把当前对象打包」。下面这些是内置模板，可以直接用。",
          "Tune a set of modules on an object, then click Pack Current Object above. Built-in templates are available below."
        ),
        button(text("载入内置模板", "Load Built-in Templates"), () => loadTemplates(), { size: "sm", variant: "primary" })
      )
    );
    return;
  }
  for (const p of packs) {
    box.appendChild(packCard(p));
  }
}

function packCard(pack: RulePack): HTMLElement {
  const card = el("div", { class: "mod-card open" });
  card.style.setProperty("--cat-color", "var(--cat-dialogue)");

  const head = el("div", { class: "mod-head" });
  head.appendChild(el("span", { class: "t" }, pack.name));
  head.appendChild(el("div", { class: "spacer" }));
  card.appendChild(head);

  const body = el("div", { class: "mod-body" });
  body.appendChild(el("div", { class: "blurb" }, pack.blurb || packSummary(pack)));

  // 包内积木清单
  const list = el("div", { class: "col" });
  list.style.gap = "2px";
  for (const m of pack.modules) {
    const def = moduleDef(m.defId);
    const row = el("div", { class: "hint" }, `· ${def ? moduleTitle(def) : text(`未知模块 ${m.defId}`, `Unknown module ${m.defId}`)}`);
    if (def) row.title = `${moduleTitle(def)}${text(`（${def.code}）`, "")}`;
    list.appendChild(row);
  }
  body.appendChild(list);

  const issues = packIssues(pack);
  for (const it of issues) {
    const w = el("div", { class: "hint", style: { color: "var(--warn)" } }, `⚠ ${it}`);
    body.appendChild(w);
  }

  const acts = el("div", { class: "mod-actions" });
  acts.appendChild(
    button(text("套到选中对象", "Apply to Selection"), () => applyToSelection(pack), {
      size: "sm",
      variant: "primary",
      iconPath: I.check,
      disabled: !store.selection.length
    })
  );
  acts.appendChild(
    button(text("改名", "Rename"), () => renamePack(pack), { size: "sm", variant: "ghost" })
  );
  acts.appendChild(el("div", { class: "spacer" }));
  acts.appendChild(
    button(text("删除", "Delete"), () => void deletePack(pack), { size: "sm", variant: "ghost", iconPath: I.trash })
  );
  body.appendChild(acts);
  card.appendChild(body);

  // 拖到画布上整包生效
  card.draggable = true;
  card.addEventListener("dragstart", (e) => {
    const dt = (e as DragEvent).dataTransfer;
    if (!dt) return;
    dt.setData("application/x-bwe-pack", pack.id);
    dt.setData("text/plain", pack.id);
    dt.effectAllowed = "copy";
  });
  card.addEventListener("dblclick", () => applyToSelection(pack));
  card.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    contextMenu(e.clientX, e.clientY, [
      { label: text("套到选中对象", "Apply to Selection"), onClick: () => applyToSelection(pack), disabled: !store.selection.length },
      { label: text("套到当前场景所有同类对象", "Apply to All Same-Type Objects"), onClick: () => applyToSameKind(pack) },
      { divider: true },
      { label: text("改名", "Rename"), onClick: () => renamePack(pack) },
      { label: text("复制一份", "Duplicate"), onClick: () => duplicatePack(pack) },
      { label: text("删除", "Delete"), onClick: () => void deletePack(pack) }
    ]);
  });
  return card;
}

function applyToSelection(pack: RulePack): void {
  if (!store.selection.length) {
    warn(text("先在画布上选一个对象", "Select an object on the canvas first"));
    return;
  }
  let added = 0;
  let overwritten = 0;
  for (const o of store.selection) {
    const r = applyPack(o.id, pack);
    if (r) {
      added += r.added;
      overwritten += r.overwritten;
    }
  }
  const parts = [text(`新增 ${added} 块积木`, `added ${added} modules`)];
  if (overwritten) parts.push(text(`覆盖 ${overwritten} 块同类`, `updated ${overwritten} existing modules`));
  ok(text(
    `已套用「${pack.name}」：${parts.join("，")}`,
    `Applied "${pack.name}": ${parts.join(", ")}`
  ));
  window.dispatchEvent(new CustomEvent("bwe:commit"));
  window.dispatchEvent(new CustomEvent("bwe:refresh"));
}

function applyToSameKind(pack: RulePack): void {
  const scene = store.scene;
  const one = store.single;
  if (!scene || !one) {
    warn(text("先只选中一个对象，再执行这个操作", "Select exactly one object first"));
    return;
  }
  const same = scene.objects.filter((o) => o.kind === one.kind);
  if (same.length <= 1) {
    info(text(
      `场景里没有其他「${one.kind}」类型的对象`,
      `There are no other ${kindName(one.kind)} objects in this scene`
    ));
    return;
  }
  void confirmDialog(
    text(`把「${pack.name}」套到 ${same.length} 个同类对象？`, `Apply "${pack.name}" to ${same.length} objects of the same type?`),
    text("同名模块会被覆盖参数，其余会追加。", "Parameters on matching modules are overwritten; other modules are added."),
    text("套用", "Apply")
  ).then((yes) => {
    if (!yes) return;
    let n = 0;
    for (const o of same) {
      if (applyPack(o.id, pack)) n++;
    }
    ok(text(`已套用到 ${n} 个对象`, `Applied to ${n} objects`));
    window.dispatchEvent(new CustomEvent("bwe:commit"));
    window.dispatchEvent(new CustomEvent("bwe:refresh"));
  });
}

function packSelected(): void {
  const one = store.single;
  if (!one) {
    warn(text("先在画布上只选中一个对象", "Select exactly one object on the canvas first"));
    info(text(
      "打包的作用是：把「这一个对象上的一整套模块」存起来复用",
      "Packing saves the complete set of modules on one object so it can be reused."
    ));
    return;
  }
  if (!one.modules.length) {
    warn(text(`「${one.name}」身上还没有模块`, `"${one.name}" has no modules yet`));
    info(text("先给它加几块积木，再打包", "Add some modules to it before packing"));
    return;
  }
  modal({
    title: text("把当前对象打包", "Pack Current Object"),
    body: () => {
      const box = el("div", { class: "col" });
      box.appendChild(
        el("div", { class: "hint" }, text(
          `将把「${one.name}」身上的 ${one.modules.length} 块积木存成一个规则包。`,
          `Save the ${one.modules.length} modules on "${one.name}" as a rule pack.`
        ))
      );
      const nameField = el("div", { class: "field" });
      nameField.appendChild(el("label", null, text("包名 Name", "Pack Name")));
      const nameI = input(text(`${one.name} 配置`, `${one.name} Config`), {
        hint: text("起个好记的名字，之后一眼能认出来", "Choose a memorable name so it is easy to recognize later")
      });
      nameField.appendChild(nameI);
      box.appendChild(nameField);
      const blurbField = el("div", { class: "field" });
      blurbField.appendChild(el("label", null, text("说明 Description", "Description")));
      const blurbI = input("", { placeholder: text("这个包用来做什么（可留空）", "What is this pack for? (Optional)") });
      blurbField.appendChild(blurbI);
      box.appendChild(blurbField);

      (box as unknown as { __submit?: () => void }).__submit = () => {
        if (!store.project) return;
        const pack = packFromModules(nameI.value.trim() || text(`${one.name} 配置`, `${one.name} Config`), blurbI.value.trim(), one.modules);
        store.project.packs.push(pack);
        store.markDirty();
        ok(text(`已存成规则包「${pack.name}」`, `Saved rule pack "${pack.name}"`));
        window.dispatchEvent(new CustomEvent("bwe:refresh"));
      };
      return box;
    },
    actions: [
      {
        label: text("保存为规则包", "Save as Rule Pack"),
        variant: "primary",
        onClick: (close) => {
          (close as unknown as { __submit?: () => void }).__submit?.();
          close();
        }
      },
      { label: text("取消", "Cancel"), variant: "ghost", onClick: (close) => close() }
    ]
  });
}

function renamePack(pack: RulePack): void {
  modal({
    title: text("重命名规则包", "Rename Rule Pack"),
    body: () => {
      const box = el("div", { class: "col" });
      const nf = el("div", { class: "field" });
      nf.appendChild(el("label", null, text("包名 Name", "Pack Name")));
      const nameI = input(pack.name);
      nf.appendChild(nameI);
      box.appendChild(nf);
      const df = el("div", { class: "field" });
      df.appendChild(el("label", null, text("说明 Description", "Description")));
      const descI = input(pack.blurb);
      df.appendChild(descI);
      box.appendChild(df);
      (box as unknown as { __submit?: () => void }).__submit = () => {
        pack.name = nameI.value.trim() || pack.name;
        pack.blurb = descI.value.trim();
        store.markDirty();
        ok(text("已更新", "Updated"));
        window.dispatchEvent(new CustomEvent("bwe:refresh"));
      };
      return box;
    },
    actions: [
      {
        label: text("保存", "Save"),
        variant: "primary",
        onClick: (close) => {
          (close as unknown as { __submit?: () => void }).__submit?.();
          close();
        }
      },
      { label: text("取消", "Cancel"), variant: "ghost", onClick: (close) => close() }
    ]
  });
}

function duplicatePack(pack: RulePack): void {
  if (!store.project) return;
  const copy: RulePack = JSON.parse(JSON.stringify(pack));
  copy.id = crypto.randomUUID();
  copy.name = pack.name + text(" 副本", " Copy");
  store.project.packs.push(copy);
  store.markDirty();
  ok(text("已复制规则包", "Rule pack duplicated"));
  window.dispatchEvent(new CustomEvent("bwe:refresh"));
}

async function deletePack(pack: RulePack): Promise<void> {
  if (!store.project) return;
  const yes = await confirmDialog(
    text(`删除规则包「${pack.name}」？`, `Delete rule pack "${pack.name}"?`),
    text(
      "已经套到对象上的模块不受影响，只是这个包本身没了。",
      "Modules already applied to objects are unaffected; only this pack is removed."
    ),
    text("删除", "Delete"),
    true
  );
  if (!yes) return;
  store.project.packs = store.project.packs.filter((p) => p.id !== pack.id);
  store.markDirty();
  ok(text("已删除规则包", "Rule pack deleted"));
  window.dispatchEvent(new CustomEvent("bwe:refresh"));
}

function loadTemplates(): void {
  void import("../data/packs.ts").then(({ builtinPacks }) => {
    if (!store.project) return;
    const tpl = builtinPacks();
    for (const p of tpl) {
      if (!store.project.packs.some((x) => x.name === p.name)) store.project.packs.push(p);
    }
    store.markDirty();
    ok(text(`已载入 ${tpl.length} 个内置模板`, `Loaded ${tpl.length} built-in templates`));
    window.dispatchEvent(new CustomEvent("bwe:refresh"));
  });
}

// ---------------- 所有积木 ----------------

function renderList(box: HTMLElement): void {
  box.replaceChildren();
  const q = searchText.trim();

  if (q) {
    const found = searchModules(q).filter((m) => !filterCat || m.category === filterCat);
    if (!found.length) {
      box.appendChild(emptyState(
        I.search,
        text("没有匹配的模块", "No matching modules"),
        text("换个词试试，比如「移动」「点击」「范围」「血量」。", "Try a different keyword such as movement, click, range, or health.")
      ));
      return;
    }
    for (const m of found) box.appendChild(moduleRow(m));
    return;
  }

  for (const cat of MODULE_CATEGORIES) {
    if (filterCat && filterCat !== cat.id) continue;
    const list = searchModules("").filter((m) => m.category === cat.id);
    if (!list.length) continue;
    const label = el("div", { class: "group-label" }, categoryLabel(cat.id));
    label.style.setProperty("--cat-color", cat.color);
    box.appendChild(label);
    const sub = el("div", { class: "hint" }, categoryBlurb(cat.id));
    sub.style.marginBottom = "6px";
    box.appendChild(sub);
    for (const m of list) box.appendChild(moduleRow(m));
    box.appendChild(el("div", { style: { height: "6px" } }));
  }
}

function moduleRow(def: ModuleDef): HTMLElement {
  const cat = categoryOf(def.category);
  const row = el("div", { class: "module-row" });
  row.style.setProperty("--cat-color", cat.color);
  row.appendChild(el("div", { class: "t" }, moduleTitle(def)));
  row.appendChild(el("div", { class: "d" }, moduleBlurb(def)));
  row.title = `${moduleTitle(def)}${text(`（${def.code}）`, "")}\n${moduleDetail(def)}`;

  row.draggable = true;
  row.addEventListener("dragstart", (e) => {
    const dt = (e as DragEvent).dataTransfer;
    if (!dt) return;
    dt.setData("application/x-bwe-module", def.id);
    dt.setData("text/plain", def.id);
    dt.effectAllowed = "copy";
  });

  const attach = (toAll: boolean) => {
    if (!store.selection.length) {
      warn(text("先在画布上选一个对象，再加模块", "Select an object on the canvas before adding a module"));
      info(text("模块是加在对象身上的：先点中一个角色或物件", "Modules are attached to objects: select an actor or object first"));
      return;
    }
    const targets = toAll ? store.selection : [store.selection[0]];
    for (const o of targets) {
      o.modules.push(makeInstance(def));
    }
    store.markDirty();
    ok(text(
      `已给 ${targets.length} 个对象加上「${def.title}」`,
      `Added "${moduleTitle(def)}" to ${targets.length} objects`
    ));
    window.dispatchEvent(new CustomEvent("bwe:commit"));
    window.dispatchEvent(new CustomEvent("bwe:refresh"));
  };

  row.addEventListener("dblclick", () => attach(false));
  row.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    contextMenu(e.clientX, e.clientY, [
      { label: text("加到第一个选中对象", "Add to First Selected Object"), onClick: () => attach(false) },
      { label: text("加到全部选中对象", "Add to All Selected Objects"), onClick: () => attach(true), disabled: store.selection.length < 2 },
      { divider: true },
      { label: text(`类别：${cat.label}`, `Category: ${categoryLabel(cat.id)}`), disabled: true },
      { label: def.code, disabled: true }
    ]);
  });
  return row;
}

void error;
