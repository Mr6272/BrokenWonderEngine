/**
 * 命令注册表。
 *
 * 为什么要集中一处：同一个动作现在有三个入口 —— 顶栏菜单、快捷键、命令面板。
 * 如果三处各写一份，加一个命令就要改三个文件，而且很容易出现"菜单里有、
 * 快捷键没有"或者"快捷键和对菜单的文案不一致"。
 *
 * 这里只描述「有哪些命令、叫什么、快捷键是什么、跑起来做什么」；
 * 具体实现由 Editor 在构造时注册（命令要访问 canvas / 面板 / 工程，注册表本身不持有这些）。
 *
 * 纪律：
 *   1. id 用 kebab-case 且全应用唯一（命令面板、测试、未来的宏都靠它定位）；
   2. when 判断"现在能不能用"：不可用的命令在命令面板里灰显而不是消失
 *      —— 用户需要知道"这个东西存在，只是现在条件不满足"；
 *   3. 菜单分组与命令面板共用同一份描述，不重复写文案。
 */

import type { IconName } from "./icons.ts";
import { isEnglish } from "../core/i18n.ts";

export interface Command {
  /** 唯一 id，kebab-case */
  id: string;
  /** 中文标题（命令面板与菜单共用） */
  title: string;
  /** 右侧显示的快捷键文本，例如 "Ctrl+S"；没有绑定就留空 */
  key?: string;
  /** 命令面板里的分组标题（文件 / 编辑 / 视图 / 工程 / AI…） */
  group: string;
  /** 给用户看的补充说明（命令面板里作为副标题，菜单里作为 hint） */
  hint?: string;
  icon?: IconName;
  /** 不可见命令（例如内部刷新）不进命令面板 */
  hidden?: boolean;
  /** 返回 false 表示当前不可用（命令面板灰显） */
  enabled?: () => boolean;
  run: () => void;
}

const registry = new Map<string, Command>();

/** 英文展示层。id / key / icon / 行为保持不变，命令面板与原生菜单共用同一份翻译。 */
const COMMAND_EN: Record<string, { title: string; group: string; hint?: string }> = {
  "file.new": { title: "New Project", group: "File", hint: "Start from an empty project" },
  "file.open": { title: "Open Project…", group: "File", hint: "Choose a .bwproj file" },
  "file.save": { title: "Save", group: "File", hint: "Write changes to the current project" },
  "file.saveAs": { title: "Save As (copy .bwproj)", group: "File", hint: "Download a copy of the current project" },
  "edit.undo": { title: "Undo", group: "Edit" },
  "edit.redo": { title: "Redo", group: "Edit" },
  "edit.duplicate": { title: "Duplicate Selected Object", group: "Edit" },
  "edit.delete": { title: "Delete Selected Object", group: "Edit" },
  "edit.moduleEditor": { title: "Open Module Editor", group: "Edit", hint: "Open the module workbench for the single selected object" },
  "view.fit": { title: "Fit Selection / Whole Map", group: "View", hint: "Frame the selection, or show the entire map when nothing is selected" },
  "view.fitAll": { title: "Zoom to Fit Map (ignore selection)", group: "View" },
  "view.toggleViewport": { title: "Toggle Runtime Viewport", group: "View", hint: "Show the 1280×720 window area used by the exported game" },
  "view.zoom100": { title: "Zoom 100%", group: "View" },
  "view.toggleGrid": { title: "Toggle Grid", group: "View" },
  "view.toggleColliders": { title: "Toggle Colliders", group: "View" },
  "view.toggleNames": { title: "Toggle Object Names", group: "View" },
  "view.sidebar": { title: "Toggle Sidebar", group: "View" },
  "view.panel": { title: "Toggle Bottom Panel", group: "View" },
  "view.problems": { title: "Show Problems Panel", group: "View" },
  "view.output": { title: "Show Output Panel", group: "View" },
  "view.commandPalette": { title: "Command Palette", group: "View" },
  "view.toggleLighting": { title: "Toggle Lighting Preview", group: "View", hint: "Editor-only approximation; project data and exports are unchanged" },
  "light.panel": { title: "Lighting Panel", group: "Lighting", hint: "2D lighting master switch, bake options, and light list" },
  "light.bake": { title: "Bake Lighting", group: "Lighting", hint: "Bake this scene's lighting into a project texture used by export and runtime" },
  "light.add": { title: "Add Light at View Center", group: "Lighting", hint: "Add a warm point light with radius 140, then tune it in the right sidebar" },
  "project.settings": { title: "Project Settings", group: "Project" },
  "project.package": { title: "Package for BWE (Windows EXE)…", group: "Project", hint: "Requires the local service or the desktop app" },
  "project.playtest": { title: "Playtest Current Project", group: "Project", hint: "Run JS diagnostics, then launch a real Java window locally" },
  "project.exportWeb": { title: "Export Web Game", group: "Project", hint: "Build a static WebGL2 game package with manifest and integrity checks" },
  "edit.prefabs": { title: "Prefabs Panel…", group: "Project" },
  "project.newExample": { title: "New Example Project", group: "Project", hint: "Includes a player, enemy, crate, and trigger zone" },
  "project.example.minesweeper": { title: "Minesweeper Example (.bwproj)", group: "Project" },
  "project.example.dressup": { title: "Dress-Up Example (.bwproj)", group: "Project" },
  "project.example.topdown": { title: "Top-Down JS Example (.bwproj)", group: "Project" },
  "project.example.emergence": { title: "Emergence Sandbox Example (.bwproj)", group: "Project" },
  "project.example.vampire": { title: "Vampire Survivors Example (.bwproj)", group: "Project" },
  "project.example.lighting": { title: "2D Lighting Example (.bwproj)", group: "Project", hint: "Point lights, spot lights, occlusion, and one-click baking" },
  "project.example.alienShooter": { title: "Alien Shooter Example (.bwproj)", group: "Project", hint: "WASD, mouse aim, hold-to-fire, explosive barrels, and breakable walls" },
  "script.open": { title: "Open Script Editor", group: "Scripts" },
  "script.jsApi": { title: "JS Scripting API Reference", group: "Scripts" },
  "script.goToProblems": { title: "View Problems", group: "Scripts" },
  "ai.focus": { title: "AI: Enter / Exit AI Workspace", group: "AI", hint: "Expand AI across the workspace and restore the previous layout when exiting" },
  "ai.explainError": { title: "AI: Explain Current Error", group: "AI", hint: "Includes diagnostics and the current script" },
  "ai.editScript": { title: "AI: Edit This Script", group: "AI", hint: "AI edits the script directly; Ctrl+Z can undo the result" },
  "ai.sceneReview": { title: "AI: Review Current Scene", group: "AI", hint: "Sends a project summary, not raw project data" },
  "ai.reset": { title: "AI: Reset Conversation", group: "AI" },
  "project.quickRunStop": { title: "Stop Playtest", group: "Project" },
  "project.reveal": { title: "Reveal Project in File Manager", group: "Project" },
  "script.openInVscode": { title: "Open Current Script in VS Code", group: "Scripts" },
  "script.checkAll": { title: "Check All JS Scripts", group: "Scripts" },
  "help.quickStart": { title: "Quick Start", group: "Help" },
  "help.modules": { title: "Module Reference", group: "Help" },
  "help.jsApi": { title: "JS Scripting API Reference", group: "Help", hint: "Search bwe APIs in the Scripts panel and insert one at the cursor" },
  "help.about": { title: "About BWE Studio", group: "Help" }
};

function localizeCommand(c: Command): Command {
  if (!isEnglish()) return c;
  const en = COMMAND_EN[c.id];
  return en ? { ...c, title: en.title, group: en.group, hint: en.hint ?? c.hint } : c;
}

export function registerCommands(list: Command[]): void {
  for (const c of list) registry.set(c.id, c);
}

export function allCommands(): Command[] {
  return Array.from(registry.values()).filter((c) => !c.hidden).map(localizeCommand);
}

export function commandById(id: string): Command | undefined {
  const command = registry.get(id);
  return command ? localizeCommand(command) : undefined;
}

/** 按 id 执行；返回 false 表示命令不存在或当前不可用（调用方可以据此提示）。 */
export function runCommand(id: string): boolean {
  const c = registry.get(id);
  if (!c) return false;
  if (c.enabled && !c.enabled()) return false;
  try {
    c.run();
    return true;
  } catch (e) {
    // 命令里抛错不能带走整个编辑器：转到控制台，界面照常可用
    console.error(`[command:${id}]`, e);
    return false;
  }
}

/** 命令面板用的分组顺序（没列出的分组排在最后）。 */
const GROUP_ORDER = ["文件", "编辑", "视图", "工程", "剧本", "AI", "帮助"];
const GROUP_ORDER_EN = ["File", "Edit", "View", "Project", "Scripts", "AI", "Help"];

export function commandsByGroup(): { group: string; commands: Command[] }[] {
  const map = new Map<string, Command[]>();
  for (const c of allCommands()) {
    const arr = map.get(c.group);
    if (arr) arr.push(c);
    else map.set(c.group, [c]);
  }
  const out: { group: string; commands: Command[] }[] = [];
  for (const g of isEnglish() ? GROUP_ORDER_EN : GROUP_ORDER) {
    const arr = map.get(g);
    if (arr) {
      out.push({ group: g, commands: arr });
      map.delete(g);
    }
  }
  for (const [g, arr] of map) out.push({ group: g, commands: arr });
  return out;
}

/**
 * 命令面板的模糊过滤。
 *
 * 打分规则（简单到可预期，不引入模糊匹配库）：
 *   完全匹配标题 > 标题前缀 > 标题包含 > id 包含 > hint 包含。
 * 空格分隔的多关键词全部命中才算匹配（"保存 工程"能筛出「保存工程」）。
 */
export function filterCommands(query: string): Command[] {
  const q = query.trim().toLowerCase();
  const all = allCommands();
  if (!q) return all;

  const terms = q.split(/\s+/).filter(Boolean);
  const scored: { c: Command; score: number }[] = [];

  for (const c of all) {
    const title = c.title.toLowerCase();
    const raw = registry.get(c.id);
    const id = c.id.toLowerCase();
    const hint = (c.hint ?? "").toLowerCase();
    const key = (c.key ?? "").toLowerCase();
    const haystack = [
      title, id, hint, key, c.group.toLowerCase(),
      raw?.title.toLowerCase() ?? "", raw?.group.toLowerCase() ?? "", raw?.hint?.toLowerCase() ?? ""
    ].join(" ");

    // 多关键词：每个词都要在 haystack 里出现
    if (!terms.every((t) => haystack.includes(t))) continue;

    let score = 0;
    const first = terms[0];
    if (title === first) score = 100;
    else if (title.startsWith(first)) score = 80;
    else if (title.includes(first)) score = 60;
    else if (id.includes(first)) score = 40;
    else if (key.includes(first)) score = 30;
    else score = 20;
    // 短标题优先：同样命中时，用户更可能在找"保存"而不是"另存为并下载"
    score -= Math.min(8, Math.max(0, title.length - 4));
    scored.push({ c, score });
  }

  scored.sort((a, b) => b.score - a.score || a.c.title.localeCompare(b.c.title));
  return scored.map((s) => s.c);
}

/**
 * 菜单项构造：从命令 id 列表生成 contextMenu 能吃的条目。
 * 菜单与命令面板共用同一份 title / key / hint，文案不会分叉。
 */
export function menuItemsFrom(ids: string[], opts: { withDividers?: boolean } = {}): {
  label?: string;
  key?: string;
  hint?: string;
  disabled?: boolean;
  divider?: boolean;
  onClick?: () => void;
}[] {
  const out: { label?: string; key?: string; hint?: string; disabled?: boolean; divider?: boolean; onClick?: () => void }[] = [];
  for (const id of ids) {
    if (id === "-") {
      if (opts.withDividers !== false) out.push({ divider: true });
      continue;
    }
    const c = registry.get(id);
    if (!c) continue;
    const shown = localizeCommand(c);
    const usable = !(shown.enabled && !shown.enabled());
    out.push({
      label: shown.title,
      key: shown.key,
      hint: shown.hint,
      disabled: !usable,
      onClick: () => runCommand(id)
    });
  }
  return out;
}
