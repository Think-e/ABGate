# `src/ui`

分层规则（每个模块只 import 同层和更低的层）见 [design.md](../../design.md) 的「代码结构」。

## `dom.ts`

UI 层共用的 DOM 小助手（2026-12-24，评审 W16）：`el(tag, className, text?)`、`addButton(parent, className, label, onClick)`、`setText`（内容不变即无操作）；四个界面文件手搭 DOM 的 `createElement` / `className` / `textContent` 三连与按钮构造从这里走

依赖：（无导入，`document` 是全局）

## `Hud.ts`

左下红/蓝条与数值、受击红边闪烁（拉伸轴提示已删，2026-12-27——黄框整框 / 四条棱本身表达伸缩状态）；纯显示，全元素 `pointer-events: none`（按键说明不在这里，在 `Manual` 的用户手册里）；不取 `Engine`，每帧 `update()` 由组装层的每帧管线驱动（2026-12-21，评审 W2）

依赖：EventBus、dom、PlayerVitals（类型）、config/ui

## `KeyLabels.ts`

键名的显示文本（code → 显示名：单字母键显示字母、方向键显示箭头、Esc，其余显示原 code），`keysOf` / `keysOfAll` 读 `ACTIONS`；鼠标的显示文本同出一处（2026-12-24，评审 W16）：`mouseLabel(action, gesture)` 按键名加手势拼显示串（'右键拖拽'、'左键单击'），`WHEEL_LABEL` 是滚轮的常量名；现在只有用户手册（`Manual`）在用（轴提示已删，2026-12-27），改绑定后同步

依赖：InputManager

## `Manual.ts`

用户手册：右下角"用户手册"按钮（原按键提示的位置，`menu` / `playing` 下显示）加全屏手册页（完整玩法介绍，只讲规则不带数值，键名从 `ACTIONS`、鼠标说明从 `MOUSE_ACTIONS` 生成（2026-12-24，评审 W16）；内容放不下时页内滚动，标题和返回按钮固定），随 `game:stateChanged` 切换显隐；根节点不接指针事件，只有按钮和手册页接；z-index 在选关菜单之上，从选关界面打开时盖住它

依赖：EventBus、KeyLabels、dom、GameSession（窄接口 `ManualController`）

## `LevelMenu.ts`

游戏流程界面：选关卡片（动态列 `LEVELS`）、过关结算弹窗（重玩 / 下一关 / 选关）、游玩时右上角关卡名 + 重开 / 选关按钮；随 `game:stateChanged` 切换显隐

依赖：EventBus、levels、dom、GameSession（窄接口）、LevelData（类型）

## `DebugPanel.ts`

左上角调试面板，F3 开关；显示速度取模拟（`Player`）、位置与视角角取渲染线（`PlayerRenderer`，2026-12-23）；不取 `Engine`，每帧 `update()` 由组装层的每帧管线驱动（2026-12-21，评审 W2）

依赖：three、config/ui、InputManager、EventBus、dom、Player（类型）、PlayerRenderer（类型）
