# `src/entities`

分层规则（每个模块只 import 同层和更低的层）见 [design.md](../../design.md) 的「代码结构」。

子目录：[`camera/`](camera/README.md)、[`character/`](character/README.md)。

## `Player.ts`

角色模拟：移动、重力、跳跃；视角状态（人称模式、朝向 yaw、俯仰 pitch）与其鼠标视角、F5 输入收在持有的 `PlayerView`（见该节），经 `view` getter 整体暴露给渲染线；追踪空中最高点并在落地时发出 `player:landed`（含落差）；固定步里读碰撞回报的 `wallSpeed`，超过 `wallHitMinSpeed`（2 m/s）就发一次 `player:hitWall`——只有撞上去的第一步接近全速，之后按住方向键每步只补回阻尼残量，阈值之下不再发；起跳成立的那一固定步发 `player:jumped`（缓冲跳与土狼跳都算，按下却不跳不发）。纯固定步对象（2026-12-23，评审 W6 后按用户要求拆成两条线）：不持有 engine、不碰场景，渲染半边（插值根变换、挂载的身体、每帧投影）在 `PlayerRenderer`（见该节）；`spawn()` 重置模拟与视角后发 `player:spawned`，渲染线订阅它同步根变换并复位身体，传送不会拖影

依赖：EventBus、InputManager、core/math、Physics（类型）、PlayerView

## `PlayerRenderer.ts`

玩家的渲染线（2026-12-23，按用户要求从 Player 拆出）：持有插值根变换与挂载的 `CharacterBody`，每帧把模拟态投影成画面——位置在前后两个模拟位置间按 `fixedAlpha` 混合写入根节点，视角角按 `PlayerView` 暴露的前后端点混合（`facingYaw` 包裹到 [−π, π)），可见身体的显隐每帧跟随视角模式（按键后画出的第一帧生效，与相机换位姿同帧），并把只读状态快照交给身体的 `update()`（`landingFallDistance` 来自模拟 getter，`heldBlockCenter` 复制自积木位置、身体不得保留引用）；相机位姿经它读渲染位姿（`CameraTarget` 窄接口，PlayerCamera.ts），`CameraDriver` 按它的 `viewMode` 分发；订阅 `player:spawned` 同步根变换并复位身体；`setBody()` 换身体（旧身体先移出场景再释放），`setHeldBlockSource()` 接收每帧被持有积木的来源（组装层接 `Manipulation.selectedBlock`）；不自行订阅循环，由组装层的每帧管线驱动 `update`

依赖：three、Engine（类型）、EventBus、core/math、Player（类型）、PlayerView（类型）、CapsuleBody、CharacterBody（类型）、config/player

## `PlayerView.ts`

玩家视角状态（2026-12-23，评审 W6 拆出）：人称模式（F5 切换；第一人称俯仰 [−85°, 85°]、出生水平，第三人称 [−30°, 60°]、切回时把俯仰夹回；模式跨出生保留）、朝向 yaw 与俯仰 pitch，以及驱动它们的鼠标视角（按住右键）与 F5 输入。纯模拟对象，不持有 engine、不读渲染状态：yaw / pitch 是固定步状态，朝鼠标目标阻尼（俯仰按当前模式夹取），对外暴露前后两个固定步的端点值供渲染线混合（`PlayerRenderer`），`currentYaw` 即模拟朝向（`Player.simulationYaw` 委托它）；模式切换不走回调——可见身体的显隐由渲染线每帧跟随模式

依赖：EventBus、InputManager、core/math、config/player

## `Manipulation.ts`

悬停、选中、拉伸、旋转、键盘移动；拉伸轴 X 键循环（不伸缩 → x → y → z，刚选中时不伸缩，滚轮只在选轴后生效，2026-12-27）；模拟与渲染分线（仿 Searchlights 对，2026-12-23，评审 W6）：本类是模拟线——固定步做选中与位姿验证，悬停拾取是每帧对物理世界的一次查询判定（指针射线的视口尺寸从 `Engine` 取）；渲染线是 `SelectionHighlight`，本类每帧把拾取目标与判定交给它画；法力池耗蓝预判（`ManaPool` 窄接口，必选构造参数：游戏里接 `PlayerVitals`，无消耗的测试传 `freeManaPool` 空实现——所有花费都能支付、不扣量；2026-12-23，评审 W9 收掉默认值）；耗蓝四系数是实例状态（`applyTuning()` 每关整体替换）；收到 `world:unloading` 时释放选中；音频反馈：选中、每格拉伸、按住旋转 / 搬运的每步反馈都发事件（暂存载荷不逐帧分配，`released` / `refused` 暂缓）

依赖：EventBus、InputManager、core/math、Blocks（`blockVolume`、`distanceToFootprint`）、Physics、Player、PlayerRenderer（类型）、SelectionHighlight、Engine（类型）、config/manipulation（类型）

## `SelectionHighlight.ts`

操作选中高亮的渲染线（2026-12-23，评审 W6 从 Manipulation 拆出）：一根略放大避免 z-fighting 的线框，粗细以屏幕像素定（fat-line `LineSegments2`——WebGL 素线恒为一像素且锯齿，2026-12-28 换掉；软边来自 MSAA alpha-to-coverage，宽度与不透明度在 config/manipulation），按 `Manipulation` 给的判定（选中黄 / 悬停可操作绿）着色，颜色不过色调映射（`toneMapped: false`，2026-12-28，与星形灯体、终点球同理——配置色即上屏色），够不着的积木不再画红框（2026-12-27）；形状也由它给：整框或所选拉伸轴方向的四条棱（四种几何体按轴预生成、每帧换挂，悬停与不伸缩态都是整框），画在悬停或被持有的积木上；每帧跟随积木的混合位姿，与积木网格一致；拾取与判定都在 `Manipulation`，本类只画被告知的内容；不自行订阅循环，由组装层的每帧管线经 `Manipulation.update` 驱动

依赖：three、Engine（类型）、Blocks（类型）、config/manipulation

## `PlayerVitals.ts`

`PlayerVitals`：红血与蓝量纯模拟、扣血、耗蓝扣除、延迟回蓝、死亡事件；实现 `Manipulation` 的 `ManaPool` 窄接口；`applyTuning()` 整体替换调参数值（每关覆盖的落点，血量上限随加载的关卡生效）

依赖：EventBus

## `PlayerDamage.ts`

落地 / 砸头 / 深渊 / 探照灯四个伤害源规则的收口（2026-12-21，评审 W1）：持有当前生效的 `DamageConfig` 与 `PlayerVitals`——`applyFall(fallDistance)` 按超出安全高度的每米扣血、`applyHeadImpact(impactSpeed)` 对达到阈值的速度按全速扣血、`applyFallDeath()` 清空血池、`damage(amount, source)` 把已按源折算的量直达血池（探照灯 `DamageSink` 窄接口注入的就是它）；触发时机留在事件与流水线，只有阈值与比率在这里，新增伤害源加一个方法

依赖：config/damage、config/level（类型）、EventBus（类型）、PlayerVitals（类型）

## 操作细则（`Manipulation`）

- 悬停每个渲染帧从相机透过光标发一条射线（最长 200 米），读渲染插值位姿——用户看到的高亮就是点中的东西。单击拾取、作用距离和键盘移动方向读角色的模拟真值，同一输入在不同帧率下走出同一条路线。
- 单击：`mouseUp` 只记"有一次单击待处理"，拾取和 `hold` / `release` 在下一个固定步开头做，最多晚一个固定步（约 16.7 毫秒）。暂停或菜单触发的 `releaseAll` 合成的 mouseUp 是清理通告，不入队。蓝量为 0 时点不出新的积木，取消不受限。
- 拉伸：X 键在 不伸缩 → x → y → z 之间循环，刚选中时不伸缩，未选轴时滚轮格直接不入队；滚轮一格半尺寸加 0.25 米；水平轴以中心为锚点，竖直轴以底面为锚点（用 `底面 + 新半高` 反推中心，不做累加，贴面的支撑对在严格比较下仍然精确分离）。接了法力池时逐格预判：一格被完全挡住或蓝不够，本帧后面的格全部跳过。
- 旋转和移动：先预判整帧开销，够才执行，再按实际转过的角度或移动的距离比例扣蓝，被挡住扣 0。
- 距离限制只禁止推远：候选位姿在作用距离内放行，超过时只要新距离不大于当前距离就放行，玩家走远后仍能把积木拉回来。作用距离必须按候选位姿量：用积木当前投影量的话"候选距离"恒等于当前距离，玩家走开后积木就彻底卡死。
- 持有距离 12 米，每个固定步复查，超过就自动松手。脚下的积木升不起来，但可以被水平抽走，角色随之掉落。
- 关卡卸载：`Manipulation` 收到 `world:unloading` 就释放选中的积木并清掉悬停。积木是在它所属的旧关卡里被释放的，所以没有一条路径能把选中带进新关卡。

## 取舍

- **单击时序**：`mouseUp` 只入队，拾取和 `hold` / `release` 在下一个固定步开头做。放弃的做法：在 DOM 事件回调里直接改物理状态——两个固定步之间的改动和固定步内的维持用两套位置。
