# `src/entities/character`

分层规则（每个模块只 import 同层和更低的层）见 [design.md](../../../design.md) 的「代码结构」。

## `CharacterBody.ts`

角色可见身体的窄接口（`CharacterBody`、`CharacterFrameState`），把视觉层级与动画状态从 `Player` 的物理模拟中隔开；`state` 及其 `velocity` 复用不逐帧分配，调用方只读不写（生产侧 `Player` 用 `-readonly` 映射类型 `MutableCharacterFrameState` 原地覆写自己的那份快照，身体收到的仍是只读接口）；帧快照带 `heldBlock` / `heldBlockCenter`（持有积木的中心，供抬臂姿势瞄准）和 `landingFallDistance`（最近一次落地的落差，`grounded` 变真的那一帧读）

依赖：three（类型）

## `CapsuleBody.ts`

默认角色身体实现：绿色胶囊（8 段帽 × 32 径向分段，开投影 / 受影），匹配 `playerConfig.characterShape` 碰撞圆柱；作为启动时与异步加载失败时的回退身体

依赖：three、config/player、CharacterBody（类型）

## `CharacterLocomotion.ts`

状态选择的纯规则（不依赖素材）：`characterSpaceSpeeds()` 按朝向投影水平速度、`selectAnimationState()` 按优先级选状态（离地时起跳计时未完选 `jump` 否则 `air`）、`landingHoldDuration()` 按落差算落地停留时长、`clipPlaybackRate()` 按速度 / 参考速度算倍速

依赖：three、config/character（类型）、core/math

## `ArmReachOverlay.ts`

持积木时叠在任何状态姿势之上的右臂抬臂（`ArmReachOverlay`，由身体在 `mixer.update()` 之后调用）：`advanceArmReachWeight()` 权重线性升降（持有 0.2 s 升满、松手 0.3 s 放下，两端钳制）、`aimReachDirection()` 把指向积木的方向按朝向转角色系并把方位角钳进非对称区间（向左最多 45°、向右可到 90°，身后按此钳制、绝不向后拧，竖直方向照直通过）；绕肩（`mixamorigRightArm`）转向积木、再把前臂对齐大臂使手臂近乎伸直（手随动）；每根被叠加的骨骼保存动画 / 叠加两份四元数检测 mixer 跳写并还原，叠加不逐帧累积；骨骼缺失时整条链为空、叠加静默关闭（素材探针另行断言三根骨骼存在）

依赖：three、config/character、core/math、CharacterBody（类型）

## `MixamoAssets.ts`

Mixamo 素材侧，唯一知道素材来自 Mixamo 的模块：`CharacterAssetFile` 类型（模型层级 + 按状态命名的片段，也是测试替身的形状）；`prepareMixamoRig()` 把一个已加载的 GLB 变成与格式无关的 `CharacterRig`——校验八个必需状态齐全且片段轨道全指向骨架（素材损坏带着明确原因抛错）、按包围盒归一化到 2.2 米、脚底对齐圆柱底面、正面转到 −Z、蒙皮网格关视锥剔除并开投影 / 受影、钳制 `jump` 片段烤入的竖直根位移；`loadCharacter()` 用 `GLTFLoader` 加载单个 `character.glb` 后构建 `RiggedCharacterBody`，失败即拒绝并回退胶囊。GLB 由 `tools/export_character_glb.py` 从 `assets/models/character/` 的八个 FBX 合并导出（Blender headless）

依赖：three、GLTFLoader、config/character、RiggedCharacterBody

## `RiggedCharacterBody.ts`

`CharacterRig`（一套骨架加每状态一个片段，不含任何 FBX 的东西）和 `RiggedCharacterBody`：驱动八状态机——`crossFadeTo` 过渡、移动片段按 `实际速度 / 参考速度` 调倍速、由接地转离地且竖直速度 > 0 触发单次 `jump`、播完仍腾空转 `air`、由离地转接地时读快照里的落差进入单次 `landing` 并在起始偏移处落脚、暂停冻结；`mixer.update()` 之后调 `ArmReachOverlay`；构造与 `reset()` 立即 `mixer.update(0)` 避免暂停界面 T-pose；`dispose()` 释放网格、材质、贴图与 mixer 缓存

依赖：three、config/character、core/dispose、CharacterBody（类型）、CharacterLocomotion、ArmReachOverlay

## 换素材（换角色或换动画时按此重做）

- 在 mixamo.com 选定角色后，八个动画都要在同一个角色选中的状态下下载（骨架一致，片段才能共用；中途换角色要全部重下）。当前角色是 Y Bot。
- 下载设置：Format 选 FBX Binary，FPS 30，Keyframe reduction 选 none；有 In Place 选项的一律勾上（角色原地运动，位置由游戏移动）；Skin 只有 `idle.fbx` 选 With Skin，其余选 Without Skin。
- 文件名对应 Mixamo 里的动画：`idle.fbx` 是 Idle；`run-forward.fbx` 是 Running（原地跑）；`walk-backward.fbx` 是 Walking Backward；`strafe-left.fbx` / `strafe-right.fbx` 是 Strafe Left / Strafe Right；`fall.fbx` 是 Falling Idle；`land.fbx` 是 Landing；`jump.fbx` 的原名没有记录。
- 重建 GLB：`"<blender>" --background --factory-startup --python tools/export_character_glb.py -- --src assets/models/character --out public/models/character/character.glb`。脚本要求每个文件恰好带一个动作、`idle.fbx` 带网格而其余不带，动作改名为状态名后导出。FBX 源文件留在 `assets/models/character/`，不进 `public/`。
- 换素材后的验收点：脚踩在积木面上，不悬空不下陷；初始背对相机；站立、四向移动、跳跃、落地缓冲各有各的动作，切换没有跳变；选中积木后右臂抬向积木、松开放下，持有时仍能走和跳；Esc 进菜单画面静止；死亡重置和切关后姿势正常；暗处角色身上没有阴影噪点。

## 实现约定

- 八个片段一律必选，缺任一即整组回退胶囊（用户裁定，不允许七态降级）。`prepareMixamoRig()` 逐片段校验轨道目标都在骨架集合内，素材损坏时带着明确原因抛错。
- GLTFLoader 加载时把节点名与轨道名里的 `:` 去掉（`mixamorig:Hips` → `mixamorigHips`），`armReach` 的骨骼名配置用的是净化后的裸名。
- 不信任文件的单位：模型按绑定姿势包围盒缩放到 2.2 米，正面由 `facingYawOffset = π` 转到游戏朝向（yaw 0 朝 −Z）。挂载契约：`Player` 根节点的原点跟随碰撞圆柱的中心（不是脚底），身体必须把脚底放在根节点局部 −1.1；单测与素材探针都断言包围盒跨 [−halfHeight, +halfHeight]。
- 蒙皮网格开投影 / 受影；`frustumCulled` 关闭——蒙皮网格的包围球是静态绑定姿势的，跳跃奔跑时会整体跳出包围球消失。
- 片段起始偏移是实测出来的：`land.fbx` 的 0.00–0.26 s 还是空中下落段，所以 `clipStartSeconds.landing = 0.27`（从 0 播的话落地瞬间角色反而向上跳起）；`jump.fbx` 的 0.00–0.44 s 是原地蹲前摇，所以 `clipStartSeconds.jump = 0.44`。加载时把根位置轨道高于第 0 帧的竖直位移钳回（Mixamo 的 In Place 只清水平方向；跳跃高度只由物理驱动）。
- `jumpHoldMinSeconds = 0.70` 略大于平地跳的滞空，所以平地跳全程停在 `jump`，只有高台落下才过渡到 `air`。离开 `jump` / `landing` 后剩余计时立刻清零，避免迟播。
- 移动片段的倍速 = 实际水平速度 ÷ 参考速度；参考速度是按脚部摆幅实测的，在 `src/config/character.ts`。
- 抬臂叠加在 `mixer.update()` 之后运行。mixer 在片段结果没变时会跳过写入，骨骼里会残留上一帧的叠加值，所以叠加层对每根被叠加的骨骼保存"动画姿势"和"叠加后"两份四元数，发现跳写就先还原动画姿势再叠加，不会逐帧累积。
- 抬臂方向按角色朝向转到角色系后，方位角钳进 `[−45°, +90°]`：右手可以扫到正侧方，向左最多到左前 45°，不横过胸口（用户反馈）；竖直方向不钳。正后方是分界：持着身后的积木转身、经过正后方时，目标方向会从左前 45° 跳到正右侧，已知取舍。持物时前臂对齐大臂，肘部伸直到九成。
- 进身体的数据只有一条通道：`Player` 每帧给的帧快照（速度、是否离地、暂停、持有积木中心、落地落差）。身体不订阅事件总线、不认识 `Engine`。`Player` 不认识 `Manipulation`：组装层用 `player.setHeldBlockSource(() => manipulation.selectedBlock)` 接上。
- 构造完成与 `reset()` 后立即 `mixer.update(0)`，启动菜单暂停期间显示站立姿势而非 T-pose。

## 已知偏差（暂不修）

2026-12-16 用户在浏览器里实测，手感没有问题。

- **GLB 的时间轴比 FBX 晚一帧**（评审 CA1）：八个片段的首个关键帧都在 0.0333 s，循环片段每圈开头多停一帧；`clipStartSeconds` 按 FBX 时间轴标定，在 GLB 上各早一帧。修法：`tools/export_character_glb.py` 加 `export_anim_slide_to_zero=True` 重新导出（标定值不用动，但要重走一遍验收）；或者在 `prepareMixamoRig()` 加载时把时间归零，并在素材探针里断言首帧时间为 0。
- **淡入被打断时姿势跳一帧**（评审 CA2）：three r187 的 `fadeIn()` / `fadeOut()` 不看当前权重，`from` 自己还在淡入时被切走，权重会先跳回接近 1 再衰减。修法：不用 `crossFadeTo`，`transitionTo()` 记下每个在播动作的有效权重，`update()` 每帧用 `setEffectiveWeight()` 推进。
- **出生后可能闪一帧 `air`**（评审 CA4）：`Player.spawn()` 把 `grounded` 置假，到下一个固定步才变回真。读源码推得，没有在浏览器里看过。修法：身体在 `reset()` 之后、第一次收到 `grounded` 为真之前不切状态；不改模拟里的 `grounded`。
- **`RiggedCharacterBody.dispose()` 不释放骨骼纹理**（评审 CA7）：`boneTexture` 只由 `Skeleton.dispose()` 释放；`main.ts` 从不调 `game.dispose()`，实际不漏。修法：`dispose()` 里对 `SkinnedMesh` 调 `node.skeleton.dispose()`。

## 可选后续

- 手感项（评审 CA5 / CA6）：起跳片段；斜向移动时混合两个方向的片段；脚部贴地修正；加载提示；待机动作偶尔变化；换选另一块积木时手臂瞬间跳向新积木（瞄准读的是积木的模拟位置，搬运时领先画面上的积木最多约 17 cm）。
- 第二层叠加：头和上身略微转向被持有的积木。做时从 `ArmReachOverlay` 抽出 `PoseOverlay` 接口。
- 素材代码的收紧（评审 CA8 / CA9）：蒙皮判断从 `THREE.Mesh` 收到 `THREE.SkinnedMesh`；轨道目标改用 `PropertyBinding.findNode()` 解析；`clampUpwardRootLift()` 按节点名找根轨道。状态名现在有三份（TS 的联合类型、TS 的数组、导出脚本的 `STATE_FILES`），改一处要同步另外两处。
- 导出脚本的关键参数从严（评审 CA10）：`call_filtered()` 把 Blender 不认识的参数静默丢掉，关键参数应当不认识就直接退出。
- GLB 减面：在导出脚本里给蒙皮网格加 Decimate。会轻微改变观感，需要重新验收。

## 取舍

- **角色身体可替换**：`Player` 只持根节点，经 `CharacterBody` 窄接口挂载身体，默认胶囊；`createGame()` 通过可选的异步工厂加载替换，加载中或失败保留胶囊。放弃的做法：在 `Player` 内直接加载模型并管理动画，资源 I/O 耦进模拟类。
- **起跳片段必选**（用户裁定）。放弃的做法：起跳可选、缺失直进 `air`，两种模式并存、行为不一致。
- **持积木只动右臂**（用户裁定，原计划双臂）。放弃的做法：钳成左右对称的前半球（右手会横过胸口）；只转大臂（屈肘让小臂和手指向别处）；缺骨骼抛错回退胶囊；直接每帧 `premultiply`（mixer 跳写的帧会拿上一帧的叠加值当基准，手臂迅速拧过头）。
- **代码按"管什么"切分**：契约、回退身体、状态规则、抬臂叠加、素材、驱动骨架的身体各一个文件，素材与身体之间用与格式无关的 `CharacterRig`。放弃的做法：按"纯函数 / 要碰 three"切（身体类同时管素材校验和状态机）；身体自己订阅 `player:landed`（起跳走快照、落地走事件，两条路）。
- **合并成单个 GLB**（2.80 MB，原 FBX 共 4.9 MB）。放弃的做法：three 直读八个 FBX（多七个请求）；信任文件的单位系数（Mixamo 厘米制下各文件处理不一）；在 Blender 里改骨骼名去冒号。
- **落地片段**：从 0.27 s 开播，落差 < 0.2 m 忽略，跑动或再跳立刻清零剩余落地计时。放弃的做法：从 0 播（落地瞬间上跳）；保留被打断的计时（跑动后停步会凭空迟播一段下蹲）。
- **评审遗留暂不修**（见"已知偏差"）。放弃的做法：当场修掉——CA1 要重新导出并重走验收，CA2 要重写过渡的权重管理，用户实测手感没有问题。
