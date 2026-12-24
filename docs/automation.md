# 云游戏自动化

[返回首页](../README.md) · [准备环境](#准备环境) · [只读检查](#只读检查) · [日常与普通委托](#日常与普通委托) · [密函与强化](#密函与强化) · [角色毕业](#角色毕业) · [进度与恢复](#进度与恢复)

> [!WARNING]
> 使用自动脚本有账号处罚风险，请先阅读[游戏官方公告](https://www.taptap.cn/moment/742351042817033589)。本页涉及实际账号操作。只想查词条或做配卡计划时，请使用[查询与配卡指南](queries.md)。

## 准备环境

当前版本通过 T3 Code 的共享浏览器打开《云·二重螺旋》。MCP 服务负责规划、识别和记录进度，[客户端](../client.js)负责在同一个会话里调用 T3 浏览器工具并回传结果。单独启动 [server.mjs](../server.mjs) 不会启动浏览器。

1. 在仓库根目录启动 T3 Code 会话，按[首页配置](../README.md#接入-mcp)注册名为 `dna` 的 stdio 服务。
2. 安装本地 OCR 环境。以下命令适用于 Linux，程序会从仓库根目录下的 `.venv/bin/python` 启动识别进程。

   ```bash
   python3.12 -m venv .venv
   .venv/bin/python -m pip install -r requirements.txt
   .venv/bin/python -c "from rapidocr_onnxruntime import RapidOCR"
   ```

3. 选择一种客户端接入方式。使用 dsh 时，在 ACP 配置 `~/.dsh/profiles/acp/cordis.patch.yml` 的顶层列表追加下面的配置，换成 [dsh-adapter.mjs](../dsh-adapter.mjs) 的绝对路径，保留原有配置。重新打开 T3 的 dsh 会话。如果使用支持 `functions.exec` 的其他 T3 客户端，可直接用[脚本入口](#脚本入口)。

   ```yaml
   - insert:
       - id: automation-dna
         name: '/path/to/dna-automation-mcp/dsh-adapter.mjs'
   ```

4. 在共享浏览器的 `default` 配置中完成登录，退出已有的云游戏会话并关闭相应标签。不要把密码、验证码或 Cookie 写进项目。运行时如需再次登录或验证，请自行处理。

脚本会新建标签，将视口设置为 640×360，按 1280×720 视频帧识别界面。游戏改版、网络卡顿、预设名称或键位差异都可能使识别失败。不要同时在其他设备操作同一账号。

## 只读检查

先调用 `mod_info` 查询图鉴，确认服务已连接。再让助手检查一次游戏内库存。

> 用 dna 查暗属性「契约者之炽灼·决断」的实时库存、最高等级和当前轮换，只查不打，不购买也不升级。

对应的工具是 `gold_mod`，参数如下。

```json
{
  "target": "契约者之炽灼·决断",
  "element": "暗",
  "execute": false
}
```

这次查询会打开云游戏，可能消耗云游戏时长。成功时可查看 `mod.shop`（是否发现商店入口）、`mod.unit`（单封报价）、`mod.owned`、`mod.letters` 和 `mod.level`。六种属性共用这套流程。下次可用 `mod_info` 传 `includeInventory: true` 离线读取[本机记录](queries.md#本机库存和实时库存)。

如果返回「需要 T3 共享浏览器」，请确认本会话同时提供 T3 的 `preview_status` 和 DNA 的 `browser_step`，并检查适配器是否已加载。`browser_step` 由客户端自动调用，请勿手工构造返回值或重放请求。

## 日常与普通委托

**`commission` 会直接执行。** 它没有 `execute` 开关。下表每行均为独立调用，确认关卡、预设和场次后再使用。

| 目标 | `commission` 参数 | 实际行为 |
| --- | --- | --- |
| 完成日常 | `{"mode":"daily"}` | 检查备忘手记、领取积分和阶段奖励，按需打最多 3 场驱离 IV |
| 驱离 IV | `{"mode":"驱离","waves":2}` | 单人进入，等待战斗和结算 |
| 扼守 V | `{"mode":"扼守","waves":1}` | F 启动机关，确认防守后按一次 Q |
| 探险 VII | `{"mode":"探险","waves":1}` | 使用宠物快速破解，确认制作血清后按一次 Q |
| 补暗属性角色材料 | `{"mode":"角色突破","element":"暗","material":"暗月仪典","need":100,"waves":3}` | 在探险 VII 中最多打 3 波，库存达到 100 个即停 |
| 补武器材料 | `{"mode":"调停","material":"高级武器部件·握柄","need":20,"waves":5}` | 调停 VII，每场复查，最多 5 场 |

普通委托沿用当前配队，相关关卡会核对「日常」预设。调停 VII 需要「预设配置10」、远程武器和「闪亮你好箱」的巧手与遁逃。它通过 F 暴露引信和快速破解，右键短射，开放撤离点后按 Z。脚本不会自动配置队伍或键位。

- **轮次**包括首场。例如 `waves: 6` 对应首场加 5 次。普通委托允许 1 至 99 场，日常不接受多波。无尽模式由游戏续波，末波等待撤离和结算。
- **突破材料**允许只指定玩法，角色突破另需 `element`。按数量补齐时同时传 `material` 和 `need`，后者表示目标库存总数。已满足时不出战。角色材料省略 `waves` 时按缺口估算批量，调停默认一场。
- **结算**查看 `finished`，日常另查 `dailyComplete`。材料任务的 `material.before`、`owned`、`gained`、`enough` 分别记录开始库存、结束库存、增量和是否达标。调停部件随机掉落，单场增量可能为零。

## 密函与强化

### 只用库存打一场

对单张金色魔之楔使用 `gold_mod`。下面的参数只允许使用已有密函，最多打一场驱离，不购买、不补线索、不强化。当前轮换缺少指定玩法时停止。

```json
{
  "target": "契约者之炽灼·决断",
  "element": "暗",
  "execute": true,
  "stockOnly": true,
  "onlyMode": "驱离",
  "maxRounds": 1,
  "maxClues": 0,
  "refill": false
}
```

| 单项参数 | 含义 |
| --- | --- |
| `maxRounds` | 本次总场次上限，默认 1，最多 100，包含补线索场次 |
| `maxClues` | 本次购买上限，默认 0。允许 0 至 9990 之间的 10 的倍数。每封需核对单价 10 线索、总价、扣款及到账 |
| `stockOnly` | 仅使用库存，同时设 `maxClues: 0` 和 `refill: false` |
| `onlyMode` | 仅限驱离、扼守或探险之一，同时关闭补刷。驱逐与驱离是不同玩法 |
| `firstCopy` | 只补首件，逐封检查，已有成品就停，不升级 |
| `refill` | 是否允许打未满 +10 的金色「海妖之羽翼」关卡补线索。以结算后的余额变化计入收益 |

检查 `mod.outcome` 时，`complete` 表示已核实 +10，`farmed` 表示本次刷取结束，`rotation` 表示轮换不合适，`budget` 和 `limit` 分别表示购买预算或场次受限。是否获得成品要看 `owned` 和 `drops`。补线索返回 `refilled` 时，下一次调用应先扣除已经使用的场次和线索额度。

若希望只补一件且允许购买，可在核实缺件后调用 `graduation_step`。下面的例子优先使用库存，最多花 10 线索、打一场驱离。成品随机掉落，达到场次上限不代表已经获得成品。

```json
{"character":"贝蕾妮卡","target":"羽蛇之昂扬","execute":true,"firstCopy":true,"onlyMode":"驱离","maxRounds":1,"maxClues":10,"refill":false}
```

### 单独升级一张角色卡

已核实商店入口、最高等级在 +5 至 +9 的金色角色魔之楔，可以先用 `gold_mod` 查看下一档增幅需求。

```json
{"target":"羽蛇之昂扬","element":"光","execute":false,"previewAmplify":true}
```

查看 `mod.amplifyPreview` 中的 `from`、`to`、`material` 和 `coins`。`requiredCopies` 是下一档需要的重复件数，`verifiedCopies` 只统计本次在素材页逐件核实的可用件，核够即止。选满并复核素材后才读取费用。未选满时不返回 `material` 和 `coins`，不能将费用记为零。若持有总数不足以保留主体并完成本档，预览跳过选材，返回的 0 表示未核实可用件。不要据此认定库存没有可用件。预览不提交增幅，不购买或出战。

先用 `gold_mod` 只读查看 +5 所需材料和金币。该预览要求已核实商店入口，且最高持有等级低于 +5。

```json
{"target":"羽蛇之昂扬","element":"暗","execute":false,"previewBase":true}
```

在 `mod.basePreview` 中检查 `from`、`to`、`material` 和 `coins`。如果决定升级，只对指定目标传 `execute: true`、`maxClues: 0`、`refill: false` 和 `upgradeOnly`。后者的四个字段分别限制基础材料、基础金币、增幅材料总量和增幅金币总量。

```json
{"target":"羽蛇之昂扬","element":"暗","execute":true,"upgradeOnly":{"material":4500,"coins":22500,"ampMaterial":0,"ampCoins":0},"refill":false,"maxClues":0}
```

这组示例上限只允许基础升级。请按当前预览设置金额。仅增幅时将前两项设为 0，另行指定后两项。升级模式不购买、不开函、不出战，每次只处理一件主体。增幅只选同名同属性、+0、未锁定且未装备的金色重复件，保留通用素材。

## 角色毕业

### 从计划到执行

| 步骤 | 工具 | 参数示例 |
| --- | --- | --- |
| 离线查看配卡与缺口 | `graduation_plan` | `{"character":"贝蕾妮卡","refresh":false}` |
| 预览整套任务范围，不开游戏 | `graduation_run` | `{"character":"贝蕾妮卡","execute":false}` |
| 打开游戏，核对当小时可刷目标 | `graduation_step` | `{"character":"贝蕾妮卡","flexible":true,"execute":false}` |
| 执行整套计划，最多 3 场，不购买、不补线索 | `graduation_run` | `{"character":"贝蕾妮卡","execute":true,"waves":3,"maxRounds":3,"maxClues":0,"refill":false}` |

> [!IMPORTANT]
> `graduation_run` 执行时默认不限总场次和线索支出，缺线索会自动补刷。用 `maxRounds` 和 `maxClues` 限制整套任务。`waves` 仅指定每批魔之楔密函的波数，取值 1 至 100，默认 100，包含首场。即使设置 `waves: 1`，任务也可能连续运行多批。

执行前程序会联网比对社区攻略，未通过核对的构筑只能用于规划。建议先阅读[配卡与估算方法](queries.md#生成角色毕业计划)。整套任务会按缺口切换目标，只花委托密函线索。通缉、技能升级、升阶和需要其他货币的强化由玩家手动处理。铸造、领取和溯源须另行核实，可参阅[铸造与溯源核对](root-check.md)。

### 溯源激活

从 2.3.19 起，毕业任务默认由执行代理逐级激活只消耗本角色专属思绪片段的根源，无需再询问。计划中的 `role.activation` 给出角色、当前与目标根源、专属材料及预计余量。任务返回 `progress.rootActivation` 时由执行代理按[溯源核对](root-check.md)完成游戏内操作，再按原编号继续。返回该字段只表示已具备核对条件，实际激活以新溯源和扣量为准。只读预览不会提交任何操作。

### 角色追忆

从 2.3.16 起，已核对的未解锁角色可以用 `graduation_step` 配合 `{"character":"苏乙","previewUnlock":true,"execute":false}` 打开整备预览。脚本核对角色全名、属性、追忆按钮、专属思绪片段及进度，不提交追忆。

用户明确要求自动解锁时，给整套 `graduation_run` 增加 `autoUnlock: true`。新任务默认关闭。恢复时可在原编号上开启，后续沿用。材料达到需求后，程序按角色页的确切需求扣除专属思绪片段，不买替代材料，不切换出战角色。解锁不占用场次，不激活溯源。

提交前写入 `pending: "unlock"`。恢复时只复查同角色的碎片余额与持有证据，不再次提交。密函页没有显示溯源时，另查角色页是否已出现出战状态，未读到的溯源保持未知。核实后查看 `progress.unlock.verifiedAt`。遇到未识别的二次确认框，脚本不会盲点确认。

### 选择目标与轮换

`graduation_run` 执行时会对尚未核实的魔之楔密函按需发起只读检查。计划重算会复用已有记录。若上次未见商店入口，任务会跳过该目标。游戏更新后可用 `gold_mod` 传 `execute: false` 单独复查。实际购买前仍会核实当前报价、库存和余额。

`graduation_step` 指定 `target` 后默认只检查这一项。只有接受同一计划内的其他目标时才用 `flexible: true`。在返回结果中查看 `rotations`、`selection` 和 `validUntil`（毫秒时间戳）。只读建议不会触发出战。

1. 魔之楔、角色、武器三类密函分别按小时轮换。脚本优先检查已有库存的缺件，跳过已达标、在制、周本和特殊兑换目标。只在选中行核对配队。
2. 密函只刷驱离、扼守、探险。都不合适时，允许补刷的任务会检查金羽翼。若 `selection.action` 为 `wing`，在 `mod.wing` 或 `asset.wing` 查看目标、关卡与 `presetVerified`。未确认时查看 `wingCheck`。
3. 跨整点仍在战斗时继续等结算。被退回列表时先复查库存，按实际扣函量计数，再按新轮换与剩余额度选关。单次调用没有合适目标时结束。整套任务可能释放云游戏并等待下一整点。
4. 角色和武器按已核实的碎片、设计稿或部件缺口分批。未解锁角色的追忆材料记录超过 24 小时时先只读复查，每次开一封。突破配方还须匹配当前等级，调停逐场核对。

## 进度与恢复

在 T3 Code 的 dsh 中，长任务保持一次工具调用。保留原会话、MCP 服务和共享浏览器连接。脚本会自行排队、续波、核对并写入进度，完成、暂停或异常时返回结果。无需反复提交任务。

| 操作 | 方法 |
| --- | --- |
| 查最近进度 | 调用 `status`，参数为 `{}`，或在仓库根目录运行 `node cli/progress.mjs` |
| 查指定任务 | 调用 `status` 并传 `{"job":"任务编号"}`，或运行 `node cli/progress.mjs 任务编号` |
| 停止 | 使用 T3 Code 的停止按钮。整套毕业也可用 `graduation_stop` 并传 `{"job":"原毕业编号"}` |
| 恢复整套毕业 | 确认原任务已停止后，用 `graduation_run` 传 `{"character":"贝蕾妮卡","execute":true,"resume":"原毕业编号","waves":3}`。沿用原角色、构筑、预算、累计消耗与补刷设置 |

**中断后先看 `pending`。** 单项任务若有待确认操作或状态为 `review`，用原目标、原属性和 `execute: false` 只读复查。无法核对时保留原记录，避免重复购买、出战或升级。从 2.3.20 起，同一操作最多自动只读复查 3 次，包括待核操作的首次即时核对。第 3 次仍未核清时，程序保留原回执，返回 `progress.recheck.intervention=true`。执行代理立即交回主 Agent，说明目标、原编号、待核操作、最近失败原因和可用读数。主 Agent 排障后先核账再续跑，不直接重复启动。复查读数只用于诊断，不按未确认数值记账。

- `finished` 表示画面已确认的结算次数，`rounds` 表示已核实的场次。整套任务的 `rounds` 包含补线索的 `refillRounds` 和普通突破材料的 `materialRounds`。实际开函数看 `lettersOpened`。
- `spent` 与 `cluesGained` 分别记录线索支出、补刷收入。单项的 `remainingRounds` 和 `remainingClues` 只适用于该次调用。`previousAttempts` 记录近期同目标操作，不能把不同调用的剩余额度相加。
- 整套任务只有 `completed` 表示全部目标已核实。`paused` 可能表示达到预算或场次上限，`blocked` 表示仍有缺口，请查看 `progress.blocked` 中的原因和手动处理项。
- 进度保存在 `data/progress.local/`，库存和余额见 `data/observations.local/`，生成的计划见 `docs/*.local.md`。切换账号前请隔离这些记录。

## 常见问题

### 排队为什么没有开始计数？

排队不占场次、线索或进本后的运行时限。默认最多等待 60 分钟，`maxQueueMinutes` 可设为 1 至 240 的整数。查看 `progress.queue` 中的 `waitedSeconds`、`ahead`、`position` 和 `eta`，缺失字段表示官网未显示或未识别。不要刷新或重复排队。

`failedAt: "queue"` 表示在排队阶段停止。若 `failedAt: "launch"` 且 `started: false`，表示尚未进入游戏。登录验证、设备冲突和时长不足需要自行处理。

### 为什么画面显示的轮次与实际扣函数不同？

自动轮次显示的是首场之后的追加次数。比如使用 30 封密函时，目标是追加 29 次。从 2.3.17 起，滑条点选后仍偏离目标时，脚本会从较近的最小值或最大值逐格调整，每一步都核对读数。只有连续两帧确认目标次数后才进入选函。

密函探险和扼守的 `progress.observedWave` 是画面读数。密函结算看实际库存差，`pendingCount` 表示仍待确认的批量。跨整点刷新记录在 `progress.rotation`。如果重新连接时仍在原战斗，脚本会继续等待结算，避免重复启动机关或投票。

### 机关定位失败时看哪里？

查看 `progress.navigation` 的 `phase`、`moves`、`recoveries` 和最近五次判断 `history`。对应的目标与小地图坐标在 `goal`、`mini`，匹配分数仅用于定位。界面或地图变化时可按[模板采集与验证说明](data-sources.md)复核。

探险台阶地图会先直行、跳下、确认落地再过桥，到石柱底座且目标位于左侧时才转向。其他地形连续两次移动未见明显位移时会尝试绕障。遇到「台阶路线未确认」或扼守卡墙时，先查看原任务的 `pending`，不要手工追加移动或重新出战。

### 批次中途出现「委托完成」怎么办？

驱离每场都可能出现结算页。脚本会等自动续战提示，遇到密函报酬选择时核实默认选项并确认一次。探险和扼守的续波由游戏处理，脚本不会重复启动机关或按 Q。遇到画面冻结、报酬选项异常或确认后没有结算时，请按原编号核实消耗。

### 为什么任务一直在等待？

`progress.queue` 记录排队，`progress.recheck` 记录对原目标的只读复查，`waitUntil` 还可能表示正在等下一次轮换或等待铸造结束。查看 `stage` 可以区分这些情况。原任务仍在运行时不要另开任务。

客户端超过 90 秒未回复浏览器操作请求时，服务会中断任务。此时先查 `status`。更新代码后，重新连接 MCP 并检查 `status` 返回的 `version`。不要通过移除 `stockOnly`、`onlyMode` 等参数来兼容旧版本。

## 脚本入口

如果 T3 客户端支持 `functions.exec`，可以直接从项目根目录加载 [client.js](../client.js)。只在可信的项目副本中运行以下代码。它会调用 T3 浏览器工具，不能直接粘贴到 Node.js 终端执行。

```js
const src = await tools.exec_command({cmd: 'cat client.js', max_output_tokens: 6000})
if (src.exit_code !== 0) throw new Error('无法读取 DNA 客户端')
const dna = eval('(' + src.output + ')')
text(await dna(tools, 'gold_mod', {
  target: '契约者之炽灼·决断',
  element: '暗',
  execute: false
}))
```

长任务应一直等待原调用。如果返回运行中的 cell ID，用 `functions.wait` 等待同一 cell。第六个参数可传 `{onFinish(result, error) { ... }}` 接收一次终态回调。若 dsh 明确返回 `background: true`，用 `job` 查 DNA 进度，`jobId` 仅供 dsh 的任务工具使用。

[runner.js](../runner.js) 也提供普通委托入口。下面的脚本会**实际执行一次日常**，可能领取奖励并进入委托。

```js
const src = await tools.exec_command({cmd: 'cat runner.js', max_output_tokens: 6000})
if (src.exit_code !== 0) throw new Error('无法读取运行脚本')
const runDna = eval('(' + src.output + ')')
text(await runDna(tools, {mode: 'daily'}))
```

运行结束后检查 `ok`、`finished` 和 `dailyComplete`。`ended` 记录是否退出云游戏，`closed` 记录是否关闭本次标签。用户接管时脚本会停止操作。
