/**
 * 桌面壳 · 原生菜单（中文）。
 *
 * 菜单项不直接操作渲染侧状态，而是发一条命令字符串（`menu:command`）：
 * 渲染侧本来就有一份「命令 → 动作」表（命令面板用的也是它），
 * 复用同一张表才能保证「菜单点了」和「命令面板搜出来」行为一致。
 *
 * 单独的菜单项（打包 / 试跑 / 打开 VS Code）走同一条通道，命令名与
 * 编辑器内部的动作名对齐：pack / quickrun / open-vscode。
 *
 * 这里不 import electron：模板是纯数据，主进程用 Menu.buildFromTemplate 消费。
 */

/** @typedef {{label:string, command?:string, accelerator?:string, role?:string, type?:string, submenu?:MenuItem[]} } MenuItem */

/**
 * @param {object} opts
 * @param {string[]} [opts.recent]  最近工程路径（会被塞进「文件 → 最近打开」）
 * @param {boolean} [opts.isMac]   macOS 上需要把「退出」放进应用菜单
 * @param {"zh-CN"|"en"} [opts.language] 界面语言；command id 与快捷键不随语言变化
 * @returns {MenuItem[]}
 */
export function buildAppMenu({ recent = [], isMac = false, language = "zh-CN" } = {}) {
  const en = String(language).toLowerCase() === "en";
  const L = (zh, english) => (en ? english : zh);
  const recentItems = recent.length
    ? recent.slice(0, 10).map((path) => ({ label: path, command: `open-recent:${path}` }))
    : [{ label: L("（暂无最近工程）", "(No recent projects)"), command: "menu-noop", enabled: false }];

  const fileMenu = {
    label: L("文件", "File"),
    submenu: [
      { label: L("新建工程", "New Project"), accelerator: "CmdOrCtrl+N", command: "new-project" },
      { label: L("打开工程…", "Open Project…"), accelerator: "CmdOrCtrl+O", command: "open-project" },
      { label: L("打开示例…", "Open Example…"), command: "open-samples" },
      { type: "separator" },
      { label: L("保存", "Save"), accelerator: "CmdOrCtrl+S", command: "save-project" },
      { label: L("另存为…", "Save As…"), accelerator: "CmdOrCtrl+Shift+S", command: "save-project-as" },
      {
        label: L("最近打开", "Recent Projects"),
        submenu: recentItems
      },
      { type: "separator" },
      { label: L("打包到 BWE…", "Package for BWE…"), accelerator: "CmdOrCtrl+B", command: "pack" },
      { label: L("试跑当前工程", "Playtest Current Project"), accelerator: "F6", command: "quickrun" },
      { type: "separator" },
      { label: L("在资源管理器中显示工程", "Reveal Project in File Manager"), command: "reveal-project" },
      { type: "separator" },
      { label: L("退出", "Quit"), role: "quit" }
    ]
  };

  const editMenu = {
    label: L("编辑", "Edit"),
    submenu: [
      { label: L("撤销", "Undo"), role: "undo" },
      { label: L("重做", "Redo"), role: "redo" },
      { type: "separator" },
      { label: L("剪切", "Cut"), role: "cut" },
      { label: L("复制", "Copy"), role: "copy" },
      { label: L("粘贴", "Paste"), role: "paste" },
      { label: L("全选", "Select All"), role: "selectAll" },
      { type: "separator" },
      { label: L("命令面板…", "Command Palette…"), accelerator: "CmdOrCtrl+Shift+P", command: "command-palette" },
      { label: L("查找 / 搜索…", "Find / Search…"), accelerator: "CmdOrCtrl+Shift+F", command: "search-panel" }
    ]
  };

  const viewMenu = {
    label: L("查看", "View"),
    submenu: [
      { label: L("活动栏", "Activity Bar"), accelerator: "CmdOrCtrl+Shift+B", command: "toggle-activity-bar" },
      { label: L("侧边栏", "Sidebar"), accelerator: "CmdOrCtrl+B", command: "toggle-sidebar" },
      { label: L("底部面板", "Bottom Panel"), accelerator: "CmdOrCtrl+J", command: "toggle-panel" },
      { label: L("AI 助手", "AI Assistant"), accelerator: "CmdOrCtrl+Shift+A", command: "toggle-ai-panel" },
      { type: "separator" },
      { label: L("实际大小", "Actual Size"), accelerator: "CmdOrCtrl+0", role: "resetZoom" },
      { label: L("放大", "Zoom In"), accelerator: "CmdOrCtrl+Plus", role: "zoomIn" },
      { label: L("缩小", "Zoom Out"), accelerator: "CmdOrCtrl+-", role: "zoomOut" },
      { type: "separator" },
      { label: L("重新加载", "Reload"), accelerator: "CmdOrCtrl+R", role: "reload" },
      { label: L("切换全屏", "Toggle Full Screen"), accelerator: "F11", role: "togglefullscreen" },
      { label: L("开发者工具", "Developer Tools"), accelerator: "CmdOrCtrl+Shift+I", role: "toggleDevTools" }
    ]
  };

  const toolMenu = {
    label: L("工具", "Tools"),
    submenu: [
      { label: L("打包到 BWE…", "Package for BWE…"), command: "pack", accelerator: "CmdOrCtrl+Alt+B" },
      { label: L("试跑（本机 Java 窗口）", "Playtest (Local Java Window)"), command: "quickrun", accelerator: "F7" },
      { label: L("停止试跑", "Stop Playtest"), command: "quickrun-stop" },
      { type: "separator" },
      { label: L("在 VS Code 中打开当前脚本", "Open Current Script in VS Code"), command: "open-vscode", accelerator: "F8" },
      { label: L("脚本诊断（js-check）", "Script Diagnostics (js-check)"), command: "js-check" },
      { type: "separator" },
      { label: L("打开设置", "Open Settings"), command: "open-settings", accelerator: "CmdOrCtrl+," }
    ]
  };

  const helpMenu = {
    label: L("帮助", "Help"),
    submenu: [
      { label: L("编辑器快捷键", "Editor Shortcuts"), command: "help-shortcuts" },
      { label: L("脚本 API 文档", "Script API Documentation"), command: "help-api-docs" },
      { label: L("关于 BWE Studio", "About BWE Studio"), command: "about" }
    ]
  };

  const template = [];
  if (isMac) {
    template.push({
      label: "BWE Studio",
      submenu: [
        { label: L("关于 BWE Studio", "About BWE Studio"), command: "about" },
        { type: "separator" },
        { label: L("退出", "Quit"), role: "quit" }
      ]
    });
  }
  template.push(fileMenu, editMenu, viewMenu, toolMenu, helpMenu);
  return template;
}
