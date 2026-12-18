/**
 * 术语表 —— 全编辑器唯一的命名来源。
 *
 * 命名规范（Unity 术语 + 中文直译，两者并列）：
 *   1. 属性名一律「中文名 EnglishName」，例如「移动速度 Move Speed」；
 *   2. 单位用 Unity 口径：像素 → px（1 单位 = 1 px，与画布一致）、秒 → s；
 *   3. 对象类型用 Unity 的 GameObject 体系中文名：Actor / GameObject / Trigger / Spawn Point；
 *   4. 不出现「实体、预置体、回调、监听器」这类需要背景知识才能懂的词。
 *
 * 为什么集中在一张表里：术语一旦散落在各面板，改一处漏一处，
 * 最后同一个东西在左栏叫「序列帧」、右栏叫「动画」，用户会以为是两个功能。
 */

import type { TriggerId, ModuleCategoryId, GameObjectKind, AssetKind, ParamType } from "../core/model.ts";
import { isEnglish, pick } from "../core/i18n.ts";

/** 触发时机（事件）名称。 */
export const TRIGGERS: Record<TriggerId, { cn: string; hint: string; hintEn: string }> = {
  ALWAYS: { cn: "持续生效 On Update", hint: "每帧都在起作用，适合移动、跟随这类持续行为", hintEn: "Runs every frame; useful for movement and continuous follow behavior" },
  ON_START: { cn: "启动时 On Start", hint: "游戏开始那一刻执行一次", hintEn: "Runs once when the game starts" },
  ON_CLICK: { cn: "点击时 On Pointer Click", hint: "鼠标点中它时执行", hintEn: "Runs when the object is clicked" },
  ON_TRIGGER_ENTER: { cn: "进入触发区 On Trigger Enter", hint: "有对象进入它的触发区时执行一次", hintEn: "Runs once when another object enters its trigger area" },
  ON_TRIGGER_EXIT: { cn: "离开触发区 On Trigger Exit", hint: "有对象离开触发区时执行一次", hintEn: "Runs once when another object leaves its trigger area" },
  ON_DAMAGE: { cn: "受到伤害 On Take Damage", hint: "自己掉血时执行", hintEn: "Runs when this object takes damage" },
  ON_DEATH: { cn: "生命值归零 On Death", hint: "生命值降到 0 时执行", hintEn: "Runs when health reaches zero" },
  ON_TIMER: { cn: "计时到达 On Timer", hint: "过一段时间后执行；可设为反复触发", hintEn: "Runs after a delay; can be configured to repeat" },
  ON_INTERACT: { cn: "交互键 On Interact", hint: "玩家走近并按下交互键时执行", hintEn: "Runs when the player is nearby and presses Interact" },
  ON_SCENE_START: { cn: "场景加载 On Scene Load", hint: "进入这张地图时执行一次", hintEn: "Runs once when this map loads" },
  ON_VARIABLE: { cn: "变量条件 On Variable", hint: "存档变量满足条件时执行", hintEn: "Runs when a saved variable matches the condition" },
  ON_CALLED: { cn: "被调用 On Invoke", hint: "被其他模块按名字调用时执行", hintEn: "Runs when invoked by name from another module" }
};

/** 模块类别。 */
export const CATEGORIES: Record<ModuleCategoryId, { label: string; en: string; blurb: string; blurbEn: string; color: string }> = {
  move: { label: "移动", en: "Movement", blurb: "位移、寻路、巡逻、推挤", blurbEn: "Motion, pathfinding, patrol, and pushing", color: "var(--cat-move)" },
  render: { label: "渲染", en: "Rendering", blurb: "精灵动画、排序、阴影、光照", blurbEn: "Sprite animation, sorting, shadows, and lighting", color: "var(--cat-render)" },
  detect: { label: "检测", en: "Detection", blurb: "距离、视野、范围、地形判定", blurbEn: "Distance, vision, range, and terrain checks", color: "var(--cat-detect)" },
  event: { label: "事件", en: "Events", blurb: "点击、触发、计时、条件、调用", blurbEn: "Clicks, triggers, timers, conditions, and calls", color: "var(--cat-event)" },
  combat: { label: "战斗", en: "Combat", blurb: "生命值、攻击、伤害、死亡", blurbEn: "Health, attacks, damage, and death", color: "var(--cat-combat)" },
  dialogue: { label: "对话", en: "Dialogue", blurb: "气泡台词、对话框、分支选项", blurbEn: "Speech bubbles, dialogue boxes, and choices", color: "var(--cat-dialogue)" },
  fx: { label: "表现", en: "Feedback", blurb: "音效、音乐、特效、震屏、转场", blurbEn: "Sound, music, effects, screen shake, and transitions", color: "var(--cat-fx)" },
  grid: { label: "网格", en: "Grid", blurb: "格子棋盘、格子渲染、翻开与标记规则", blurbEn: "Board cells, grid rendering, reveal and flag rules", color: "var(--cat-grid)" },
  game: { label: "玩法", en: "Gameplay", blurb: "完整小游戏组合、换装", blurbEn: "Mini-game bundles and dress-up logic", color: "var(--cat-game)" }
};

/** 游戏对象类型。 */
export const KINDS: Record<GameObjectKind, { cn: string; en: string; hint: string; hintEn: string; icon: string }> = {
  ACTOR: { cn: "角色", en: "Actor", hint: "会移动的对象：主角、NPC、敌人", hintEn: "Movable objects such as the player, NPCs, and enemies", icon: "actor" },
  PROP: { cn: "物件", en: "Prop", hint: "静态景物：箱子、树、家具、建筑", hintEn: "Static scenery such as crates, trees, furniture, and buildings", icon: "prop" },
  TILE: { cn: "地块", en: "Tile", hint: "拼地图用的单块贴图，按网格对齐", hintEn: "A single map tile aligned to the grid", icon: "tile" },
  ZONE: { cn: "触发区", en: "Trigger Area", hint: "不可见的区域，进入或点击时触发逻辑", hintEn: "An invisible area that triggers logic on enter or click", icon: "zone" },
  SPAWN: { cn: "出生点", en: "Spawn Point", hint: "玩家或敌人的初始位置", hintEn: "Initial position for the player or enemies", icon: "spawn" },
  PORTAL: { cn: "传送口", en: "Portal", hint: "走到这里切换到另一张地图", hintEn: "Enter this point to switch to another map", icon: "portal" },
  LIGHT: { cn: "光源", en: "Light", hint: "照亮周围一圈（2D 光照系统）", hintEn: "Lights the surrounding area in the 2D lighting system", icon: "light" }
};

/** 素材类型。 */
export const ASSET_KINDS: Record<AssetKind, { cn: string; en: string; hint: string; hintEn: string }> = {
  IMAGE: { cn: "精灵", en: "Sprite", hint: "单张图片，一个物件或一块地块", hintEn: "A single image used by one object or tile" },
  SEQUENCE: { cn: "序列帧", en: "Sprite Sheet", hint: "多张图片按顺序播放成动画", hintEn: "Multiple images played in order as an animation" },
  ATLAS: { cn: "图集", en: "Sprite Atlas", hint: "一张大图切成多帧，按行列取用", hintEn: "One large image divided into rows and columns of frames" },
  AUDIO: { cn: "音频", en: "Audio Clip", hint: "音效或背景音乐", hintEn: "Sound effects or background music" }
};

/** 参数类型的界面提示。 */
export const PARAM_TYPES: Record<ParamType, { pick?: string; pickEn?: string }> = {
  num: {},
  text: {},
  bool: {},
  pick: {},
  obj: { pick: "选择场景对象", pickEn: "Choose a scene object" },
  asset: { pick: "从素材库选择", pickEn: "Choose from Assets" },
  tag: { pick: "选择标签", pickEn: "Choose a tag" },
  script: { pick: "选择剧本", pickEn: "Choose a script" },
  note: {}
};

/** 属性名的统一写法：中文 + 英文，Unity 口径。 */
export const TERM = {
  position: { cn: "位置", en: "Position", unit: "px" },
  rotation: { cn: "旋转", en: "Rotation", unit: "°" },
  scale: { cn: "缩放", en: "Scale", unit: "×" },
  size: { cn: "尺寸", en: "Size", unit: "px" },
  collider: { cn: "碰撞体", en: "Collider 2D" },
  sortOrder: { cn: "排序层级", en: "Sort Order" },
  layer: { cn: "图层", en: "Layer" },
  tag: { cn: "标签", en: "Tag" },
  name: { cn: "名称", en: "Name" },
  sprite: { cn: "精灵", en: "Sprite" },
  animation: { cn: "动画", en: "Animation" },
  frameRate: { cn: "帧率", en: "Frame Rate", unit: "fps" },
  visible: { cn: "显示", en: "Visible" },
  locked: { cn: "锁定", en: "Locked" },
  moveSpeed: { cn: "移动速度", en: "Move Speed", unit: "px/s" },
  detectionRange: { cn: "检测范围", en: "Detection Range", unit: "px" },
  stopDistance: { cn: "停止距离", en: "Stop Distance", unit: "px" },
  cooldown: { cn: "冷却时间", en: "Cooldown", unit: "s" },
  duration: { cn: "持续时间", en: "Duration", unit: "s" },
  maxHealth: { cn: "生命值上限", en: "Max Health" },
  damage: { cn: "伤害", en: "Damage" },
  radius: { cn: "半径", en: "Radius", unit: "px" },
  tileSize: { cn: "格子尺寸", en: "Tile Size", unit: "px" },
  mapSize: { cn: "地图尺寸", en: "Map Size", unit: "格" }
} as const;

export type TermKey = keyof typeof TERM;

export function term(k: TermKey): string {
  const t = TERM[k];
  return isEnglish() ? t.en : t.cn;
}

export function termWithEn(k: TermKey): string {
  const t = TERM[k];
  return isEnglish() ? t.en : `${t.cn} ${t.en}`;
}

/** 触发时机下拉项。 */
export function triggerOptions(ids: TriggerId[]): { value: string; label: string }[] {
  return ids.map((id) => ({ value: id, label: triggerLabel(id, id) }));
}

export function triggerLabel(id: TriggerId | null | undefined, fallback: TriggerId): string {
  const target = id ?? fallback;
  return isEnglish() ? triggerEnglishLabel(target) : (TRIGGERS[target]?.cn ?? TRIGGERS[fallback].cn);
}

function triggerEnglishLabel(id: TriggerId): string {
  const labels: Record<TriggerId, string> = {
    ALWAYS: "On Update",
    ON_START: "On Start",
    ON_CLICK: "On Pointer Click",
    ON_TRIGGER_ENTER: "On Trigger Enter",
    ON_TRIGGER_EXIT: "On Trigger Exit",
    ON_DAMAGE: "On Take Damage",
    ON_DEATH: "On Death",
    ON_TIMER: "On Timer",
    ON_INTERACT: "On Interact",
    ON_SCENE_START: "On Scene Load",
    ON_VARIABLE: "On Variable",
    ON_CALLED: "On Invoke"
  };
  return labels[id] ?? labels.ALWAYS;
}

export function triggerHint(id: TriggerId): string {
  return pick(TRIGGERS[id].hint, TRIGGERS[id].hintEn);
}

export function kindLabel(kind: GameObjectKind, compact = false): string {
  const item = KINDS[kind] ?? { cn: kind, en: kind, hint: "", hintEn: "" };
  return isEnglish() ? item.en : compact ? item.cn : `${item.cn} ${item.en}`;
}

export function kindName(kind: GameObjectKind): string {
  return isEnglish() ? KINDS[kind]?.en ?? kind : KINDS[kind]?.cn ?? kind;
}

export function kindHint(kind: GameObjectKind): string {
  return pick(KINDS[kind]?.hint ?? "", KINDS[kind]?.hintEn ?? "");
}

export function assetKindLabel(kind: AssetKind, compact = false): string {
  const item = ASSET_KINDS[kind] ?? { cn: kind, en: kind, hint: "", hintEn: "" };
  return isEnglish() ? item.en : compact ? item.cn : `${item.cn} ${item.en}`;
}

export function assetKindHint(kind: AssetKind): string {
  return pick(ASSET_KINDS[kind]?.hint ?? "", ASSET_KINDS[kind]?.hintEn ?? "");
}

export function categoryLabel(id: ModuleCategoryId, withEn = false): string {
  const item = CATEGORIES[id];
  if (!item) return id;
  return isEnglish() ? item.en : withEn ? `${item.label} ${item.en}` : item.label;
}

export function categoryBlurb(id: ModuleCategoryId): string {
  const item = CATEGORIES[id];
  return item ? pick(item.blurb, item.blurbEn) : "";
}

export function paramPickHint(type: ParamType): string {
  const item = PARAM_TYPES[type];
  return pick(item.pick ?? "", item.pickEn ?? item.pick ?? "");
}

/** Parameter hints are authored in Chinese; keep them out of English UI until a translation exists. */
export function paramHint(_key: string, fallback: string): string {
  return isEnglish() ? "" : fallback;
}

/** Pick values keep their stable stored form; only the visible label is localized. */
export function paramOptionLabel(value: string): string {
  if (!isEnglish()) return value;
  const exact: Record<string, string> = {
    "开": "On",
    "关": "Off",
    "开启": "On",
    "关闭": "Off",
    "是": "Yes",
    "否": "No",
    "不转向": "No Turning"
  };
  if (exact[value]) return exact[value];
  return value
    .replace(/（[^）]*）/g, "")
    .replace(/^[^\x00-\x7F]+/, "")
    .trim() || value;
}

/** 模块参数的英文显示名。模块定义里的中文提示仍保留给中文模式。 */
const PARAM_LABEL_EN: Record<string, string> = {
  allowReset: "Allow Reset",
  alpha: "Alpha",
  amplitude: "Amplitude",
  area: "Roam Radius",
  asset: "Asset",
  attackAnim: "Attack Animation",
  attackRange: "Attack Range",
  autoAction: "Auto Action on Number",
  autoOpenZeros: "Auto-Expand Empty Cells",
  axis: "Patrol Axis",
  backgroundAsset: "Background Asset",
  blink: "Blink While Invulnerable",
  blockFlying: "Block Flying",
  callName: "Invoke Name",
  cancellable: "Allow Cancel",
  cellSize: "Cell Size",
  clampToMap: "Clamp to Map",
  color: "Color",
  cols: "Columns",
  compare: "Comparison",
  cooldown: "Cooldown",
  damage: "Damage",
  defaultIndex: "Default Index",
  defense: "Defense",
  detectionRange: "Detection Range",
  detectTime: "Detection Time",
  directions: "Directions",
  disappear: "Despawn Mode",
  dropSprite: "Drop Sprite",
  duration: "Duration",
  experience: "Experience",
  expression: "Condition Expression",
  fadeIn: "Fade In",
  fadeTime: "Fade Time",
  fallbackColor: "Fallback Color",
  fallOffEdge: "Fall Off Edge",
  fearRange: "Fear Range",
  fieldOfView: "Field of View",
  firstClickSafe: "First Click Safe",
  fit: "Stage Fit",
  flagAsset: "Flag Sprite",
  flash: "Flash",
  flicker: "Flicker",
  followBody: "Follow Body",
  followTarget: "Follow Target",
  frameRate: "Frame Rate",
  giveUp: "Stop After Escaping",
  height: "Height",
  hiddenAsset: "Hidden Tile Sprite",
  hideWhenFalse: "Hide When False",
  hurtSfx: "Hurt Sound",
  idleName: "Idle Sequence Name",
  ignoreCollider: "Ignore Collider",
  instant: "Instant Detection",
  intensity: "Intensity",
  interactRange: "Interact Range",
  interval: "Interval",
  invincible: "Invincible",
  keepMusic: "Keep Music Playing",
  knockback: "Knockback",
  knockbackDistance: "Knockback Distance",
  lifetime: "Lifetime",
  lockMovement: "Lock Movement During Dialogue",
  lookAhead: "Look Ahead",
  loop: "Loop",
  mass: "Mass",
  maxClickDistance: "Max Click Distance",
  maxHealth: "Max Health",
  minAlpha: "Min Alpha",
  mineAsset: "Mine Sprite",
  mines: "Mines",
  mode: "Mode",
  offsetX: "Horizontal Offset",
  offsetY: "Vertical Offset",
  onArrive: "Invoke on Arrival",
  once: "Trigger Once",
  onFinish: "On Finish",
  onlyAfterMove: "Only Snap After Moving",
  onlyOnce: "Respond Once",
  optionAssets: "Option Assets",
  options: "Options",
  partScale: "Part Scale",
  partTag: "Part Tag",
  pauseMax: "Max Pause",
  pauseMin: "Min Pause",
  period: "Period",
  persist: "Remember Player Choice",
  pierce: "Pierce",
  portrait: "Portrait",
  positional: "Distance Attenuation",
  projectileSprite: "Projectile Sprite",
  promptIcon: "Prompt Icon",
  pulseScale: "Pulse Scale",
  question: "Prompt",
  radius: "Radius",
  range: "Range",
  repeat: "Repeat",
  requireLineOfSight: "Require Line of Sight",
  respawn: "Can Respawn",
  results: "Branch Targets",
  resultVariable: "Store Result in Variable",
  revealAllOnLose: "Reveal All on Loss",
  rightClickFlag: "Right-Click to Flag",
  riseDistance: "Rise Distance",
  roundToTile: "Round to Tile",
  routeTag: "Route Tag",
  rows: "Rows",
  scale: "Scale",
  sceneName: "Target Scene",
  script: "Script",
  seed: "Random Seed",
  sfx: "Play Sound",
  shape: "Collider Shape",
  showBar: "Show Health Bar",
  showTabs: "Show Part Tabs",
  showTimer: "Show Timer",
  slot: "Slot",
  smoothing: "Smoothing",
  spawnPoint: "Spawn Point",
  speed: "Speed",
  stageHeight: "Stage Height",
  stageWidth: "Stage Width",
  startNode: "Start Node",
  startOnLoad: "Start on Scene Load",
  stopDistance: "Stop Distance",
  tag: "Tag",
  targetTag: "Target Tag",
  targetType: "Detection Target",
  text: "Text",
  thenCall: "Then Invoke",
  tileTag: "Tile Tag",
  title: "Title",
  tolerance: "Tolerance",
  transparentToSight: "Does Not Block Sight",
  value: "Value",
  variable: "Variable Name",
  volume: "Volume",
  waitTime: "Turnaround Pause",
  who: "Triggered By",
  width: "Width",
  winCondition: "Win Condition",
  windUp: "Wind-Up Time"
};

export function paramLabel(key: string, fallback: string): string {
  return isEnglish() ? PARAM_LABEL_EN[key] ?? fallback : fallback;
}

/** 模块名在英文模式使用稳定的英文 code；中文模式保留可读标题。 */
export function moduleTitle(def: { title: string; code: string }): string {
  return isEnglish() ? def.code : def.title;
}

/** English descriptions for built-in modules. Kept separate so saved project data stays language-neutral. */
const MODULE_TEXT_EN: Record<string, { blurb: string; detail: string }> = {
  "move.follow": {
    blurb: "Walk toward the target and stop within the configured distance",
    detail: "Use for enemies or companion followers. The object avoids blocking colliders when present. Do not combine with Patrol on the same object, since both compete for movement control."
  },
  "move.patrol": {
    blurb: "Walk back and forth around the start point, pausing briefly at each end",
    detail: "Use for guards or patrol robots. The short turnaround pause makes movement feel more natural than an instant reversal."
  },
  "move.wander": {
    blurb: "Wander freely within the configured area",
    detail: "Use for villagers and wildlife. The object picks random points in range instead of chasing the player, making the scene feel alive."
  },
  "move.path": {
    blurb: "Follow a sequence of configured path points",
    detail: "Use for scripted routes and cutscene movement. Place trigger areas or objects as waypoints, tag them with the same tag, and enter that tag here."
  },
  "move.pushable": {
    blurb: "Can be pushed when the player walks into it",
    detail: "Use for crates, barrels, and boulders. Heavier objects are harder to push."
  },
  "move.locked": {
    blurb: "Cannot be moved by any force",
    detail: "Use for walls, cliffs, and large trees. This object never moves and cannot be repositioned by other modules."
  },
  "move.flee": {
    blurb: "Move away when the player gets close",
    detail: "Use for timid animals or light-sensitive monsters. The object prefers directions without blocking colliders when fleeing."
  },
  "move.gridSnap": {
    blurb: "Snap to the center of a grid cell after moving",
    detail: "Use for sokoban puzzles or tactics-style movement so objects always finish on clean grid positions."
  },
  "render.directional": {
    blurb: "Switch between 4-way or 8-way walk frames based on movement direction",
    detail: "The standard setup for top-down RPG characters. Name sequences into direction groups and this module selects the right set automatically."
  },
  "render.playOnce": {
    blurb: "Play an action once and stop on its last frame",
    detail: "Use for doors, explosions, and sword swings. Do not enable looping playback on the same object at the same time."
  },
  "render.blink": {
    blurb: "Periodically change brightness or visibility",
    detail: "Use for glowing crystals, warning lights, or quest markers. Much cheaper than spawning particle effects."
  },
  "render.shadow": {
    blurb: "Draw an elliptical shadow beneath the object",
    detail: "The most effective way to ground characters and props in a top-down view. Recommended for characters, crates, and trees."
  },
  "render.sortByY": {
    blurb: "Objects lower on the screen render in front of objects above them",
    detail: "Essential for top-down 2D scenes so characters can walk behind tables and tree canopies."
  },
  "render.light": {
    blurb: "Illuminate the area around this object",
    detail: "Use for torches, street lamps, and magic circles. A core building block for night-time atmosphere."
  },
  "detect.collider": {
    blurb: "Blocks other objects from passing through",
    detail: "Use for walls, furniture, and water. This module does not act on its own; it only prevents movement through the object."
  },
  "detect.range": {
    blurb: "Detect objects inside a circular range around this object",
    detail: "A general range sensor. It only evaluates what is nearby; event modules decide what happens next."
  },
  "detect.distance": {
    blurb: "Store the distance to the player in a variable",
    detail: "Use for logic such as stop chasing when far away or start a conversation when close. Other modules read the named variable."
  },
  "detect.lineOfSight": {
    blurb: "Target is visible when nothing blocks the straight line",
    detail: "The basis of stealth gameplay. Objects behind blockers are hidden unless they are marked Does Not Block Sight."
  },
  "detect.onTile": {
    blurb: "Check the tile under this object and trigger a response",
    detail: "Use for effects such as hiding in grass, taking damage in lava, or activating a teleport tile."
  },
  "detect.overlap": {
    blurb: "Precisely detect whether two objects overlap",
    detail: "More accurate than a range check but more expensive. Best for a small number of key interactions such as a key and keyhole."
  },
  "event.click": {
    blurb: "Run when this object is clicked with the pointer",
    detail: "The entry point for click interactions. Max Click Distance prevents opening chests across the whole map."
  },
  "event.triggerEnter": {
    blurb: "Run once when another object enters a trigger area",
    detail: "Use for ambushes, doors, and cutscenes. It fires only on entry, not repeatedly while an object remains inside."
  },
  "event.triggerExit": {
    blurb: "Run once when another object leaves a trigger area",
    detail: "Pair with On Trigger Enter for room lighting, doors, and similar entry/exit logic."
  },
  "event.timer": {
    blurb: "Run after a delay, optionally repeating",
    detail: "Use for enemy spawners, timed traps, and timed objectives. Repeating timers wait from the end of the previous run."
  },
  "event.variable": {
    blurb: "Run when a saved variable meets a condition",
    detail: "The basis of quest chains such as collecting three keys or reaching a reputation threshold. Scripts store values with $name."
  },
  "event.invoke": {
    blurb: "Run only when another module invokes it by name",
    detail: "Package a reusable action under an Invoke Name and call it from other modules."
  },
  "event.condition": {
    blurb: "Add an activation condition for other modules on this object",
    detail: "Use for logic such as hide during daytime or speak only after a key is collected. Controlled modules stay inactive while the condition is false."
  },
  "combat.health": {
    blurb: "Give this object health that can be reduced to zero",
    detail: "Required by any object that can take damage. When it reaches zero, On Death modules run."
  },
  "combat.melee": {
    blurb: "Attack once when a target enters attack range",
    detail: "The basic melee enemy module. Wind-up time gives the player time to react; zero wind-up often feels unfair."
  },
  "combat.projectile": {
    blurb: "Launch a moving projectile toward the target",
    detail: "Use for mages, turrets, and lasers. Projectiles disappear on blocking colliders unless Pierce is enabled."
  },
  "combat.onDamage": {
    blurb: "Run an action when this object takes damage",
    detail: "Pair with Health. Common combinations include a flash, knockback, hurt sound, and health-bar update."
  },
  "combat.onDeath": {
    blurb: "Run an action when health reaches zero",
    detail: "Use for drops, death animations, corpses, or immediate removal. Leaving a corpse works well for lootable enemies."
  },
  "combat.invulnerable": {
    blurb: "Briefly prevent further damage after being hit",
    detail: "Prevents one hit animation from receiving many damage events. Usually essential for the player character."
  },
  "dialogue.bubble": {
    blurb: "Show a short line above the character that floats away",
    detail: "Use for background chatter and enemy barks. It does not interrupt controls and works well at high frequency."
  },
  "dialogue.conversation": {
    blurb: "Open a dialogue box and run a Yarn script",
    detail: "The entry point for story conversations. Write Yarn Spinner scripts in the Scripts panel for compatibility with community tools."
  },
  "dialogue.choice": {
    blurb: "Present several options and let the player choose one",
    detail: "Use for branching dialogue, rewards, or decisions. Each option can lead to a different branch target."
  },
  "dialogue.interact": {
    blurb: "Trigger when the player approaches and presses Interact",
    detail: "Use for NPCs, chests, and readable objects. Limit range keeps the prompt from appearing across a room."
  },
  "fx.sfx": {
    blurb: "Play a short sound effect",
    detail: "Use for actions, impacts, and UI feedback. Set volume to zero for silent placeholders."
  },
  "fx.bgm": {
    blurb: "Switch background music with optional fades",
    detail: "Replaces the current music track. Enable Keep Music to avoid restarting the same track between scenes."
  },
  "fx.effect": {
    blurb: "Play a sequence-frame visual effect at a location",
    detail: "Use for explosions, magic, and hit effects. The effect can follow this object or remain at the spawn position."
  },
  "fx.shake": {
    blurb: "Shake the camera",
    detail: "Use for impacts and explosions. Amplitude and duration control intensity without moving game objects."
  },
  "fx.loadScene": {
    blurb: "Switch to another scene and place the player at a spawn point",
    detail: "Use for doors, stairs, portals, and chapter transitions. Pick the target scene and spawn point explicitly."
  },
  "fx.cameraFollow": {
    blurb: "Attach the camera to this object",
    detail: "Use on the player or a cutscene target. Smoothing controls how quickly the camera catches up."
  },
  "script.js": {
    blurb: "Attach a JavaScript file and call matching event functions",
    detail: "Use for custom gameplay logic. The script can define handlers such as onStart, onUpdate, and onClick."
  },
  "grid.board": {
    blurb: "An interactive grid with reveal, flag, and neighbor state",
    detail: "Use for board-style puzzles. It tracks rows, columns, cells, and neighbor counts and exposes them to grid rules."
  },
  "grid.tile": {
    blurb: "Render the grid as beveled tiles, flat tiles, or custom textures",
    detail: "Controls visual style for the grid. Choose the built-in Win9x-style bevel, flat rendering, or custom images."
  },
  "grid.reveal": {
    blurb: "Define cell reveal behavior and automatic expansion rules",
    detail: "Configure first-click safety, automatic empty-cell expansion, reveal-all on loss, and number-based auto actions."
  },
  "grid.flag": {
    blurb: "Configure flag placement, counters, and victory conditions",
    detail: "Controls how right-click flags work, how the remaining-mine counter updates, and how the board is won."
  },
  "game.minesweeper": {
    blurb: "A complete customizable minesweeper board",
    detail: "Sets up rows, columns, mine count, and the full board lifecycle. Combine with Grid Tile Render and the grid rule modules."
  },
  "game.dressPart": {
    blurb: "A character part that can switch between multiple looks",
    detail: "Use for outfits, hair, weapons, or other swappable character parts. Each option maps to an asset."
  },
  "game.dressup": {
    blurb: "Organize dress-up parts into a selectable wardrobe",
    detail: "Collects Dress-up Part objects in the scene, exposes their options, and lets the player preview and confirm an outfit."
  }
};

export function moduleBlurb(def: { id: string; blurb: string }): string {
  return isEnglish() ? MODULE_TEXT_EN[def.id]?.blurb ?? def.blurb : def.blurb;
}

export function moduleDetail(def: { id: string; detail: string }): string {
  return isEnglish() ? MODULE_TEXT_EN[def.id]?.detail ?? "" : def.detail;
}

export function moduleSearchText(def: { id: string; blurb: string; detail: string }): string {
  const en = MODULE_TEXT_EN[def.id];
  return en ? `${def.blurb} ${def.detail} ${en.blurb} ${en.detail}` : `${def.blurb} ${def.detail}`;
}

/** Unity 风的状态栏提示词。 */
export const STATUS_READY = "就绪 · 空格 + 拖动平移视图 · 滚轮缩放 · 右键拖动画布 · F1 快速上手";

export function statusReady(): string {
  return pick(
    STATUS_READY,
    "Ready · Space + drag to pan · Wheel to zoom · Right-drag canvas · F1 Quick Start"
  );
}
