# DNA Automation MCP

《二重螺旋》的非官方 MCP 服务与命令行工具。按词条筛选魔之楔、查询密函概率，或对照社区配卡攻略和本机库存，列出角色毕业还缺哪些装备与材料。

**查资料和做离线计划只需 Node.js。** 实时查询库存、领取日常奖励和自动刷本需要 T3 Code 的共享浏览器。

[快速开始](#快速开始) · [接入 MCP](#接入-mcp) · [查询与配卡](docs/queries.md) · [云游戏自动化](docs/automation.md)

## 快速开始

下面的示例使用 Node.js 24，无需安装 npm 依赖或登录游戏。

```bash
git clone https://github.com/Elsicast/dna-automation-mcp.git
cd dna-automation-mcp
node lookup.mjs mod '炽灼·决断' 暗
```

这条命令会返回 **契约者之炽灼·决断** 的 JSON 记录。可以用下表核对查询结果。

| 适用类型 | 耐受值 | 金色图鉴 +5 词条 | 生效条件 |
| --- | ---: | --- | --- |
| 角色 · 暗 | 22 | 攻击 +90%、技能威力 +37.5% | 强化至 +5 后，同一魔之楔可同时重复装备多个 |

还可以按词条搜索，或直接在终端查看毕业计划。

```bash
# 哪些暗属性魔之楔能提高技能威力？
node lookup.mjs mod '{"element":"暗","query":"技能威力"}'

# 查看游戏内的密函概率说明
node lookup.mjs guide 密函概率

# 用内置攻略生成 Markdown 格式的配卡清单
node graduation.mjs 贝蕾妮卡 --offline
```

仓库收录了 **218 张金色魔之楔**，数值取自图鉴 +5 预览。内置配卡目前覆盖 **贝蕾妮卡** 和 **苏乙**。首次使用时，计划会把未知库存标为待核，暂不计算对应缺口。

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

在仓库根目录运行 `node -p "require('node:path').resolve('server.mjs')"` 可获得完整路径。重新连接后，可以直接向助手提问。

> 用 dna 查一下暗属性的「炽灼·决断」，列出词条、耐受值和获取途径。
>
> 只用离线资料，按角色、同律武器和普通武器分组列出苏乙的毕业配卡。

| 想做什么 | MCP 工具 | 运行方式 |
| --- | --- | --- |
| 查图鉴、玩法与暗属性商店 | `mod_info`、`game_info`、`dark_catalog` | 仓库资料及可选的本机库存 |
| 生成毕业计划、估算密函用量 | `graduation_plan` | 默认联网核对社区攻略，传 `refresh: false` 仅用本地资料 |
| 查实时库存、等级与委托轮换 | `gold_mod`、`graduation_step` | 云游戏，默认只读 |
| 领取日常奖励、刷委托或执行毕业计划 | `commission`、`graduation_run` | 实际执行需要云游戏，整套毕业支持本地预览 |
| 查进度、停止整套毕业任务 | `status`、`graduation_stop` | 本机任务记录 |

## 云游戏自动化

> [!WARNING]
> 自动操作可能导致账号受到处罚。使用前请阅读[游戏官方公告](https://www.taptap.cn/moment/742351042817033589)。实时只读查询也会打开云游戏，可能消耗云游戏时长。

当前版本通过 T3 Code 操作浏览器，并使用本地 Python 环境识别画面。按[云游戏接入指南](docs/automation.md)配置浏览器与 OCR 后，建议先用 `gold_mod` 做一次只读检查。

- `commission` **调用后会直接执行**，没有预览模式。
- `graduation_run` 默认预览。开启 `execute: true` 后，若省略 `maxRounds` 和 `maxClues`，整套任务的总场次与线索支出均不限额。

## 数据与贡献

库存、毕业计划和任务记录保存在本机的 `*.local` 目录或 `*.local.*` 文件中，已由 [.gitignore](.gitignore) 排除。反馈问题时请隐去账号、登录信息和个人记录。

- [查询与配卡指南](docs/queries.md)介绍筛选、分页、库存字段和用量估算。
- [暗属性魔之楔速查表](docs/dark-mods.md)列出词条、商店编号、价格及核对日期。
- [数据来源与更新方法](docs/data-sources.md)说明如何复核条目、补充攻略和重新生成速查表。

提交资料修订时请注明游戏内出处和核对日期。在仓库根目录运行以下命令可校验数据并执行离线测试。

```bash
node data.mjs check
node --test --test-concurrency=1 *.test.*
```
