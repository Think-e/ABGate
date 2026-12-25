# `src/config`

分层规则（每个模块只 import 同层和更低的层）见 [design.md](../../design.md) 的「代码结构」。

常量按领域分文件（`engine` / `camera` / `player` / `character` / `vitals` / `damage` / `manipulation` / `searchlights` / `physics` / `world` / `ui`），每个文件把默认值作为字段只读的对象直接导出（误改在编译期报错），消费者直接从各类别文件导入（不设汇总桶文件）；各配置接口（`AudioConfig`、`PlayerConfig`、`WorldConfig` 等）一律文件内私有，不导出——导出的类型必须有人按名导入（2026-12-21，评审 W13 清掉了 24 个无人导入的导出类型）；`player.ts` 还定义角色碰撞形状 `CharacterShape`（唯一定义）、按 `ViewMode` 分组的两种人称俯仰 `views`（每模式一套 `initialPitchRadians` / `minPitchRadians` / `maxPitchRadians`，全部弧度，消费方按键直接取）、默认胶囊颜色 `capsuleColor`，以及撞墙冲击阈值 `wallHitMinSpeed`（2 m/s）；`camera.ts` 定义视角模式类型 `ViewMode`（`firstPerson` / `thirdPerson`）、两个以目标位置（碰撞圆柱中心）为锚的高度偏移——第一人称眼位 `eyeHeightOffset`（0.9，即脚底以上 2 m）与第三人称注视点 `lookAtHeightOffset`（1）——和抖动参数组 `shake`（衰减速度、移动下限、落地系数、撞墙系数 `wallTraumaPerSpeed`、三通道频率、两种人称各一套满幅度，见 `src/entities/camera/README.md`）；`character.ts` 定义角色模型与动画的素材入口（`baseUrl` + `glbFile` 指向 `public/models/character/character.glb`，GLB 内每个片段按状态名命名）、目标身高、脚底局部高度、朝向偏移、离地微调、静止速度阈值、各移动片段参考速度、落地最小落差与停留时长参数、起跳最短停留时长、片段起始偏移、淡入淡出时长、抬臂姿势参数（`armReach`：上臂 / 前臂 / 腕部骨骼名 `mixamorigRightArm` / `mixamorigRightForeArm` / `mixamorigRightHand`——three 的加载器把节点名与轨道名里的 `mixamorig:` 冒号净化掉，故用裸名——与权重升降时长、非对称方位角限制 `leftAzimuthLimitDegrees = 45` / `rightAzimuthLimitDegrees = 90`、肘部伸直比例 `elbowStraighten = 0.9`），目标身高与脚底引用 `player.characterShape`；`audio.ts` 定义音频输出配置——基址、master 与两条总线（`audioBuses` 常量元组 sfx / ui，`AudioBus` 类型由它推导，输出层与导演都遍历它）增益、菜单压低系数与淡入时间常数 `duckRampSeconds`、声部上限、同素材最短间隔、随机变调幅度、落地与撞墙的音量音高映射、素材表 `clips`（以 `satisfies` 对着类型校验：每个名字对应一组轮换文件、自身增益与所在总线，全部名字并成 `AudioClipName` 联合——`AudioSink` 的 `play` / `setLoop` 只收这些名字，写错编译不过；文件都在 `public/audio/`），批次 B 增加体积折音高的 `pitchByVolume`（每翻倍 −120 音分，钳 ±600）与循环组 `loops`（淡入时间常数 0.15 s、活跃度衰减 0.12 s、blocked 咔哒冷却 0.3 s），批次 C 增加定位组 `positional`（参考距离 2 m、可听距离 40 m——超出起播前丢弃）、步幅与静止阈值 `footsteps`（`stepDistance` 1.4 m、独立的 `idleSpeedThreshold`——不再借 `characterConfig` 的）、积木落地的音量映射 `blockLand`（含一步最响块数上限 `maxLandingsPerStep`） 与五个新素材条目（脚步五变体、起跳布料四变体、积木落地五变体、受照警报、受照循环）；`level.ts` 定义 `LevelTuning` 与 `resolveLevelTuning()`——关卡可选 `tuning` 字段按类别深合并到默认值上，只依赖 `{ tuning? }` 结构，不依赖 `LevelData` 全型

依赖：仅内部互引，对逻辑模块零依赖（`CharacterShape`、`ManaCosts` 都定义在这里，逻辑模块反向以类型引用）

## 配置约定

- 模块在使用处直接引用 `xxxConfig.字段`：不设模块级大写别名，也不把配置的注释复制成第二份文档（改一处漏一处的漂移源头）。
- 玩家能感觉到的数（手感、外观、声音）一律进配置；纯实现参数（`GROUP_SIZE`、`CELL_SIZE`、`CAPACITY_GROWTH` 这类）留在使用处，注释写明是内部参数。
- 按视角模式分组的形状在配置里成形（`playerConfig.views`、`cameraConfig.shake` 两种人称各一套），消费方按 `ViewMode` 直接取，不做拼装。
- 单位写进字段名：毫秒 `Ms`、秒 `Seconds`、度 `Degrees`、弧度 `Radians`，比率带 `PerSecond` / `PerMeter` / `PerSecondSquared`；长度（米）与速度（米/秒）是默认单位，不加后缀（`moveSpeed`、`jumpSpeed`）。
- 每关覆盖：关卡数据的 `tuning` 只能覆盖玩法四类（血蓝 / 回蓝、伤害、耗蓝系数、探照灯 DPS），键名与 config 一致，`resolveLevelTuning()` 按类别深合并到默认值上；`World.load()` 收尾发 `world:loaded`，组装层监听后经各系统的 `applyTuning` 全量替换下发（全量替换保证幂等）。运动、物理、相机不参与。
