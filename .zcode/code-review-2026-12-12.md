# ABGate 代码评审（2026-12-12）

## 范围与方法

- 重点：`443965f bug fix` 之后的五个提交（`b34ec11 levels`、`8f4297d health & mana`、`b51cdf5 searchlights; shadow`、`cd8ea71 game state`、`d93914c level 1`），以及它们和既有代码的接缝。暂存区里的 `design.md` 当作"预期行为"的依据来对照。
- 没有改任何源码。验证用的探针写在 `tests/zz-probe.test.ts`，跑完已删除，工作区里只剩暂存的 `design.md` 和这份评审文件。评审后四项检查照常通过：typecheck、lint、format:check、248 个测试。
- 每条都标了验证方式：
  - **探针复现**：按 `main.ts` 的接线方式组装真实系统（`PhysicsWorld`、`World`、`Player`、`Manipulation`、`PlayerVitals`、`GameSession`），在 happy-dom 下跑出来的结果。
  - **源码推断**：读项目代码或 three r187 源码得出，没有在浏览器里目测。
- 评审过程中排除的三个怀疑列在文末，免得下次重复排查。

## 总览

优先级：P1 是行为或资源问题，P2 影响维护和扩展，P3 是小问题。

| ID  | 优先级 | 类别     | 问题                                                                                      | 验证     |
| --- | ------ | -------- | ----------------------------------------------------------------------------------------- | -------- |
| R1  | P1     | 缺陷     | 重载关卡时选中状态不复位，旧积木变成新关卡里的幽灵积木（已修复）                          | 探针复现 |
| R2  | P1     | 缺陷     | 方向光的阴影视锥被近平面切掉一块（已修复）                                                | 探针复现 |
| R3  | P1     | 资源泄漏 | 每次加载关卡泄漏一张方向光阴影贴图（已修复）                                              | 源码推断 |
| R4  | P2     | 逻辑漏洞 | 过关后可以经菜单恢复，一步之内再次过关（已修复）                                          | 探针复现 |
| R5  | P3     | 表现     | 暂停瞬间渲染插值回跳最多一个固定步（已修复，没有按原建议做）                              | 探针复现 |
| R6  | P2     | 结构     | 玩法规则写在 `main.ts`，角色碰撞体尺寸在多处各写一遍（已修复）                            | 读代码   |
| R7  | P2     | 结构     | 固定步顺序靠 `main.ts` 的书写顺序，`GameSession` 依赖"最后执行"（已修复）                 | 读代码   |
| R8  | P2     | 结构     | 模拟系统直接读全局输入；选中在 DOM 事件回调里改物理状态（已修复，见处理记录里的范围说明） | 读代码   |
| R9  | P2     | 测试     | 组装层没有测试，这次三个缺陷都在接缝上（已修复）                                          | 探针复现 |
| R10 | P2     | 测试     | `level1.test.ts` 有常量自证的断言；滚轮一格的长度说法不一（已修复）                       | 读代码   |
| R11 | P2     | 扩展     | 调参入口分散，递增难度关卡没有落脚点（已修复）                                            | 读代码   |
| R12 | P2     | 扩展     | 关卡数据没有校验函数                                                                      | 读代码   |
| R13 | P3     | 结构     | `World` 依赖一个具体关卡（已修复）                                                        | 读代码   |
| R14 | P3     | 扩展     | 重开和死亡重置不发任何事件（已修复，见处理记录）                                          | 读代码   |
| R15 | P3     | 规模     | 自动边界墙整块登记，格子数随地图面积增长                                                  | 探针复现 |
| R16 | P3     | 规模     | 块组里有一块在动，three 每帧重算整组包围球                                                | 源码推断 |
| R17 | P3     | 接口     | `step()` 的返回数组是模块级的，多个世界互相覆盖（已修复）                                 | 探针复现 |
| R18 | P3     | 接口     | `Player.spawn()` 的重置范围取决于有没有传 `yaw`（已修复）                                 | 读代码   |
| R19 | P3     | 维护     | HUD 按键提示是写死的字符串（已修复）                                                      | 读代码   |
| R20 | P3     | 表现     | F3 在菜单和过关状态下无效                                                                 | 探针复现 |
| R21 | P3     | 结构     | 层依赖方向和 `design.md` 的描述不一致（部分处理）                                         | 读代码   |
| R22 | P3     | 维护     | 演练场的手写围墙和 `bounds` 是两套做法                                                    | 读代码   |

## 一、缺陷

### R1（P1）重载关卡时选中状态不复位，旧积木变成新关卡里的幽灵积木

> 2026-12-12 已修复，做法见文末"处理记录"。

位置：

- `src/systems/GameSession.ts:156-160`：`spawnLevel` 只重载世界、重生角色、重置血蓝。
- `src/systems/Manipulation.ts:242-246`：只在 `state !== 'held'` 时丢弃选中。
- `src/systems/Physics.ts:166-177`：`clear()` 清空索引和积木集合，但被持有的积木状态仍是 `held`。
- `src/main.ts:87`：只有死亡时才松手。

现象（探针 `A1`、`A2`、`A5`）：

1. 持有积木时按 Esc，再点关卡卡片、下一关或重开：`manipulation.selectedBlock` 仍指向旧积木。它已经不在 `physics.blocks` 里，状态还是 `held`。
2. 之后每个固定步照常扣选中维持费：空手 2 秒，蓝量 100 → 94。黄色线框留在旧位置，HUD 的"拉伸轴"提示也在。
3. 松手有三条途径：点空白处或别的积木、蓝耗尽（约 33 秒）、走远超过 12 米。松手后 `physics.release()` 让它走正常的下落流程，于是它参与**新关卡**的物理：
   - 举到半空再切关、人站在原位：松手后它以 12.33 m/s 砸在角色头上，血量 100 → 50.7。
   - 落地后停在新关卡的地面上，角色走到那里会被挡住。它没有登记进 `BlockRenderer`，所以看不见。
   - 落地和被方向键移动都会把它登记回空间索引（探针里索引登记数 2、世界积木数 1）。
4. `checkInvariants()` 返回空数组：它只遍历 `blockSet`，查不出这块积木。

死亡重置不受影响：`player:died` 的两个监听在同一次 `emit` 里同步执行，与注册顺序无关（探针 `A3`、`A3b` 两个顺序都试过）。

和文档不符：`design.md:140` 写"积木、探照灯、选中状态随 `World.load()` 一并复位"，而 `World.load()` 不碰 `Manipulation`。

原因：积木的生命周期由 `World` 和 `GameSession` 管理，持有关系由 `Manipulation` 管理，两者之间没有通知。

修改建议（最小版本）：

1. `Manipulation` 加一个公开的 `reset()`（释放选中、清 `pendingStretch` 和 `hovered`），`GameSession.spawnLevel` 调用它。照 `GameWorldView` 的样子加一个窄接口 `GameManipulationView` 传进去。`main.ts:87` 那个监听可以删掉，由 `spawnLevel` 统一负责。调用必须排在 `world.load()` 之前，否则会把旧积木释放进新世界：

   ```ts
   private spawnLevel(level: LevelData): void {
     this.manipulation.reset()
     this.world.load(level)
     this.player.spawn(toVector3(level.spawn.position), level.spawn.yaw)
     this.vitals.reset()
   }
   ```

   更稳的写法是 `World.unload()` 开头发一个 `world:unloading` 事件，`Manipulation` 收到就释放。这样顺序由 `World` 自己保证。

2. 物理层加断言，把这类问题从悄悄损坏变成立刻报错：`setPose`、`hold`、`release`、`canPose` 开头检查 `blockSet.has(block)`，不在世界里就抛错。这次 `setPose` 对一个不在世界里的积木调用成功了，因为 `SpatialHash.remove` 遇到 `cells.length === 0` 直接返回（`src/systems/SpatialHash.ts:121`），随后 `insert` 把它登记了进去。
3. `PhysicsWorld.removeBlock()`（`src/systems/Physics.ts:144`）有同样的问题：移除一块被持有的积木后，`selected` 照样悬空。`src/` 里目前没有调用方，顺手处理或加一条测试。
4. 回归测试：切关、重开各一条，断言 `selectedBlock === null` 且索引登记数等于 `physics.blockCount`。

### R2（P1）方向光的阴影视锥被近平面切掉一块，关卡里有一部分不投影

> 2026-12-12 已修复，做法见文末"处理记录"。

位置：`src/world/World.ts:148-166`。

问题：灯放在"关卡包围盒中心 + `directionalPosition`"，而 `directionalPosition` 的长度只有约 13.2 米（两关都是 `(5, 10, 7)`），近平面设为 0.5。three 的方向光阴影相机就放在灯的位置，朝 target 看（`LightShadow.updateMatrices`）。只有落在灯前方 0.5 米以外的几何体才会被画进阴影贴图，`WebGLShadowMap.renderObject` 对视锥外的物体直接跳过。包围盒朝光源方向伸出 12.7 米以外的部分，全在灯的背面。

探针结果（`D1`、`D2`，用 three 自己的 `shadow._frustum` 采样）：

- 第 1 关：出生点处角色的脚底、中心、头顶三点都不在视锥内。沿 x = 0 的地面，从南端 z = 8 到 z ≈ −2.25 都在视锥外。全关地面采样 6579 个点，5508 个在内；头高（y = 2.25）处只有 5180 个在内。也就是出生区和教学挡墙那一段没有月光投影。
- 演练场：东南角 x ∈ [15, 25]、z ∈ [18, 25] 在视锥外（10201 个地面采样里 165 个）。

是否肉眼可见没有在浏览器里确认：月光强度只有 0.3，影子本来就淡。但换到白天关卡或调高强度后，影子会沿一条斜线断掉。`tests/world/World.test.ts:48-50` 只断言了 `right > 25` 和 `far > 20`，没有检查关卡是否落在视锥里。

根因：`directionalPosition` 被同时当成方向和距离用。视锥半径按关卡尺寸放大了，灯到中心的距离却是一个固定的小值。

修改建议：

```ts
// 灯沿光线反方向退到 2 倍半径处，包围球整体落在两个平面之间
const [dx, dy, dz] = environment.directionalPosition
const distance = Math.hypot(dx, dy, dz)
directionalLight.position
  .set(dx, dy, dz)
  .multiplyScalar((2 * extent.radius) / distance)
  .add(extent.center)
shadowCamera.near = extent.radius
shadowCamera.far = 3 * extent.radius
```

`directionalPosition` 只提供方向。测试：对 `LEVELS` 里每一关，断言所有可见积木包围盒的 8 个角点，以及出生点角色圆柱的脚底和头顶，都在 `light.shadow.camera` 的视锥内。

### R3（P1）每次加载关卡都泄漏一张方向光阴影贴图

> 2026-12-12 已修复，做法见文末"处理记录"。下文"没有实测"是修复前的状态，修复时在浏览器里量过了。

位置：`src/world/World.ts:212-215`。

`unload()` 对环境光和方向光只做 `removeFromParent()`，没有 `light.dispose()`。three 的阴影贴图在第一次渲染时才分配（`WebGLShadowMap` 里 `shadow.map = new WebGLRenderTarget(...)`，另加一张 `DepthTexture`），只在 `light.dispose()` 调 `shadow.dispose()` 时释放，把灯移出场景不会触发任何释放。`SearchlightRenderer.clear()`（`src/world/SearchlightRenderer.ts:170`）的做法是对的。

触发频率：死亡重置、重开、切关、下一关，每次 `World.load()` 都新建一盏方向光。按 2048² 和 three 默认格式估算，一次约 34 MB（颜色附件和深度纹理各 16.8 MB）。这是估算，没有实测；本机探针跑不了 WebGL，所以整条是源码推断。

修改建议：`unload()` 里对每盏灯先 `light.dispose()` 再移除。测试：`world.load()` 两次后，第一盏方向光的 `dispose` 被调用过（happy-dom 下用 `vi.spyOn`）。

### R4（P2）过关后可以经菜单恢复到一个已过关的角色，一步之内再次过关

> 2026-12-12 已修复，做法见文末"处理记录"。

位置：`src/systems/GameSession.ts:136-143`（`resume`）、`:187-198`（Esc 处理）。

`GameSession` 的类注释和 `design.md:142` 都说"恢复一个已过关的角色会原地再次过关，所以不给 resume"，但状态机只挡住了 `cleared` 状态下的 Esc。`cleared` → Esc → `menu` → 再按 Esc → `resume()` 是允许的。探针 `B1`：第二步回到 `playing`，再推进一步（1/60 秒，计时也累加）就又变回 `cleared`。表现上是菜单消失一帧、弹窗又出现；如果这一步里角色正好被灯照到，还会扣一次血。

修改建议：记一个"本局已过关"的标志，进 `cleared` 时置位、`startLevel` 时清零，`resume()` 在标志置位时直接返回。不改动已定的 Esc 语义。

### R5（P3）暂停瞬间渲染插值回跳最多一个固定步

> 2026-12-12 已修复，但**没有按下面的建议做**：把渲染系数置 1 的做法推演并实测后不成立，原因和实际做法见文末"处理记录"。另外更正一处：过关弹窗出现的那一帧从来不是回跳，旧代码在这一帧是前跳，见处理记录。

位置：`src/core/Engine.ts:137-140`。

`setSimulationPaused(true)` 把 `fixedAccumulator` 清零，`fixedAlpha` 变成 0，渲染状态从"上一步到当前步之间"跳回"上一步"。探针 `C1`：积木以 20 m/s 下落时暂停，渲染位置回跳 0.30 米；终端速度 30 m/s 时约 0.45 米，角色跑动时最多约 8 厘米。进菜单、过关弹窗出现的瞬间都可能看到。

修改建议：暂停期间让渲染系数保持 1，画面停在最后一个已完成的状态上。加一个暂停时置 1 的渲染系数最干净；暂停时把累加器设成 `FIXED_DT` 也行，恢复时 `setSimulationPaused(false)` 会再清零。`tests/helpers/FakeLoopHost.ts` 的同名逻辑要同步改。

## 二、结构

### R6（P2）玩法规则写在 `main.ts` 里，角色碰撞体尺寸在多处各写一遍

> 2026-12-12 已修复（与 R11 同一批，见文末"处理记录"；本条说的"main.ts"按 R9 的处理记录已指 `src/game.ts`）。

位置：

- 伤害规则常量：`src/main.ts:20-32`（安全落差、每米扣血、砸头阈值与系数、半高）。
- 角色形状：`src/entities/Player.ts:44` 和 `:132`（胶囊几何）、`src/systems/Searchlights.ts:32`、`src/systems/GameSession.ts:12`、`src/main.ts:32`、`src/world/World.ts:13`（`START_MARKER_DROP = 1.13` 是半高 1.1 加皮肤 0.05 再减 0.02 的结果）。

问题：

- `main.ts` 应该只负责组装，现在却是一部分玩法规则的唯一存放处，而这些规则没有单元测试。
- 改角色尺寸要同时改 6 个地方。漏掉任何一处，会出现"探照灯采样点和碰撞体不一致"或"终点判定和碰撞体不一致"这类很难发现的问题。

修改建议：

- 导出一份 `CHARACTER_SHAPE`，放在 `systems/Physics.ts` 里 `CharacterShape` 接口旁边最省事，其余各处引用它。胶囊几何由半径和总高（半高的 2 倍）算出。
- 伤害规则挪成数据：`PlayerVitals` 的选项已经有 `maxHealth` 这类字段，把安全落差、每米扣血、砸头阈值与系数也放进去；或者在 `PlayerVitals` 上加 `applyFall(fallDistance)` 和 `applyHeadImpact(speed)`。`main.ts` 只负责把事件接到方法上，规则就有了测试。

### R7（P2）固定步的执行顺序靠 `main.ts` 里的书写顺序，`GameSession` 依赖"自己最后执行"

位置：`src/main.ts:44-104`、`src/systems/GameSession.ts:73-75`、`:207`、`src/core/Engine.ts:162-169`。

`Engine` 用 `Set` 按插入顺序调用回调。于是"积木下落先于角色移动""操作在角色之后""探照灯在操作之后""回蓝在扣蓝之后""会话在所有伤害源之后"这五条约束，全靠 `main.ts` 里语句的先后，加上多处注释提醒。调整一行代码的顺序不会有任何报错，只会出现下落积木晚一步、挡光晚一步生效这类不容易归因的现象。

`GameSession` 更进一步依赖"我是最后一个注册的"：以后任何新系统在它之后注册，就会在一个刚被重载的世界上跑完当前这一步。

修改建议（最小版本）：`main.ts` 把各系统的步进函数按顺序放进一个数组，只向 `Engine` 注册一个回调来依次调用。顺序写在一处，一眼可见。再进一步，`GameSession` 可以把重置推迟到下一步的开头（标志位在它自己的回调最前面处理），不再要求最后执行。

### R8（P2）模拟系统直接读全局输入；选中在 DOM 事件回调里改物理状态

位置：`src/entities/Player.ts:294-297`、`:318`；`src/systems/Manipulation.ts:150-154`、`:206-223`、`:299-305`、`:524-526`。

两个问题：

1. `Player` 和 `Manipulation` 在固定步里直接轮询 `input.isActionPressed(...)`。模拟结果取决于全局单例当时的状态，测试必须操作这个单例、派发 DOM 事件，也没法用一份记录下来的输入重放模拟。
2. `Manipulation` 的类注释（`:86`）写"选中在固定步里进行"，实际选中发生在 `input:mouseUp` 的监听函数里，也就是两个固定步之间，并且直接调用 `physics.hold` 和 `release`。它用的还是渲染插值位置 `player.position`（悬停和单击沿用这个是有意的，`:624-625` 有说明），而持有之后的每个固定步用的是 `simulationPosition`。同一次交互，门槛和效果用了两套位置。

目前没有因此出错（JS 单线程，事件不会插进固定步中间），但"哪些状态只在固定步里改"这条线已经不清晰。

修改建议（代价从小到大）：

- 最小：`handleClick` 只记录"有一次单击待处理"，`fixedUpdate` 开头统一处理选中，和已有的 `pendingStretch` 一个模式。作用距离顺带改用 `simulationPosition`。
- 进一步：每个固定步开头由 `main.ts` 采一份输入快照，作为参数传给 `Player` 和 `Manipulation` 的步进函数，系统不再 import `input`。

### R13（P3）`World` 依赖一个具体关卡

> 2026-12-13 已修复，做法见文末"处理记录"。

位置：`src/world/World.ts:3`、`:103`。

通用的关卡加载器 import 了 `levels/sandbox`，只为给 `level` 参数一个默认值。`main.ts` 总是显式传入，默认值只有测试在用。结果是 `world` → `levels` → `world/LevelData` 的反向依赖。把 `level` 改成必填、测试里显式传入即可。

### R21（P3）层依赖方向和 `design.md` 的描述不一致

> 2026-12-13 部分处理：`GameSession` 挪到 `src/session/`，`Manipulation` 挪到 `src/entities/`；`SearchlightSpec` 改由 `systems/Searchlights` 定义，关卡格式反过来引用它；分层由 `eslint.config.ts` 的 `no-restricted-imports` 守住。见文末"处理记录"。下面第二条（`PlayerVitals` 用全局总线）、第三条（`PhysicsWorld` 单角色）没有动。

`design.md:49` 写的分层是 `core` → `systems`（纯模拟）→ `entities` / `world` / `ui` → `main`，并登记了 `Manipulation` 和 `GameSession` 两处跨层。这里补充另外几处：

- `src/systems/Searchlights.ts:3` 和 `src/systems/GameSession.ts:6-7` import `world/LevelData`。积木是 `World` 把 `LevelBlockSpec` 翻译成 `BlockSpec` 之后才交给物理的；探照灯没有这一层翻译，模拟直接消费关卡格式。
- `src/systems/PlayerVitals.ts:86-88` 直接用全局 `eventBus` 发 `player:*` 事件。以后要给敌人或 NPC 加血量，这个类没法复用，事件名也不对。
- `PhysicsWorld` 的角色状态是单例的（`src/systems/Physics.ts:112-113`），`canPose`、落点搜索、头顶支撑都只认一个角色。

都不影响当前功能，记下来供以后加 NPC 时参考。

## 三、测试

### R9（P2）组装层没有任何测试，这次的三个缺陷都在接缝上

> 2026-12-12 已修复，做法见文末"处理记录"。

位置：`tests/systems/GameSession.test.ts:37-57`（`StubWorld`、`StubPlayer`）。

`GameSession` 的测试用桩代替世界和角色，`Manipulation` 的测试用假的法力池（`design.md` 的测试策略一节也写了这一点）。各模块单独测得不错，但"切关时谁负责复位谁""阴影相机是否罩住关卡"这类跨模块的约定没有任何测试。R1、R2、R4 都是靠一个按 `main.ts` 接线的集成测试复现的。

修改建议：把接线代码抽成一个 `createGame()` 工厂，`main.ts` 和一个新的集成测试文件共用它，至少覆盖切关或重开时持有积木、过关后进菜单再恢复、死亡重置后各系统状态、每关的阴影视锥覆盖。

### R10（P2）`level1.test.ts` 有常量自证的断言；滚轮一格的长度说法不一

> 2026-12-13 已修复，做法见文末"处理记录"。

位置：`tests/levels/level1.test.ts:12-14`、`:59-64`、`:91-96`、`:133-134`。

1. 沟宽、挡墙高、跳高都是测试里手写的常量（注释写的是 mirrored from level1.ts）。第一条用例里关于沟宽和跳距的断言，以及第四条关于挡墙的断言，只在这些常量之间做算术，不读关卡数据。把 `level1.ts` 里的挡墙改成 1.5 米高，没有任何测试会失败。真正读了关卡数据的是第一条里的下行射线、第二条"刚体搭桥落沟底"和第三条"拉伸架桥"。
2. 滚轮一格到底多长，三处说法不一致：
   - 代码：一格让**半尺寸**加 0.25 米，整边加 0.5 米（`src/systems/Manipulation.ts:19`、`:441-447`；`tests/systems/Manipulation.test.ts:767-774` 断言的是半尺寸 0.75 → 1.0）。
   - `src/levels/level1.ts:27-28` 的注释按"4 格 = 1 米"算。
   - `level1.test.ts:92` 写"每格整边加 0.25 米"，并按 7 格得到 6.75 米。

   按代码，4 格是 2 米，7 格是 8.5 米。谜题本身两种算法都成立（都不少于 1 米），所以没有暴露，但以后调手感或设计第 2 关时会算错。

修改建议：

- 测试从 `LEVEL1_LEVEL.blocks` 里找出沟底、挡墙和桥板，用实际坐标算沟宽和墙高；或者 `level1.ts` 导出这几个具名常量，测试引用而不是抄写。
- 教学墙那一条改成用真实的 `Player` 模拟：单箱垫脚跳能否越过墙顶。
- 统一说法：`design.md:105` 写明"半尺寸加 0.25 米（整边加 0.5 米）"，修正 `level1.ts` 和测试里的注释。

## 四、扩展

### R11（P2）调参入口分散，递增难度关卡没有落脚点

> 2026-12-12 已修复（与 R6 同一批，做法见文末"处理记录"）；原建议的 `level.tuning` 关卡级覆盖也于 2026-12-13 按最小范围补齐，见处理记录。

位置：`src/main.ts:20-32`、`src/systems/Manipulation.ts:40-43`、`src/entities/Player.ts:10-38`、`src/systems/PlayerVitals.ts:16-21`、`src/systems/Searchlights.ts:30-33`。

`PlayerVitals` 和 `Searchlights` 的数值可以通过构造参数覆盖，另外三类不能：伤害规则在 `main.ts`，耗蓝系数是 `Manipulation` 的模块常量，角色运动参数是 `Player` 的模块常量。`LevelData` 里没有任何关卡级的数值。`design.md` 的可选后续里有"更多递增难度关卡"，届时"这一关探照灯更疼、耗蓝更高、安全落差更小"都没有地方写。

修改建议：定义一个纯数据的 `GameTuning`（血蓝上限、回蓝、三种伤害、四个耗蓝系数），`main.ts` 用默认值构造，可以用 `level.tuning` 覆盖，再传给各系统。`Manipulation` 像接收 `ManaPool` 一样接收耗蓝系数。和 R6 里伤害规则挪位是同一件事。

### R12（P2）关卡数据没有校验函数

位置：`src/world/LevelData.ts`；校验逻辑散在 `tests/world/World.test.ts:179-199` 的循环和 `level1.test.ts` 里。

`World.test.ts` 里"每一关都检查不变量、出生点有支撑、出生时不受照"是有价值的通用校验，但只存在于测试里，而且用 `expect` 写死。可选后续里的"地图导入脚本"需要同一个校验以函数形式调用。

修改建议：在 `LevelData.ts` 加 `validateLevel(level): string[]`，检查 id 不重复、出生点在 `bounds` 内且有支撑、终点在 `bounds` 内、可动积木互不重叠、灯在 `bounds` 内且数量在预算内、`fallDeathY` 低于所有可行走面。测试和导入脚本共用。

### R14（P3）重开和死亡重置不发任何事件

> 2026-12-13 已修复，做法见文末"处理记录"。

位置：`src/systems/GameSession.ts:162-169`。

游玩中点右上角"重开"时 `startLevel` 被调用，但 `setState('playing')` 因为状态相同直接返回，`game:stateChanged` 不会发出。死亡重置直接调 `spawnLevel`，同样没有事件。以后 HUD 要显示计时和死亡次数（可选后续里有这一条）时，没有"新的一局开始了"的信号可以用来刷新。

修改建议：加一个 `game:runStarted` 事件（带关卡和归零后的统计），在 `startLevel` 末尾无条件发出。

## 五、规模

### R15（P3）自动边界墙是整块大积木，登记的格子数随地图面积增长

位置：`src/world/LevelData.ts:112-161`。

`bounds` 生成 5 到 6 块覆盖整个关卡的不可见积木，每块在它覆盖的每一个格子里登记一条。探针 `F1`：1 km × 1 km 的关卡，仅边界墙就占 137,529 个格子（约 50 ms），是 `design.md` 规模账里整块地面（62,500 格）的两倍多。

修改建议（不急，等真要做大地图时）：边界不走积木，改成解析约束。`moveCharacter` 和 `step` 结束时把位置夹到 `bounds` 内，`canPose` 加一条"候选包围盒在 `bounds` 内"。这样边界不占任何格子，也不再需要 0.1 米错位、裙边、端塞这些防缝隙的手工摆放。

### R16（P3）块组里只要有一块积木在动，three 每帧都会重算整组的包围球

位置：`src/world/BlockRenderer.ts:210`。

`writeInstance` 每次写入都把该组的 `boundingSphere` 置空。three 在视锥剔除时（`Frustum.intersectsObject`）发现是空的，就调用 `InstancedMesh.computeBoundingSphere()`，复杂度是整组实例数。同一组里只要有一块在被搬运或下落，这一组每帧都要全量重算一遍。当前规模下每组实例不多，可以忽略；密集堆叠（同一个 32 米块组、同一颜色的几千块）时会成为每帧开销。`design.md:315` 和可选后续的"渲染增量同步"已经记了方向，这里补充的是具体触发条件。

## 六、小问题

### R17（P3）`PhysicsWorld.step()` 的返回数组是模块级的，多个世界实例互相覆盖

> 2026-12-13 已修复，做法见文末"处理记录"。

位置：`src/systems/Physics.ts:82`、`:583`。探针 `E1`：A 世界 `step()` 返回 1 条砸头事件，B 世界 `step()` 之后，同一个返回值变成 0 条。注释写的是"复用到下一次调用"，实际是"任何实例的下一次调用"。改成实例字段即可。

### R18（P3）`Player.spawn()` 的重置范围取决于有没有传 `yaw`

> 2026-12-13 已修复（按"总是重置视角"处理），做法见文末"处理记录"。

位置：`src/entities/Player.ts:167-191`。传了 `yaw` 才重置视角，不传则保留当前朝向和俯仰。游戏里两个参数总是都传，不传 `yaw` 的分支只有测试在用。建议要么总是重置视角，要么拆成语义明确的 `respawn(pose)` 和 `teleport(position)`。

### R19（P3）HUD 的按键提示是写死的字符串

> 2026-12-13 已修复，做法见文末"处理记录"。

位置：`src/ui/Hud.ts:13-17`。提示里的 `X`、`Q / E`、`R / C`、`WASD`、`Space` 是手写的，和 `ACTIONS` 绑定表没有关联，改绑定不会同步提示。建议从 `ACTIONS` 生成。

### R20（P3）F3 在菜单和过关状态下无效

位置：`src/core/InputManager.ts:63-65`、`:86-88`。输入禁用时只放行 Esc，调试面板在菜单里开关不了（探针 `B3`）。这是"只放行 Esc"这条规则的自然结果，只影响调试。如果需要在菜单里看面板，把 `toggleDebugPanel` 也加进放行名单。

### R22（P3）演练场的手写围墙和 `bounds` 是两套做法

位置：`src/levels/sandbox.ts:44-62`。演练场还是 14 块手写的不可见碰撞体，第 1 关用的是 `bounds` 自动生成。两套做法要分别维护，`tests/world/World.test.ts:10-14` 的 17 和 31 两个数字也是跟着手写版本来的。演练场下次调整时可以换成 `bounds`。

## 七、注释与文档漂移

- 计划步骤的指代已经失效（计划文件已删除，五步都已落地）：`src/main.ts:21`、`src/levels/level1.ts:7`、`src/levels/sandbox.ts:4`、`:64`、`src/systems/Manipulation.ts:39`、`src/systems/Searchlights.ts:22`、`src/systems/PlayerVitals.ts:4`。
- `src/systems/Manipulation.ts:86`："选中在固定步里进行"，见 R8。
- `src/systems/Manipulation.ts:412`、`:476`、`:506`：三处 `block.state !== 'resting' && block.state !== 'held'`。选中的积木恒为 `held`，`resting` 分支是"选中即持有"之前的遗留。
- `src/entities/Player.ts:164`：`spawn()` 的注释说等 `player:spawn` 的监听接好后再调用，但 `src/` 里没有任何模块监听 `player:spawn`。
- `src/core/EventSystem.ts:23`：`previous` 注释为"首次状态变化前为 null"，但初始状态不发事件，`previous` 实际永远非 null。
- `src/world/World.ts:86-97`：构造函数注释说注入的渲染器由调用方持有，实际 `dispose()`（`:245`）会把它一并释放。`design.md:327` 的描述是对的，注释不对。
- `tests/ui/LevelMenu.test.ts:9`：注释说真实注册表只有一个沙盒关，现在是两关。
- `src/levels/index.ts:15` 的 `findLevelById` 和 `src/entities/Player.ts:222` 的 `quaternion` getter，在 `src/` 和 `tests/` 里都没有调用方。
- `src/systems/Blocks.ts:66`：`nextBlockId` 是模块级计数器，`clear()` 和 `load()` 都不重置，积木 id 取决于之前创建过多少积木。现在只用于日志，没有影响；以后要存档或重放，不能拿它当稳定标识。
- `design.md`：
  - `:140`"选中状态随 `World.load()` 一并复位"，见 R1。
  - `:503` 决策记录写"启动即加载沙盒关做菜单背景"，实际默认加载 `LEVELS[0]`，即第 1 关（`src/levels/index.ts:12`）。
  - `:398`"没有游戏内复位，只能刷新页面"和 `:547` 可选后续"游戏内复位"：`fallDeathY` 加上菜单重开已经覆盖了，后者可以从待办里删掉。
  - `:105`"滚轮一格 0.25 米"，见 R10。
  - `:49` 的分层描述，见 R21。

## 建议的处理顺序

1. R1、R2、R3：行为或资源问题，改动都很小（R1 十来行，R2 和 R3 各几行），配回归测试。
2. R9 的集成测试最好先于上面三条落地，这样修复有测试可依。
3. R4、R5：各几行。
4. R6 和 R11 是同一件事，连同 R7、R10，挑下一轮功能开发之前做。
5. 其余按需。

## 评审过程中排除的怀疑

- "死亡重置依赖 `player:died` 监听的注册顺序"：不成立，两个监听在同一次 `emit` 内同步执行。
- "过关弹窗后面还会悬停高亮"：不成立，`InputManager.releaseAll()` 会清掉 `hasMousePosition`。
- "恢复游戏后视角会跳一下"：同理不成立，恢复后的第一次鼠标移动增量为 0。

## 处理记录

### 2026-12-12：R1、R9 已修复

- **R9**：`main.ts` 的接线原样搬进 `src/game.ts` 的 `createGame(engine, initialLevel?)`，它返回各系统句柄加一个 `dispose()`；`main.ts` 只剩创建 `Engine`、初始化输入、调用它、挂 `window.__game`。新增集成测试 `tests/game.test.ts`（happy-dom），用 `FakeLoopHost` 跑的就是这一份接线。本文件后文凡写"接线、伤害规则、固定步顺序在 `main.ts`"的地方（R6、R7、R8、R11），现在都指 `src/game.ts`。
- **R1**：按下面的"更稳的写法"处理。`World.unload()` 在清理任何东西之前发 `world:unloading`，`Manipulation` 收到后释放选中并清掉悬停，先后顺序由 `World` 自己保证；`GameSession` 没有改动。物理层的 `setPose`、`canPose`、`hold`、`release` 开头检查积木是否还在世界里，不在就抛错；`removeBlock()` 和 `clear()` 让离开世界的积木不再处于持有状态。原先监听 `player:died` 松手的那一行删掉了，死亡重置由重载本身松手。
- **测试**：集成测试先在未修复的代码上跑红（切关、重开两条），修复后转绿。症状断言单独验证过：去掉"选中为空"的直接断言后，重开那条报的是血量 100 → 72。另补了 `Manipulation`、`Physics`、`World` 的单测，并逐个撤掉修复的部件，确认各有测试会变红。测试总数从 248 增到 258。
- **浏览器**：在应用内浏览器里用真实的鼠标和按键走了三条路径——Esc 后点关卡卡片、点重开、持有中死亡——选中都被释放，控制台没有报错。
- **没有做的**：本条建议里的"过关后进菜单再恢复"（R4）和"每关的阴影视锥覆盖"（R2）两条集成用例，要等对应缺陷修复后再加，现在加会一直红。"下一关"按钮的路径没有单独写用例：它和关卡卡片走的是同一个 `startLevel`，而在真实关卡里没法在持有积木的状态下走进终点（可动的积木都离终点 12 米以上）。

### 2026-12-12：R2、R3 已修复

- **R2**：按上面的建议处理。`directionalPosition` 只提供方向：方向光沿它退到距关卡中心 2 倍视锥半径处，近平面 = 半径，远平面 = 3·半径，关卡范围的包围球正好落在两个平面之间。两关的灯因此从距中心 13.2 米退到 73.1 米（第 1 关）和 74.7 米（演练场），照射方向不变。
- **R3**：`World.unload()` 对每盏灯先移出场景再 `dispose()`。r187 里 `AmbientLight` 没有自己的 `dispose()`，调到的是 `Object3D` 的那一个（只发事件），所以环境光这一步是空操作，不会报错；`DirectionalLight.dispose()` 依次调 `shadow.dispose()`、`map.dispose()`，渲染目标持有自己的深度纹理，颜色附件和深度纹理一起释放。
- **测试**（`tests/world/World.test.ts`，没有放进 `tests/game.test.ts`：视锥是 `World.load()` 一个模块的产物，逐关校验的循环本来就在这个文件里）：
  - "每个注册关卡都在方向光阴影视锥内"：对两关所有可见积木包围盒的 8 个角点、出生点角色圆柱的脚底和头顶断言在视锥内。视锥取的是 `shadow.updateMatrices()` 之后 `getFrustum()` 返回的那个，正是阴影 pass 剔除投影物时用的。另断言灯仍在 `directionalPosition` 那一侧。
  - "卸载时释放阴影贴图"：给每盏投影灯放一张代替渲染器分配的渲染目标，切关后断言各被 `dispose` 一次（演练场的方向光和两盏探照灯，共 3 张）。
- **变异检查**（每处撤掉后都有断言变红）：撤掉 R2，第 1 关地面角点 (-13, 0, 8) 出界；撤掉 R3，`dispose` 被调 0 次；灯放到相反一侧，方向断言失败；近平面改成 1.5 倍半径，角点出界。探针数字：旧代码下第 1 关 112 个角点里 21 个、7331 个顶面采样里 1223 个在视锥外，出生点脚底和头顶都在外；演练场 136 个角点里 2 个、10746 个顶面采样里 165 个在外。修复后全部为 0。测试总数 258 → 260。
- **浏览器实测**（应用内浏览器，真实的点击和按键）：
  - R3：旧代码下每次重载创建 8 张纹理、4 个帧缓冲，只销毁 6 张、3 个；6 次重载后净留 12 张纹理、6 个帧缓冲。修复后 6 次重载创建 48、销毁 48。一张占多少 MB 仍然是估算，没有量。
  - R2：把月光调到 2.0，新旧灯位各截一张图逐像素比较。出生区 2995 个像素变暗，分成角色和两只箱子的三块影子，影子处的 G 通道从 77–90 降到 15–32；旧灯位下同样的位置和空地一样亮。关卡后半段和演练场东南角在 2 倍视口下看过，没有阴影瑕疵。控制台没有报错。
- **顺带发现，没有改**：r187 已经移除 `PCFSoftShadowMap`，`WebGLShadowMap.render` 会警告一次并降级成 `PCFShadowMap`，而 `src/core/Engine.ts:47` 设的还是旧值。降级是读源码得出的；启动时那条警告没有抓到（钩子装得比首帧晚）。

### 2026-12-12：R4、R5 已修复

- **R4**：按上面的建议处理。`GameSession` 记一个"本局已过关"标志（`clearedThisRun`）：进 `cleared` 时置位，`startLevel` 清零，置位期间 `resume()` 直接返回。Esc 语义没有改：`cleared` 下 Esc 仍只是回到选关菜单，只是那个菜单不再能恢复。重玩、下一关、选关卡片都走 `startLevel`。
- **R5**：**没有按上面的建议做**。"暂停期间渲染系数保持 1"按 `Engine.animate` 的累加器逻辑推演，并在浏览器里实测，结论是不成立：
  - 按 Esc 暂停（暂停发生在两帧之间）：旧代码回跳"系数 × 一步"，置 1 的做法是**前跳**"(1 − 系数) × 一步"，幅度相同，只是换了方向。
  - 恢复：旧代码无缝，置 1 的做法在 60 Hz 停顿一帧，120 / 144 Hz 下回跳半步（后两者只有脚本推演）。
  - 过关弹窗（暂停发生在固定步内部）：旧代码在这一帧不是回跳，而是前跳"(1 − 系数) × 一步"，这已经是下限（画面最多只能画到最新一步的状态）；置 1 的做法变成前跳 1–2 步。

  实际做法：暂停和恢复都不再清 `fixedAccumulator`。余量就是上一帧渲染插值用的系数，留着它，暂停瞬间画面停在最后一次画的那一帧，恢复时从同一处继续。唯一的例外是固定步内部的暂停（过关判定）：`Engine.animate` 在那一步之后把余量清零，画面停在那一步开始时的状态，与修复前完全一致。`fixedAlpha` 的算法不变，仍是 `fixedAccumulator / FIXED_DT`。

- **测试**（测试总数 260 → 265）：
  - `tests/systems/GameSession.test.ts` 加两条：已过关的局从菜单恢复（Esc 和 `resume()` 两种途径）停在菜单、计时不动；重新 `startLevel` 之后可以恢复。
  - `tests/game.test.ts` 加三条：过关后 Esc 进菜单再 Esc，状态停在 `menu`、计时不增、终点上方那盏不动的灯不再扣血（撤掉修复时这三项分别变成 `cleared`、多 1/60 秒、少 0.67 血）；行走中暂停后，画面和相机的位置与暂停前那一帧逐位相等（撤掉修复时回跳 0.9 × 0.083 = 0.075 米）；过关那一步之后余量为 0。
  - `FakeLoopHost` 同步：`setSimulationPaused()` 不再清余量；暂停期间 `render(alpha)` 和 `step(seconds, alpha)` 的 `alpha` 不生效；固定步里触发暂停之后余量清零。
  - 变异检查：`resume()` 去掉标志检查、`startLevel` 不清零、过关时不置位，各有 1–2 条用例变红；`FakeLoopHost` 三处镜像撤掉任何一处也各有用例变红。
  - `Engine` 自身没有单测（构造它需要 WebGL），它那一份逻辑只在浏览器里实测过。
- **浏览器实测**（应用内浏览器，真实的按键和点击）：
  - R5，真实按键：角色从高处下落时按 Esc 暂停、再按 Esc 恢复，共 14 次。修复后暂停瞬间角色和相机的位移都是 0，暂停期间画面完全静止，恢复后第一帧前进约 0.18 米，与正常一帧相同。
  - R5，三种做法横向对比：用逐帧脚本把余量设成 0.1 / 0.5 / 0.9，在页面里运行时模拟旧代码和"置 1"两种做法（下落，每步 0.167 米）。暂停瞬间，旧代码回跳 0.013–0.022 / 0.079–0.086 / 0.153 米，置 1 前跳 0.139–0.152 / 0.083–0.084 / 0.016–0.018 米，修复后全是 0；相机位移与角色相同，所以看到的是整个背景移动。恢复瞬间，旧代码和修复后前进 0.163–0.171 米（正常一帧），置 1 只动 0.001–0.005 米。
  - R5，过关：从北岸走进终点（每步 0.08 米）。弹窗出现那一帧，修复后与旧代码相同，前进"(1 − 系数) × 一步"，即 0.006–0.073 米，不超过正常一帧；置 1 前进 0.089–0.152 米，是正常帧的 1.1–1.9 倍。
  - R4：走进终点后 Esc → 菜单 → Esc，之后 38 帧状态全是 `menu`，计时停在 0.6333，血量不变。在运行时把标志清掉再按同样的键：计时多 1/60 秒，血量 83.33 → 82.67，弹窗重新出现。弹窗上的 选关 / 重玩、选关卡片、普通游玩中的暂停和恢复都正常，控制台没有报错。
  - 没有量的：应用内浏览器是 60 Hz，120 / 144 Hz 下的表现只有脚本推演。另外观察到真实的按键事件总在帧对齐的时刻处理，所以同一次运行里暂停瞬间的系数基本恒定（这次在 0.97 上下），不是均匀分布。
- `design.md` 已同步：模块表（`Engine`、`GameSession` 两行）、更新顺序里的暂停规则、Esc 语义、测试矩阵、测试基建的坑、已知问题、决策记录（"Esc 语义"一行补注，新增"暂停时的画面"一行）。测试矩阵的总数原来写 258，R2 / R3 之后实际已是 260，这次一并更正为 265。

### 2026-12-12：R6、R11 已修复

- **R6 + R11（同一件事）**：常量按作用领域集中到 `src/config/`，每类一个文件（`engine`、`camera`、`player`、`vitals`、`damage`、`manipulation`、`searchlights`、`physics`、`world`、`ui`），数值全部原样搬运。config 字段用 camelCase；角度类数值（俯仰限制、旋转速度）存度数，消费方在模块顶部换算成弧度——换算发生的位置和原来相同。
- **角色形状单一来源**：`playerConfig.characterShape` 是唯一定义。`Player` 的胶囊几何由它算出（半高 × 2 − 半径 × 2），`Searchlights` 的默认采样形状、`GameSession` 的终点判定、`game.ts` 的半高都读它。相机默认轨道 (3, 6) 同样归到一处：`cameraConfig.orbitUp` / `orbitBack`，`Player` 的初始俯仰和 `ThirdPersonCamera` 的轨道半径都由它推导。
- **外部覆盖**（原建议是 `level.tuning` 关卡级覆盖，改成了外部覆盖，`LevelData` 未动）：`config/overrides.ts` 启动时读一次，localStorage `abgate:config` 的 JSON 先合并、`window.ABGateConfig` 后合并（后者优先），键按类别深合并到默认值上；坏数据（非法 JSON、无 window、非对象）一律忽略，合并结果深冻结。派生值（初始俯仰等）在默认值构造时算好，外部覆盖它要直接给最终弧度值。
- **留在原地的**：纯数学常数（`TWO_PI`）、数值容差（`SUPPORT_FACE_EPSILON`、`HEAD_SUPPORT_EPSILON`、`MIN_SAMPLE_DISTANCE`、SpatialHash 位宽）、scratch 向量、`BlockRenderer` 的实例分批参数（`GROUP_SIZE` / `CAPACITY_GROWTH`）、`KEY_HINTS` 等文案。`tests/helpers/FakeLoopHost.ts` 镜像的固定步数值也没动。
- **没有改逻辑**：各消费模块在顶部把原有常量名接到 config 字段上，函数体一行未动。`World` 的 `START_MARKER_DROP` 保持字面量 1.13（按建议推导 `1.1 + 0.05 − 0.02` 会差 1 ulp，不是浮点精确相等），注释注明它与角色半高的关联。
- **验证**：typecheck、lint、format:check 全过；265 条测试全过（数值未变的直接证据，测试总数不变）。一次性探针（已删）确认覆盖链路：localStorage 与 window 同时设置时 window 优先、未触及的默认值保留、结果深冻结。grep 确认 `halfHeight: 1.1` 在 `src/` 里只剩 config 一处、旧的模块级数字常量无残留。浏览器没有实测：数值是逐条对照搬运的，绝大多数常量的效果有测试覆盖；`window.ABGateConfig` 改玩法数值的实际手感留待浏览器验收。

### 2026-12-13：R11 的关卡落脚点已补齐（每关数值覆盖）

- R11 原建议的 `level.tuning` 按最小范围落地（前一批只做了全局收口，本条实现时用户明确选择"只玩法五类"）：
  - `LevelData` 增加可选 `tuning` 字段（vitals / damage / manaCosts / searchlightDamagePerSecond 四组，键名与 config 一致）；`resolveLevelTuning()`（`src/config/level.ts`）把它按类别深合并到 config 默认值上，关卡优先于 `window.ABGateConfig`。运动、物理、相机刻意不参与——角色手感必须跨关一致。
  - 触发点：`World.load()` 收尾发 `world:loaded`（与 `world:unloading` 对称；启动、切关、重开、死亡重置都经过）。组装层监听它，把解析结果经 `applyTuning` 全量替换下发给 `PlayerVitals`（血蓝 / 回蓝）、`Searchlights`（DPS）、`Manipulation`（耗蓝系数；构造函数同时新增可选 `Partial<ManaCosts>` 参数）；伤害规则换成动态缓存。启动关在 World 构造期间加载、早于监听注册，组装层在接线后显式应用一次。`applyTuning` 全量替换而非合并，重复应用幂等。
  - 测试 265 → 273：`resolveLevelTuning` 两条（`tests/config/level.test.ts` 新文件）、三个系统的 `applyTuning` 各一条、集成三条（启动进调参关即生效；`startLevel` 应用、切回普通关还原；调参关里受照扣血与选中维持按新数值）。变异检查：撤掉 `world:loaded` 监听，两条集成用例变红；撤掉启动时的一次性应用，启动用例变红。
  - 过程中抓到一个实现错误：`resolveLevelTuning` 曾把整个 manipulation 分类对象赋给 `ManaCosts` 窄类型（TS 结构类型放行），运行时把 16 个字段全带进"耗蓝系数"；行为未坏（消费方只读四个字段）但对象是脏的，`resolveLevelTuning` 的单测抓出后改为显式挑字段。
  - `design.md` 已同步：模块表（EventSystem / PlayerVitals / Manipulation / World / game / config 六行）、"已定约定与参数"与"血量、法力与耗蓝"的每关覆盖说明、测试矩阵（273）、决策记录新增"每关数值覆盖"一行、可选后续的递增难度关卡条目。浏览器未实测；验收时可在关卡里写 `tuning` 或用 `window.ABGateConfig` 对照。

### 2026-12-13：config 收尾——移除全局覆盖机制、类型归位

- 用户在每关 `tuning` 落地后裁定全局覆盖没必要，整条机制移除：`config/overrides.ts`（localStorage `abgate:config` + `window.ABGateConfig` 两路来源、深合并、坏数据忽略）删除；`config/freeze.ts` 只留 `deepFreeze`，各分类文件直接深冻结导出默认值。数值无任何变化（此前没有任何外部覆盖在实际运行中生效过）。
- `CharacterShape` 定义移到 `config/player.ts`（与形状数值同处），`Physics` 以类型再导出，`Player` / `Searchlights` 的引用路径不变；`config/` 对逻辑模块的依赖随之清零——`ManaCosts` 本就定义在 `config/manipulation.ts`，`config/level.ts` 改为直接引用，`resolveLevelTuning` 的参数收窄为 `{ tuning?: LevelTuning } | null`，不再依赖 `LevelData` 全型。`Manipulation` 对 `ManaCosts` 的再导出因此失去最后一个消费方，一并移除。
- 冗余类型清理（用户指出 `PlayerVitalsOptions` 后全仓排查）：`PlayerVitalsOptions` 与 `VitalsConfig` 字段完全相同，删除，`PlayerVitals` 的构造参数与 `applyTuning` 直接用 `VitalsConfig`；`SearchlightsOptions` 是 `SearchlightsConfig` 的两字段子集（同名同型、文档重复），改为 `Pick<SearchlightsConfig, 'damagePerSecond' | 'shape'>`，与 `ManaCosts` 同一模式。其余检查无同类：`LevelTuning` / `ResolvedLevelTuning`（部分与全量，两个都需要）、`ManaPool`（不同概念）、`LevelData` 各 Spec（内容类型，无重复）。
- 验证：typecheck / lint / format:check 全过，273 条测试全过（测试数不变）；grep 确认 `window.ABGateConfig` / `abgate:config` / `applyOverrides` / `PlayerVitalsOptions` 无残留，`src/config/` 只剩内部相对引用。`design.md` 已同步（config 行、分层段、"已定约定与参数"引言、决策记录"常量的归属"行）。
- 用户追问深冻结的必要性后，运行时防御一并撤掉：`config/freeze.ts` 删除，各分类文件把默认值作为字段 `readonly` 的对象直接导出（如 `export const engineConfig: EngineConfig = { ... }`，`DEFAULTS` 中间层也折叠掉了）。只读改成编译期拦截（误改 config 字段直接构建报错），比运行时 TypeError 更早、也更贴合代码库无运行时防御的惯例；`CharacterShape` 字段本就是 `readonly`，行为无任何变化。工具链插曲：本次会话的 shell 会吃掉 heredoc 里的一层反斜杠，`re.sub` 的 `` 变成控制字符 U+0001 写进了文件（终端不可见），全 src 扫描确认已清除。

### 2026-12-13：R7、R8 已修复

- **R7**：按最小建议处理。`Player`、`Manipulation`、`GameSession` 不再在构造函数里向 `Engine` 注册固定步（各自把 `fixedUpdate` 改成公开的步进函数），`createGame()` 在全部系统构造完之后把七个步进函数按顺序排进 `fixedSteps` 数组，只向 `Engine` 注册一个回调依次调用；原五条顺序约束（下落先于角色、操作在角色之后、探照灯在操作之后、回蓝在扣蓝之后、会话在所有伤害源之后）连同各自的注册点注释一起收进数组的顺序注释里。`GameSession`"必须最后执行"的要求仍在（原建议的"再进一步"——重置推迟到下一步开头——没有做），但它的位置现在写在这一个数组里。副作用说清楚：固定步变成单个引擎订阅，异常隔离从按系统逐个变成整条管线一份（一步里某项抛错会跳过其后各项并报错，下一帧恢复）；`dispose()` 先退订管线再拆各系统。测试侧：三个系统测试文件的 `beforeEach` 照管线顺序把步进函数挂到 `FakeLoopHost` 上（`tests/game.test.ts` 走 `createGame` 不受影响）。
- **R8**：按最小建议处理，只做第一条，"进一步"的输入快照没有做（`Player` / `Manipulation` 固定步里轮询 `input.isActionPressed` 的现状保留）。`handleClick` 改成 `mouseUp` 监听只置 `pendingClick` 标志（照 `pendingStretch` 的模式），`fixedUpdate` 开头统一处理，`hold` / `release` 因此都在固定步内发生；类注释"选中在固定步里进行"由失变真。附带两个决定：监听里加 `input.enabled` 门控——暂停或菜单的 `releaseAll` 会为按住的左键合成一条 `input:mouseUp`，那是清理通告不是单击，不入队（否则恢复后的第一步会来一次幻影点击；失焦路径 `input.enabled` 仍为 true，行为与修复前持平——原本就会立刻拾取一次）；单击的作用距离与默认拉伸轴改读 `simulationPosition`（悬停仍读渲染插值位置，`reachDistance` 的 `@param` 说明同步改），`withinReach` / `withinReachShape` 两个中间函数并入带位置参数的 `isOperable`。单击效果因此最多延迟一步（≤16.7 ms）生效，属于该修复的固有代价。
- **测试**（273 → 274）：`Manipulation.test.ts` 新增"暂停的 releaseAll 合成 mouseUp 不入队"一条；`click()` 助手在派发事件后调一次 `manipulation.fixedUpdate(0)` 把入队的单击冲掉——dt 为 0 不产生维持、移动或灯扫，全部原有断言与蓝耗账面数字不动（约 40 处点击点因此零改动）；"dispose 退订"的计数从 −2 改 −1（Manipulation 的循环订阅只剩每帧高亮一处）。`game.test.ts` 的 `clickOn()` 同样以 `fixedUpdate(0)` 冲洗，蓝耗、灯扫角度、过关计时等精确断言全部保持原值。
- **变异检查**：撤掉 `input.enabled` 门控，新用例变红；撤掉 `fixedUpdate` 开头的入队单击处理，38 条用例变红；交换数组里 Player 与 Manipulation 的顺序，现有用例不红（顺序约束目前没有集成用例可抓，这正是 R7 只把顺序写在一处、不加测试护栏的最小范围取舍，顺序回归靠读 `game.ts` 数组）。
- **验证**：typecheck、lint、format:check 全过，274 条测试全过。浏览器实测（应用内浏览器，真实点击与按键）：真实左键点积木选中（`held`，维持扣蓝）→ 点空地释放（`resting`）；Esc 进菜单再 Esc 恢复，选中跨暂停保留；按住 W 行走正常（管线单订阅推进 Player）；持积木点"重开"，选中被释放、关卡重载、满血；滚轮两格半尺寸 0.5 → 1.0，全程控制台无错误。`design.md` 已同步：模块表 `game.ts` 行、"更新顺序"（数组与异常隔离说明）、每步结算顺序、"按键"表左键行、"选中"的单击条目、测试矩阵（274）、测试基建的坑（单击冲洗与单测挂管线）、决策记录（"死亡重置时序"改述，新增"固定步顺序"与"单击时序"两行）。

### 2026-12-13：R10 已修复

- **自证断言**：`tests/levels/level1.test.ts` 里镜像自 `level1.ts` 的三个常量（沟沿、墙高）删除，改为从 `LEVEL1_LEVEL` 本身推导：沟带取自"顶面在地面高度（y = 0）的两块固定板"（按中心 z 排序分南北，南板的 min z 与北板的 max z 即两条沟沿，下行射线的采样 z 改用沟带中点）；墙高取自"横跨全宽（bounds 宽度）且顶面高于地面的那块固定挡墙"。第一条用例的落点断言和第四条的墙高断言从此读真实关卡数据——挪沟沿或改墙高会直接进入断言。实测玩家数值（跳距 3.3/4.4、跳高 1.09）是外部测量值，照旧保留为常量。
- **滚轮一格的说法统一**（代码事实：一格 = 半尺寸加 0.25 米、整边加 0.5 米，即 `manipulationConfig.stretchNotch`）：
  - `level1.test.ts` 第三条：`halfExtents.z += 7 * 0.125` 改为 `7 * manipulationConfig.stretchNotch`，7 格从"6.75 米整边"更正为 8.5 米，注释同步；落点核算不变（南岸重叠 1.5 米、北岸 1 米），过桥徒步的断言原值通过。
  - `src/levels/level1.ts` 注释"（4 wheel notches）"更正为"（2 wheel notches——一格半尺寸加 0.25 米、整边加 0.5 米）"。
  - `design.md` 两处（"操作数值"一节与"拉伸量"条目）："滚轮一格 0.25 米"改为"滚轮一格半尺寸加 0.25 米（整边加 0.5 米）"。
- **没有做的**：原建议的"教学墙改成真实 Player 模拟"没有做——墙高改为读关卡数据后，改墙测试已经会失败，真实模拟属于更大的测试重写，留给以后需要时再做。`tests/systems/Manipulation.test.ts` 的滚轮断言（半尺寸 0.75 → 1.0）本来就和代码一致，未动。
- **验证**：typecheck、lint、format:check 全过，274 条测试全过（数量不变；改动只有测试推导、注释与 design.md 措辞）。没有做变异检查和浏览器实测（不涉及运行时行为）。

### 2026-12-13：R14 已修复

- 按建议新增 `game:runStarted` 事件（类型在 `src/core/EventSystem.ts`），`startLevel` 末尾无条件发出，payload `{ levelId, elapsedSeconds, deaths }`——发出时统计刚清零（恒为 0），带在 payload 里让监听者不必回读会话。游玩中点重开时 `setState('playing')` 因状态相同保持沉默，这条事件是唯一"新一局开始"的信号（评审动机：可选后续的计时 / 死亡次数 HUD 的刷新点）。
- payload 只带 `levelId` 不带整个 `LevelData`：EventSystem 在 core（最底层），反向 import `world/LevelData` 会引入 core → world 的类型依赖（R21 关心的层方向）；关卡名可从 `session.currentLevel` / `world.currentLevel` 读。
- **死亡重置刻意不发** `game:runStarted`：统计（`elapsedSeconds` / `deaths`）跨死亡保留，重置不算新一局，且该路径已有完整事件链（`world:unloading` → `world:loaded` → `player:spawn`）。评审正文提到死亡重置"同样没有事件"，但修改建议只落在 `startLevel`，按建议范围实现，事件语义保持"runStarted = 统计归零的新一局"。
- 测试 274 → 278（`tests/systems/GameSession.test.ts` 四条）：开局发事件（关卡 id 与清零后的统计）、playing 中重开不发 `game:stateChanged` 但发 `game:runStarted`（R14 回归点）、死亡重置不发、`resume()` 不发。没有做变异检查：事件目前无消费方，撤掉发射不会有任何现有断言变红，四条用例直接断言 payload 与发射次数。
- 验证：typecheck、lint、format:check 全过，278 条测试全过。浏览器未实测：纯事件新增，游玩行为无任何变化。

### 2026-12-13：R17、R18、R19 已修复

- **R17**：按建议把 `stepHeadImpacts` 从模块级数组改成 `PhysicsWorld` 的实例字段；`StepResult` 和 `step()` 的注释改成"本世界"口径（"reuse the arrays until the next call"原本就没说是哪个实例的下次调用）。测试：`tests/systems/Physics.test.ts` 新增"另一世界 step 之后本世界返回的砸头事件保留"——旧代码下另一个世界的 `step()` 开头会把模块级数组清零。
- **R18**：按用户选的"总是重置视角"处理（没有走 `respawn` / `teleport` 拆分的第二个建议）：签名改为 `spawn(position?, yaw = 0)`，视角与俯仰的复位不再取决于有没有传 `yaw`。`src/` 里两个调用方（`game.ts` 启动、`GameSession.spawnLevel`）一直传 `yaw`，行为无变化；不传的只剩测试。测试：`tests/entities/Player.test.ts` 新增"先转开视角再无 yaw 出生，yaw 与俯仰都回默认"。
- **R19**：`Hud` 的三行按键提示改为从 `ACTIONS` 生成：`keyLabel` 做 code → 显示名（`KeyX` → `X`、方向键 → 箭头字形、其余原样显示 code），`keysOf` / `keysOfAll` 按显示顺序拼组（`WASD` 的顺序是显示顺序，不是表内声明顺序）；选中时的轴提示"（X 键切换）"是同一处写死的键名，一并改为 `keysOf('cycleStretchAxis')`。当前文案与原来几乎逐字一致，唯一变化是第二行的"方向键"变成"↑↓←→"。测试：`Hud.test.ts` 的按键提示用例改为从 `ACTIONS` 读标签断言（改了绑定不同步会红），新增轴提示键名一条（`Hud` 只读 `selectedBlock` 和 `axis`，用结构性桩代替真实 `Manipulation`）。
- **变异检查**（各撤一处）：撤 R17 的实例化，1 条红；只回退 R18 的 `spawn` 一处，1 条红；R19 改回写死提示并把 `jump` 临时改绑 `KeyF`，提示用例红（提示里没有 `F 跳跃`）。过程插曲：R18 第一次变异用 `git stash` 回退 Player.ts 做基线，`push -- <path>` 把该文件暂存区里的条目一起带走、`pop` 又没带 `--index`，暂存标记丢了（文件内容无损，当时红 7 条是回退到更旧的 HEAD 版本所致）；改用只回退 `spawn` 一处的精确变异重做后才得到干净的红。
- **验证**：typecheck、lint、format:check 全过，281 条测试全过（278 → 281）。浏览器实测（应用内浏览器，真实 Esc 键 + 窗口合成鼠标事件）：右下角提示与 `ACTIONS` 一致；右键拖拽把视角转到 yaw −1.4 / pitch 0.314 后调 `player.spawn()`，视角回 yaw 0 / pitch 0.4636，相机从侧后方回到角色正后方 (0, 4.15, 6)；按住 W 行走、二次出生、页面错误收集均正常，控制台无报错。R17 未在浏览器验证：游戏里只有一个 `PhysicsWorld`，多世界互相覆盖只能在单测里构造。
- `design.md` 已同步：模块表（Physics、Hud 两行）、"按键"一节补提示生成说明、`Player.spawn` 的复位语义、测试矩阵（281，Physics / Player / Hud 三行）。

### 2026-12-13：R13 已修复（附两处 `Engine` 改为类型导入）

- **R13**：按建议把 `level` 改成必填，`src/world/World.ts` 不再 import `levels/sandbox`。必填参数不能排在可选参数后面，签名调成 `(engine, scene, physics, level, blockRenderer?, searchlights?)`。"启动加载哪一关"只剩 `src/game.ts` 的 `createGame(engine, initialLevel = DEFAULT_LEVEL)` 一处。
- **调用点比正文说的多**：正文写"默认值只有测试在用"，实际依赖默认值的测试除了 `tests/systems/Physics.test.ts` 的两处 `new World(...)`（改为显式传 `SANDBOX_LEVEL`），还有 `tests/world/World.test.ts`——它的助手 `buildWorld(level?)` 自己带可选参数，8 条单关用例经它间接依赖默认值（断言是按演练场布局写的）。默认值挪进了这个助手：`buildWorld(level: LevelData = SANDBOX_LEVEL)`，8 处调用和断言都没动。其余调用点（`game.ts`、`World.test.ts`、`level1.test.ts`）只是按新顺序传参。
- **附**（正文没有列，做 R13 / R21 的依赖梳理时发现）：`Player.ts` 和 `ThirdPersonCamera.ts` 只把 `Engine` 当类型用，却写成值导入；项目开着 `verbatimModuleSyntax`，这行 import 会原样留在产物里。两处改成 `import type`，和其余 8 个模块一致。
- **变异检查**：把 `game.ts` 的实参换回旧顺序，`tests/game.test.ts` 10 条全红（`this.blockRenderer.clear is not a function` 等）。漏传 `level` 的情形在修改过程中实际出现过一次（测试助手还没改的时候）：typecheck 报 `TS2345`，`World.test.ts` 8 条红（`World.load` 解构 `environment` 时抛 `TypeError`）——必填参数由编译期和运行时两头兜住。`import type` 没有对应的红灯：撤回去四项检查照常全绿，改用脚本核对 TypeScript 的输出，HEAD 的产物里两个文件各有一行 `import { Engine } from '../core/Engine'`，改后没有，其余产物逐行相同（量的是 TypeScript 自己的输出，没有量打包器）。
- **验证**：typecheck、lint、format:check 全过，281 条测试全过（数量不变）。浏览器未实测：实参只是换了位置，传的对象没变，`createGame()` 的接线由 `tests/game.test.ts` 覆盖。
- **没有做的**：没有东西拦着有人把默认关卡加回 `World`，要拦是 R21 那条按目录限制 import 的 ESLint 规则的事。`import type` 的写法同理，这次没有加规则锁住。
- `design.md` 已同步：模块表（`World`、`Player`、`ThirdPersonCamera` 三行）；决策记录"启动流程"一行的"启动即加载沙盒关"早已过时（见"小问题"），改为"默认关卡（`DEFAULT_LEVEL`，现为第 1 关）"。

### 2026-12-13：R21 部分处理——`GameSession`、`Manipulation` 挪出 `systems/`

- **做了什么**：纯移动，零逻辑改动。`src/systems/GameSession.ts` → `src/session/GameSession.ts`，`src/systems/Manipulation.ts` → `src/entities/Manipulation.ts`，两个测试文件跟着挪到 `tests/session/` 和 `tests/entities/`。移动的四个文件只改了 import 路径（2–8 行）；引用它们的地方改了路径：`game.ts` 两行、`ui/Hud.ts` 一行、`tests/ui/Hud.test.ts` 一行。
- **为什么这么放**：`GameSession` 是流程编排（调 `World.load`、暂停引擎、开关输入），不是纯模拟，放在 `systems` 之上，它对 `world/LevelData`、`PlayerVitals` 的依赖就成了正向的。`Manipulation` 是角色的积木操作能力（带悬停线框、相机射线、输入监听），和 `Player` 同层，对 `Player` 的依赖从向上变成同层——这是 `design.md` 原先自己提的解法。
- **层间依赖的变化**（脚本解析 import，值依赖 / 类型依赖条数）：`systems` → `entities` 从 0 / 1 变成没有；`systems` → `world` 从 1 / 2 变成 0 / 1，只剩 `Searchlights` 认 `SearchlightSpec` 这一条类型依赖，也就是正文第一条里还没处理的那半。`src/` 内共 65 条值依赖、48 条类型依赖，没有环。
- **验证**：typecheck、lint、format:check 全过，20 个测试文件、281 条测试全过（数量都不变——文件移动时丢了或漏了测试，这两个数会变）。没有做变异检查：撤回这次修改等于把文件挪回去，在加 ESLint 分层规则之前没有任何检查会因此变红。浏览器未实测：只有 import 路径变了，`createGame()` 的接线由 `tests/game.test.ts` 覆盖。
- **没有做的**：R21 剩下的三项没动（`Searchlights` 对 `LevelData` 的类型依赖、`PlayerVitals` 的全局总线、`PhysicsWorld` 的单角色）；按目录限制 import 的 ESLint 规则没有加，所以现在没有任何东西拦着有人把依赖方向改回去。正文里的 `src/systems/GameSession.ts`、`src/systems/Manipulation.ts`、`tests/systems/GameSession.test.ts`、`tests/systems/Manipulation.test.ts` 现在分别指 `src/session/`、`src/entities/` 下的同名文件。
- `design.md` 已同步：模块表（两行的路径，`GameSession` 一行挪到 `ui` 三行之后）、分层描述一段（`… → entities / world / ui → session → main`，写明两个模块为什么这么放，并记下 `systems/` 剩的那一处向上类型依赖）、测试矩阵两个路径。

### 2026-12-13：R21 续——`SearchlightSpec` 归位，ESLint 分层规则

- **`SearchlightSpec` 归位**：接口从 `src/world/LevelData.ts` 搬进 `src/systems/Searchlights.ts`，`LevelData.ts` 改成 `import type` 并原地再导出，所以两个关卡文件和两个测试文件的导入路径都没动。`position` 原来写的是 `Vec3`（定义在 `LevelData.ts`），搬过去后内联成同一个元组类型。`Searchlights.ts` 不再 import `world/`，方向变成"关卡格式引用模拟的类型"，和 `LevelTuning` 引用 config 类型一致。接口里的 `color`、`intensity` 只有渲染器读，这一点没变。
- **ESLint 规则**：`eslint.config.ts` 里加了一张 `LAYERS` 表（`config`、`core`、`systems`、`entities` / `world`、`levels`、`ui`、`session`，自下而上），每层生成一条 `no-restricted-imports`，用正则 `^(\.\./)+(上层名…)(/|$)` 拦住向上的 import，`import type` 和 `export … from` 一并拦。用的是核心规则在 ESLint 10.15 里自带的 `regex` 选项，没有加依赖。
- **和之前说的不一样的地方**：依赖梳理时我把 `levels` 和 `world` 归成同一层。那样写规则会放行 `World` 重新 import `levels/sandbox`，也就是 R13 的回归，所以改成 `levels` 单独一层，夹在 `entities` / `world` 和 `ui` 之间。另外第一版规则给 `src/game.ts` 也生成了一条，但它和 `main.ts` 都在 `src/` 根下，互相的 import 写成 `./main`，规则只认 `../` 开头的路径，那一条永远匹配不上；核对时删掉了，`game.ts` 和 `main.ts` 不设规则。
- **验证规则**：往 `src/` 各层目录里临时放了 43 个探针文件（每条用例一个文件，内容是一两条 import），跑一次 ESLint 后删除。21 条该拦的全部报错，22 条该放行的全部没报错，43 条都符合预期。其中两条是原样复现的回归：`world` 里值导入 `levels/sandbox`（R13 原来的写法），`systems` 里值导入 `world/LevelData` 的 `isInsideGoal`（`GameSession` 搬走之前的写法）。用 `--print-config` 逐层核对过每层拿到的正则；`game.ts`、`main.ts` 和 `tests/` 下没有这条规则。探针脚本本身出过两次错（同一层的用例写了同一个文件名，后写的覆盖了先写的），所以前两轮的结果是"全都没拦"，规则实际没有问题。
- **导入图**（脚本解析）：按新的分层表，`src/` 里没有任何向上的 import，没有环，共 65 条值依赖、48 条类型依赖。
- **验证**：typecheck、lint、format:check 全过，20 个测试文件、281 条测试全过（数量不变）。`eslint.config.ts` 不在 `tsconfig.json` 的 `include` 里，`npm run typecheck` 不检查它，我另外单独跑了一次 `tsc --noEmit`，通过。浏览器未实测：没有运行时行为改动（接口搬家是纯类型，ESLint 规则只在 lint 时生效）。
- **没有做的**：R21 剩下的两条没动（`PlayerVitals` 用全局总线、`PhysicsWorld` 单角色）。规则按 import 路径的字面匹配，以后如果各层目录下再建子目录，或者引入路径别名，需要重新核对正则。
- `design.md` 已同步：模块表（`Searchlights`、`LevelData` 两行）、分层描述那一段（补上 `levels` 这一层，换成"关卡格式引用模拟的类型"），并新增一段说明 ESLint 规则。

### 2026-12-14：`PlayerVitals`、`Searchlights` 挪出 `systems/`

- **做了什么**：纯移动，零逻辑改动。`src/systems/PlayerVitals.ts` → `src/entities/PlayerVitals.ts`，`src/systems/Searchlights.ts` → `src/world/Searchlights.ts`，两个测试文件跟着挪到 `tests/entities/` 和 `tests/world/`。留在原地的文件改了 11 行 import 路径：`game.ts` 两行，`world/World.ts`、`world/LevelData.ts`（import 和再导出，两行）、`world/SearchlightRenderer.ts`、`ui/Hud.ts`、`session/GameSession.ts` 各一行，`tests/ui/Hud.test.ts`、`tests/session/GameSession.test.ts`、`tests/world/SearchlightRenderer.test.ts` 各一行。移动的四个文件里有三个各改 1 行 import（`PlayerVitals.ts` 只引用 config 和 core，一行没动）。有几行顺带挪到所在文件里同目录 import 的位置，所以 import 的先后顺序也变了。
- **为什么这么放**：`systems` 原先按"纯模拟"划，积木几何、空间哈希、物理世界和两条玩法规则混在一层。两个模块都比引用方需要的层低：`PlayerVitals` 的引用方是 `game.ts`（值）、`ui/Hud` 和 `session/GameSession`（类型），`entities` / `world` 里没有模块引用它（`Manipulation` 走结构化的 `ManaPool`）；`Searchlights` 的引用方是 `world/World`（值）、`world/LevelData` 和 `world/SearchlightRenderer`（类型），再加 `game.ts`。改按归属放：角色的状态进 `entities/`，和 `Player`、`Manipulation` 一起；关卡内容连同它的模拟进 `world/`，和 `SearchlightRenderer` 并排，由 `World` 持有。`systems` 只剩 `Blocks`、`SpatialHash`、`Physics`。`LAYERS` 表没动，`entities` 和 `world` 本来就是同一层。
- **层间依赖的变化**：`systems` → `world` 最后一条类型依赖（`LevelData` 引用 `Searchlights` 的 `SearchlightSpec`）没有了，现在是同层内 `world/LevelData` → `world/Searchlights`。脚本解析 `src/` 的 import：没有向上的 import，没有环（全部边、只算值边都是 0）；相对路径的大小写与实际文件名全部一致。R21 的三条里，这一条到此处理完，剩下 `PlayerVitals` 用全局总线、`PhysicsWorld` 单角色两条。
- **验证**：改动前后各录一份确定性回放轨迹做对比。临时探针 `tests/zz-golden.test.ts` 用 `createGame()` 走公开接口：选中并搬运积木、走进光束扣血到死亡重开、摔伤、长摔致死、坠线、菜单暂停与恢复、切到未调参的关卡、扫掠灯扫过、走进终点过关、过关后重开；每步记录血蓝与上限、位置速度、每盏灯的朝向、受照状态、每块积木的位姿与状态、SpotLight 目标、相机。共 1119 条记录，改动前连跑两次一致，改动后与基准逐字节相同；探针用后已删除。typecheck、lint、format:check 全过，20 个测试文件、281 条测试全过（数量不变）。浏览器未实测：只有 import 路径变了。
- **没有做的**：`SearchlightSpec` 仍由 `world/Searchlights.ts` 定义、`world/LevelData.ts` 再导出。两者现在同层，也可以把类型并进 `LevelData.ts`、去掉再导出，但那会改掉 12-13"模拟自己定义数据形状"的决定，留给用户定。正文和 R21 下面那条 12-13 的备注保持原样，里面的 `src/systems/Searchlights.ts`、`src/systems/PlayerVitals.ts`、`tests/systems/` 下的两个测试，现在分别指 `src/world/`、`src/entities/` 和对应的 `tests/` 目录下的同名文件。
- `design.md` 已同步：模块表（两行的路径和位置：`PlayerVitals` 排在 `entities` 三行之后，`Searchlights` 排在 `SearchlightRenderer` 和 `World` 之间；`LevelData` 一行改成再导出 `world/Searchlights` 的定义）、分层描述一段（`systems`（通用机制），写明两个模块为什么这么放）、探照灯一节的模拟路径、测试矩阵两个路径。

### 2026-12-14：`SearchlightSpec` 并入 `world/LevelData.ts`

- **做了什么**：纯类型移动，零逻辑改动。`SearchlightSpec` 接口从 `src/world/Searchlights.ts` 搬回 `src/world/LevelData.ts`，排在 `LevelBlockSpec` 之后，`position` 和其它 spec 一样写成 `Vec3`（与原来内联的元组是同一个类型）；`LevelData.ts` 里的 `import type` 和再导出去掉，`Searchlights.ts` 改成从 `./LevelData` 以类型导入。两个关卡文件和测试本来就从 `LevelData` 导入，路径没动。这改掉了 12-13"模拟自己定义数据形状"的放法：数据形状跟着关卡格式走，读它的模块来引用。
- **层间依赖**：同层内 `world/LevelData` → `world/Searchlights` 的那条类型依赖反过来，变成 `world/Searchlights` → `world/LevelData`；`LevelData` 现在只依赖 three 和 `config/level` 的类型。
- **验证**（按"不要过度检查"从简）：typecheck、lint、format:check 全过，20 个测试文件、281 条测试全过（数量不变）。没有录回放轨迹，浏览器未实测：改动只有 `import type`、`export type` 和接口声明，编译后都会被擦掉（推断，没有对照产物）。
- `design.md` 已同步：模块表 `LevelData`、`Searchlights` 两行的职责和依赖，分层描述一段的末句。
