# ABGate 设计文档

## 目标与路线

场景由大量可水平旋转的长方体（下称"积木"）堆叠而成。玩家可以选中、拉伸、旋转、移动**自由**的积木（顶面上没有压着别的积木），用它们改造跑酷路线。地图可以非常大：任何操作的代价只与改动的大小有关，与地图大小无关。

路线：自研，不用物理库，不引入斜坡和异形几何体。静止的积木不参与模拟，同一时刻在动的只有角色、被操作的积木和下落中的积木。

## 玩法需求映射（2026-12-08 定案）

课程玩法需求与落地设计的对应关系，原始定案措辞留档（实现细节见后文各节，已全部实现）：

| 需求项               | 落地设计                                                             | 已定案规则                                                                                                                   |
| -------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| 若干关卡、任意选关   | 纯 JSON 兼容的 `LevelData` 与 `LEVELS` 注册表，动态生成选关界面      | 启动页面即为选关界面（背景渲染 3D 场景）；任何关卡随时可选；新增关卡只需添数据文件并注册                                     |
| 起点、终点、无检查点 | 起点发光地标 + 终点发光信标区；角色进入终点区即过关                  | 无检查点；支持随时重开本关                                                                                                   |
| 血量（红）与扣血     | 三种来源：探照灯持续伤害、跌落伤害、下落积木砸头伤害                 | 血量耗尽时**重置本关全部状态**（积木、探照灯、角色、血量、法力、选中状态），仅保留统计信息（计时器、死亡次数，见"游戏流程"） |
| 法力值（蓝）与恢复   | 耗蓝公式与每固定步预判（见"血量、法力与耗蓝"）                       | 每一模拟帧操控前先算剩余蓝值，充足再执行；蓝值耗尽后自动取消选中；未选中时缓慢恢复                                           |
| 旋转探照灯与暗夜光照 | 固定位置与光锥，方向匀速旋转；真实 `SpotLight` 阴影 + 半透明体积光锥 | 场景切为暗夜弱月光基调；光锥遮挡走 `PhysicsWorld.raycast`，与阴影一致                                                        |

## 代码结构

### 模块与职责

| 模块                                             | 职责                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | 依赖                                                                                               |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `src/core/Engine.ts`                             | 场景、相机、渲染器、帧循环：固定步（1/60 s，累积器，每帧最多补 5 步）加每帧回调，`fixedAlpha` 供渲染插值，回调和渲染各自隔离异常；渲染器开启 PCFSoft 阴影贴图；`setSimulationPaused()` 暂停固定步（暂停时不清累积器，画面停在最后一次画的那一帧；每帧照常渲染）                                                                                                                                                                                                                                                                                                                                                                                                      | three                                                                                              |
| `src/core/EventSystem.ts`                        | 类型化事件总线（单例 `eventBus`），单个处理函数出错不影响其它；`DamageSource`、`GameFlowState` 类型也定义在这里（core 是最底层）；`world:unloading` 在关卡卸载前发出，`world:loaded` 在关卡加载完成后发出（此时 `world.currentLevel` 已更新）；`game:runStarted` 是"新一局开始"的信号（payload 带关卡 id 与归零后的统计，死亡重置不发）                                                                                                                                                                                                                                                                                                                              | three（类型）                                                                                      |
| `src/core/InputManager.ts`                       | 按键和鼠标状态、`ACTIONS` 绑定表、指针位置（单例 `input`）；`setEnabled()` 输入启用控制，禁用时只放行 Esc；丢弃落在非 canvas 元素上的鼠标按下                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | EventSystem                                                                                        |
| `src/systems/Blocks.ts`                          | `Block`、`BlockSpec`、`BlockShape` 类型和纯几何函数                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | three                                                                                              |
| `src/systems/SpatialHash.ts`                     | 稀疏三维哈希网格                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | three、Blocks（类型）                                                                              |
| `src/systems/Physics.ts`                         | `PhysicsWorld`：积木世界、支撑关系、下落、持有、角色碰撞、不变量；`step()` 返回砸头事件 `headImpacts`（实例字段，每个世界各持一份，互不覆盖）；对不在本世界里的积木调 `setPose` / `canPose` / `hold` / `release` 抛错；积木随 `removeBlock()` / `clear()` 离开世界时结束持有                                                                                                                                                                                                                                                                                                                                                                                         | Blocks、SpatialHash                                                                                |
| `src/entities/CharacterBody.ts`                  | 角色可见身体的窄接口（`CharacterBody`、`CharacterFrameState`），把视觉层级与动画状态从 `Player` 的物理模拟中隔开；`state` 及其 `velocity` 复用不逐帧分配，调用方只读不写                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | three（类型）                                                                                      |
| `src/entities/CapsuleBody.ts`                    | 默认角色身体实现：绿色胶囊（8 段帽 × 32 径向分段，开投影 / 受影），匹配 `playerConfig.characterShape` 碰撞圆柱；作为启动时与异步加载失败时的回退身体                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | three、config/player、CharacterBody（类型）                                                        |
| `src/entities/loadCharacter.ts`                  | `FbxCharacterBody`：Mixamo FBX 角色（`idle.fbx` 的蒙皮模型 + 七个片段，同一骨架）；构造时校验片段轨道全部指向 idle 骨架（不同角色的文件会带着明确原因回退胶囊）；按包围盒归一化到 2.2 米、脚底对齐圆柱底面、正面转到 −Z；蒙皮网格关视锥剔除、开投影 / 受影；阶段 2 只播 `idle`，暂停冻结；`loadCharacter()` 并发加载七个文件后构建，任一失败即拒绝并回退胶囊；导出 `FbxRoot`（FBXLoader 结果上运行时存在但类型缺失的 `animations` 字段）                                                                                                                                                                                                                             | three、FBXLoader、config/character、CharacterBody（类型）                                          |
| `src/entities/Player.ts`                         | 角色：移动、重力、跳跃、视角；区分模拟状态和渲染插值状态；追踪空中最高点并在落地时发出 `player:landed`（含落差）；持有 `THREE.Group` 根节点承载插值位置与朝向，通过 `setBody()` 替换其下的 `CharacterBody`（旧身体先移出场景再释放），`spawn()` 调 `reset()`，`syncRender()` 写完变换后把帧增量与只读状态快照交给 `update()`                                                                                                                                                                                                                                                                                                                                         | Engine（类型）、EventSystem、InputManager、Physics（类型）、CapsuleBody、CharacterBody（类型）     |
| `src/entities/ThirdPersonCamera.ts`              | 跟随相机，用物理射线做遮挡                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Engine（类型）、Physics（类型）、Player（类型）                                                    |
| `src/entities/Manipulation.ts`                   | 悬停、选中、拉伸、旋转、键盘移动；接入法力池耗蓝预判（`ManaPool` 窄接口，可选）；耗蓝四系数是实例状态（构造参数可覆盖，`applyTuning()` 每关整体替换）；收到 `world:unloading` 时释放选中                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | EventSystem、InputManager、Physics、Player、Engine（类型）、config/manipulation（类型）            |
| `src/entities/PlayerVitals.ts`                   | `PlayerVitals`：红血与蓝量纯模拟、扣血、耗蓝扣除、延迟回蓝、死亡事件；实现 `Manipulation` 的 `ManaPool` 窄接口；`applyTuning()` 整体替换数值选项（每关覆盖的落点，血量上限随加载的关卡生效）                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | EventSystem                                                                                        |
| `src/world/LevelData.ts`                         | 纯 JSON 兼容关卡数据结构（`LevelData`、`SearchlightSpec`）、边界空气墙生成、终点区域判定                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | three、config/level（类型）                                                                        |
| `src/levels/level1.ts`、`sandbox.ts`、`index.ts` | 关卡数据定义与 `LEVELS` 注册表（正式第 1 关 `LEVEL1_LEVEL` 加演练场 `SANDBOX_LEVEL`，默认加载第 1 关）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | LevelData（类型）                                                                                  |
| `src/world/BlockRenderer.ts`                     | 块组实例化渲染（实例网格开投影/受影），支持 `clear()` 切关复用                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Engine（类型）、Blocks（类型）                                                                     |
| `src/world/SearchlightRenderer.ts`               | 每盏探照灯一个真实 `SpotLight`（1024 阴影贴图）+ 灯座/灯头 + 加色半透明体积光锥；按 `fixedAlpha` 插值朝向                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Engine（类型）、Searchlights（类型）                                                               |
| `src/world/Searchlights.ts`                      | `Searchlights`：旋转探照灯纯模拟——匀速扫掠、锥内三采样点受照判定（距离 + 锥角点积 + `raycast` 遮挡）、按 DPS 经 `DamageSink` 窄接口扣血；每盏灯的数据形状 `SearchlightSpec` 定义在 `LevelData`，这里以类型引用                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Physics、EventSystem（类型）、LevelData（类型）                                                    |
| `src/world/World.ts`                             | 按 `LevelData` 加载/卸载关卡（关卡必填，没有默认关卡）：灯光、网格、起点/终点地标、探照灯模拟与渲染，同步注册并清理物理世界与渲染器；`unload()` 在清理之前发 `world:unloading`、释放灯光；`load()` 收尾时发 `world:loaded`（每关数值覆盖的触发点）                                                                                                                                                                                                                                                                                                                                                                                                                   | Physics、Searchlights、BlockRenderer、SearchlightRenderer、LevelData、EventSystem                  |
| `src/ui/Hud.ts`                                  | 左下红/蓝条与数值、当前拉伸轴提示、受击红边闪烁、右下角按键提示（键名从 `ACTIONS` 生成）；全元素 `pointer-events: none`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Engine（类型）、EventSystem、InputManager、Manipulation（类型）、PlayerVitals（类型）              |
| `src/ui/LevelMenu.ts`                            | 游戏流程界面：选关卡片（动态列 `LEVELS`）、过关结算弹窗（重玩 / 下一关 / 选关）、游玩时右上角关卡名 + 重开 / 选关按钮；随 `game:stateChanged` 切换显隐                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | EventSystem、levels、GameSession（窄接口）、LevelData（类型）                                      |
| `src/ui/DebugPanel.ts`                           | 左上角调试面板，F3 开关                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | EventSystem、Player                                                                                |
| `src/session/GameSession.ts`                     | `GameSession`：游戏流程状态机（menu / playing / cleared）、切关与死亡重置编排、过关判定（已过关的一局不能 `resume`）、统计（`elapsedSeconds` / `deaths`）；`startLevel` 末尾无条件发 `game:runStarted`（playing 中重开不触发 `game:stateChanged`，这条是唯一的新一局信号）                                                                                                                                                                                                                                                                                                                                                                                           | Engine、EventSystem、InputManager、PlayerVitals（类型）、LevelData、World / Player（窄接口）       |
| `src/config/`                                    | 常量按领域分文件（`engine` / `camera` / `player` / `character` / `vitals` / `damage` / `manipulation` / `searchlights` / `physics` / `world` / `ui`），每个文件把默认值作为字段只读的对象直接导出（误改在编译期报错），`index.ts` 汇总导出；`player.ts` 还定义角色碰撞形状 `CharacterShape`（唯一定义，`Physics` 以类型再导出）；`character.ts` 定义角色模型与动画的文件表（七个状态名 → `public/models/character/` 下的 FBX 文件名）、目标身高、朝向偏移与离地微调，目标身高引用 `player.characterShape`；`level.ts` 定义 `LevelTuning` 与 `resolveLevelTuning()`——关卡可选 `tuning` 字段按类别深合并到默认值上，只依赖 `{ tuning? }` 结构，不依赖 `LevelData` 全型 | 仅内部互引，对逻辑模块零依赖（`CharacterShape`、`ManaCosts` 都定义在这里，逻辑模块反向以类型引用） |
| `src/game.ts`                                    | 组装：`createGame(engine, initialLevel?, options?)` 构造并接线全部系统，返回 `Game`（各系统句柄加 `dispose()`）；可选 `options.character` 异步工厂加载角色身体（加载中或失败保留默认胶囊，完成后经 `player.setBody()` 替换，游戏已销毁时直接释放加载结果）；固定步只向 `Engine` 注册一次，各系统的步进函数按执行顺序排进一个数组（见"更新顺序"），砸头扣血、落地扣血、回蓝、`fallDeathY` 深渊判定都写在这里，伤害数值读 `src/config/damage.ts` 并随关卡 `tuning` 更新；监听 `world:loaded` 把每关解析出的五类数值下发给各系统                                                                                                                                        | 全部（`Engine` 由调用方创建）                                                                      |
| `src/main.ts`                                    | 入口：创建 `Engine`、初始化输入、`createGame(engine, undefined, { character: () => loadCharacter() })`（FBX 加载失败或未完成时角色是绿色胶囊）、启动帧循环，DEV 下把 `Game` 挂到 `window.__game`                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Engine、InputManager、loadCharacter、game                                                          |

分层是 `config` → `core` → `systems`（通用机制）→ `entities` / `world` → `levels` → `ui` → `session` → `game.ts` → `main`，每个模块只 import 同层和更低的层。`systems` 只放与具体玩法无关的通用机制（积木几何、空间哈希、物理世界）；玩法规则按归属放：角色的状态进 `entities/`，关卡内容连同它的模拟和渲染进 `world/`。`PlayerVitals` 和 `Searchlights` 原先按纯模拟的口径放在 `systems`，2026-12-14 挪出——前者的引用方只有 `game.ts`、`ui/Hud`、`session/GameSession`，后者的引用方都在 `world/` 和 `game.ts`，`entities` / `world` 以下没有任何模块引用它们；分层表不变。组装代码集中在 `src/game.ts` 的 `createGame()`，`main.ts` 只负责入口，集成测试用同一份接线。`src/config/` 在所有层之下：纯数据，任何层都可以读；分类之间允许引用（探照灯的分类引用角色的碰撞形状），对逻辑模块零依赖——共享类型（`CharacterShape`、`ManaCosts`）就定义在 config 里，逻辑模块反向以类型引用 config。`GameSession` 是流程编排（切关、死亡重置、过关判定，要调 `World.load`、暂停引擎、开关输入），不是纯模拟，放在 `systems` 之上的 `src/session/`：它以 `GameWorldView` / `GamePlayerView` 窄接口读写 `World` / `Player`，并调用 `world/LevelData` 的纯函数（`isInsideGoal`）。`Manipulation` 是角色的积木操作能力，带悬停线框、相机射线和输入监听，和 `Player` 同层，放在 `entities/`。`Player`（entities）依赖 `systems/Physics`、`Manipulation` 依赖 core 的输入，都是正向依赖。关卡格式的数据形状集中在 `world/LevelData`：`SearchlightSpec` 定义在那里，模拟 `world/Searchlights` 和渲染器以类型引用它（2026-12-14 从模拟挪回关卡格式，同层内的类型引用，不再需要再导出）；`LevelTuning` 引用 config 类型、`LevelBlockSpec` 对应 `BlockSpec`，方向不变。

这张分层表写在 `eslint.config.ts` 的 `LAYERS` 里，由 `no-restricted-imports` 守住：目录里的模块往上层 import（包括 `import type` 和 `export … from`）时 `npm run lint` 报错。`levels` 单独成层，夹在 `entities` / `world` 和 `ui` 之间——关卡数据可以引用 `LevelData`，`World` 不能反过来引用具体关卡；`game.ts` 和 `main.ts` 在所有层之上，不设规则。规则按 import 路径的字面匹配，前提是各层目录直接位于 `src/` 下。

### 更新顺序

固定步的顺序由 `createGame()`（`src/game.ts`）里的 `fixedSteps` 数组显式写出：各系统不再自己向 `Engine` 注册固定步，组装代码只注册一个回调依次调用数组里的步进函数，顺序写在一处（2026-12-13，评审 R7；此前顺序靠各构造函数的注册先后，`Engine` 用 `Set` 按插入顺序调用）。

| 阶段            | 顺序                                                                                                                                                                                                                                                                                                                                            |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 固定步（60 Hz） | ① `physics.step`（下落，产出砸头事件并按速度扣血） → ② `Player`（角色移动，落地上报落差） → ③ `Manipulation`（入队单击 → 选中维持扣蓝 → 拉伸 → 旋转 → 移动，每项预判蓝量） → ④ `searchlights.tick`（扫掠 + 受照判定与扣血） → ⑤ `vitals.tick`（回蓝） → ⑥ `game.ts` 结算（`fallDeathY` 深渊判定） → ⑦ `GameSession`（计时、死亡重置、过关判定） |
| 每帧            | ① `BlockRenderer.sync` → ② `SearchlightRenderer.sync` → ③ `Player.syncRender`（写根节点插值位姿，再调 `body.update`） → ④ `ThirdPersonCamera` → ⑤ `Manipulation`（悬停拾取、高亮） → ⑥ `Hud` → ⑦ `DebugPanel` → ⑧ `LevelMenu`（只挂事件，无每帧逻辑）                                                                                           |

下落排在角色移动之前，所以角色和操作看到的都是已落定的积木；操作排在角色之后，所以 `canPose` 校验用的是角色最新一步的位置；探照灯排在操作之后，用最新的角色与积木位姿做遮挡判定（玩家用积木挡光当步即生效）；回蓝和结算排在最后，同一帧的花费先于回蓝评估；`GameSession` 排在所有伤害源之后，所以死亡重置延迟到致命步完全结算之后的同一步末尾执行，不会在半途拆掉世界。注意固定步是单个引擎订阅：一步里某项抛错会跳过其后各项（控制台报错，下一帧恢复），异常隔离不再按系统逐个进行。

非 `playing` 状态（菜单、过关）由 `GameSession` 调 `engine.setSimulationPaused(true)` 暂停整个固定步：暂停期间不积攒 `fixedAccumulator`，恢复时不会倒放积压时间；每帧回调照常跑，菜单背后是一张静止的场景画面。

暂停和恢复都不动累加器里不足一步的余量（2026-12-12，评审 R5）：余量就是上一帧渲染插值用的 `fixedAlpha`，留着它，暂停瞬间画面停在最后一次画的那一帧，恢复时从同一处继续。相机跟随的是插值位置，所以清掉余量会让整个背景回跳最多一个固定步（角色跑动约 8 厘米，积木终端速度 0.5 米）。唯一的例外是暂停发生在固定步内部（`GameSession` 的过关判定）：`Engine` 在那一步之后把余量清零，画面停在这一步开始时的状态，和修复前一致。

`window.__game`（仅 DEV）就是 `createGame()` 返回的 `Game` 对象：`player`、`physics`、`camera`、`world`、`blockRenderer`、`manipulation`、`searchlights`、`vitals`、`session`，外加 `dispose()`。

## 已定约定与参数

本节记录当前默认值与来历；权威定义在 `src/config/` 的对应分类文件里（见模块表的 `src/config/` 行）。玩法五类（血蓝、伤害、耗蓝、探照灯 DPS）还可以在关卡数据里用可选的 `tuning` 字段按关覆盖（键名与 config 一致，深合并）；运动、物理、相机不参与每关覆盖。

### 积木与物理

- 单位 1 = 1 米，固定步长 1/60 秒。
- 积木位姿 = `{ position（中心）, halfExtents（局部半尺寸）, yaw }`。`yaw` 只绕竖轴，约定与 `mesh.rotation.y` 相同：局部 +X 轴在 XZ 平面上的方向是 `(cos yaw, −sin yaw)`，`yaw = π/2` 时指向世界 −Z。
- 重叠判定用严格不等式：贴面不算重叠，堆叠的积木底面直接等于支撑面顶面，没有间隙。**实现修正（2026-12-06 浏览器实测）**：`footprintsOverlap` / `blocksOverlap` 的分离判据带 `TOUCH_EPSILON = 1e-9` 容差。贴面支撑对的两侧值由不同的浮点累加路径构造，"精确相等"不可靠，任何运算顺序都可能翻成"重叠 1 ulp"，容差是唯一稳健的解。
- 粗筛和精筛的语义刻意不同：索引粗筛用 `Box3.intersectsBox`（贴面算相交），精确测试用严格不等式（贴面不算重叠）。
- 稳定规则：积木的投影与下方任意一块静止积木的顶面有重叠就算稳，不做重心判定；没有支撑就下落。
- 积木半尺寸范围 [0.25, 6]，即整边 0.5–12 米。最小 0.5 米保证角色行走（单步 0.083 米）不会穿过太薄的积木。
- 索引格边长 4 米。
- 下落：重力 20 m/s²、终端速度 30，与角色一致。贴面判定容差 `SUPPORT_FACE_EPSILON = 0.001`。
- `yaw` 用本地 `wrapAngle` 包装在 [−π, π)（本地 TWO_PI，`THREE.MathUtils.PI2` 不存在）。
- `raycastBlock` 的命中对象是 `BlockShape`，世界级射线命中时再收窄回 `Block`；原点在积木内部时 `distance = 0`、`normal = null`。
- 哈希 `raycast` 的 visit 回调协议：回调返回调用方当前最佳命中距离（null 表示还没有命中），哈希据此做早停，并把这个距离作为返回值。

### 角色

| 参数                             | 值                                                                                                                                             |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 碰撞体                           | 圆柱：半径 0.5、半高 1.1（默认视觉是 `CapsuleBody` 的绿色胶囊，`CapsuleGeometry` 8 段帽 × 32 径向分段；默认的 4 × 8 会让模型和影子都呈八边形） |
| 皮肤 / 接地探测深度 / 支撑面容差 | 0.05 / 0.1 / 0.01；静止时中心 = 脚下顶面 + 1.15                                                                                                |
| 行走速度、阻尼                   | 5 m/s，指数阻尼 8                                                                                                                              |
| 重力、终端速度                   | 20 m/s²、30 m/s                                                                                                                                |
| 起跳速度                         | 6.6 m/s，跳起高度约 1.09 m，平地滞空 0.66 s                                                                                                    |
| 跳跃缓冲、土狼时间               | 0.12 s、0.1 s                                                                                                                                  |
| 视角                             | 右键拖拽 0.005 rad/px，阻尼 8；俯仰限制 [−30°, 60°]，初始 atan2(3, 6)                                                                          |
| 默认出生点                       | (0, 1.15, 0)，`Player.spawn()` 不传位置时的回退值；实际出生点由关卡数据的 `spawn` 给定（演练场同此点，第 1 关是 (0, 1.15, 4) 朝 −Z）           |
| 落地落差上报                     | 空中追踪最高脚底高度，落地发 `player:landed`（落差含跳跃弧；`spawn()` 重置）                                                                   |
| 相机                             | 轨道半径 √(3² + 6²) ≈ 6.71，注视点在角色中心上方 1 m；遮挡时收到命中距离 × 0.9，最小 0.5                                                       |

角色没有台阶步升：顶面高出脚底超过 1 cm 的面积就是墙，必须跳上去。

### 角色模型与动画（2026-12-14 接入，阶段 2）

可见角色由七个 Mixamo FBX 文件构成（`public/models/character/`，未入库由 `.gitignore` 管理与否以用户暂存为准），全部在同一角色（Y Bot）选中状态下下载，骨架一致；`FBXLoader` 直接读取 FBX Binary 7.7。素材实测（`tests/assets/character.test.ts` 打印）：

| 文件                | 状态名     | 时长（s） | 备注                                                                    |
| ------------------- | ---------- | --------- | ----------------------------------------------------------------------- |
| `idle.fbx`          | `idle`     | 8.33      | 唯一 With Skin：2 个蒙皮网格（Alpha_Surface、Alpha_Joints）、117 根骨骼 |
| `run-forward.fbx`   | `forward`  | 0.70      | Without Skin，53 条轨道                                                 |
| `walk-backward.fbx` | `backward` | 1.20      | 同上                                                                    |
| `strafe-left.fbx`   | `left`     | 1.03      | 同上                                                                    |
| `strafe-right.fbx`  | `right`    | 1.03      | 同上                                                                    |
| `fall.fbx`          | `air`      | 0.70      | 同上                                                                    |
| `land.fbx`          | `landing`  | 1.07      | 同上                                                                    |

- **骨架一致性**：六个动画片段的 53 条轨道全部指向 `idle.fbx` 的 117 根骨骼的子集；`FbxCharacterBody` 构造时逐片段校验（轨道目标节点不在 idle 骨架集合内即抛错），文件来自不同角色时游戏带着明确原因回退胶囊。
- **节点名**：这版 FBXLoader 把骨骼名里的 `:` 去掉（`mixamorig:Hips` → `mixamorigHips`），且同名骨骼出现两次（117 根骨骼按名去重后约 53 个）；PropertyBinding 按名字解析取第一个匹配，动画驱动的是蒙皮引用的那一份（浏览器实测姿势正确）。
- **归一化**：模型原始尺度约 180 单位（Mixamo 厘米制），按绑定姿势包围盒缩放到 `playerConfig.characterShape` 的总高 2.2 米（缩放系数约 0.0122）；`facingYawOffset = π` 把模型正面（Mixamo 默认 +Z）转到游戏朝向（yaw 0 朝 −Z）；高度上，包围盒最低点对齐到 `feetLocalY = −halfHeight`（`groundOffset` 微调量，当前 0）。**挂载契约（2026-12-14 修复"脚底悬空约 1.1 米"）：`Player` 根节点的原点跟随碰撞圆柱的中心（静止时世界 y = 脚下顶面 + 1.15），身体必须把脚底放在根节点局部 −1.1（圆柱底面），而不是局部 0——老胶囊是居中几何所以从不暴露这条契约，`FbxCharacterBody` 第一版就错把脚底对到局部 0，脚底悬在离地约 1.15 米处；单测与素材探针现在都断言包围盒跨 [−halfHeight, +halfHeight]。**
- **渲染设置**：蒙皮网格 `castShadow` / `receiveShadow` 开启；`frustumCulled` 关闭——蒙皮网格的包围球是静态绑定姿势的，跳跃奔跑时会整体跳出包围球消失。
- **动画（阶段 2 范围）**：`AnimationMixer` 只播 `idle`（`LoopRepeat`）；`update()` 在模拟暂停（菜单、过关）时不推进，菜单背后保持静止姿势；`reset()`（出生 / 重生）回到 idle 起点。状态切换（走跑跳落）在阶段 3 接入。
- **加载路径**：`main.ts` → `createGame` 的 `options.character` → `loadCharacter()` 并发加载七个文件 → `FbxCharacterBody`；任一文件缺失或校验失败，胶囊保留（控制台一条 warn）。测试用合成根节点构造 `FbxCharacterBody`，不触发真实下载。

### 操作数值

- 作用距离 8 米：角色中心到积木最近点的距离（水平面上到投影的距离，和竖直方向到积木区间的间隙，取斜边）。只在选中时和键盘移动时检查。
- 持有距离 12 米：比作用距离长 4 米，正常搬运碰不到；超过即自动取消选中（见"选中"）。
- 键盘移动积木的速度 10 m/s。
- 所有位姿改动按不超过 0.05 米的子步推进、逐个校验；旋转子步的角度 = `0.05 / 外接圆半径`。
- 滚轮一格半尺寸加 0.25 米（整边加 0.5 米），按 `deltaY` 的符号决定增减。

### 血量、法力与耗蓝（2026-12-08 定案接入）

数值除注明外均为暂定初值，正式第 1 关浏览器实测后再精调。实现：`PlayerVitals`（纯模拟）+ `src/game.ts` 结算接线 + `Manipulation` 的 `ManaPool` 窄接口（构造参数可选，不传则全部操控免蓝，单测走这条路）。这一节的数值全部可以按关覆盖：关卡数据的 `tuning` 字段（血蓝、伤害、耗蓝、探照灯 DPS 四组，键名与本节相同），`World.load()` 完成后由 `src/game.ts` 的 `world:loaded` 监听解析并下发。

| 项         | 值                                                                                                              |
| ---------- | --------------------------------------------------------------------------------------------------------------- |
| 血量（红） | 100，只降不升（死亡重置与开新关时由 `GameSession` 经 `reset()` 回满）                                           |
| 法力（蓝） | 100；新选中门槛 `mana > 0`；耗尽自动取消选中且选不了新的                                                        |
| 回蓝       | 距最近一次扣蓝 0.4 秒后匀速 12/s；选中期间维持扣蓝不停表，等价于"未选中才回蓝"                                  |
| 跌落伤害   | 安全落差 3.5 米（跳跃弧顶约 1.09 米），超出部分每米 15 点；低于关卡 `fallDeathY` 直接耗尽全部血量               |
| 砸头伤害   | `physics.step()` 返回落在头顶的积木与落速，速度 ≥ 3 m/s 时每 m/s 扣 4 点                                        |
| 受照伤害   | 站进探照灯光锥每秒扣 40 点（`Searchlights` 模拟判定，`createGame()` 构造时注入 `PlayerVitals` 作 `DamageSink`） |
| 选中维持   | 3 /s                                                                                                            |
| 旋转       | 1.2 /(s·m³)，按本帧实际转过的角度比例扣；被完全挡住不扣                                                         |
| 移动       | 1.5 /(s·m³)，按本帧实际移动的距离比例扣；被完全挡住不扣                                                         |
| 伸缩       | 0.5 /m³，按伸缩后整块体积每格结算；被完全挡住（含被尺寸上限钳到 0）不扣                                         |

- 每固定步总耗蓝 $= t_{\text{选中}} \cdot k_{\text{选中}} + t_{\text{旋转}} \cdot V \cdot k_{\text{旋转}} + t_{\text{移动}} \cdot V \cdot k_{\text{移动}} + V_{\text{伸缩后}} \cdot k_{\text{伸缩}}$；积木体积 $V = 8 \cdot h_x \cdot h_y \cdot h_z$（半尺寸换算整边），耗时项按"秒 × 体积"计（伸缩项按伸缩后整块体积一次结算）。
- 每固定步结算顺序：**入队单击**（见"选中"）→ **选中维持**（蓝不足则置 0 并立即取消选中、本帧不再操控）→ 持有距离复查 → **伸缩**（逐格 0.25 m：先子步校验得出实际生效位姿，预判够蓝才提交）→ **旋转**（先预判整帧开销，够蓝才转）→ **移动**（同旋转）→ **耗尽检测**（结算后蓝量 ≤ 0 立即松手）。
- 落地落差由 `Player` 追踪（空中最高脚底高度 − 落地脚底高度，跳跃弧也算进落差），经 `player:landed` 事件交给 `src/game.ts` 换算扣血；`Player` 不知道血量系统的存在。
- 死亡只发事件（`player:died`）；`GameSession` 听到后把死亡重置记为待办，在同一个固定步的末尾（它的步进是固定步管线的最后一项，见"更新顺序"）重新加载本关、回出生点、回满血蓝。手里的积木由这次重载本身松开：`World.unload()` 在清理之前先发 `world:unloading`，`Manipulation` 收到即释放选中（2026-12-12 起；原先由组装代码监听 `player:died` 松手，只覆盖死亡这一条路径，切关和重开会把选中带进新关卡）。统计（`elapsedSeconds`、`deaths`）跨死亡保留，只有开新的一局才清零。

### 游戏流程（2026-12-10 接入）

`GameSession` 管理 `menu → playing → cleared` 三态，启动默认 `menu`（构造时即暂停模拟、禁用输入，不发事件；`LevelMenu` 构造时读初始状态对齐显隐）。

| 状态    | 模拟 | 输入 | 界面                                 |
| ------- | ---- | ---- | ------------------------------------ |
| menu    | 暂停 | 禁用 | 选关遮罩（背景是当前关卡的场景静帧） |
| playing | 推进 | 启用 | 右上角关卡名 + 重开 / 选关按钮       |
| cleared | 暂停 | 禁用 | 过关弹窗（重玩 / 下一关 / 选关）     |

- **任意选关**：`startLevel(level)` 在任何状态可用——加载关卡、回出生点、回满血蓝、统计清零、进入 `playing`，末尾无条件发 `game:runStarted`（payload：关卡 id + 归零后的统计；2026-12-13，评审 R14）。游玩中点重开时状态没变，`game:stateChanged` 不发，这条事件就是唯一的新一局信号——后续计时 / 死亡次数 HUD（可选后续）以它为刷新点。死亡重置不算新一局：统计保留，不发这条，重载本身有 `world:unloading` / `world:loaded` / `player:spawn` 的完整事件链。新增关卡只需注册进 `LEVELS`，选关界面自动多一张卡。
- **死亡全量重置**：重载本关 + 回出生点 + 回满血蓝，积木、探照灯随 `World.load()` 复位，选中状态由卸载开头的 `world:unloading` 复位（切关、重开、下一关走的是同一条路）；`elapsedSeconds` 与 `deaths` 跨死亡保留（本关累计战绩），只有 `startLevel` 清零。重置延迟到致命步末尾（见"更新顺序"）。
- **过关**：固定步末尾用 `isInsideGoal`（圆柱半径 0.5、半高 1.1，与角色碰撞体一致）检查角色是否进入 `goal` 区域，进入即 `cleared`。第 1 关已配 `goal`，过关流程的浏览器实测待上手验证（见"已知问题"）。
- **Esc 语义**：`playing` ↔ `menu` 互切（菜单恢复是 `resume()`，继续当前进度不重载）；`cleared` 下 Esc 只把弹窗切回选关菜单——恢复一个已过关的角色会原地再次过关，所以故意不给 `resume`。`GameSession` 记一个"本局已过关"标志：进 `cleared` 时置位、`startLevel` 时清零，置位期间 `resume()` 直接返回，所以从过关弹窗回到的菜单里再按 Esc 仍停在菜单（2026-12-12 补上实现漏洞，评审 R4：此前 `cleared` → Esc → `menu` → Esc 能回到 `playing`，多走一步计时、可能多扣一次受照伤害，然后原地再次过关）。重玩、下一关和选关卡片走的都是 `startLevel`，会清零标志。
- **输入隔离**：非 `playing` 状态 `input.setEnabled(false)`——所有按键与鼠标事件被吞掉，只放行 Esc（`toggleLevelMenu`）；禁用瞬间像失焦一样释放所有按住的键和鼠标键。禁用时非 Esc 键不 `preventDefault`，菜单里 Tab / Enter / Space 的原生焦点激活可用。另外 `InputManager` 永远丢弃落在非 canvas 元素上的 `mousedown`，所以游玩时点 HUD 按钮、菜单开着时点卡片都不会穿透到场景拾取。`releaseAll()` 还会清掉指针位置（`hasPointer`）：恢复后的第一次鼠标移动增量为 0，视角不会跳；没有新的指针位置之前悬停拾取不做，所以菜单和过关弹窗后面不会留着悬停高亮。
- **统计**：`elapsedSeconds` 只在 `playing` 累计，`deaths` 在死亡时 +1；两者是预留的展示槽位，界面暂不显示。

### 按键

| 输入          | 作用                                                         | `ACTIONS` 里的名字                                                            |
| ------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| 左键单击      | 选中 / 取消选中自由积木                                      | （监听 `input:mouseUp`，只入队；下一个固定步开头处理，见"选中"）              |
| W / A / S / D | 角色移动                                                     | `moveForward` / `moveLeft` / `moveBackward` / `moveRight`                     |
| Space         | 跳跃                                                         | `jump`                                                                        |
| 方向键 ↑↓←→   | 按玩家朝向水平前后左右移动积木                               | `moveBlockForward` / `moveBlockBackward` / `moveBlockLeft` / `moveBlockRight` |
| R / C         | 积木升 / 降                                                  | `raiseBlock` / `lowerBlock`                                                   |
| 滚轮          | 沿当前轴向拉伸                                               | （监听 `input:wheel`）                                                        |
| X             | 切换拉伸轴向                                                 | `cycleStretchAxis`                                                            |
| Q / E         | 水平旋转，120°/s，按住连续转；Q 逆时针（yaw 增大）、E 顺时针 | `rotateBlockLeft` / `rotateBlockRight`                                        |
| 右键拖拽      | 视角                                                         | （监听 `input:mouseMove`）                                                    |
| F3            | 调试面板开关                                                 | `toggleDebugPanel`                                                            |
| Esc           | 开 / 关选关菜单（游玩时进菜单，菜单里恢复，过关弹窗切选关）  | `toggleLevelMenu`                                                             |

`InputManager` 的策略：不带修饰键的按键一律 `preventDefault`；带 Ctrl / Meta / Alt 的组合交给浏览器（上一轮评审中有意如此）。窗口失焦时释放所有按键和鼠标按钮。滚轮事件原样转发 `deltaY`，不阻止默认行为。`setEnabled(false)` 时除 Esc 外的一切输入被吞掉（见"游戏流程"）；落在非 canvas 元素上的 `mousedown` 一律忽略，防止点 UI 按钮时穿透拾取。HUD 右下角的按键提示和选中时的轴提示键名由 `ACTIONS` 表生成（`Hud` 里有 code → 显示名的映射：单字母键显示字母、方向键显示箭头、其余显示原 code），改绑定提示会同步。

## 核心设计

### 数据模型

```ts
interface Block {
  readonly id: number
  position: THREE.Vector3 // 中心
  halfExtents: THREE.Vector3 // 局部半尺寸
  yaw: number
  readonly fixed: boolean // 地面、障碍、空气墙等，不可操作
  readonly invisible: boolean // 空气墙，不渲染
  state: 'resting' | 'held' | 'falling'
  readonly supports: Set<Block> // 它压着的积木，只在 resting 时非空
  readonly pressedBy: Set<Block> // 压在它顶面上的积木
  readonly aabb: THREE.Box3 // 随位姿更新的世界包围盒
  cells: number[] // 在索引里登记的格
  readonly previousPosition: THREE.Vector3 // 上一步的位置，渲染插值用
  fallSpeed: number // 下落速度
}
```

`BlockSpec = { center, size（整边）, yaw?, fixed?, invisible? }`，颜色由 `World` 另外传给渲染器。

**自由** = `resting`、非 `fixed`、`pressedBy` 为空。只有自由的积木能被操作。

### 状态转换

| 转换              | 触发                                         | 说明                                                                                     |
| ----------------- | -------------------------------------------- | ---------------------------------------------------------------------------------------- |
| resting → held    | `hold()`，即选中                             | 要求积木自由，否则不动并返回 false；摘掉它自己的支撑关系；不受重力、不压任何东西、可悬空 |
| held → resting    | `release()`，即取消选中                      | 由 `refreshSupport` 决定是否有支撑                                                       |
| held → resting    | 积木离开世界：`removeBlock()` 或 `clear()`   | 持有随积木一起结束；此后对它调 `setPose` / `canPose` / `hold` / `release` 都抛错         |
| resting → falling | `refreshSupport` 发现没有支撑（`beginFall`） | 头顶支撑的积木在角色走开时也走这条路；压在它上面的积木级联跟随                           |
| falling → resting | `step()` 中到达落点                          | 落点可以是静止或持有积木的顶面，或角色头顶                                               |

三种操控（拉伸、旋转、移动）在持有期间任意组合，互不打断。`setPose` 只接受还在本世界里、状态为 resting 或 held 的积木，对 falling 抛错。

**离开世界的积木不能再操作**（2026-12-12）：`setPose` / `canPose` / `hold` / `release` 开头都检查积木是否还在 `blockSet` 里，对已被 `removeBlock()` 移除或被 `clear()` 清掉的积木抛错。原先 `setPose` 对这样的积木会照常执行：`SpatialHash.remove` 见它没有登记格就直接返回，随后 `insert` 把它登记了回去，于是世界里多出一块不在 `blockSet` 里的积木，`checkInvariants()` 查不出来，角色却会被它挡住。

### 所有碰撞都是 2D

每块积木等价于"XZ 平面上一个可旋转的矩形 × 一段竖直区间"。

| 查询        | 做法                                                                                                                                                  |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| 积木 ↔ 积木 | 两块积木各取两条局部水平轴，共 4 条轴做 2D 分离轴测试，再判断竖直区间是否重叠。两条竖轴平行的长方体不需要一般 OBB 的 15 条轴，叉积轴都落在这 5 条里。 |
| 射线 ↔ 积木 | 把射线原点相对积木中心旋转 −yaw，用 slab 法；法线取决定入口距离的那条局部轴，转回世界坐标。原点在积木内部时 `distance = 0`、`normal = null`。         |
| 角色 ↔ 积木 | 圆心到矩形的最近点，加竖直区间。                                                                                                                      |
| 包围盒      | `ax = hx·abs(cos yaw) + hz·abs(sin yaw)`，`az = hx·abs(sin yaw) + hz·abs(cos yaw)`，竖直方向不变。                                                    |

### 空间索引

`src/systems/SpatialHash.ts`，稀疏的三维哈希网格。

- **结构**：格坐标是整数，三个坐标各占 17 位（偏置 2^16）拼成一个 `Map` 的键，范围 ±65536 格，4 米一格时约 ±262 公里。键存进 `block.cells`，移除时直接用，不重算。
- **内存**：只有有积木的格占内存，格空了就删掉。内存只和积木数量有关，地图范围可以无限，也方便以后按区块加载。
- **三维**：只用 XZ 的话，一座高塔的所有积木会挤在同一格里。
- **接口**：`insert` / `remove` / `update` / `clear` / `query(aabb, visit)` / `raycast(origin, direction, maxDistance, visit)`。
- **去重**：每次查询递增一个计数器，被访问的项记录上次访问时的计数，重复的跳过。查询用回调，不分配内存。
- **射线**：沿射线做 3D DDA 逐格前进，访问每格里的积木；当前最近命中的距离一旦小于射线进入下一格的距离就停止。
- **越界**：查询范围会被夹到索引体积内；`insert` 时积木超出 ±262144 米则抛异常。
- **查询回调里不能再发起查询**：`PhysicsWorld` 的查询盒是模块级的暂存对象 `scratchBox`，嵌套查询会覆盖它，访问戳也会串。
- **规模账**：普通积木占 1–8 个格，拉伸到上限 12 米的积木最多 64 个格。超大的固定地块（整块地面）只是加载时多登记一些格，不影响每帧开销。超过几十米的可操作积木需要更粗的一层格（见"可选后续"）。

### 支撑关系：增量维护

定义：B 压着 A，当且仅当 B 是 `resting`、A 不是 `falling`（静止或持有的都算）、`|B 底面 − A 顶面| ≤ 0.001`、且两者投影重叠。持有中的积木不压别人，但可以被压。`A.pressedBy` 是压着 A 的所有 B，`B.supports` 是 B 压着的所有 A。

一块积木的变化只可能影响"它新旧姿态下托着它的那几块"，所以只维护这两个集合，不重查、不重算全图。`refreshSupport(block)` 是唯一的维护入口，`setPose`、`addBlock`、`release` 的最后一步都是它，顺序是：

1. 撤销 `block` 自己的旧支撑关系（两侧一起删）。
2. `held` 分支：先逐个 `refreshSupport` 压在它上面的积木——持有积木被移走时，它们失去支撑就下落，持有积木从悬挑积木底下抽走时，陈旧关系也在这里摘掉；再做第 5 步的镜像刷新（持有积木从下方顶到悬挑积木的底面时，支撑关系由此建立），然后返回。持有积木不压任何东西，自己也没有支撑关系。
3. 一次局部索引查询，找出底面贴着的非下落积木（静止或持有的都算），写入 `block.supports` 和对方的 `pressedBy`。
4. 如果 `block` 是非 `fixed` 的 `resting` 积木、没有任何支撑、也不在头顶支撑集合里，就 `beginFall`。`beginFall` 会逐个 `refreshSupport` 压在它上面的积木，没有别的支撑的就跟着下落（级联）。
5. **镜像刷新**：顶面贴着的上方 `resting` 积木先收集、查询结束后再逐个 `refreshSupport`（回调里不能再发起查询，见"空间索引"）。积木贴着悬挑积木的底面就位时，上方积木因此多了一个支撑，只刷新被移动的积木自己是不够的（差分测试抓出来的）。

任何时刻都要成立的不变量（`checkInvariants()` 从零重算一遍来核对，O(n²)，只用于测试和调试）：

1. 每块 `resting` 积木的 `supports` 等于它实际压着的积木；`supports` 为空且不在头顶支撑集合里的非 `fixed` 积木必须处于 `falling`。
2. `A ∈ B.supports` 当且仅当 `B ∈ A.pressedBy`。
3. 没有两块 `resting` 积木重叠。
4. 每块积木登记在索引里的格恰好等于它包围盒覆盖的格（顺序也要一致）。

另外还核对：非 `resting` 的积木不持有任何支撑关系；`falling` 状态和下落集合同步；头顶支撑集合里的积木都是 `resting`。

**所有位姿改动必须走 `PhysicsWorld.setPose()` 这一个入口**，这是不变量成立的唯一保证。差分测试也复用同一条校验路径 `canPose()`。

被操作的（持有）积木顶面可以压着别的积木：下落的积木会停在它的顶面上；持有积木被移走时，上面的积木在 `held` 分支里失去支撑，跟着下落。

### 角色

`moveCharacter` 是"先竖直后水平"，分四步：

1. **接地探测**：圆心到矩形的距离严格小于半径、且顶面在脚底以下 0.1 米到以上 0.01 米之间的积木里，取最高的顶面。此时竖直速度不向上就直接贴上去，速度归零，报告接地。
2. **竖直解算**：只处理"上一步还在顶面之上"（或"在底面之下"）的积木，落在扫过区间里最高的顶面上（或顶到最低的底面）。这样薄积木不会被高速下落穿透，墙的侧面也不会把角色弹到积木顶上。
3. **水平移动**后**水平解算**：对"顶面高于脚底 + 容差、底面低于头顶"的积木做最近点推出，去掉指向表面的速度分量（顺着滑）。拐角处最多迭代 3 次。圆心落在矩形内部时，沿局部轴最近的一面推出。
4. 头顶上压着积木时，底面与头顶齐平的积木不算墙，角色不会被它推开。

被操作的积木对角色是普通障碍物，角色不会走进它；角色可以站上持有中和下落中的积木。

### 操作

**选中**

- **悬停**：每个渲染帧从相机透过光标位置发一条射线（最长 200 米），取最近命中的积木。可选的显示绿色，不可选的显示红色，选中后线框变黄色。线框是单位盒的边，每轴外扩 0.02 米，跟随渲染插值位姿。
- **可选** = `resting`、自由、在作用距离内。
- **单击**：左键点在可选的积木上就选中它（已选中的则取消），否则取消当前选中。选中另一块时先释放上一块。接了法力池时，蓝量为 0 点不出新的积木（取消选中不受限）。`mouseUp` 监听只记"有一次单击待处理"（和滚轮一格一个模式），真正的拾取、`hold` / `release` 都发生在下一个固定步的开头（2026-12-13，评审 R8；此前直接在 DOM 事件回调里改物理状态）；暂停或菜单触发的 `releaseAll` 会合成 mouseUp，那是清理通告不是单击，不入队。作用距离和默认拉伸轴从这一步起读角色的模拟位置（悬停仍读渲染插值位置——用户看到的高亮就是点中的东西）。单击因此最多晚一个固定步（约 16.7 毫秒）生效。按住左键时窗口失焦也会合成 mouseUp，这时输入没有禁用，它会入队成一次单击，下一步按失焦前最后的指针位置拾取，等同在那里又点了一下；与修复前一致，没有另行处理。
- 滚轮、X、Q / E、方向键只作用于选中的积木。选中后拉伸轴重置为默认轴。
- 持有距离复查（2026-12-08 裁定，取代原先的"选中期间不复查作用距离"）：每个固定步用同一个度量量一次角色（模拟真值）到积木的距离，超过 12 米就自动取消选中并释放，积木落回支撑或开始下落。原先"角色走多远都保持持有"的规则下，角色在 17 米外滚轮和 Q 仍照常生效，只受移动"不许推远"的约束，不符合预期。
- **关卡卸载**（2026-12-12）：`World.unload()` 在清理任何东西之前发 `world:unloading`，`Manipulation` 收到后立刻释放选中的积木并清掉悬停。积木是在它所属的旧关卡里被释放的：有支撑就落回静止，悬空就开始下落，随后随旧关卡一起清掉。切关、重开、下一关、死亡重置都经过 `World.load()`，所以没有一条路径能把选中带进新关卡。原先只有死亡会松手（组装代码监听 `player:died`），持有积木时切关或重开，选中会指向一块已经被清掉的积木：维持照常扣蓝，黄色线框留在原处，之后一松手它就落进新关卡，成为一个看不见的碰撞体（举在半空时会砸在角色头上）。

**拉伸**（积木处于 `held`，原地变形）

- **拉伸轴向**：默认沿"角色指向积木"最对齐的那条局部水平轴。X 键循环到另一条水平轴，再到竖直轴。
- **锚点**：水平轴以中心为锚点，两端同时变长或变短。竖直轴以底面为锚点：先算出底面，改半高后再用 `底面 + 新半高` 反推中心，不做累加，这样贴面的支撑对在 `canPose` 的严格比较下仍然精确分离。
- **拉伸量**：滚轮事件按 `deltaY` 的符号记一格，一格半尺寸加 0.25 米，夹在半尺寸范围内。接了法力池后一格一格依次处理：每格先用子步校验（不提交）找出实际生效的位姿，预判蓝量够 `伸缩后体积 × 0.5` 才提交 `setPose` 并扣蓝；一格被完全挡住或蓝不够，本帧后面的格全部跳过。

**旋转**

- 按住 Q / E，绕中心逆时针 / 顺时针转，120°/s。角度拆成弧长不超过 0.05 米的子步（角度 = 0.05 / 外接圆半径），`yaw` 保持在 [−π, π)。
- 接了法力池时：先预判整帧开销（Δt × 体积 × 1.2），不够就直接不转；够就执行本帧子步，再按实际转过的角度比例扣蓝（被挡住转了 0 就不扣）。

**键盘移动**（2026-12-07 用户裁定，取代鼠标拖拽。拖拽的射线法过度依赖相机视角，视角接近水平时容易跳变）

- 按住方向键 ↑↓←→，积木沿玩家朝向的前后左右移动；R 升、C 降。斜向移动会归一化，总速度仍是 10 m/s。
- 每个固定步按不超过 0.05 米的子步推进并校验。被挡住就停在这一步，按键继续或转向后继续尝试，所以积木不会越过障碍，也不会瞬移。
- 接了法力池时与旋转同一套预判：整帧开销（Δt × 体积 × 1.5）够才动，按实际移动距离比例扣蓝。
- 移动方向和作用距离读角色的模拟真值（`Player.simulationPosition` / `simulationYaw`），不读渲染插值状态，同一输入在不同渲染帧率下走出同一条路线；悬停、单击和相机仍读插值状态。

**校验**（拉伸、旋转、移动共用）

- 每个子步先用 `PhysicsWorld.canPose()` 校验：和索引里邻近的积木做精确重叠测试，再和角色圆柱测一次。任何一个子步重叠，就停在上一个合法位姿，不推开任何东西。支撑后果不在校验范围内：留下悬空的位姿是允许的。
- 移动的距离限制只禁止**推远**：候选位姿在 8 米内放行；超过时，只要新距离不大于当前距离就放行（玩家走远后仍能把积木拉回）。**作用距离必须按候选位姿测量**，不能用积木当前投影，否则"候选距离"恒等于当前距离，玩家走开后积木彻底卡死（2026-12-07 浏览器实测修复）。
- 角色圆柱是障碍的直接后果：积木不能移进角色所在的空间。脚下的积木升不起来，但可以被水平抽走，角色随之掉落。
- 校验通过后调用 `setPose()`，由它更新索引并维护支撑关系。

### 下落

这是全部的动力学，在 `PhysicsWorld.step(deltaTime)` 里，每个固定步最先执行：

- 先复查头顶支撑的积木：角色的圆柱不再和它的投影重叠、或头顶不再和它的底面齐平，它就 `beginFall`。
- 每块 `falling` 积木查询投影范围内、顶面不高于它底面的最高落点（往下搜 1000 米），按重力下移，到达落点就转为 `resting` 并 `refreshSupport`，托着它的积木因此被标记为压住。
- 落点只认三种面：`resting` 积木的顶面、`held` 积木的顶面，和角色头顶。头顶的判定是圆柱和投影有重叠、且头顶不高于积木底面。头顶支撑的积木记在 `characterSupported` 集合里。
- 落点每步重查一次，所以下落途中被塞到下面的积木也接得住。
- `step()` 返回 `{ headImpacts }`：本步落在角色头顶的积木与落速（落地瞬间的下落速度），`src/game.ts` 按速度换算砸头扣血；返回的数组由这个世界复用，只保证到它下一次 `step()` 前。
- **下落中的积木不是落点**，下落的积木会直接穿过它。正常流程到不了这个状态：下落中的积木不可选中，`setPose` 也拒绝对它调用。
- 世界被空气墙和地面围住，正常关卡不存在没有落点的情况。`step` 里对落点查询为空的积木向控制台报一次警告，并在安全下限 `y = -1000` 处停止下移、归零速度（仍保持 `falling`），不会越出索引体积或阻塞同一集合里的其它下落积木。

### 渲染：块组实例化

逐块 `Mesh` 在几千块时就是几千次 draw call；three r187 只把整个 `InstancedMesh` 当成一个整体做视锥剔除（按所有实例的并集包围球），所以按块组分组：

- 32 米一个块组，每块积木在 `register()` 时按当时的中心归入一组，键是"块组坐标 × 颜色"。每个键一个 `InstancedMesh`，几何是共享的单位 `BoxGeometry`，实例矩阵 = 平移 × 绕竖轴旋转 × 缩放到整边尺寸。`invisible` 的积木不进任何组。
- 块组归属登记后不再变：积木移到别的块组时只是原组的包围球变大、剔除变松，渲染结果仍然正确。
- 每帧 `sync()` 遍历全部实例，按 `fixedAlpha` 插值位姿，只重写有变化的实例矩阵（`addUpdateRange` 局部上传），并把该组的 `boundingSphere` 置空，交给 three 重算。重算是整组实例数的开销：同一组（同一块组、同一颜色）里只要有一块在被搬运或下落，这一组每帧都要全量重算一遍（评审 R16；当前规模可以忽略，见"可选后续"的渲染增量同步）。
- **容量必须预扩**：three 的实例缓冲在构造时定长，超出容量的实例没有矩阵数据（GPU 读到全零，缩放为零，不可见）。`ensureCapacity` 溢出时以双倍容量重建 `InstancedBufferAttribute`（拷贝旧矩阵、释放旧 GPU 缓冲、整包上传）。three 的 `WebGLBindingStates.needsUpdate` 会比较 `object.instanceMatrix` 的对象身份，所以替换后 VAO 会自动重建（2026-12-07 修复"部分积木不渲染"）。
- 高亮用独立线框，不改实例颜色；射线拾取走物理世界不走网格，交互逻辑与实例渲染解耦。
- 实例网格 `castShadow` / `receiveShadow` 开启（2026-12-09 起），探照灯与日光阴影贴图的深度 pass 复用同一批实例矩阵；角色的胶囊网格同样投影。

### 日光 / 月光阴影（2026-12-09 接入）

`World.load()` 把关卡的方向光设为投影光（`castShadow`），正交阴影视锥按关卡范围自动对中：

- 视锥中心 = 关卡积木包围盒中心（逐块按 yaw 展开半尺寸后取 bbox），半径 = bbox 的 xz 半对角线 + 2 米；`directionalPosition` 只提供方向，光源沿该方向退到距中心 2 倍半径处，target 放在中心并加进场景（2026-12-12 起，此前是偏移 + 中心，见下一条）。
- 近 / 远平面 = 半径 / 3·半径，关卡范围正好落在两个平面之间（2026-12-12 修复评审 R2：此前近平面 0.5、灯放在偏移 + 中心处，距中心只有约 13 米而半径约 36 米；阴影相机就放在灯的位置上，灯后方 12.7 米以外的部分全在视锥外，第 1 关从出生点到教学挡墙一段、演练场东南角都不投影）；阴影贴图 2048²，`bias = 0`、`normalBias = 0`（2026-12-09 由 `-0.0002` / `0.04` 改为零，规则见"探照灯"的阴影偏移一节：方向光是正交相机，旧值合计约 5.7 cm 容差，略超角色脚底 5 cm 的接触皮肤，月光影子的脚底同样会漏出一个小亮点）。2048 对演练场（视锥约 74 米宽）约 28 px/m，PCFSoft 下够用；超大关卡如嫌糊可再调分辨率或分块（见"可选后续"）。
- 灯的释放：`unload()` 对每盏灯先移出场景再 `dispose()`，方向光的阴影贴图（渲染器在第一次阴影 pass 时分配的渲染目标，连带深度纹理）随之释放；探照灯的由 `SearchlightRenderer.clear()` 释放（2026-12-12 修复评审 R3：此前方向光只移除不释放，每次死亡重置、重开、切关都泄漏一张 2048² 阴影贴图，浏览器实测每次重载净留 2 张纹理、1 个帧缓冲）。
- 白天演练场由此得到全场景日光影子（角色、积木投影到地面）；暗夜关卡里同一套配置就是弱月光投影。探照灯阴影叠加其上，只影响光锥内的亮区。
- 渲染器所有权：注入 `World` 的 `BlockRenderer` 随 `World.dispose()` 一并释放。支持 `clear()` 清空画池与实例条目并保留共享几何、材质和帧循环订阅，供 `World.load()` 切关复用；`register()` 在 `isDisposed` 时直接忽略。暂没有按单块粒度的"注销"接口。

### 探照灯（2026-12-09 接入）

固定位置、匀速水平旋转的搜索光锥，模拟与渲染彻底解耦：

- **模拟**（`src/world/Searchlights.ts`，纯模拟无 DOM）：每盏灯由 `SearchlightSpec`（`position`、`halfAngle` 锥半角、`range` 射程、`pitch` 下倾角、`initialYaw`、`angularSpeed`、可选 `color` / `intensity`）定义，每固定步 `yaw += angularSpeed·Δt`，同时保存 `previousYaw` 供渲染插值。方向约定与角色一致：`yaw = 0` 朝 −Z，`pitch` 从水平向下倾。
- **受照判定**：在角色圆柱轴线上取脚底、中心、头顶 3 个采样点，任一点满足"距离 ≤ 射程 + 与光轴夹角 ≤ 半角（点积预计算 cos）+ 光源到该点 `physics.raycast(..., skipInvisible = true)` 无遮挡"即受照，按 DPS（暂定 40/s，`SearchlightsOptions.damagePerSecond`）经构造注入的 `DamageSink` 窄接口扣血（`PlayerVitals` 结构化满足）；不注入则只暴露 `isPlayerLit`（单测走这条路）。遮挡射线回缩 0.05 米皮肤，贴着采样点的积木面算挡光。开销 = 每盏灯 3 条 3D DDA 射线，与积木总数无关。
- **渲染**（`src/world/SearchlightRenderer.ts`）：每盏灯一个真实 `THREE.SpotLight`（`castShadow`，1024 阴影贴图，`decay = 0` 射程内不衰减，`penumbra = 0.15` 软边只作视觉带不做游戏判定余量，`shadow.bias = 0`、`normalBias = 0`，不设深度偏移，见下条）+ 暗色灯座/灯头圆柱 + 加色混合半透明锥壳（`depthWrite: false`，顶点平移到灯位原点，`sync()` 用 `setFromUnitVectors` 把锥轴对到插值朝向）。每帧按 `fixedAlpha` 在 `previousYaw` / `yaw` 间做最短弧插值并重新瞄准 `light.target`。**灯座与灯头绝不 `castShadow`**（2026-12-09 浏览器定位）：灯头装在光轴上、距灯位 0.3 米、对阴影相机张角约 ±31° 超过锥半角 16°，一旦投影就会把整张深度图写成灯头自身，光锥内所有表面被判遮挡，探照灯对表面的光照归零（只剩锥壳 mesh 的加色叠层，极易误读成"光池"）。
- **阴影偏移必须为零**（2026-12-09 浏览器定位并 A/B 验证）：three 的阴影深度 pass 画的是背面（`shadowSide` 默认取材质 `side` 的反面），封闭的积木和胶囊不会自遮挡，不需要偏移防痤疮；负偏移实际是"接收面比遮挡面远多少才算在影子里"的容差，只在接触处换来漏光。透视阴影相机下这个容差的世界尺寸随距灯距离的平方增长（远平面 25 时 `bias = -0.0005` 在 9 米处约 8 cm，16 米处约 25 cm），加上 `normalBias = 0.02` 共约 10 cm，超过角色胶囊底端离地的 5 cm 接触皮肤加底盖曲率，于是脚下阴影正中央漏出一块八边形亮斑（起跳后胶囊离地升高、间隙超过容差，亮斑随即收缩消失，落地复现）。探照灯与方向光现在都是 `bias = 0`、`normalBias = 0`，由单测断言守住。
- **一致性**：模拟遮挡与 GPU 阴影同源（同一批积木位姿），站进积木影子里即不扣血；`load()` / `clear()` 跟随 `World` 的关卡生命周期，`dispose()` 释放阴影贴图。
- **预算**：WebGL 同时开阴影的 SpotLight 受纹理单元上限约束（通常 4–8 盏）；单关 2–4 盏可忽略。超大地图几十盏时只给最近的 K 盏动态分配真实阴影（见"可选后续"），模拟层无需改动。

## 关卡

关卡数据抽离为纯 JSON 兼容的 `LevelData`（见 `src/world/LevelData.ts`，含 `spawn`、可选 `goal`、`fallDeathY`、`environment`、可选自动边界 `bounds`、`blocks`、`searchlights`），注册表在 `src/levels/index.ts`。当前注册两关，菜单顺序即数组顺序：正式第 1 关 `LEVEL1_LEVEL`（`src/levels/level1.ts`，默认加载，也是启动菜单的背景）与演练场 `SANDBOX_LEVEL`（`src/levels/sandbox.ts`，自由练习）。`World` 会在起点地面绘制绿色圆环；配置了 `goal` 的关卡还会绘制青色终点底座与半透明光柱。

### 第 1 关：暗夜峡谷（2026-12-10 加入）

路线沿 −Z 推进约 60 米（z ∈ [8, −56]，x ∈ [−13, 13]），出生 (0, 1.15, 4) 朝 −Z。三段递进，用到的角色数值全部来自"角色"一表的实测（跳高 1.09 米、平地满速跳约 3.3 米、1 米高处跳下约 4.4 米、支撑容差约 0.5 米）；灯的转速与耗蓝系数沿用暂定初值，待浏览器实测精调。

| 实体         | 中心                                    | 尺寸                   | 备注                                  |
| ------------ | --------------------------------------- | ---------------------- | ------------------------------------- |
| 南段地面     | (0, −0.5, −12)                          | 26 × 1 × 40            | z ∈ [−32, 8]，顶面 y = 0              |
| 沟底         | (0, −6.5, −35)                          | 26 × 1 × 6             | z ∈ [−38, −32]，顶面 −6，深渊的可见底 |
| 北段地面     | (0, −0.5, −47)                          | 26 × 1 × 18            | z ∈ [−56, −38]，顶面 y = 0            |
| 教学挡墙     | (0, 1.125, −4)                          | 26 × 2.25 × 1          | 固定，全宽，顶面 2.25，单箱垫脚翻不过 |
| 自由箱 × 2   | (3, 0.5, −1)、(−3, 0.5, 0)              | 1 × 1 × 1              | 可动                                  |
| 掩体柱 × 3   | (−5, 2, −16)、(5, 2, −21)、(−5, 2, −27) | 2 × 4 × 2              | 固定，顶面 4，灯扫过时投出移动影兜    |
| 庭院箱 × 2   | (2, 0.6, −18)、(−2, 0.6, −29)           | 1.2 × 1.2 × 1.2        | 可动，竖拉到 3 米以上可整体遮住角色   |
| 桥板         | (0, 0.5, −28.5)                         | 1.5 × 1 × 5            | 可动，z ∈ [−31, −26]，顶面 1          |
| 北岸掩体 × 2 | (−5, 1.5, −43)、(5, 1.25, −47)          | 3 × 3 × 3、2 × 2.5 × 2 | 固定，灯扫落点与终点前时的躲藏处      |
| 终点区       | (0, 1.5, −52)                           | 4 × 3 × 4              | z ∈ [−54, −50]，进入即过关            |

| 灯       | 位置           | 锥半角 | 射程 | 下倾 | 初始 yaw | 转速 rad/s | 扫掠圈半径（灯高 / tan 下倾） |
| -------- | -------------- | ------ | ---- | ---- | -------- | ---------- | ----------------------------- |
| 庭院东灯 | (3, 9, −18)    | 0.30   | 26   | 0.78 | 0.3      | +0.45      | 约 9.1 米                     |
| 庭院西灯 | (−6, 8.5, −15) | 0.28   | 24   | 0.75 | −0.6     | −0.55      | 约 9.1 米                     |
| 北岸高灯 | (0, 11, −41)   | 0.26   | 30   | 0.85 | 0        | +0.5       | 约 9.7 米                     |

三段的设计意图与堵死的绕过路线：

1. **暗区起步（z 8 → −12）**：安全出生区 + 全宽 2.25 米挡墙 + 两块 1 米箱。单箱垫脚跳峰约 2.09，翻不过；把两箱叠到 2 米（峰约 3.09）才能过。竖拉单箱到 1.25 米以上就再也跳不上去，所以"搬运 + 堆叠 + 垫脚跳"是唯一解，教学选中、R / C 升降、方向键搬运。
2. **探照灯庭院（z −12 → −32）**：两盏灯转速不同（0.45 与 −0.55 rad/s，各约 14 秒与 11 秒一圈），交错扫过庭院；4 米掩体柱被扫过时在灯线下投出约 4 米长的影兜，借影潜行全程零蓝耗。也可以把庭院箱竖拉到 3 米以上（完全遮住脚底 / 中心 / 头顶三个采样点）再搬运，做移动遮光墙——搬运 3.2 m³ 的箱子约 4.8 蓝每秒加 3 蓝每秒维持，一管蓝只够搬十几秒，考验回蓝节奏。
3. **深渊桥与终点（z −32 → −38 是沟）**：沟宽 6 米、深 6 米（沟底可见但在 `fallDeathY = −3.5` 之下，掉进去即死，掉下去的积木取不回，死亡 / 重开才复位）。沟宽大于板顶起跳的 4.9 米极限跳距，桥板 5 米又短于沟宽——刚体挪到沟正中两端各差 0.5 米，松手必落沟底。解法：选中桥板沿 z 拉 4–7 格（拉伸半轴绕中心对称生长），推到沟上方，两端各搭上 1 米左右松手落成桥；北岸高灯（约 12.6 秒一圈）扫落点，抓间隙过桥冲向终点。

庭院灯的锥角几何上照不到出生点（灯距出生点 20 米以上、光轴下倾比"灯到出生点"的俯角陡 0.4 rad，超过 0.3 的锥半角），北岸高灯射程 30 米够不到出生区，所以开场永远不受照（`World.test` 对所有注册关卡断言这一点）。空气墙由 `bounds` 自动生成：x ±13、z 8 / −56、y −7.1 / 24，含空气地板与顶棚，内表面与地面边缘齐平贴面（贴面不算重叠，`checkInvariants` 干净）。配色：地面 0x86a55e、沟底 0x39434f、挡墙 0xcc6b5a、掩体 0xb08e5a、自由箱 0xc2a45a、桥板 0x6f9fc8；环境与演练场同基调（天空 0x0b1020、环境光 0x405070 × 0.25、月光 0x88aadd × 0.3 自 (5, 10, 7)），不铺网格。三盏 SpotLight 阴影 + 方向光共 4 张阴影贴图，在 GPU 预算（4–8）内。

`tests/levels/level1.test.ts` 用实测数值锁死这些设计点：全宽死亡沟（任意 x 的下行射线只命中死亡线以下的沟底）、岸边与板顶的极限跳都落沟、未拉伸桥板最优摆位落沟底、7 格拉伸架桥后角色全程徒步过沟（板顶 1 米走到岸 0 米不需要跳）、教学墙数值（单箱不过 / 双箱可过）。

### 演练场：暗夜演练场（`src/levels/sandbox.ts`）

路线沿 −Z 方向推进，出生在 (0, 1.15, 0)，可玩区域 50 米 × 50 米（x、z ∈ [−25, 25]），空气墙内表面在 ±24，角色在地面上最远到 ±23.45。

| 实体          | 中心                                | 尺寸                   | 备注                               |
| ------------- | ----------------------------------- | ---------------------- | ---------------------------------- |
| 南侧地面      | (0, −0.5, 9.5)                      | 50 × 1 × 31            | z ∈ [−6, 25]，顶面 y = 0           |
| 北侧地面      | (0, −0.5, −18)                      | 50 × 1 × 14            | z ∈ [−25, −11]，顶面 y = 0         |
| 沟底          | (0, −3, −8.5)                       | 50 × 1 × 5             | z ∈ [−11, −6]，顶面 y = −2.5       |
| 空气墙 × 4    | 北 (0, 10, −24.5)、南 (0, 10, 24.5) | 50 × 20 × 1            | `fixed` + `invisible`，y ∈ [0, 20] |
|               | 东 (24.5, 10, 0)、西 (−24.5, 10, 0) | 1 × 20 × 48            |                                    |
| 台阶 STEP     | (0, 0.2, −4)                        | 2 × 0.4 × 1            | 固定，顶面 0.4，要跳               |
| 方块 BLOCK    | (−2.5, 0.5, −3)                     | 2 × 1 × 2              | 固定                               |
| 平台 PLATFORM | (−6, 0.5, −3.5)                     | 3 × 1 × 3              | 固定                               |
| 斜板 SLAB     | (3.5, 0.4, −2.5)                    | 4 × 0.8 × 1.5          | 固定，yaw 30°，顶面 0.8            |
| 墙 WALL       | (0, 1, −13)                         | 4 × 2 × 1              | 固定                               |
| 桥板          | (2, 0.5, −7.5)                      | 1.5 × 1 × 4            | 可动，z ∈ [−9.5, −5.5]，顶面 y = 1 |
| 积木摞 A      | (−2.5, 0.5 和 1.5, 3)               | 1.5 × 1 × 1.5，共 2 块 | 可动                               |
| 积木摞 B      | (−5, 0.5 和 1.5, −15)               | 1.5 × 1 × 1.5，共 2 块 | 可动                               |
| 积木墙        | (3 和 4.5, 0.5 和 1.5, −14)         | 1.5 × 1 × 1.5，共 4 块 | 可动，2 × 2                        |

沟槽贯穿整个地图宽度：5 米宽（满速跳不过去）、2.5 米深，掉进去跳不出来（跳高 1.09 米）；沟底在 `fallDeathY`（−20）之上，摔不死，要出来得点重开（右上角的重开按钮：重载本关、回出生点，统计清零）。玩家在沟里可以从桥板下方钻过，头顶净空 0.25 米。

`LevelBlockSpec` 里带 `movable: true` 的是可动积木（共 9 块），其余一律 `fixed`，包括台阶和方块这些小障碍。演练场（2026-12-09 起为暗夜主题，关卡名"暗夜演练场"）：天空 `0x0b1020`，地面 `0x8fb573`，障碍和可动积木 `0xb08e5a`，墙 `0xcc6b5a`，桥板 `0x6f9fc8`，有一盏环境光（`0x405070`，强度 0.25）、一盏投月影的方向光（`0x88aadd`，强度 0.3，位置 5, 10, 7，阴影视锥按关卡范围对中，见"日光 / 月光阴影"）和 50 × 50 网格辅助线。暗夜基调下探照灯光锥与光池内的积木 / 角色影子是画面的主导视觉（浏览器截图验收过）。

2026-12-09 起演练场带两盏演示探照灯（也是探照灯系统的浏览器验收场）：一盏在 (5, 9, −3)，锥半角 0.28 rad、射程 25 米、下倾 0.6 rad、逆时针 0.5 rad/s；一盏在 (−6, 10, −14)，锥半角 0.32 rad、射程 28 米、下倾 0.55 rad、顺时针 0.42 rad/s。

实测结论（Node 下用真实的 `Player` 模拟）：

- 5 米宽的沟，满速助跑加跳跃过不去，最远到 z ≈ −10.4 就落到沟底。
- 桥板**不拉伸也能过沟**：桥板北端离北岸只有 1.5 米，北岸又比桥面低 0.95 米，从桥板末端直接走出去就能落到北岸（z = −10.08 处失去支撑，z = −11.67 处落地），助跑跳跃更没问题。"拉伸过沟"这个谜题目前可以绕过。

`World.unload()` 和 `World.dispose()` 会同步清空场景、块组渲染器和物理世界（调用 `PhysicsWorld.clear()`；清理之前先发 `world:unloading`），`World.load()` 先卸载旧关再加载新关，支持关卡切换与重开。`Player.spawn(position?, yaw?)` 支持按关卡指定出生点和初始朝向；视角总是复位——`yaw` 不传时按 0 处理，俯仰回默认，不保留出生前的朝向。

## 规模账

2026-12-07 实测，Node 26、不含 GPU，1 万块 1 米立方体按 2 米间距铺开：

| 操作                                           | 耗时                                |
| ---------------------------------------------- | ----------------------------------- |
| 加载（`addBlock` + `register`，1 万块）        | 约 39 ms                            |
| `BlockRenderer.sync()`，每帧                   | 约 0.3–0.5 ms                       |
| `physics.step()`，没有积木下落 / 50 块同时下落 | 接近 0 / 0.25 ms（每块每步约 5 µs） |
| 悬停拾取射线、角色移动一步                     | 不到 0.02 ms                        |
| 持有积木的一个子步（`canPose` + `setPose`）    | 约 0.001 ms                         |
| `checkInvariants()`                            | 约 2.5 s                            |
| 画池数量                                       | 64 个 `InstancedMesh`               |

CPU 侧离 60 FPS 的预算很远。`sync()` 是唯一一项随积木总数增长的每帧开销。GPU 侧（64 次 draw call、约 12 万个三角形）还没有在浏览器里验收。

整块的超大固定地面是加载时的主要开销：1000 米 × 1000 米、1 米厚的一块地面要登记 62,500 个格，耗时 45–63 ms。地图继续变大时，地面需要分块或者单独处理。`bounds` 自动生成的边界墙是同一类开销，而且按整块登记：1 公里 × 1 公里的关卡仅边界墙（5–6 块）就占 137,529 个格，约 50 ms，是上面这块地面的两倍多（评审 R15，做法见"可选后续"）。

## 测试策略

- 每个模块的单元测试用可以手算的确定场景；四项检查（typecheck / lint / format / test）全绿是底线。
- **差分测试是增量维护的安全网**。在 60 块随机堆叠的积木上做 1000 次随机操作（约 15% 空投、34% 旋转 ±90°、13% 增量移动、其余随机拉伸），每次操作后推演到稳定，再检查：
  1. `checkInvariants()` 没有违反。
  2. 每块 `resting` 积木的 `supports` 等于一次独立的全量线性扫描的结果。
  3. 每 10 次操作把 `SpatialHash.query` 的结果和全量暴力筛选对一次。
- 差分测试直接调 `canPose` + `setPose`，不经过 `hold` / `release`，所以持有状态没有被它覆盖。
- 随机数用固定种子，失败可以复现。
- 浏览器实测沿用既有方式：跑场景清单，用 `window.__game` 读状态，截图确认，console 无错误。

测试矩阵（2026-12-14，共 301 个）：

| 文件                                       | 覆盖                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `tests/assets/character.test.ts`           | 素材探针（happy-dom，`public/models/character/` 七个 FBX 齐全才运行）：文件表与磁盘一一对应、每个文件可解析且带一个片段、只有 `idle.fbx` 带蒙皮网格其余纯骨架、六个片段的轨道目标全部落在 idle 骨架集合内、构建后高度 2.2 米脚底贴地；打印各片段时长 / 骨骼数 / 轨道数作核对工具；文件缺失整文件 skip，干净检出仍可跑全套                                                                                                                                                                                                                                                                                                            |
| `tests/core/EventSystem.test.ts`           | 订阅、退订、处理函数出错隔离                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `tests/core/InputManager.test.ts`          | 按键和鼠标状态、拦截策略、失焦释放、滚轮、Esc 绑定、非 canvas 元素点击过滤、禁用输入（吞键放行 Esc、释放按键、忽略鼠标滚轮）（happy-dom）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `tests/entities/Player.test.ts`            | 移动、视角、跳跃缓冲、土狼时间、渲染插值、自定义出生位姿、无 yaw 出生也复位视角、落地落差上报（跳跃 / 走下平台 / 平台起跳）、默认胶囊挂载、`setBody` 替换与旧资源释放、`spawn` 复位身体、`syncRender` 传帧增量与只读快照（速度隔离 / 离地 / 暂停）、`dispose` 释放与销毁后 `setBody` 保护                                                                                                                                                                                                                                                                                                                                            |
| `tests/entities/loadCharacter.test.ts`     | `FbxCharacterBody` 构造校验（合成根节点，不触发真实下载）：缺 idle 根、idle 无蒙皮网格、状态根无片段、片段轨道指向 idle 骨架外的骨骼，均带原因抛错；归一化（缩放到目标高、脚底贴地、朝向偏移、投影开 / 剔除关）；`update` 推进 idle 片段（骨骼位姿随 mixer 时间变化）与暂停冻结、`reset` 回起点、`dispose` 恰好一次释放几何体与材质                                                                                                                                                                                                                                                                                                  |
| `tests/entities/ThirdPersonCamera.test.ts` | 轨道、遮挡收缩、最小距离                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `tests/systems/Blocks.test.ts`             | 包围盒、分离轴测试（和通用多边形判定对拍）、射线                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `tests/systems/SpatialHash.test.ts`        | 查询和暴力筛选对拍、去重、格边界、DDA 射线、`clear()`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `tests/systems/Physics.test.ts`            | 射线、角色移动、支撑关系、下落、头顶支撑、砸头事件（落速 / 落地无事 / 另一世界 step 之后结果保留）、持有、`removeBlock`（含移除被持有的积木即结束持有）、`clear()`、安全下限、`checkInvariants`、差分测试、对不在世界里的积木抛错（已移除、属于别的世界、清空之后）                                                                                                                                                                                                                                                                                                                                                                  |
| `tests/entities/Manipulation.test.ts`      | 悬停、选中、拉伸、旋转、键盘移动、作用距离；单击只在 `mouseUp` 里入队、固定步开头处理，暂停释放按键的合成 mouseUp 不入队；法力池：维持扣蓝、蓝尽自动松手、按体积逐格伸缩扣蓝、部分被挡按实际体积、旋转 / 移动整帧预判与按比例扣蓝、蓝 0 拒绝选中、收到 `world:unloading` 释放选中并丢弃排队中的滚轮格；耗蓝系数：构造参数覆盖 + `applyTuning` 整体替换                                                                                                                                                                                                                                                                               |
| `tests/entities/PlayerVitals.test.ts`      | 扣血与死亡事件、死亡后免疫、`depleteHealth`、蓝量预判扣除、延迟回蓝（花费重置延迟）、`reset()`、`applyTuning` 整体替换选项（池不缩放，`reset()` 后按新上限回满）                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `tests/session/GameSession.test.ts`        | 启动 menu 暂停且输入禁用、开关切关与统计清零、`game:runStarted`（开局发、playing 中重开也发、死亡重置与 `resume` 不发）、`elapsed` 只在 `playing` 累计、死亡重置（统计留存、延迟到步末）、连死计数、终点过关与暂停、无 `goal` 关卡、Esc 切换、`cleared` 弹窗回到的菜单不能恢复（Esc 和 `resume()` 都停在菜单，计时不再累加）、重新开一局后可恢复、`restart` / `resume` 边界、`dispose`                                                                                                                                                                                                                                               |
| `tests/world/Searchlights.test.ts`         | 光锥几何（距离 / 锥角点积）、匀速扫掠与插值前值、朝向旋转、静态墙遮挡与挪开后复照、拉伸积木当步遮挡、空气墙不挡光、单采样点挡头仍受照、扣血与无 sink 路径、`load` / `clear`、`applyTuning` 替换 DPS                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `tests/world/World.test.ts`                | 关卡加载与切换卸载、`LEVELS` 全量校验、自动边界生成、终点区判定、实例数、不变量、出生点有支撑且初始不受照、顶面射线对齐、探照灯 SpotLight 数量与投影、日光投影、阴影视锥罩住全部注册关卡、零阴影偏移、卸载时释放阴影贴图、`unload()` 在清空之前发 `world:unloading`                                                                                                                                                                                                                                                                                                                                                                  |
| `tests/levels/level1.test.ts`              | 第 1 关设计自检：全宽死亡沟（任意 x 的下行射线只命中死亡线以下的沟底）、岸边与板顶极限跳都落沟、未拉伸桥板最优摆位落沟底、7 格拉伸架桥后角色全程徒步过沟、教学墙数值（单箱 2.09 不过 / 双箱 3.09 可过）                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `tests/world/BlockRenderer.test.ts`        | 实例矩阵和位姿一致、位姿变化后更新、`clear()` 复用、`dispose` 与释放后注册保护                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `tests/world/SearchlightRenderer.test.ts`  | SpotLight 参数与阴影贴图、零阴影偏移回归断言、锥壳材质、灯体不投影回归断言、朝向插值瞄准、`clear()` 复用、`dispose()` 退订                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `tests/ui/Hud.test.ts`                     | 红蓝条与数值随状态刷新、受击红边闪烁与定时器重置、轴提示（无操作手柄时隐藏、键名取自 `ACTIONS`）、按键提示（从 `ACTIONS` 生成）、`dispose()`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `tests/ui/LevelMenu.test.ts`               | 选关卡片按 `LEVELS` 动态生成、点卡开卡、游玩态右上角关卡名与重开 / 选关、过关弹窗重玩 / 下一关 / 选关、最后一关隐藏下一关、随 `game:stateChanged` 切换显隐、`dispose()`（happy-dom，mock 注册表双关卡）                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `tests/ui/DebugPanel.test.ts`              | 读数更新、FPS 统计、F3 开关                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `tests/config/level.test.ts`               | `resolveLevelTuning`：无关卡时返回纯默认值；关卡 `tuning` 按键深合并到默认值上（未触及的键保持默认）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `tests/game.test.ts`                       | 集成测试（happy-dom）：用 `FakeLoopHost` 跑 `createGame()` 的真实接线——持有积木时从菜单切关、点重开，选中被释放且旧积木不进新关卡（举在半空的那块也不会砸头）；死亡重置后角色、血蓝、选中、积木、探照灯全部回到初始状态；过关后 Esc 进菜单再 Esc 停在菜单（计时不动，灯下不再扣血）；暂停时画面和相机停在已画的那一帧，过关那一步之后余量清零；每关数值覆盖（启动进带 `tuning` 的关即生效；`startLevel` 应用、切回普通关还原伤害规则与耗蓝；带 `tuning` 的关里受照扣血和选中维持按新数值）；角色身体工厂注入（加载中保留胶囊、解析后替换并驱动重置 / 渲染 / 销毁、已销毁后解析直接释放、拒绝或同步抛错回退胶囊）；`dispose()` 拆干净 |

没有覆盖到的行为：差分测试里的持有操作（操作循环不经过 `hold` / `release`）；差分场地里没有悬挑、桥形这类多级支撑的形状（操作循环可加入 hold / 移动 / release，场地加悬挑和桥形布局）；`Manipulation` 的蓝耗用理想化的假法力池（12 位有效数字消除固定步浮点噪声）验证规则；集成测试（`tests/game.test.ts`）接了真实 `PlayerVitals`，但只断言切关 / 重开后不再扣维持蓝，耗蓝规则本身仍只由假法力池验证；`Engine` 自身的暂停 / 恢复规则没有单测（构造 `Engine` 需要 WebGL）：用例跑的是 `FakeLoopHost` 里照抄的那份逻辑，`Engine` 这一份只在浏览器里实测过（暂停 0 位移、恢复等于正常一帧、过关那一帧与修复前相同），120 / 144 Hz 下恢复瞬间的表现只有按 `Engine.animate` 的逻辑写的脚本推演，没有实机量过；第 1 关的灯扫动态（庭院影兜观感、北岸灯的过桥窗口）与架桥蓝耗路线只做了数值推演，没有浏览器实测。固定步管线的顺序没有测试护栏：交换 `fixedSteps` 里 `Player` 与 `Manipulation` 的位置，现有用例不会变红，顺序只靠 `src/game.ts` 里那一个数组保证。过关弹窗上"下一关"按钮没有单独的用例——它和关卡卡片走的是同一个 `startLevel`，而真实关卡里没法在持有积木的状态下走进终点（可动的积木都离终点 12 米以上）。第 1 关教学墙的用例从关卡数据读墙高再和跳跃数值比较，没有用真实的 `Player` 模拟"单箱垫脚跳翻不过墙"。角色素材探针在 vitest 里走 `fs` + `FBXLoader.parse`，`loadCharacter()` 的 HTTP 加载路径（`FileLoader` 经 vite 静态服务）没有单测，只在浏览器里实测过（2026-12-14：七个文件并发加载、胶囊被替换、idle 驱动骨骼、无控制台报错）；蒙皮网格在探照灯 / 月光下的自阴影观感（验收清单第 8 条）待浏览器验收。

### 测试基建的坑（写新测试前先读）

- `FakeLoopHost` 是 `Engine` 的替身：真实场景、fov 75 的相机、固定步和每帧回调，手动推进。`host.step` 只驱动注册过的固定步回调：单独测 Player / Manipulation 时 `physics.step` 没人接线，测试下落必须显式调用；用 `createGame()` 组装整局后，它会连同 `physics.step`、探照灯、`GameSession` 一起推进。
- `FakeLoopHost` 的暂停语义照抄 `Engine`：`setSimulationPaused()` 不动余量，暂停期间 `host.render(alpha)` 和 `host.step(seconds, alpha)` 的 `alpha` 都不生效，画面保持暂停前最后一次 `render` 的系数（想让暂停前的画面落在某个系数上，先 `host.render(0.9)` 再暂停）；固定步里触发暂停的那一步之后余量清零。
- 测试里 `pickBlock` 前必须 `camera.updateMatrixWorld()`：`Object3D.lookAt` 只更新四元数不重组矩阵，游戏内渲染器每帧会做，测试里不会。
- happy-dom 21 实现了 `WheelEvent`，滚轮测试可以直接派发。vitest 默认是 node 环境，DOM 测试在文件头加 `@vitest-environment happy-dom`。
- 落地类断言要等角色真正落地（0.4 秒时还在下落途中）。
- 长积木扫掠的接触角比估算早得多（角点离邻居边 0.35 米时 10° 就接触），这类断言只写定性结论。
- 闭包内赋值的局部变量 TS 会收窄成 `never`，改用持有者对象（属性收窄在函数调用后重置）。
- `Player.position` 和 `facingYaw` 是渲染插值状态；模拟真值用公开 getter `simulationPosition`、`simulationYaw`（固定步逻辑必须读真值）。
- 整局游戏可以在 happy-dom 下组装：`createGame(host.asEngine(), level)`（见 `tests/game.test.ts`）。开局是 `menu`，要先 `session.startLevel(level)`；每个用例结束后 `game.dispose()`、`input.dispose()`，再 `input.setEnabled(true)` 复位输入单例。要用真实点击选中积木，就把积木中心用相机 `project` 成屏幕坐标再派发鼠标事件（NDC 转客户端像素，是 `Manipulation.getPointerRay` 那次换算的逆运算）。单击入队后要推进一步才生效：单元测试的 `click()` 助手和集成测试的 `clickOn()` 都在派发事件后调一次 `manipulation.fixedUpdate(0)`——dt 0 不产生维持、移动或灯扫，账面数字不受影响。`NodeListOf` 在当前 tsconfig 下不能直接展开，要用 `Array.from`。Player / Manipulation / GameSession 不再自己注册固定步，单测要在 `beforeEach` 里像 `game.ts` 的管线那样按顺序把它们的步进函数挂到 host 上。
- `eslint.config.ts` 不在 `tsconfig.json` 的 `include` 里，`npm run typecheck` 不检查它。改了 `LAYERS` 或生成的正则，要单独对它跑一次：`npx tsc --noEmit --strict --skipLibCheck --module esnext --moduleResolution bundler --allowImportingTsExtensions --verbatimModuleSyntax eslint.config.ts`。

## 已知问题

- **演练场桥板谜题可以绕过**：不拉伸也能走到对岸。正式第 1 关的深渊桥已把同类缺陷堵死（6 米沟宽 + 5 米桥板，见"关卡"）；演练场本身留待下次调整时把桥板挪回南岸（见"后续待办"）。
- 没有 README（游戏内按键提示已由 `Hud` 右下角覆盖）。
- 过关流程只做过局部的浏览器实测（2026-12-12，应用内浏览器）：传送到终点前走进终点，弹窗出现；弹窗上的 选关 / 重玩、过关后连按 Esc 都走过。从选关开始打通全关（叠箱过墙 → 躲光 / 挡光 → 架桥 → 过关 → 切关）的浏览器验收仍待上手实测。
- **F3 在菜单和过关状态下无效**（评审 R20，暂不修）：输入禁用时只放行 Esc（见"游戏流程"的输入隔离），`DebugPanel` 监听的 `input:keyDown` 被吞掉，调试面板在这两个状态下开关不了。只影响调试；要在菜单里看面板，把 `toggleDebugPanel` 加进 `InputManager` 的放行名单。
- **阴影贴图类型实际是 `PCFShadowMap`**：three r187 已经移除 `PCFSoftShadowMap`，`src/core/Engine.ts` 设的还是这个旧值，`WebGLShadowMap.render` 会警告一次并降级成 `PCFShadowMap`。结论来自读 three 源码，启动时那条警告没有抓到。
- **方向光的视锥半径只算水平方向**：半径取关卡积木包围盒的 xz 半对角线（`World.ts` 的 `levelExtent`），很高的关卡会重新伸出近平面或上下两个平面。`tests/world/World.test.ts` 的视锥用例会报出是哪一关；修法是半径改用真正的三维半对角线。

## 决策记录

| 决定             | 结论                                                                                                                                                                                                                                                                                                              | 放弃的备选                                                                                                                                                                                                 |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 旋转             | 按住 Q / E 连续转                                                                                                                                                                                                                                                                                                 | 每按一下转 15°                                                                                                                                                                                             |
| 搬运             | 方向键移动（按玩家朝向），R / C 升降（2026-12-07 用户实测后裁定）                                                                                                                                                                                                                                                 | 鼠标拖拽（射线法依赖相机视角，近水平视角易跳变，手感差且实现复杂）                                                                                                                                         |
| 移动时的高度     | R / C 只上下移动                                                                                                                                                                                                                                                                                                  | 移动中用滚轮升降                                                                                                                                                                                           |
| 稳定规则         | 投影有任何重叠就算稳                                                                                                                                                                                                                                                                                              | 重心落在支撑面内才算稳                                                                                                                                                                                     |
| 索引             | 稀疏哈希网格 + 增量维护                                                                                                                                                                                                                                                                                           | 变化时全量重算                                                                                                                                                                                             |
| 世界边界         | 空气墙 + 足够大的地面，积木掉不出去                                                                                                                                                                                                                                                                               | 掉出后回到初始位姿                                                                                                                                                                                         |
| 规模             | 按 1 万块积木验收                                                                                                                                                                                                                                                                                                 |                                                                                                                                                                                                            |
| 头顶落物         | 积木砸到玩家头顶停住（后续接扣血），玩家走开继续落（2026-12-06 用户裁定）                                                                                                                                                                                                                                         | 释放后正下方有角色则悬停（已废弃）                                                                                                                                                                         |
| 积木状态         | 三态：静止 / 下落 / 持有；选中即持有，取消选中释放（2026-12-07 用户裁定）                                                                                                                                                                                                                                         | 两态模型（持有与选中分离）                                                                                                                                                                                 |
| 持有与支撑       | 持有中的积木是合法支撑面和落点：不压别人，但可以被压（2026-12-08 用户裁定）                                                                                                                                                                                                                                       | 额外维护一套"临时支撑"集合                                                                                                                                                                                 |
| 持有距离         | 超过 12 米自动取消选中并释放（2026-12-08 用户裁定）                                                                                                                                                                                                                                                               | 无限牵引（走多远都能拉伸、旋转）                                                                                                                                                                           |
| 耗蓝模型         | 每固定步先预判蓝量、够才执行；选中维持计时扣蓝，蓝尽自动松手并拒绝新选中（2026-12-08 计划定案）                                                                                                                                                                                                                   | 事后统一结算（操控可能超支、蓝量变负）                                                                                                                                                                     |
| 玩家数值         | 扣血三来源与耗蓝四系数按"血量、法力与耗蓝"一表的暂定参数实现，待浏览器实测精调                                                                                                                                                                                                                                    | 直接上最终手感数值（没有可玩关卡前无法实测）                                                                                                                                                               |
| 探照灯受照       | 圆柱轴线上/中/下 3 采样点 + 物理 DDA 遮挡射线，与 GPU 阴影同源（2026-12-09 计划定案）                                                                                                                                                                                                                             | 逐像素读回 GPU 阴影（不可行）；整圆柱逐点采样（浪费，三点已够）                                                                                                                                            |
| 浏览器快捷键     | 带 Ctrl / Meta / Alt 的组合一律放行（上一轮评审时的取舍，用户未明确表态）                                                                                                                                                                                                                                         | 所有按键都拦截                                                                                                                                                                                             |
| 死亡重置时序     | 死亡只记待办，重置延迟到同一个固定步末尾执行（`GameSession` 的步进是固定步管线的最后一项，见"更新顺序"）（2026-12-10 实现取舍；2026-12-13 起顺序由 `fixedSteps` 数组显式写出）                                                                                                                                    | 事件回调里立刻重载（会在结算半途拆掉物理世界与探照灯）                                                                                                                                                     |
| 固定步顺序       | 各系统不再自注册，步进函数按顺序排进 `createGame()` 的一个数组，只向 `Engine` 注册一个回调依次调用（2026-12-13，评审 R7）                                                                                                                                                                                         | 靠各构造函数的注册先后（`Set` 插入顺序）：调整一行不会有任何报错，只有难归因的现象                                                                                                                         |
| 单击时序         | `mouseUp` 监听只入队一次单击，拾取和 `hold` / `release` 在下一个固定步开头做，作用距离读模拟位置（2026-12-13，评审 R8）；暂停的 `releaseAll` 合成 mouseUp 是清理通告，不入队                                                                                                                                      | 在 DOM 事件回调里直接改物理状态（两个固定步之间改动，和固定步内的维持用两套位置）                                                                                                                          |
| 菜单输入隔离     | 非 `playing` 禁用输入只放行 Esc + 始终丢弃落在非 canvas 元素上的鼠标按下；两条规则各管一半（2026-12-10 实现取舍）                                                                                                                                                                                                 | 只靠暂停模拟（按住的键会留到恢复后、菜单点击仍会穿透拾取）                                                                                                                                                 |
| Esc 语义         | 只在 `playing` 与 `menu` 间互切；`cleared` 下 Esc 一律回选关菜单（2026-12-10 实现取舍）；已过关的一局 `resume()` 直接返回，`startLevel` 才清零标志（2026-12-12 评审 R4，补上经菜单绕回 `playing` 的漏洞）                                                                                                         | `cleared` 下 Esc 恢复游戏（角色还站在终点里，会原地再次过关）                                                                                                                                              |
| 启动流程         | 启动即加载默认关卡（`DEFAULT_LEVEL`，现为第 1 关）做菜单背景，默认 `menu` 状态暂停模拟（2026-12-10 实现取舍）                                                                                                                                                                                                     | 启动直接进第一关；空场景菜单（没有可渲染的背景）                                                                                                                                                           |
| 统计口径         | `elapsedSeconds` / `deaths` 跨死亡保留（本关累计战绩），只有 `startLevel`（开新局/切关）清零（2026-12-10 实现取舍）                                                                                                                                                                                               | 死亡时清零（无死亡次数可看）；跨关保留（不同关的战绩混在一起）                                                                                                                                             |
| 第 1 关谜题数值  | 沟宽 6 米 + 桥板 5 米：极限跳（岸边 3.8、板顶 4.9 米）和刚体搭桥都够不着对岸，z 拉伸 ≥ 1 米是必经；教学墙 2.25 米（单箱峰 2.09 不过、双箱 3.09 可过）；灯转速、庭院尺寸与耗蓝路线沿用暂定初值（2026-12-10 实现取舍，浏览器实测后再精调）                                                                          | 沟 5 米（桥板 6 米免拉伸即可搭上，谜题退化）；墙 2 米（单箱直接过，教学失效）                                                                                                                              |
| 重载时的选中复位 | `World.unload()` 在清理之前发 `world:unloading`，`Manipulation` 收到后在旧关卡里松手，顺序由 `World` 自己保证；物理层对不在世界里的积木抛错，积木离开世界即结束持有（2026-12-12 实现取舍）                                                                                                                        | `GameSession.spawnLevel` 里先调 `manipulation.reset()` 再 `world.load()`：每个调用方都得记得这个顺序，放反了就把旧积木释放进新关卡；继续只靠监听 `player:died` 松手：只覆盖死亡，切关和重开会留下幽灵积木  |
| 组装代码的位置   | 接线集中在 `src/game.ts` 的 `createGame()`，`main.ts` 只做入口，集成测试用 `FakeLoopHost` 跑同一份接线（2026-12-12 实现取舍）                                                                                                                                                                                     | 接线留在 `main.ts`、测试里照抄一份：会随代码漂移，测不到组装本身                                                                                                                                           |
| 方向光的距离     | `directionalPosition` 只取方向：灯沿该方向退到距关卡中心 2 倍视锥半径处，近 / 远平面 = 半径 / 3·半径；卸载时对灯调 `dispose()`，阴影贴图随关卡释放（2026-12-12 评审 R2 / R3）                                                                                                                                     | 偏移 + 中心、近平面 0.5：偏移的长度只有约 13 米，灯落在关卡里面，出生区一整段不投影；只移除不释放：每次重载泄漏一张 2048² 阴影贴图                                                                         |
| 暂停时的画面     | 暂停 / 恢复都不清 `fixedAccumulator`：画面停在最后一次画的那一帧，恢复时从同一处继续；只有固定步内部的暂停（过关判定）清零，画面停在那一步开始时的状态（2026-12-12 评审 R5）                                                                                                                                      | 暂停时把渲染系数置 1（评审原建议）：按 Esc 暂停变成前跳同样的幅度，恢复时停顿一帧，过关弹窗出现那一帧前冲 1–2 步（浏览器实测）；修复前的做法：暂停、恢复都清零，按 Esc 暂停回跳最多一个固定步              |
| 常量的归属       | 按领域集中在 `src/config/`：每类一个文件，默认值只读导出；外部覆盖机制（localStorage `abgate:config`、`window.ABGateConfig`）随每关覆盖落地于 2026-12-13 移除，调参入口只剩 config 默认值 + 关卡 `tuning`（2026-12-12 评审 R6 / R11）                                                                             | `GameTuning` 经构造参数下发 + `level.tuning` 关卡级覆盖（评审原建议）：要改每个系统的构造和关卡数据结构，超出归拢常量本身；留在各模块原地：改角色尺寸仍要同时改多处                                        |
| 每关数值覆盖     | 玩法五类（血蓝 / 回蓝、伤害、耗蓝系数、探照灯 DPS）可按关覆盖：`LevelData.tuning` 按类别深合并到 config 默认值上，`World.load()` 收尾发 `world:loaded`，组装层监听后经 `applyTuning` 全量替换下发（全量替换保证幂等）；运动、物理、相机刻意不参与——角色手感必须跨关一致（2026-12-13 实现，补齐 R11 的关卡落脚点） | 系统各自监听 `world:loaded`：四个接收方四种机制，漂移难查；切关时重建各系统：引用关系全部要重接；只给 `PlayerVitals` / `Searchlights` 传构造参数（它们本就支持）：覆盖不到伤害规则和耗蓝系数               |
| 角色身体可替换   | `Player` 只持 `THREE.Group` 根节点并通过 `CharacterBody` 窄接口挂载视觉身体（默认 `CapsuleBody`）；`createGame()` 通过可选 `options.character` 异步工厂加载替换，加载中或失败保留胶囊，游戏已销毁时直接释放加载结果（2026-12-14，角色模型与动画阶段 1）                                                           | 在 `Player` 内直接加载模型并管理动画：把资源 I/O 耦进模拟类，单测和无素材运行都要额外打桩                                                                                                                  |
| Mixamo FBX 直读  | three 的 `FBXLoader` 直接读 Mixamo FBX Binary 7.7，不做 Blender 转换：真实文件经浏览器验证通过（2026-12-14，阶段 2——此前计划里唯一未验证的风险点）；模型尺寸、脚底和朝向不信任 FBX 单位与朝向约定，按绑定姿势包围盒归一化到碰撞圆柱身高，Mixamo 默认 +Z 朝向用 `facingYawOffset = π` 转到游戏 −Z                  | 先走 Blender 合并成 GLB（计划原第一版思路）：多一道工序和一次 Blender 安装，等口头报告后按体积需要再做（可选阶段 6）；信任 FBX 单位系数：Mixamo 厘米制下缩放各文件处理不一，包围盒归一化对所有导出设置稳健 |

除注明日期的条目外均为用户确认过的决定。

## 明确不做

- 斜坡、异形几何体、积木倾斜或翻倒。
- 刚体动力学：求解器、摩擦、堆叠稳定性。
- 第三方物理引擎。
- 操作被压住的积木。
- 推开邻近的自由积木：碰到就停。
- 关卡编辑器、存档。

## 后续待办

核心玩法（选关、血量与法力、旋转探照灯与暗夜光照、正式第 1 关）已于 2026-12-11 全部落地，需求映射与设计细节见前文各节。`report/acmtog.tex` 仅作中期留档，不再修改。

2026-12-12 的代码评审共 22 条（R1–R22），评审文件不再保留，文中"评审 Rn"指它的条目编号。除下面几处外都已处理；2026-12-14 决定暂时不修，各条的做法写在它所在的条目里：R12 关卡数据校验函数、R15 自动边界墙、R16 块组包围球重算、R21 剩余的两处、R7 和 R8 没做的后半截（都在"可选后续"），R20 菜单里 F3 无效（"已知问题"），R22 演练场的手写围墙（"修复已知问题"）。

### 修复已知问题

- **演练场桥板谜题可以绕过**（如后续调整演练场）：把桥板整体挪回南岸，北端离北岸 5.5 米以上（比 4.4 米的极限跳多 1 米余量）。中心放在 x = 2、z = −3.5 会和斜板重叠，换个 x 即可，比如中心 (8, 0.5, −3.5)。跳跃距离实测（按 6.6 m/s 起跳、20 m/s² 重力估算，与模拟一致）：平地满速跳约 3.3 米，两侧各有 0.5 米的支撑容差；从高 1 米的桥板末端助跑跳、落到低 1 米的岸上约 4.4 米；不跳直接走出末端能过 2.2 米（1.5 米缺口 + 0.95 米落差）。同一次调整里把 14 块手写的不可见围墙换成 `bounds` 自动生成（评审 R22）：第 1 关已经是这么做的，两套写法要分别维护，`tests/world/World.test.ts` 里的 17 和 31 两个期望值也是跟着手写版本写的。

### 推迟的收尾工作（2026-12-07 决定暂不做）

- `DebugPanel` 加几行：积木数（静止 / 持有 / 下落中）、悬停和选中的积木、是否自由、索引占用的格数、最近一步模拟的耗时。
- DEV 快捷键触发 `checkInvariants()`，把违反项打到控制台。
- README（游戏内按键提示已由 `Hud` 右下角覆盖）。
- 1 万块积木的压测地图生成器（DEV），1080p 60 FPS 验收。

### 可选后续

按价值排，做到哪一步有余力再做：

- **超大地图探照灯渲染池**：单张地图探照灯超过 GPU 阴影贴图上限（通常 4–8 盏）时，只给距玩家最近的 K 盏动态绑定真实阴影 `SpotLight`，其余仅渲染光锥壳；模拟层按光锥包围球进哈希索引即可，关卡格式与玩法逻辑不变。
- **超大关卡日光阴影**：关卡视锥半径随地图增大后 2048 阴影贴图会变糊；可按距玩家范围收紧阴影视锥（跟随相机的滚动视锥）或提高分辨率。
- **更多递增难度关卡**：第 2、3 关，可复用第 1 关的三段递进结构（教学 → 潜行 → 综合）。全关数值已集中在 `src/config/`，"这一关更疼 / 更耗蓝"直接写进关卡数据的 `tuning` 字段（见"血量、法力与耗蓝"一节）。
- **关卡数据校验函数**（评审 R12）：关卡的检查现在散在 `tests/world/World.test.ts` 的循环和 `tests/levels/level1.test.ts` 里，用 `expect` 写死，别处复用不了。在 `src/world/LevelData.ts` 加 `validateLevel(level): string[]`：id 不重复、出生点在 `bounds` 内且有支撑、终点在 `bounds` 内、可动积木互不重叠、灯在 `bounds` 内且数量在预算内、`fallDeathY` 低于所有可行走面；测试和下面的地图导入脚本共用。
- **第三方可视化地图导入脚本**：CLI / 转换器，把 Three.js Editor 导出的 `.json` 或 Blender 导出的 `.glb` 转成 `LevelData` JSON，自动量化对齐并跑 `checkInvariants()` 校验（结构上的检查交给上面的 `validateLevel`）。
- **局内计时 / 死亡次数展示**：`GameSession` 已累计 `elapsedSeconds` / `deaths`（跨死亡保留），只差 HUD 显示。
- **加敌人或 NPC 之前要先做的两件事**（评审 R21 剩余的部分，现在都不影响功能）：`PlayerVitals` 直接用全局 `eventBus` 发 `player:damaged` / `player:died`，改成注入两个回调、由 `game.ts` 接总线——必须先于任何 NPC 做，否则 NPC 的死亡会触发玩家这一关的死亡重置；`PhysicsWorld` 只认一个角色，`canPose`、落点搜索、头顶支撑读的都是同一份角色位置和形状，改成登记多个角色句柄。
- **受击 / 被砸镜头震动**：血条红边闪烁已有，补镜头层反馈。
- **升降台**：竖直拉伸时把站在上面的角色一起抬高。
- **落点提示**：移动时在下方支撑面上画出积木的投影，放到高处时更好瞄准。
- **放下时吸附**：落点在 0.25 米以内时直接贴上，省去短距离下落。
- **压到角色**：下落途中角色走进落点范围时，回到存档点。
- **粘住模式**：侧面接触也算稳，沿接触关系做一次到地面的可达性搜索，并处理连锁下落。
- **重心判定**：把"投影重叠"换成"中心点落在支撑面内"，更真实。
- **拉伸和旋转的反馈**：缓动动画、音效、粒子。
- **超大积木**：超过几十米的可操作积木放进更粗的一层格，或改用 loose octree。
- **渲染增量同步**：`sync()` 改成只处理位姿变过的积木；积木跨块组时迁移；补一个"注销"接口。顺带去掉"写入实例就把整组包围球置空"的做法（评审 R16）：同组里有一块在动，three 每帧就要把这一组的包围球全量重算一遍，密集堆叠（同一个 32 米块组、同一颜色的几千块）时会成为每帧开销。
- **大地图的边界不走积木**（评审 R15）：`bounds` 生成的边界墙按整块登记，格子数随地图面积增长（数字见"规模账"）。改成解析约束：`moveCharacter` 和 `step` 结束时把位置夹到 `bounds` 内，`canPose` 加一条"候选包围盒在 `bounds` 内"。边界不再占格，也不再需要 0.1 米错位、裙边、端塞这些防缝隙的手工摆放。
- **固定步管线的两处可选收紧**：`GameSession` 仍然必须排在 `fixedSteps` 的最后（死亡重置在致命那一步的末尾执行）。评审 R7 的进一步做法是把重置推迟到下一步的开头，在它自己的步进函数最前面处理标志位，这样就不再依赖位置。`Player` 和 `Manipulation` 在固定步里仍然直接轮询全局的 `input.isActionPressed`，模拟结果取决于输入单例当时的状态；评审 R8 的进一步做法是每个固定步开头由 `game.ts` 采一份输入快照传给步进函数，等要做输入重放或存档时再做。
- **两处只当类型用的 three 导入**：`EventSystem.ts` 和 `GameSession.ts` 写的是 `import * as THREE from 'three'`，开着 `verbatimModuleSyntax` 时这一行会原样留在产物里，改成 `import type` 即可；也没有规则拦着这种写法再出现。
- **旋转吸附**到 15° 的倍数。
- **大地图流式加载**：按块组加载和卸载。
- **触控板的滚轮手感**：现在每个滚轮事件记一格，触控板会偏快。
- **空气墙可视化**：靠近时显示半透明提示。
