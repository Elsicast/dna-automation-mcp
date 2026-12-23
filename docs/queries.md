# 查询与配卡指南

[返回首页](../README.md) · [数据来源](data-sources.md) · [云游戏自动化](automation.md)

在仓库根目录用 Node.js 24 运行以下命令。查询程序和 MCP 读取同一份资料。本页的命令行示例都不会打开游戏。

## 按名称、属性或词条查魔之楔

```bash
node cli/lookup.mjs mod '炽灼·决断' 暗
node cli/lookup.mjs mod '{"category":"角色","element":"暗","query":"技能威力"}'
node cli/lookup.mjs mod '{"element":"光","shopOnly":true,"limit":30}'
```

在 MCP 客户端使用 `mod_info`，参数与命令行的 JSON 写法相同。

| 参数 | 用法 |
| --- | --- |
| `target` | 支持全名、短名和省略间隔号。全名优先匹配 |
| `element`、`category` | 区分同名魔之楔。属性为「通用」时仍有装备类别限制 |
| `query` | 搜索名称、词条、效果和获取途径。多个关键词用空格分隔，结果需同时匹配 |
| `shopOnly` | 设为 `true` 只返回本机已确认有商店入口的条目。省略 `element` 时查所有属性 |
| `includeInventory` | 设为 `true` 附上本机最近一次核实的库存和日期 |
| `limit`、`offset` | 每页默认 10 条，最多 30 条。把返回的 `nextOffset` 作为下一页的 `offset`，直到其值为 `null` |

### 如何读结果

[图鉴](../data/mods.json)收录角色、近战武器、远程武器、近战同律武器和远程同律武器五个类别。看同名卡时先核对 `category`、`element` 和 `target`。

- **数值**取自金色图鉴 +5 预览。耐受值见 `capacity`，词条见 `stats`，触发条件见 `effect`。趋向图标 `tendencyIcon` 为近似转写。请在游戏内单独核对 +10 数值。
- **获取途径**见 `sources`。即使途径中有「密函」，也需要另查对应商店入口。`shop.seen` 为 `false` 表示核对时未见入口，`shop` 为 `null` 表示尚未核实。
- **商店报价**见 `shop.unitClues`，单位为每封所需的委托密函线索。`shop.checked` 是上次核对时间。
- **日期**见 `checked`。图鉴、商店和库存分别核对。条目有独立日期时，以条目日期为准。

### 本机库存和实时库存

```bash
node cli/lookup.mjs mod '{"target":"契约者之炽灼·决断","element":"暗","includeInventory":true}'
```

`inventory` 下的 `owned`、`letters`、`highestLevel`、`craftable` 分别是持有件数、密函数、最高等级和可铸造数。值为 `null` 或缺少字段表示未知，只有明确显示 0 才表示数量为零。

首次克隆时没有商店和库存记录，`shopOnly: true` 可能返回空列表。查一件魔之楔时先省略这个筛选条件，就能看到尚未核实的图鉴条目。

按[只读检查指南](automation.md#只读检查)用 `gold_mod` 传全名、属性和 `execute: false` 可刷新单件记录。核对成功后，程序按类别、属性和全名在 `data/observations.local/` 保存结果。同名的光、暗属性卡各有一份记录。返回 `recordWarning` 时，应检查本机记录是否写入成功。

程序会对比手工采集的图鉴库存 `data/inventory.local.json` 和对应的单件记录，采用较新的库存。新记录未核实的可铸造数不会沿用旧值。切换游戏账号时，请使用独立的工作目录，避免混用记录。

## 查玩法、概率和来源

```bash
node cli/lookup.mjs guide
node cli/lookup.mjs guide 密函概率
node cli/lookup.mjs guide 探险 快速破解
node cli/lookup.mjs guide 数据来源 库存
```

对应的 MCP 工具是 `game_info`。传空对象可列出主题，传 `{"query":"密函概率"}` 查看内容。以「数据来源」开头时，结果会侧重说明采集方法和核对日期。

[玩法资料](../data/guide.json)同时记录游戏内说明、实测结果和项目默认设置。查看概率时请区分金色奖励的综合概率与指定成品的实测出货率。

## 生成角色毕业计划

```bash
# 在终端查看 Markdown
node cli/graduation.mjs 贝蕾妮卡 --offline

# 提供给其他程序处理
node cli/graduation.mjs 苏乙 --offline --json

# 保存到 docs/贝蕾妮卡.local.md，会覆盖同名本机计划
node cli/graduation.mjs 贝蕾妮卡 --offline --save
```

MCP 工具 `graduation_plan` 接受角色全名和[已登记的简称](../data/builds.json)。例如 `{"character":"贝雷","refresh":false}` 会使用贝蕾妮卡的内置配卡。需要写入本机时再加 `save: true`。

重算计划会读取本机记录，无需逐件进游戏识别。计划按溯源、技能、武器和各组魔之楔列出目标。若本机尚未记录持有情况、铸造队列或突破配方，相关缺口会留待核对。技能目标默认 +8，攻略作者的推荐等级单独保留。

省略 `--offline` 或使用默认的 `refresh: true` 时，程序会访问[官方社区精华区](https://dnabbs.yingxiong.com/pc/topic/179)，核对社区攻略版本、角色、日期与配卡原图。新版或未收录的图片可能需要[本地 OCR 环境](automation.md#准备环境)生成草案。草案、分图或来源不明的攻略须人工核对后才能用于自动执行。`origin.verified` 仅表示攻略与内置记录一致，不代表账号已毕业。

## 估算密函用量

从零开始将一张金色魔之楔升至 +10，按 1 件主体和 9 件重复件估算。已有主体时，重复件是否可用还取决于等级、锁定和装备状态。

| 想知道什么 | 在计划中查看 |
| --- | --- |
| 出货率来自哪批实测 | `summary.sample` |
| 哪些缺件已核实商店、没有库存密函 | `summary.candidates` |
| 某一系列的第一件、每种各一件要多少封 | `summary.totals` 各组的 `firstCopy`、`firstSet` |
| 同组候选全部升至 +10 的合计用量 | `summary.totals` 各组的均值和 90% 档 |
| 已有主体还缺多少件、库存密函能抵多少 | `mods[].copiesNeeded` 和 `mods[].forecast` |

估算假设同系列每封独立、命中率相同，凑齐一种即换目标。90% 档表示按该模型有约 90% 的机会达到目标，实际消耗仍会波动。设计稿单列。未核实的缺口不计入合计。

没有足够样本时，程序使用游戏内综合概率作参考。同系列核实满 100 封后才使用本机成品率。普通系列、海妖系列、角色和武器分别处理。样本格式和计算方法见[数据来源与更新](data-sources.md)。
