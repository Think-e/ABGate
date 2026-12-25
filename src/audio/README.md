# `src/audio`

分层规则（每个模块只 import 同层和更低的层）见 [design.md](../../design.md) 的「代码结构」。

## `GameAudio.ts`

音效导演（2026-12-17 接入，音频计划批次 A）：订阅总线，决定放哪条、多响、走哪条总线——落地（音量随落差升、音高随落差降，均钳制）、撞墙（音量随超出阈值的速度）、受伤（`fall` / `headImpact` 各哼一声；受照的每固定步扣血不发一次性音）、死亡（重击加低频两层盖过其它）、开局（`game:runStarted`）、过关（进 `cleared` 时响，走 ui 总线不被压低）；非 `playing` 状态把 sfx 压到 0.35（ui 不动），恢复回全量；`dispose()` 退订并拆除注入的输出层（2026-12-23，评审 W10 后走 `sink.dispose()`，原为 `stopAll()`）。批次 B：选中与拉伸是一次性音（拉伸按伸缩量的符号选拉长 / 缩短素材，音高按积木体积折算——每翻倍降 120 音分、钳 ±600）；旋转与搬运驱动两条循环声部，活跃度模型——每条步反馈把活跃度记满，每帧按 `loops.activityDecaySeconds`（0.12 s）衰减并把期望音量交给输出层，非 `playing` 直接归零（菜单立即静音，松手后约 0.12 s 淡出）；blocked 由假变真的那步响一声金属咔哒，冷却 0.3 s（导演自己的游戏时钟计时）；以上衰减由每帧 `update()` 推进（不自己订阅，由组装层的每帧管线驱动（2026-12-21，评审 W2））。批次 C：每帧把相机的成品位姿写进输出层作监听者、以渲染插值位置驱动 `Footsteps` 出脚步、按期望音量收各循环；`game.ts` 固定步第 1 步把 `physics.step` 的 `landings` 直接送进 `blocksLanded()`——按"落速 ÷ 距离"（反比距离衰减下的听感响度）排名，一步只出最响的 3 块，可听距离 40 m 外的直接丢弃，音量随落速、音高随体积、定位在积木落点；第 4 步把 `searchlights.isPlayerLit` 直接送进 `setSearchlightLit()`——暗→亮的边缘响一声警报，被照且 `playing` 期间电流声循环，出光或进菜单即停

依赖：EventBus、config/audio、config/character（类型）、config/player（类型）、AudioSink（接口）、Engine（类型）、Footsteps、Player（类型）、PlayerRenderer（类型）、Blocks（`blockVolume`）、Physics（类型）

## `Footsteps.ts`

步伐节拍的纯逻辑（形态同 `CameraShake`）：累计接地时走过的水平距离，每满 `audioConfig.footsteps.stepDistance`（1.4 m）出一步；腾空、水平速度低于 `audioConfig.footsteps.idleSpeedThreshold`、暂停的帧不计也不结转；读渲染插值位置、按帧推进，固定步补步不会串成连响；`reset()` 供 `player:spawned` 后重新锚定（传送不算路程）

依赖：config/audio

## 约定

- 输出层经 `CreateGameOptions.audio` 注入，缺省是静音实现（happy-dom 没有 `AudioContext`，集成测试整局组装），`main.ts` 传 `WebAudioSink`；通用输出层在 core，lint 规则守住"输出层不认识玩法"。`src/audio/` 与 `ui/` 同层（用户定："地位差不多"）。
- 未就绪的播放进有界待播队列、就绪后补放：解码慢于第一次点击的间隙，直接丢弃会让第一次进游戏听不到开局音。解码失败的文件只让它自己的 clip 沉默，整个输出层照常就绪。
- 一步才有的结果不走上事件总线：固定步里 `physics.step()` 的 `landings` 和 `searchlights.isPlayerLit` 直接送进导演；震屏的输入走总线，由相机那一侧自己订阅。
- 循环声用活跃度模型：`Manipulation` 每固定步只上报实际生效量，不保存任何发声状态；导演把活跃度记满、每帧衰减、非 `playing` 归零，输出层按声明式 `setLoop` 自己淡入淡出。冷却走导演的游戏时钟，不走墙钟。
- 落地按"落速 ÷ 距离"排听感响度，一步只出最响的 3 块，可听距离外起播前丢弃；受照警报走暗→亮的边缘一声，被照期间循环。
- 批次 A 只挑 24 条进 `public/audio/`（272 KB），原始 Kenney 包留在 `assets/audio/`（不入库）。

## 取舍

- **输出层注入、缺省静音**。放弃的做法：在 `createGame` 里直接建 Web Audio（测试与无手势环境全崩）；three 的 `Audio` / `PositionalAudio`（构造即建上下文、没有声部管理）。
- **循环声用活跃度模型**；`released` / `refused` 事件与对应的声音由用户简化后暂缓。放弃的做法：在 `Manipulation` 里保存发声用的状态；`setTimeout` 收循环（暂停、销毁的收尾散落各处）；冷却用墙钟（测试推不动）。
- **解码失败 fail soft**。此前一个坏文件会让 `isReady` 永不翻转、全部声音哑掉。
- **落地和受照的交接走直调**。放弃的做法：每次落地发一条总线事件（载荷要分配，订阅方不得留存引用）；响度排序放输出层（游戏性的取舍应留在导演）。

## 未做的批次

2026-12-19 音效计划收口时 A–C 已落地，下面是没做的。2026-12-21 评审 W13 删掉了无人使用的预留（ambience 总线与 `setLoop` 的定位参数），落地时按需加回，且定位循环参数要带着实现加，不再空预留。

- **批次 D：氛围与界面**：环境音（关卡加可选 `ambient`，死亡重载不重启，切关交叉淡化）；灯座嗡鸣和终点信标的定位循环；选关卡片与按钮的悬停 / 点击音。素材槽位（Kenney 包按文件名选、待试听）：灯座 sci-fi `spaceEngineLow_000–004` 之一（`_000` 已被 carryLoop 占用）；信标 sci-fi `forceField_001`；菜单 digital-audio `pepSound4` / `pepSound2`。环境音这批包里没有，需外部找 CC0：Freesound 筛 CC0（不登录只有 128 kbps 预览 MP3）、OpenGameArt 按条目筛 CC0；Pixabay 可商用但非 CC0。
- **批次 E：收尾**：静音键 M，输出层自己监听 `window` 的 `keydown`，不走 `InputManager`（菜单态吞键只放行 Esc）；标签页隐藏时 master 置零、回来恢复；响度统一，逐条试听调素材表 `gain`（试听归用户）。
- **批次 B 的暂缓项**（2026-12-17 用户简化）：`manipulation:released`，`releaseSelected` 加 `reason` 参数（`click` / `range` / `mana` / `worldUnload` / `dispose`），正常松手、超距松手、蓝尽三种要分得清；`manipulation:refused`，区分不可操作与蓝不足。
- **可选增强**：脚步与动画相位同步（和相机抖动同步是同一件事）；法力低于两成时每秒一声很轻的脉冲；大地图只保留最近 K 盏灯的嗡鸣；HRTF 声像；峡谷混响；操作音实时合成。
- 浏览器验证的手法：包一层 `AudioBufferSourceNode.prototype.start` 记起播、读 `window.__game.audio.sink`；强测 fail soft 可在首次手势前包一层 `AudioContext.prototype.decodeAudioData`，按字节数拒掉特定文件。
