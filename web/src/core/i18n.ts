/**
 * BWE Studio · 语言设置。
 *
 * 默认保持简体中文；只有用户明确选择 English（localStorage 或桌面设置）后才切换。
 * 大多数界面在启动时一次性构建，所以语言切换会刷新页面；HTML 启动脚本会先应用
 * `<html lang>`，避免英文界面先闪一帧中文标题。
 */

export type Language = "zh-CN" | "en";

export const LANGUAGE_STORAGE_KEY = "bwe.language";
export const LANGUAGE_CHANGE_EVENT = "bwe:language-change";

export function normalizeLanguage(value: unknown): Language {
  const s = String(value ?? "").trim().toLowerCase();
  if (s === "en" || s === "en-us" || s === "en-gb" || s === "english") return "en";
  return "zh-CN";
}

function readStoredLanguage(): Language | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    return raw ? normalizeLanguage(raw) : null;
  } catch {
    return null;
  }
}

let currentLanguage: Language = readStoredLanguage() ?? "zh-CN";

export function getLanguage(): Language {
  return currentLanguage;
}

export function isEnglish(): boolean {
  return currentLanguage === "en";
}

/** 二选一文本。第一个参数是中文，第二个是英文。 */
export function text(zh: string, en: string): string {
  return currentLanguage === "en" ? en : zh;
}

/** 二选一值（数组、对象等非字符串也适用）。 */
export function pick<T>(zh: T, en: T): T {
  return currentLanguage === "en" ? en : zh;
}

export function applyDocumentLanguage(lang: Language = currentLanguage): void {
  currentLanguage = lang;
  if (typeof document !== "undefined") {
    document.documentElement.lang = lang;
    document.documentElement.dataset.language = lang;
    document.title = text("BWE Studio — 俯视角 RPG 编辑器", "BWE Studio — Top-Down RPG Editor");
  }
}

/** 保存语言并立即应用；调用方通常会刷新页面以重建启动期文案。 */
export function setLanguage(lang: Language): void {
  const next = normalizeLanguage(lang);
  currentLanguage = next;
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
  } catch {
    /* 隐私模式忽略 */
  }
  applyDocumentLanguage(next);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(LANGUAGE_CHANGE_EVENT, { detail: next }));
  }
}

/**
 * 启动时合并桌面设置与 localStorage。
 *
 * 桌面 settings 是主进程的真值；若它带合法语言则同步到 localStorage。
 * 网页版或 IPC 不可用时直接沿用 localStorage（缺省中文）。
 */
export async function hydrateLanguage(): Promise<Language> {
  try {
    if (typeof window !== "undefined") {
      const host = (window as unknown as {
        bweHost?: { getSettings?: () => Promise<unknown> };
      }).bweHost;
      const settings = await host?.getSettings?.();
      const fromHost = (settings as { editor?: { language?: unknown } } | null)?.editor?.language;
      if (fromHost === "zh-CN" || fromHost === "en") {
        currentLanguage = fromHost;
        try {
          localStorage.setItem(LANGUAGE_STORAGE_KEY, fromHost);
        } catch {
          /* ignore */
        }
      }
    }
  } catch {
    /* 桌面设置读取失败不影响编辑器启动 */
  }
  applyDocumentLanguage(currentLanguage);
  return currentLanguage;
}

/** 同步语言到桌面设置（网页版静默跳过）。 */
export async function persistLanguageToHost(lang: Language): Promise<void> {
  try {
    const host = (window as unknown as {
      bweHost?: { setSettings?: (patch: unknown) => Promise<unknown> };
    }).bweHost;
    await host?.setSettings?.({ editor: { language: lang } });
  } catch {
    /* 网页版/离线时仅保留 localStorage */
  }
}

