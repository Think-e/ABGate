# `src/core`

分层规则（每个模块只 import 同层和更低的层）见 [design.md](../../design.md) 的「代码结构」。

## `Engine.ts`

场景、相机、渲染器、帧循环：固定步（1/60 s，累积器，每帧最多补 5 步）加每帧回调，`fixedAlpha` 供渲染插值，回调和渲染各自隔离异常；渲染器开启 PCF 阴影贴图（`PCFSoftShadowMap` 已从 three 移除，设旧值只会在第一次渲染时被警告一次并降级成 `PCFShadowMap`——2026-12-26 改正）；色调映射与曝光取 `engineConfig`（`toneMapping` / `toneMappingExposure`）：曲线在每个材质的片元着色器里跑，先于 sRGB 输出和雾，所以雾色不变；`setSimulationPaused()` 暂停固定步（暂停时不清累积器，画面停在最后一次画的那一帧；每帧照常渲染）；`viewportWidth` / `viewportHeight` 实时读出视口尺寸（2026-12-23，评审 W6：指针拾取改从这里取，entities 不再碰 DOM 全局）

依赖：three、config/camera、config/engine

## `EventBus.ts`

类型化事件总线的机器（泛型类，事件目录由类型参数给出——core 不含任何玩法目录，2026-12-24 评审 W7），单个处理函数出错不影响其它。目录定义在各自的发出方（2026-12-24 同日用户裁定，不设独立 events.ts 文件）：`InputEvents` 在 `core/InputManager.ts`（core 自己发出的原始输入转发），`PlayerEvents` 在 `entities/Player.ts`、`PlayerVitalsEvents`（`player:damaged` / `player:died`）在 `entities/PlayerVitals.ts`，`ManipulationEvents` 与 `ManipulationStepFeedback` 在 `entities/Manipulation.ts`，`WorldEvents` 在 `world/World.ts`，`SessionEvents` 与 `GameFlowState` 在 `session/GameSession.ts`，`DamageSource` 在 `config/damage.ts`；聚合与 `eventBus` 单例在 `src/events.ts`；`world:unloading` 在关卡卸载前发出，`world:loaded` 在关卡加载完成后发出（此时 `world.currentLevel` 已更新）；`game:runStarted` 是"新一局开始"的信号（payload 只带关卡 id，死亡重置不发）；`player:hitWall` 在撞墙冲击超过阈值时发出（payload 带被墙消掉的速度超出阈值的量）；批次 B 加四条操作反馈事件——`manipulation:selected`（选中，带体积）、`manipulation:stretched`（每提交一格，带带符号的伸缩量）、`manipulation:rotated` / `manipulation:moved`（按住期间每固定步一条，`ManipulationStepFeedback` 带实际生效量和 blocked），载荷复用一个暂存对象，订阅方不得保留引用；批次 C 加 `player:jumped`——起跳成立的那一固定步发出（缓冲跳与土狼跳都算，按下却不跳不发，无载荷）

依赖：three（类型）

## `InputManager.ts`

按键和鼠标状态、`ACTIONS` 键盘绑定表与 `MOUSE_ACTIONS` 鼠标绑定表（2026-12-24，评审 W16；`isMouseActionButton` / `isMouseActionDown` 与键盘的 `isActionKey` / `isActionPressed` 同形）、指针位置（单例 `input`）；`setEnabled()` 输入启用控制，禁用时只放行 Esc；丢弃落在非 canvas 元素上的鼠标按下；`input:*` 事件经 `init(canvas, sink)` 注入的窄接口 `InputEventSink` 发出——core 不持有总线导入，`InputEvents` 目录定义在这里（2026-12-24，评审 W7）

输入策略：不带修饰键的按键一律 `preventDefault`，带 Ctrl / Meta / Alt 的组合交给浏览器；窗口失焦时释放所有按键和鼠标按钮；滚轮事件原样转发 `deltaY`。`setEnabled(false)` 时除 Esc 外的输入全被吞掉，并像失焦一样释放按键；`releaseAll()` 还会清掉指针位置，所以恢复后的第一次鼠标移动增量为 0，视角不会跳，菜单后面也不会留着悬停高亮。落在非 canvas 元素上的 `mousedown` 一律忽略，点 UI 按钮和菜单卡片不会穿透到场景拾取。

取舍：带 Ctrl / Meta / Alt 的组合一律放行（评审取舍，用户未明确表态）。放弃的做法：所有按键都拦截。

依赖：EventBus

## `AudioSink.ts`

音频输出层的窄接口（`AudioSink`：`play(clip: AudioClipName)`（`PlayOptions` 带音量、音分变调与世界坐标位置——给了位置就是定位声部；clip 名是素材清单的键，写错编译不过）/ `setLoop(clip, gain)`（一条 clip 一条循环声部，重复声明只是改目标响度）/ `setListener`（每帧写听者位姿）/ `setBusGain` / `stopAll`（运行时一次性切断全部在响声部）/ `dispose`（拆除：停全部声部并释放实现自身持有的东西——Web Audio 实现即窗口上的解锁监听与 `AudioContext`，静音实现为空；之后保持沉默、不再就绪，幂等。2026-12-23，评审 W10）/ `isReady`）加一个什么都不做的静音实现（`createGame` 的默认，测试也用它）；`AudioBus` 与 `AudioClipName` 类型定义在 config（分别由 `audioBuses` 常量元组与 `audioConfig` 清单的键推导），这里以类型引用并再导出

依赖：config/audio（类型）、three（类型）

## `WebAudioSink.ts`

真 Web Audio 输出：构造即取回全部素材字节（不需要手势），窗口上第一次 `pointerdown` / `keydown` 才建 `AudioContext` 并解码（自动播放策略；不能靠 `InputManager`——菜单态吞键只放行 Esc）；未就绪时的播放进有界待播队列（8 条、过期 3 s 丢弃），就绪后补放——首击的开局音因此不丢；一次性声部上限 24、同素材最短间隔 30 ms、一个素材名的多条文件轮换、每次播放 ±100 音分随机变调；图：声部 → 两总线增益（`setBusGain` 以 80 ms 时间常数平滑压低）→ master → 压缩器 → 输出；`stopAll()` 切断全部在响声部；`dispose()`（2026-12-23，评审 W10）停全部声部、摘掉窗口上的解锁监听、关闭 `AudioContext`（幂等；在途的素材取回落地时读不到上下文，解码与就绪判定静默跳过，不再能发声）；循环声部（批次 B）：`setLoop(clip, gain)` 声明式给定目标响度（一条 clip 一条循环声部；可每帧重复声明，值不变即无操作），输出层自己淡入淡出——目标 > 0 就懒起一个 `source.loop` 声部并按 `loops.rampSeconds` 的时间常数推向目标，目标归零先淡出、过 4 倍时间常数再真正 stop（期间目标回升即取消 stop）；未就绪时的声明记下来、解锁后落到新图上。定位声部（批次 C）：带 `position` 的一次性音走 PannerNode——等功率声像加反比距离衰减（参考距离 2 m），超出可听距离 40 m 的声源起播前直接丢弃；`setListener(position, forward)` 每帧把相机的成品位姿写进 `context.listener`（老浏览器回退 `setPosition` / `setOrientation`）；解码失败 fail soft（2026-12-19）：`decodeAudioData` 失败的文件记入 `decodeFailed` 并计入就绪判定——只有它自己的 clip / 循环保持沉默，整个输出层照常就绪（原先一个坏文件会让 `isReady` 永不翻转、全部声音哑掉）

依赖：config/audio、AudioSink（接口）、three（类型）

## `math.ts`

朝向约定的唯一出处（yaw 0 朝 −Z，与 `Object3D.rotation.y` 一致；2026-12-20 评审 W11）：`TWO_PI`、`wrapAngle`（包进 [−π, π)，对两个角度之差就是最短弧）、`yawForward` 与 `yawRight`、`lookDirection`（yaw 加俯仰的视线方向，探照灯光轴与两种相机位姿共用）、`toLocal` 与 `fromLocal`（世界轴与带 yaw 的坐标系互换，只写 x 和 z）、`rotationExpandedHalfExtents`（带 yaw 的盒子在世界轴上的外包半尺寸）。除 `footprintsOverlap` 的分离轴测试外，代码里不再手写 yaw 的 sin 与 cos

依赖：three

## `dispose.ts`

`disposeObject3D(...objects)`：释放对象及其子树占用的 GPU 资源——几何体、材质（含材质数组）与材质引用的贴图，共享的只释放一次；只释放资源、不把对象移出场景，灯光的阴影贴图仍由 `Light.dispose()` 负责（2026-12-20 评审 W11）。现在用它的只有 `World.unload()`（关卡的地标与网格）和 `RiggedCharacterBody`（角色模型的拆除）；探照灯的锥壳已随体积外壳删除（2026-12-26），星形灯体与选中高亮各自直接 `dispose()`，不再走这里

依赖：three
