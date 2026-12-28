# `tools`

不进游戏的脚本：打包与启动器、关卡和角色素材的转换、贴图生成。

## 打包与启动器

- `npm run package` 先构建，再跑 `package.mjs`，产出 `release/ABGate.zip`（不入库）。zip 里是一个 `ABGate/` 文件夹：`dist/` 的全部内容，加上 `launcher/serve.ps1` 和 `启动游戏.bat`。
- 为什么必须过服务器：入口是 `<script type="module">`，音频和模型经 `fetch` 加载，浏览器对 `file://` 的两者都拦截，双击 `dist/index.html` 起不来。
- `launcher/serve.ps1` 用 Windows 自带的 PowerShell 起一个 `HttpListener`，前缀 `http://localhost:<端口>/`，不需要管理员权限。端口先向系统要一个空闲的，起失败就换一个再试，最多十次；起好后打开默认浏览器并打印地址，关掉窗口即停。只服务脚本所在目录（越界 403）；请求逐个串行处理，不支持 Range 和缓存协商，游戏用 `fetch` 整取文件，用不到。
- `启动游戏.bat` 是 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File serve.ps1 %*`，失败时 `pause`，报错留在窗口里。两个启动文件的内容必须全是 ASCII：Windows PowerShell 5.1 按 ANSI 代码页读不带 BOM 的 `.ps1`，写中文会在不同语言的系统上变乱码。打包时 `.bat` 转成 CRLF（仓库里是 LF）。
- `-ExecutionPolicy Bypass` 只为绕过 Windows 客户端默认的 Restricted；组策略设成 AllSigned 的机器上绕不过去，`serve.ps1` 的失败提示里给了 `python -m http.server` 的替代做法。`启动游戏.bat -NoOpen` 只打印地址、不开浏览器，自动化验证靠它。
- `vite.config.ts` 的 `base` 设为 `'./'`，包无论部署在服务器根路径还是子路径都能解析。
- `serve.ps1` 的 `contentTypes` 表逐类列出构建里的文件（含积木贴图的 `.png`），表外的类型按 `application/octet-stream` 发出。构建里新增一种资源类型时记得加一行。
- 已验收（2026-12-20，本机 Windows 11）：zip 解到带中文、空格和括号的路径后文件逐个哈希一致；从那里启动，各类资源请求 200 且字节一致，缺失文件 404，越界路径 403；浏览器里选关界面正常，能进关游玩。没测的记在 design.md 的"可选后续"。

## 关卡：`scene_to_level.mjs`

把 three.js 官方编辑器（threejs.org/editor）存出的场景转成关卡数据文件。流程：在编辑器里摆几何，File > Save 存到 `assets/levels/<id>.json`，然后在仓库根目录跑 `node tools/scene_to_level.mjs assets/levels/<id>.json`，生成 `src/levels/<id>.ts`（文件头写明再生命令和每个数值的来源）。`assets/` 不进 git，入库的是生成结果。

- 映射（脚本文件头有完整说明）：Box 网格进 `blocks`，世界位置是 `center`，几何尺寸乘缩放是 `size`，绕 Y 轴的旋转是 `yaw`（绕 X / Z 的倾斜被丢弃并在报告里列出，物理只收绕竖轴旋转的积木）。物体 userData 的 `movable`、`invisible` 改积木属性，`angularSpeed` 设灯的转速。名为 `SPAWN` 的物体给出 `spawn`（脚本把原点抬高到圆柱中心，绕 Y 的旋转是朝向）；名为 `GOAL` 的 Box 给出 `goal`。SpotLight 给出探照灯（`distance` 是射程，`angle` 是半角，朝向取自它的 Target 物体）；PointLight 只有位置和射程。AmbientLight、DirectionalLight 和场景背景色进 `environment`。雾不由场景给出：生成的关卡不写 `fog`，用 `worldConfig` 的默认距离和本关天色，要改就手调生成文件里的 `environment.fog`。灯的颜色和强度不读：编辑器的默认值和游戏默认值不是一个量纲。
- 编辑器表达不了的参数写在手写的 `assets/levels/<id>.meta.json`（和场景一样不进 git）：`name`、`description`、`angularSpeed`、`tuning`（按关覆盖的数值）。
- 场景没写的一律取第一关的值，包括仍是编辑器默认白色的积木的配色。积木默认可动，`--fixed` 反转。场景没有地板时自动生成地面（顶面 y = 0、厚 1 米，在最外侧积木和出生点之外留 3 米）和 `bounds`（空气墙贴地面边缘，顶棚比最高积木顶高 20 米）；`--no-ground` 关掉。
- 脚本用 Node 直接读 src 里的共享模块取默认值，不手抄。Node 的相对导入必须带扩展名，所以它直接导入的 `core/math.ts`、`config/player.ts`、`levels/palette.ts`、`levels/level1.ts` 里的相对导入都带 `.ts`。
- 手调过的关卡文件（现在是 `spiral.ts`）是唯一事实来源：再跑脚本会冲掉手调，要改这一关就直接改 `.ts`。

## 贴图：`gen_textures.mjs`

生成积木的两张表面贴图，一类表面一张。流程：在仓库根目录跑 `npm run textures`（即 `node tools/gen_textures.mjs [--size <像素>] [--seed 7] [--style all]`），写出 `src/config/textures.ts` 指定的两个文件（文件名和各自的图片尺寸直接从配置读，不手抄）；`--style block` 或 `--style ground` 只重生成其中一张。产物入库，游戏运行时不依赖 Node。

- 内容（`block`，`sandstone-albedo.png`，箱子、墙、柱、桥板）：暖沙基色上的深浅色块，两个倍频程的值噪声经轻域扭曲再过 tanh——色块大而平缓、彼此渐隐（2026-12-28 对齐地面图的结构参数：用户嫌三倍频程加重扭曲的混合太密太乱）；水平层理；三条贯穿整铺的折线裂纹（每条环绕贴图一周的封闭折线，没有端点、粗细一致）；轻微斑驳。小面不怕裂纹的周期重复：每块积木取用的是贴图的不同片段（每实例偏移），同一面内看不出环绕。
- 内容（`ground`，`ground-albedo.png`，各关地面与坑底）：暖灰基色上的深浅色块，两个倍频程的值噪声经轻微的域扭曲再过 tanh——色块大而规整、彼此渐隐；一个偏置常量让暗色块占多数，对比刻意保持弱；水平层理；轻微斑驳；无裂纹（2026-12-28 应用户要求拆分）：无缝的裂纹必须环绕整铺一周，大地面每 8 米把它重读一遍，周期感非常明显。
- 两类样式共用一套噪声与 PNG 编码，各自的观感是文件头部 `STYLES` 表里的具名常量（基色、色块、层理、斑驳），改完重跑，再到浏览器里看效果。
- 同样的参数写出同样的字节（固定种子的随机数，两种样式都从同一个种子起、互不干扰），重新生成不会给仓库带来无关差异。每个表面的图片尺寸 `pixelSize` 和铺开米数 `tileSize` 成对写在 `config/textures` 里（block 4096 像素配 16 米、ground 2048 配 8 米，纹素密度都是每米 256 像素），生成器默认按配置出图，`--size` 可临时覆盖所有样式的像素数（只收 1024 / 2048 / 4096）：脚本不改 `tileSize`，铺开的米数仍按配置，所以纹素密度和以像素定义的花纹（色块、层理、斑驳、裂纹的粗细）在世界里的大小都跟着变——`--size 1024` 出 block 图时，同样约 341 像素宽的色块从约 1.3 米变成约 5.3 米，裂纹直径从约 3–5 厘米变成约 12–22 厘米。要密度与世界大小都不变、只是贴图铺开的面积变大，得成对改配置里的 `pixelSize` 和 `tileSize`——block 放大到 4096/16 就是这么做的（2026-12-28，用户试过把裂纹降到 2 条效果不好，回到 3 条并放大）。
- 验收（2026-12-26 首版与改版各测一次；2026-12-28 拆分复核）：四边接缝处的像素差与图内部相邻像素一致（数值上无缝）；拆分当日 `block` 样式的输出曾与拆分前的入库文件逐字节相同（sha256 一致），此后的观感调整（裂纹数试验、4096/16 放大、色块结构对齐地面）是有意改样，不再对齐旧文件；包里贴图经启动器请求返回 200 且是 `image/png`。
- 想换成手绘或 AI 生成的贴图：用同名、同尺寸的正方形 2 的幂图片覆盖对应文件即可，代码不用改，唯一的要求是能平铺。

## 角色：`export_character_glb.py`

把八个 Mixamo FBX 合并导出成单个 GLB（Blender headless）。下载设置、重建命令和验收点见 [`src/entities/character/README.md`](../src/entities/character/README.md)。
