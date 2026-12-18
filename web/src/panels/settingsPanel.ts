/**
 * 工程设置与账号面板。
 *
 * 放在左栏最后一页：这里的东西不常改，但每次新建工程都要看一眼
 * （格子尺寸决定整张地图的尺度，改晚了所有对象的位置都要重摆）。
 */

import { store } from "../core/store.ts";
import { invalidateCanvasPalette } from "../ui/palette.ts";
import { Session, PLANS, planName, planTierName } from "../account/session.ts";
import { el, input, button, select, fieldRow } from "../core/dom.ts";
import { I } from "../ui/icons.ts";
import { info, ok, warn } from "../ui/toast.ts";
import { cleanupAssets, downloadProject } from "../app/project.ts";
import { openBwePackager } from "../app/packageBwe.ts";
import { getLanguage, normalizeLanguage, persistLanguageToHost, setLanguage, text } from "../core/i18n.ts";

export function renderSettingsPanel(host: HTMLElement): void {
  host.replaceChildren();
  const wrap = el("div", { class: "col" });
  wrap.style.padding = "10px";

  // ---- 语言 Language ----
  // 放在工程判断之前：没有打开工程时也必须能切换界面语言。
  wrap.appendChild(el("div", { class: "group-label" }, text("语言 Language", "Language")));
  const languageSel = select(
    [
      { value: "zh-CN", label: "简体中文" },
      { value: "en", label: "English" }
    ],
    getLanguage(),
    {
      onChange: (v) => {
        const next = normalizeLanguage(v);
        if (next === getLanguage()) return;
        setLanguage(next);
        void persistLanguageToHost(next).finally(() => window.location.reload());
      }
    }
  );
  wrap.appendChild(
    fieldRow(
      text("界面语言 Interface Language", "Interface Language"),
      languageSel,
      text("切换后会重新加载编辑器", "The editor reloads after switching languages")
    )
  );

  const p = store.project;
  if (!p) {
    wrap.appendChild(el("div", { class: "hint" }, text("还没有打开工程", "No project is open")));
    host.appendChild(wrap);
    return;
  }

  // ---- 工程 ----
  wrap.appendChild(el("div", { class: "group-label" }, text("工程 Project", "Project")));

  const nameI = input(p.name, {
    onChange: (v) => {
      const t = v.trim();
      if (t) {
        p.name = t;
        store.markDirty();
        store.emitProject();
      }
    }
  });
  wrap.appendChild(fieldRow(text("工程名 Name", "Project Name"), nameI));

  const authorI = input(p.author ?? "", {
    onChange: (v) => {
      p.author = v;
      store.markDirty();
    }
  });
  wrap.appendChild(fieldRow(text("作者 Author", "Author"), authorI));

  const tileI = input(String(p.tileSize), {
    numeric: true,
    hint: text(
      "一格多少像素。俯视角常用 16 / 32 / 48，改这个会影响全部对象的尺度感",
      "Pixels per tile. Top-down projects commonly use 16 / 32 / 48; changing this scales the whole map"
    ),
    onChange: (v) => {
      const n = Math.max(4, Math.min(256, Number(v) || p.tileSize));
      p.tileSize = n;
      store.markDirty();
      window.dispatchEvent(new CustomEvent("bwe:repaint"));
    }
  });
  wrap.appendChild(fieldRow(text("格子尺寸 Tile Size", "Tile Size"), tileI, text("像素，决定整张地图的尺度", "Pixels; defines the scale of the entire map")));

  const gwI = input(String(p.gridW), {
    numeric: true,
    onChange: (v) => {
      p.gridW = Math.max(4, Math.min(500, Number(v) || p.gridW));
      store.markDirty();
    }
  });
  wrap.appendChild(fieldRow(text("默认地图宽 Width", "Default Map Width"), gwI, text("新建场景时使用的宽度（格）", "Width in tiles for new scenes")));

  const ghI = input(String(p.gridH), {
    numeric: true,
    onChange: (v) => {
      p.gridH = Math.max(4, Math.min(500, Number(v) || p.gridH));
      store.markDirty();
    }
  });
  wrap.appendChild(fieldRow(text("默认地图高 Height", "Default Map Height"), ghI, text("新建场景时使用的高度（格）", "Height in tiles for new scenes")));

  const volI = input(String(p.masterVolume), {
    numeric: true,
    onChange: (v) => {
      const n = Math.max(0, Math.min(1, Number(v) || 0));
      p.masterVolume = n;
      store.markDirty();
    }
  });
  wrap.appendChild(fieldRow(text("主音量 Master Volume", "Master Volume"), volI, text("0 到 1", "0 to 1")));

  wrap.appendChild(
    el(
      "div",
      { class: "hint" },
      text(
        `当前工程：${p.scenes.length} 张地图　${p.assets.length} 个素材　${Object.keys(p.scripts).length} 段剧本　${p.packs.length} 个规则包`,
        `Current project: ${p.scenes.length} maps · ${p.assets.length} assets · ${Object.keys(p.scripts).length} scripts · ${p.packs.length} rule packs`
      )
    )
  );

  // ---- 导出 ----
  wrap.appendChild(el("div", { class: "group-label" }, text("导出 Export", "Export")));
  const expRow = el("div", { class: "row tight" });
  expRow.appendChild(
    button(text("导出 .bwproj", "Export .bwproj"), () => downloadProject(), {
      size: "sm",
      iconPath: I.exportImg,
      title: text("下载工程文件，可拷给同事或用桌面版打开", "Download the project file to share or open in the desktop app")
    })
  );
  expRow.appendChild(
    button(text("导出 Web 游戏包", "Export Web Game"), () => void openBwePackager("web"), {
      size: "sm",
      iconPath: I.play,
      title: text("生成可上传到网页的自包含游戏包", "Build a self-contained WebGL2 game package for static hosting")
    })
  );
  wrap.appendChild(expRow);
  const packRow = el("div", { class: "row tight" });
  packRow.appendChild(
    button(text("打包到 BWE（Windows EXE）…", "Package for BWE (Windows EXE)…"), () => void openBwePackager(), {
      size: "sm",
      variant: "primary",
      iconPath: I.exportImg,
      title: text("调用本机 jpackage 生成含 exe 的 Windows 应用包", "Use local jpackage to build a Windows app package with an EXE")
    })
  );
  wrap.appendChild(packRow);

  // ---- 账号与订阅 ----
  wrap.appendChild(el("div", { class: "group-label" }, text("账号与订阅 Account", "Account")));

  if (Session.loggedIn()) {
    const a = Session.currentUser();
    const plan = Session.plan();
    wrap.appendChild(el("div", { class: "hint" }, text(`已登录：${a?.displayName ?? ""}（${a?.email ?? ""}）`, `Signed in: ${a?.displayName ?? ""} (${a?.email ?? ""})`)));
    wrap.appendChild(el("div", { class: "hint" }, text(`订阅计划：${plan.cn}`, `Subscription plan: ${planName(plan)}`)));
    const row = el("div", { class: "row tight" });
    row.appendChild(button(text("查看订阅计划", "View Plans"), () => Session.openPlansDialog(), { size: "sm", variant: "primary", iconPath: I.crown }));
    row.appendChild(
      button(text("退出登录", "Sign Out"), () => {
        Session.logout();
        ok(text("已退出登录", "Signed out"));
        window.dispatchEvent(new CustomEvent("bwe:refresh"));
      }, { size: "sm", variant: "ghost" })
    );
    wrap.appendChild(row);
  } else {
    wrap.appendChild(
      el(
        "div",
        { class: "hint" },
        text(
          "不登录也能完整使用全部编辑功能。登录只用于同步订阅计划与团队素材库。",
          "Every editing feature works without signing in. Accounts are only used for plan sync and team asset libraries."
        )
      )
    );
    const row = el("div", { class: "row tight" });
    row.appendChild(button(text("登录 / 注册", "Sign In / Register"), () => Session.openLoginDialog(), { size: "sm", variant: "primary", iconPath: I.account }));
    row.appendChild(button(text("查看订阅计划", "View Plans"), () => Session.openPlansDialog(), { size: "sm", iconPath: I.crown }));
    wrap.appendChild(row);
  }

  wrap.appendChild(
    el(
      "div",
      { class: "hint" },
      text(
        `当前可用计划：${PLANS.map(planTierName).join(" / ")}　·　免费版包含全部地图编辑与基础模块`,
        "Available plans: Free / Indie / Studio · The Free plan includes all map editing and core modules"
      )
    )
  );

  // ---- 本地数据 ----
  wrap.appendChild(el("div", { class: "group-label" }, text("本地数据 Data", "Local Data")));
  wrap.appendChild(
    el(
      "div",
      { class: "hint" },
      text(
        "素材与工程保存在你这台机器的浏览器本地（IndexedDB）。清理浏览器数据会一并清掉，重要工程请用「导出 .bwproj」备份。",
        "Assets and projects are stored locally on this machine (IndexedDB in the browser). Clearing browser data removes them, so back up important projects with Export .bwproj."
      )
    )
  );
  wrap.appendChild(
    button(text("清理未使用的素材文件", "Clean Unused Asset Files"), () => void cleanupAssets(), { size: "sm" })
  );

  // ---- 无障碍 ----
  wrap.appendChild(el("div", { class: "group-label" }, text("外观与无障碍 Appearance & Accessibility", "Appearance & Accessibility")));

  const themeSel = select(
    [
      { value: "default", label: text("奶油软科技（默认）", "Cream Soft Tech (Default)") },
      { value: "midnight", label: text("深夜靛蓝", "Midnight Indigo") },
      { value: "high-contrast", label: text("高对比度", "High Contrast") }
    ],
    document.documentElement.classList.contains("theme-high-contrast")
      ? "high-contrast"
      : document.documentElement.classList.contains("theme-midnight")
        ? "midnight"
        : "default",
    {
      onChange: (v) => {
        const rootEl = document.documentElement;
        rootEl.classList.remove("theme-high-contrast", "theme-midnight");
        if (v === "high-contrast") rootEl.classList.add("theme-high-contrast");
        else if (v === "midnight") rootEl.classList.add("theme-midnight");
        try { localStorage.setItem("bwe.theme", v); } catch { /* ignore */ }
        // 画布颜色不经过 CSS 自动更新（Canvas 2D 不认 var()），切主题后必须让缓存失效
        invalidateCanvasPalette();
        window.dispatchEvent(new CustomEvent("bwe:repaint"));
      }
    }
  );
  wrap.appendChild(fieldRow(text("界面主题", "Interface Theme"), themeSel));

  const scaleSel = select(
    [
      { value: "100", label: "100%" },
      { value: "125", label: "125%" },
      { value: "150", label: "150%" }
    ],
    localStorage.getItem("bwe.uiScale") ?? "100",
    {
      onChange: (v) => {
        document.body.style.zoom = `${Number(v) / 100}`;
        try { localStorage.setItem("bwe.uiScale", v); } catch { /* ignore */ }
      }
    }
  );
  wrap.appendChild(fieldRow(text("界面缩放", "Interface Scale"), scaleSel));

  // ---- 快捷键 ----
  wrap.appendChild(el("div", { class: "group-label" }, text("快捷键 Shortcuts", "Shortcuts")));
  const keys = [
    text("V 选择　B 画笔　E 橡皮　Z 触发区　H 抓手", "V Select · B Brush · E Eraser · Z Trigger Area · H Hand"),
    text("F 缩放到整张地图　Ctrl+S 保存　Ctrl+O 打开", "F Fit Map · Ctrl+S Save · Ctrl+O Open"),
    text("Ctrl+Z 撤销　Ctrl+Y 重做　Ctrl+D 复制对象", "Ctrl+Z Undo · Ctrl+Y Redo · Ctrl+D Duplicate"),
    text("空格+拖动 / 右键拖动 / 中键拖动：平移画布", "Space+Drag / Right-drag / Middle-drag: pan canvas"),
    text("滚轮：以光标为锚点缩放", "Wheel: zoom around the cursor"),
    text("方向键 微调 1px　Shift+方向键 走一格", "Arrow keys: nudge 1 px · Shift+Arrow: move one tile"),
    text("Delete 删除选中　Esc 取消当前拖动 / 清空选择", "Delete: remove selection · Esc: cancel drag / clear selection"),
    text("F1 快速上手", "F1: Quick Start")
  ];
  for (const k of keys) wrap.appendChild(el("div", { class: "hint" }, k));

  host.appendChild(wrap);
}

void info;
void warn;
