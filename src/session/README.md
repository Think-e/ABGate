# `src/session`

分层规则（每个模块只 import 同层和更低的层）见 [design.md](../../design.md) 的「代码结构」。

## `GameSession.ts`

`GameSession`：游戏流程状态机（menu / playing / manual / cleared）、用户手册的开与关（`openManual` / `closeManual`，返回到打开前的状态）、切关与死亡重置编排、过关判定（已过关的一局不能 `resume`）、统计（`elapsedSeconds` / `deaths`）；`startLevel` 末尾无条件发 `game:runStarted`（playing 中重开不触发 `game:stateChanged`，这条是唯一的新一局信号）；`GameFlowState` 与 `SessionEvents` 定义在 `GameSession.ts` 自己文件里（ui / audio 从上面向下导入，2026-12-24 评审 W7）

依赖：Engine、InputManager、eventBus（`src/events`）、PlayerVitals（类型）、LevelData、World / Player（窄接口）

## 流程细则

- `startLevel(level)` 在任何状态可用，末尾无条件发 `game:runStarted`（payload 只带关卡 id）。游玩中点重开时状态没变、`game:stateChanged` 不发，这条事件就是唯一的新一局信号；死亡重置不算新一局，统计保留，也不发这条。
- 死亡：`PlayerVitals` 只发 `player:died`，`GameSession` 把死亡重置记为待办，在同一个固定步的末尾（它的步进是固定步管线的最后一项）重载本关、回出生点、回满血蓝。手里的积木由这次重载本身松开（`world:unloading`）。
- Esc：`playing` ↔ `menu` 互切，菜单恢复是 `resume()`，继续当前进度不重载。`cleared` 下 Esc 只把弹窗切回选关菜单。"本局已过关"标志在进 `cleared` 时置位、`startLevel` 时清零，置位期间 `resume()` 直接返回：否则过关弹窗 → 菜单 → Esc 能回到 `playing`，多走一步计时、原地再次过关。
- 用户手册：`openManual()` 从 `menu` 或 `playing` 进入，和菜单一样暂停模拟、禁用输入；`closeManual()` 回到打开它的那个状态。`cleared` 下不打开：返回时会再发一次进 `cleared` 的 `game:stateChanged`，过关音效会重播。
- 输入隔离：非 `playing` 状态 `input.setEnabled(false)`，只放行 Esc，禁用瞬间像失焦一样释放所有按住的键。`InputManager` 永远丢弃落在非 canvas 元素上的 `mousedown`，点 HUD 按钮和菜单卡片不会穿透到场景拾取。
- 过关：固定步末尾用 `isInsideGoal` 检查角色是否进入 `goal` 区域（判定圆柱与角色碰撞体一致）。
- 统计：`elapsedSeconds` 只在 `playing` 累计，`deaths` 在死亡时 +1；两者是预留的展示槽位，界面暂不显示。

## 已知问题

- F3 / F5 在菜单、用户手册和过关状态下无效（评审 R20，暂不修）：输入禁用时只放行 Esc。要在菜单里开关调试面板或切人称，把 `toggleDebugPanel` / `toggleViewMode` 加进 `InputManager` 的放行名单。

## 取舍

- **死亡重置时序**：重置延迟到同一个固定步的末尾。放弃的做法：事件回调里立刻重载，会在结算半途拆掉物理世界与探照灯。
- **菜单输入隔离**：禁用输入只放行 Esc，加上永远丢弃落在非 canvas 元素上的鼠标按下，两条规则各管一半。放弃的做法：只靠暂停模拟，按住的键会留到恢复后，菜单点击仍会穿透拾取。
- **启动流程**：启动即加载默认关卡（现为第 1 关）做菜单背景，默认 `menu` 状态暂停模拟。放弃的做法：启动直接进第一关；空场景菜单。
- **统计口径**：`elapsedSeconds` / `deaths` 跨死亡保留，只有 `startLevel` 清零。放弃的做法：死亡时清零（没有死亡次数可看）；跨关保留（不同关的战绩混在一起）。
