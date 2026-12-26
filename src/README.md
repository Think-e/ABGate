# `src`

各目录的职责与依赖写在各目录的 `README.md` 里，下面按层从低到高列出；分层规则见 [design.md](../design.md) 的「代码结构」。

- [`config/`](config/README.md)
- [`core/`](core/README.md)
- [`systems/`](systems/README.md)
- [`entities/`](entities/README.md)（子目录 [`camera/`](entities/camera/README.md)、[`character/`](entities/character/README.md)）
- [`world/`](world/README.md)
- [`levels/`](levels/README.md)
- [`session/`](session/README.md)
- [`ui/`](ui/README.md)
- [`audio/`](audio/README.md)

## `game.ts`

组装：`createGame(engine, options)` 构造并接线全部系统，背景关卡经 `options.initialLevel` 指定（缺省 `DEFAULT_LEVEL`；2026-12-23，评审 W9 把中间的可选位置参数收进 options，`main.ts` 不再传 `undefined`），返回 `Game`（各系统句柄加 `dispose()`）；可选 `options.character` 异步工厂加载角色身体（加载中或失败保留默认胶囊，完成后经 `playerRenderer.setBody()` 替换，游戏已销毁时直接释放加载结果）；可选 `options.blockTextures` 以同一段处理加载积木的表面贴图（加载中或失败保持纯色，完成后经 `world.blockRenderer.setTextures()` 挂到所有方块材质上）；构造 `Manipulation` 后把选中积木接给角色的抬臂姿势（`playerRenderer.setHeldBlockSource(() => manipulation.selectedBlock)`，经提供函数而不让渲染线依赖整个系统）；固定步和每帧各只向 `Engine` 注册一次，各系统的步进函数按执行顺序排进一个数组（`fixedSteps` / `frameSteps`，见"更新顺序"）；2026-12-21 起每帧同理，评审 W2——此前每帧顺序靠各系统构造的先后），伤害规则不在组装层（2026-12-21，评审 W1）：第 1 步把 `physics.step` 的砸头速度逐个交给 `playerDamage.applyHeadImpact()`，第 6 步深渊只判 `player.feetY <= fallDeathY`、扣血走 `playerDamage.applyFallDeath()`，落地扣血由 `player:landed` 的订阅交给 `playerDamage.applyFall()`，探照灯以 `PlayerDamage` 为它的 `DamageSink`——四个源都经 `src/entities/PlayerDamage.ts` 进血池，数值随关卡 `tuning` 更新；回蓝与深渊的触发判定留在流水线里，一步才有的结果直接递给音频（第 1 步把 `landings` 交给 `audio.blocksLanded()`，第 4 步把 `isPlayerLit` 交给 `audio.setSearchlightLit()`，不造总线事件）；监听 `world:loaded` 把每关解析出的四组数值下发给各系统（含 `playerDamage`；订阅之后才 `world.load(initialLevel)`，首关靠同一个事件下发，不再手工补一次）；玩家按模拟 / 渲染两条线构造（2026-12-23，`Player` 纯模拟 + `PlayerRenderer` 渲染线）；相机整步交给 `CameraDriver`——位姿表、抖动公式、移动下限与它的两条总线订阅都收在那个类里（2026-12-21，评审 W1）——每帧管线里排 `PlayerRenderer.update` 之后、指针拾取之前，落点收缩和拾取射线读到的都是叠加后的最终位姿；音效导演 `GameAudio` 在 `DebugPanel` 之后构造（脚步节拍读渲染线的位置、接地读模拟），输出层经 `options.audio` 注入（缺省静音实现——happy-dom 没有 `AudioContext`，`main.ts` 传 `WebAudioSink`），`Game` 句柄含 `audio`，`dispose()` 里随导演退订并拆除输出层（2026-12-23，评审 W10 后走 `sink.dispose()`）

依赖：全部（`Engine` 由调用方创建）

## `events.ts`

事件目录的聚合与总线单例：把各发出方声明的切片（`InputEvents`、`PlayerEvents`、`PlayerVitalsEvents`、`ManipulationEvents`、`WorldEvents`、`SessionEvents`）交叉成 `GameEvents`，`eventBus` 在这里（2026-12-24，评审 W7）；在所有层之上、任何层可导入（lint 刻意不拦）——对切片只作类型引用，运行时只带 `core/EventBus` 的类

依赖：core/EventBus

## `main.ts`

入口：创建 `Engine`、初始化输入（`input.init(canvas, eventBus)`）、`createGame(engine, { character: () => loadCharacter(), blockTextures: () => loadBlockAlbedo(engine.getRenderer()), audio: new WebAudioSink() })`（GLB 加载失败或未完成时角色是绿色胶囊；贴图加载失败或未完成时积木是纯色）、启动帧循环，DEV 下把 `Game` 挂到 `window.__game`

依赖：Engine、InputManager、WebAudioSink、loadCharacter、loadBlockAlbedo、game

## 固定步与每帧管线

两条管线各是一个数组，写在 `createGame()` 里；各系统的步进函数都是公开方法，不自己向 `Engine` 注册。

| 阶段            | 顺序                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 固定步（60 Hz） | ① `physics.step`（下落；砸头速度逐个交给 `PlayerDamage.applyHeadImpact`，`landings` 直接送进音频） → ② `Player`（角色移动，落地上报落差） → ③ `Manipulation`（入队单击 → 选中维持扣蓝 → 拉伸 → 旋转 → 移动，每项预判蓝量） → ④ `searchlights.fixedUpdate`（扫掠与受照判定，按 DPS 扣血，`isPlayerLit` 直接送进音频） → ⑤ `vitals.fixedUpdate`（回蓝） → ⑥ 深渊结算（`player.feetY <= fallDeathY` 时清空血池） → ⑦ `GameSession`（计时、死亡重置、过关判定） |
| 每帧            | ① `BlockRenderer.update` → ② `SearchlightRenderer.update` → ③ `PlayerRenderer.update`（插值位姿与身体；抬臂叠加在 `body.update` 内 `mixer.update` 之后） → ④ `CameraDriver.update`（按 `viewMode` 写位姿，再叠抖动） → ⑤ `Manipulation`（悬停拾取、高亮） → ⑥ `Hud` → ⑦ `DebugPanel` → ⑧ `GameAudio.update`（监听者位姿、脚步、各循环的期望音量） → ⑨ `LevelMenu`（只挂事件，无每帧逻辑）                                                                   |

- 顺序的理由：下落在角色之前，角色和操作看到的都是已落定的积木；操作在角色之后，`canPose` 校验用的是角色最新一步的位置；探照灯在操作之后，用最新的角色与积木位姿做遮挡判定；回蓝和结算排在最后，同一帧的花费先于回蓝评估；`GameSession` 排在所有伤害源之后，死亡重置延迟到致命步完全结算之后的同一步末尾。
- 两条管线各自是单个引擎订阅：一步里某项抛错会跳过其后各项（控制台报错，下一帧恢复），异常不按系统逐个隔离。
- 暂停：非 `playing` 状态由 `GameSession` 调 `engine.setSimulationPaused(true)`，暂停期间不积攒 `fixedAccumulator`，每帧回调照常跑。暂停和恢复都不动累加器里不足一步的余量——余量就是渲染插值用的 `fixedAlpha`，留着它，画面停在最后一次画的那一帧，恢复时从同一处继续；清掉它，相机跟随的插值位置会回跳最多一个固定步（角色跑动约 8 厘米，积木终端速度 0.5 米）。唯一的例外是暂停发生在固定步内部（`GameSession` 的过关判定）：`Engine` 在那一步之后把余量清零，画面停在这一步开始时的状态。
- `tests/game.test.ts` 有一例每帧顺序测试守着这张表，对调任意两步都会变红。固定步的顺序没有测试护栏，只靠 `fixedSteps` 数组本身保证。
- `window.__game`（仅 DEV）就是 `createGame()` 返回的 `Game` 对象。

## 取舍

- **暂停时的画面**：暂停和恢复都不清 `fixedAccumulator`。放弃的做法：暂停时把渲染系数置 1（按 Esc 暂停变成前跳同样的幅度，过关弹窗出现那一帧前冲 1–2 步）；暂停、恢复都清零（按 Esc 暂停回跳最多一个固定步）。
