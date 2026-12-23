# DNA Automation MCP

《二重螺旋》的非官方 MCP 服务与命令行工具。按词条筛选魔之楔、查询密函概率，或对照社区配卡攻略和本机库存，列出角色毕业还缺哪些装备与材料。

**查资料和做离线计划只需 Node.js。** 实时核对密函商店、查询库存、领取日常奖励和自动刷本需要 T3 Code 的共享浏览器。

[快速开始](#快速开始) · [接入 MCP](#接入-mcp) · [查询与配卡](docs/queries.md) · [云游戏自动化](docs/automation.md) · [项目结构](#项目结构)

## 快速开始

下面的示例使用 Node.js 24，无需安装 npm 依赖或登录游戏。

```bash
git clone https://github.com/Elsicast/dna-automation-mcp.git
cd dna-automation-mcp
node cli/lookup.mjs mod '炽灼·决断' 暗
```

这条命令会返回 **契约者之炽灼·决断** 的 JSON 记录。可以用下表核对查询结果。

| 适用类型 | 耐受值 | 金色图鉴 +5 词条 | 生效条件 |
| --- | ---: | --- | --- |
| 角色 · 暗 | 22 | 攻击 +90%、技能威力 +37.5% | 强化至 +5 后，同一魔之楔可同时重复装备多个 |

还可以按词条搜索，或直接在终端查看毕业计划。

```bash
# 哪些光属性魔之楔能提高技能威力？
node cli/lookup.mjs mod '{"element":"光","query":"技能威力"}'

# 查看游戏内的密函概率说明
node cli/lookup.mjs guide 密函概率

# 用内置攻略生成 Markdown 格式的配卡清单
node cli/graduation.mjs 贝蕾妮卡 --offline
```

仓库收录了 **218 张金色魔之楔**，涵盖水、火、风、雷、光、暗和通用卡，数值取自图鉴 +5 预览。内置配卡目前覆盖 **贝蕾妮卡** 和 **苏乙**。首次使用时，计划会把未知库存标为待核，暂不计算对应缺口。

## 接入 MCP

服务通过标准输入输出（stdio）通信。在支持 `mcpServers` 的客户端中，将下面的 `dna` 配置合并到现有配置，并把示例路径换成 [server.mjs](server.mjs) 的绝对路径。

```json
{
  "mcpServers": {
    "dna": {
      "command": "node",
      "args": ["/path/to/dna-automation-mcp/server.mjs"]
    }
  }
}
```

在仓库根目录运行 `node -p "require('node:path').resolve('server.mjs')"` 可获得完整路径。连接后可以直接提问。

> 用 dna 查一下暗属性的「炽灼·决断」，列出词条、耐受值和获取途径。
>
> 只用离线资料，按角色、同律武器和普通武器分组列出苏乙的毕业配卡。

| 想做什么 | MCP 工具 | 运行方式 |
| --- | --- | --- |
| 查魔之楔图鉴和上次核实的密函商店记录 | `mod_info` | 离线读取图鉴与本机缓存，可按属性筛选 |
| 查玩法、概率和资料来源 | `game_info` | 离线读取玩法资料 |
| 生成毕业计划、估算密函用量 | `graduation_plan` | 默认联网核对社区攻略，传 `refresh: false` 仅用本地资料 |
| 核对密函商店入口、价格、库存和当前轮换 | `gold_mod`、`graduation_step` | 云游戏，默认只读 |
| 领取日常奖励、刷委托或执行毕业计划 | `commission`、`graduation_run` | 实际执行需要云游戏，整套毕业支持本地预览 |
| 查进度、停止整套毕业任务 | `status`、`graduation_stop` | 本机任务记录 |

## 查询密函商店

六种属性共用同一套查询流程。同名魔之楔可能适用于不同属性，查实时价格时请给出全名和属性。

1. **核对单件。** 配好[云游戏环境](docs/automation.md#准备环境)后，用 `gold_mod` 传入 `{"target":"羽蛇之昂扬","element":"光","execute":false}`。它会打开游戏，只读核对该目标，并把结果保存在本机。
2. **离线查记录。** 用 `mod_info` 传入 `{"element":"光","shopOnly":true}`，列出本机已确认有商店入口的光属性魔之楔。省略 `element` 可跨属性查询。首次使用时列表可能为空。

**重算毕业计划会复用本机记录。** 执行整套任务时，程序按需核对缺少记录的目标。实际购买前会再次核实库存、数量和总价。

## 云游戏自动化

> [!WARNING]
> 自动操作可能导致账号受到处罚。使用前请阅读[游戏官方公告](https://www.taptap.cn/moment/742351042817033589)。实时只读查询也会打开云游戏，可能消耗云游戏时长。

当前版本通过 T3 Code 操作浏览器，并使用本地 Python 环境识别画面。按[云游戏接入指南](docs/automation.md)配置浏览器与 OCR 后，建议先用 `gold_mod` 做一次只读检查。

- `commission` **调用后会直接执行**，没有预览模式。
- `graduation_run` 默认预览。开启 `execute: true` 后，若省略 `maxRounds` 和 `maxClues`，整套任务的总场次与线索支出均不限额。

## 项目结构

根目录保留四个外部入口。[server.mjs](server.mjs) 启动 MCP 服务，[dsh-adapter.mjs](dsh-adapter.mjs) 集成 dsh，[client.js](client.js) 和 [runner.js](runner.js) 供 T3 脚本调用。

| 目录 | 内容 |
| --- | --- |
| [cli/](cli/) | 命令行工具，可查询图鉴、生成计划、查看进度、估算掉率和校验数据 |
| [src/catalog/](src/catalog/) | 图鉴检索、资料校验和密函用量估算 |
| [src/graduation/](src/graduation/) | 社区攻略解析、配卡规划和毕业任务调度 |
| [src/runtime/](src/runtime/) | 浏览器通信、本机库存和任务进度 |
| [src/game/](src/game/) | 在游戏页面运行的画面识别、操作和关卡脚本 |
| [assets/](assets/)、[ocr/](ocr/) | 界面识别模板和 Python 文字识别脚本 |
| [data/](data/) | 金色图鉴、玩法资料和内置配卡 |
| [docs/](docs/)、[tests/](tests/) | 使用指南和离线测试 |

### 从旧版升级

请等运行中的任务结束后再更新代码并重新连接 MCP。服务和 dsh 的配置路径沿用原值。命令行脚本移到了 `cli/`，例如查看最近进度用 `node cli/progress.mjs`。已有库存、任务进度和本机计划保留在原目录，无需迁移。

## 数据与贡献

库存、毕业计划和任务记录保存在本机的 `*.local` 目录或 `*.local.*` 文件中，已由 [.gitignore](.gitignore) 排除。反馈问题时请隐去账号、登录信息和个人记录。

- [查询与配卡指南](docs/queries.md)介绍筛选、分页、库存字段和用量估算。
- [数据来源与更新方法](docs/data-sources.md)说明如何复核图鉴、补充攻略和校验资料。

提交资料修订时请注明游戏内出处和核对日期。在仓库根目录运行以下命令可校验数据并执行离线测试。

```bash
node cli/data.mjs check
node --test --test-concurrency=1 tests/*.test.*
```
