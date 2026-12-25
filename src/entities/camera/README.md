# `src/entities/camera`

分层规则（每个模块只 import 同层和更低的层）见 [design.md](../../../design.md) 的「代码结构」。

## `PlayerCamera.ts`

两种人称相机位姿的抽象基类：持有相机、目标与共享的注视点暂存向量，契约是每帧 `update()` 写一次位姿；目标类型是窄接口 `CameraTarget`（混合后的位置、`facingYaw`、`viewPitch`），位姿只依赖这个面、不认识 `Player` 类（2026-12-23，评审 W6）；`CameraDriver` 为每种模式持有一个实例，在每帧管线的相机一步里按渲染线的 `viewMode` 分发，保证每帧只有一个写入者（2026-12-21，评审 W2）

依赖：three（类型）

## `ThirdPersonCamera.ts`

第三人称轨道位姿：按目标的 yaw / pitch 算出轨道眼位，用物理射线做遮挡收缩

依赖：PlayerCamera、Physics（类型）、CameraTarget（类型）、config/camera、core/math

## `FirstPersonCamera.ts`

第一人称眼位位姿：眼位在目标位置（碰撞圆柱中心）上方 `eyeHeightOffset`，沿与轨道相同的视线方向看（两种模式的水平与竖直手感一致）；眼位在角色自己的圆柱内部，不做遮挡射线，不依赖物理世界

依赖：PlayerCamera、config/camera、core/math

## `CameraShake.ts`

相机抖动的强度与偏移：状态只有 trauma（0 到 1）和时钟；强度公式收在这里（2026-12-21，评审 W1）——`addLanding(fallDistance)` 按每米落差加 trauma、`addWallHit(excessSpeed)` 按每 m/s 超阈值速度加 trauma（`player:hitWall` 的载荷已是超出阈值的量），`add(strength)` 是底层加强度并把时钟归零（各通道从零相位起振），`update(deltaTime, moveRatio)` 推时钟、按秒线性衰减并用移动下限顶住 trauma，`apply(camera, amplitudes)` 把偏移按 trauma 的平方缩放后沿相机自己的轴叠加（右移、上移、滚转三个正弦通道）；不认识玩家和视角模式，幅度按调用传入

依赖：config/camera、three（类型）、core/math

## `CameraDriver.ts`

每帧相机写入者的收口（2026-12-21，评审 W1）：持有两种人称各一个位姿写入器和抖动，`update(deltaTime)` 先按渲染线的 `viewMode` 写位姿，再推抖动——接地水平速度 ÷ 全速定移动下限、腾空为 0、暂停帧跳过——并把偏移叠在成品位姿沿相机自己的轴上；落地与撞墙的 trauma 由它自己订阅总线喂给 `CameraShake.addLanding` / `addWallHit`，`dispose()` 退订；在每帧管线里排 `PlayerRenderer.update` 之后、`Manipulation` 的指针拾取之前。刻意横跨玩家两条线：位姿投影渲染线（`PlayerRenderer`），抖动的移动下限读模拟真值（`Player`）

依赖：Engine（类型）、three（类型）、EventBus、config/camera、config/player、Physics（类型）、Player（类型）、PlayerRenderer（类型）、PlayerCamera（类型）、CameraShake

## 相机与抖动的由来

- 第三人称是轨道相机，注视点在角色中心上方 1 米，被遮挡时沿视线收缩到命中距离的 0.9 倍（最小 0.5 米）；第一人称的眼位在角色中心上方 0.9 米，沿同一视线方向看，两种模式的水平与竖直手感一致。两种人称各一套俯仰范围和抖动幅度，按 `ViewMode` 从 `config/camera.ts` 直接取，不做拼装。
- 抖动只有一个 trauma 值（0 到 1），偏移按它的平方缩放。落地和撞墙加强度并把时钟归零（从零相位起振，不跳相）；接地时按水平速度保底，腾空为 0；每秒线性衰减。偏移是三个正弦通道，上下的频率是左右的两倍（满速跑步的步频）。幅度在 2026-12-16 加过一次倍：首版用户上手后嫌不明显。
- 偏移只有几到十几厘米，小于遮挡收缩留的余量，贴墙时不会把眼位推进墙里。暂停时时钟和衰减都停，菜单背后是静止画面。
