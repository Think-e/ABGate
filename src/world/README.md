# `src/world`

分层规则（每个模块只 import 同层和更低的层）见 [design.md](../../design.md) 的「代码结构」。

## `LevelData.ts`

纯 JSON 兼容关卡数据结构（`LevelData` 与各 `Level*Spec`）加 `toVector3` 换算；生成与判定按归属放在使用方——边界空气墙生成在 `World`、终点区域判定在 `GameSession`（2026-12-24 评审 W12）

依赖：three、config/level（类型）

## `BlockRenderer.ts`

块组实例化渲染（实例网格开投影/受影），支持 `clear()` 切关复用

依赖：Engine（类型）、Blocks（类型）

## `SearchlightRenderer.ts`

每盏探照灯一个真实 `SpotLight`（1024 阴影贴图）+ 灯座/灯头 + 加色半透明体积光锥；按 `fixedAlpha` 插值朝向

依赖：Engine（类型）、Searchlights（类型）、core/dispose、core/math

## `Searchlights.ts`

`Searchlights`：旋转探照灯纯模拟——匀速扫掠、锥内三采样点受照判定（距离 + 锥角点积 + `raycast` 遮挡）、按 DPS 经 `DamageSink` 窄接口扣血（组装层注入 `PlayerDamage`）；每盏灯的数据形状 `LevelSearchlightSpec` 定义在 `LevelData`，这里以类型引用

依赖：Physics、EventBus（类型）、LevelData（类型）、core/math

## `World.ts`

按 `LevelData` 显式 `load()` / `unload()` 关卡（构造只建对象、不加载，没有默认关卡；首关由 `createGame()` 在订阅完成后 `load()`，所以首关和后续关卡一样发 `world:loaded`——2026-12-21，评审 W3；此前首关在构造函数里加载，事件无人接收，靠事后手工补一次）：灯光、网格、起点/终点地标、块渲染器与探照灯渲染都由世界自建、`dispose()` 里释放（用户裁定 2026-12-23：渲染器在世界之外没有消费者，创建与拆除都随世界走——每帧驱动经 `world.blockRenderer.update()`；评审 W9），同步注册并清理物理世界与渲染器；`unload()` 在清理之前发 `world:unloading`；关卡带来的场景对象（两盏基础灯及其瞄准目标、网格、起点/终点地标）收在一个 `levelRoot` 组里（2026-12-23，评审 W10）——卸载即把该组移出场景并对子节点做一次释放遍历（灯走 `Light.dispose()` 释放阴影贴图，其余走 `disposeObject3D`），`load()` 时组随关卡重新进场景；`load()` 收尾时发 `world:loaded`（每关数值覆盖的触发点）

依赖：Physics、Searchlights、BlockRenderer、SearchlightRenderer、LevelData、EventBus、Blocks（`computeAabb`）、core/dispose

## 约定与坑

- **块组**：每个键（块组坐标 × 颜色）一个 `InstancedMesh`，几何是共享的单位盒。归属登记后不再变：积木移到别的块组只是原组的包围球变大、剔除变松，渲染结果仍然正确。容量必须预扩：three 的实例缓冲在构造时定长，超出容量的实例没有矩阵数据、不可见，`ensureCapacity` 溢出时以双倍容量重建实例缓冲。每组只要有一块在动，three 每帧就要重算这一组的包围球，当前规模可以忽略。
- **阴影视锥**：中心取关卡积木包围盒的中心，半径取三维半对角线加 2 米（只算水平方向时，很高的关卡低角会从光源视角伸出视锥）；`directionalPosition` 只提供方向，光源沿该方向退到距中心 2 倍半径处，近 / 远平面 = 半径 / 3·半径。阴影贴图 2048²，`bias` 和 `normalBias` 都是 0，由单测断言守住。
- **阴影偏移必须为零**：three 的阴影深度 pass 画的是背面，封闭的积木和胶囊不会自遮挡，不需要偏移防痤疮；负偏移其实是"接收面比遮挡面远多少才算在影子里"的容差，只在接触处换来漏光，而且透视阴影相机下这个容差随距灯距离的平方增长，脚下阴影正中央会漏出一块亮斑。
- **灯座与灯头绝不投影**：灯头装在光轴上，一旦投影就会把整张深度图写成它自己，光锥内所有表面被判遮挡，对表面的光照归零。
- **探照灯**：`penumbra` 的软边只作视觉带，不做判定余量；遮挡射线回缩 0.05 米皮肤，贴着采样点的积木面算挡光；每帧按 `fixedAlpha` 在 `previousYaw` / `yaw` 间做最短弧插值。WebGL 同时开阴影的 SpotLight 通常只有 4–8 盏。
- 卸载时方向光只移除不释放的话，每次死亡重置、重开、切关都泄漏一张 2048² 阴影贴图，所以 `levelRoot` 的释放遍历里灯走自己的 `dispose()`。

## 取舍

- **方向光的距离**：`directionalPosition` 只取方向，灯退到关卡之外，卸载时连阴影贴图一起释放。放弃的做法：偏移 + 中心、近平面 0.5。偏移的长度只有约 13 米，灯落在关卡里面，出生区一整段不投影。
- **重载时的选中复位**：`World.unload()` 在清理之前发 `world:unloading`，`Manipulation` 收到后在旧关卡里松手，顺序由 `World` 自己保证。放弃的做法：每个调用方记得先调 `manipulation.reset()` 再 `world.load()`，放反了就把旧积木释放进新关卡；只监听 `player:died` 松手，切关和重开会留下幽灵积木。
