# CLI 参考

## 快速开始

完成[环境准备](../README.md#环境要求)，在项目根目录运行以下命令。

1. 查看缓存状态。

   ```sh
   pnpm --silent cli status
   ```

2. 若输出中的 `cachedAt` 为 `null`，先导入收藏。命令完成后再次运行上一步，确认 `cachedAt` 有值。同步失败时，检查 GitHub CLI 登录和网络，再重试。

   ```sh
   pnpm --silent sync
   ```

3. 搜索收藏。把 `SQLite` 换成收藏中项目的名称或关键词。结果的 `items` 包含匹配项目，`total` 是命中数。

   ```sh
   pnpm --silent cli search "SQLite"
   ```

参见[同步快照](user-guide.md#同步快照与资料补充)和[本地关键词搜索](user-guide.md#本地关键词搜索)。

## 本地资料命令

在项目根目录使用 `pnpm --silent cli` 加下列命令。命令将 JSON 写至标准输出。这些命令可在工作台和后端关闭时运行。

### status

`status` 返回最近完整快照时间 `cachedAt`、最近一次同步尝试 `sync` 和资料状态 `materials`。查看[同步快照](user-guide.md#同步快照与资料补充)了解两种状态的区别。

### search

`search "关键词"` 返回匹配项目和命中片段。支持[资料选项](#资料选项)中的分类、标签、语言和分页筛选。匹配与排序见[本地关键词搜索](user-guide.md#本地关键词搜索)。

### read

`read` 默认读取有变化或尚未整理的资料。`read --all` 也读取已整理项目。`read --id ID` 可指定项目，重复使用 `--id` 可指定多个项目。ID 来自搜索结果的 `items[].id`。使用 `--include-readme` 获取已缓存的 README 正文。返回的资料版本和上下文用于[提交摘要和建议](agent-skill-guide.md#提交摘要和建议)。如有指定项目被排除，检查 `excludedIds` 和退出状态。

### 资料选项

| 选项 | 命令 | 用途 |
| --- | --- | --- |
| `--list ID` | [`search`](#search)、[`read`](#read) | 按 GitHub 分类 ID 限定项目。 |
| `--tag TAG` | [`search`](#search) | 按本地标签筛选。 |
| `--language NAME` | [`search`](#search) | 按仓库主要语言筛选。 |
| `--offset N` | [`search`](#search)、[`read`](#read) | 跳过前 N 条。N 为非负整数，默认为 0。 |
| `--limit N` | [`search`](#search)、[`read`](#read) | 返回条数。N 为正整数，默认 50，超过 100 时按 100 处理。 |
| `--include-private` | [`search`](#search)、[`read`](#read) | 按当前任务授权纳入私有资料。 |
| `--include-notes` | [`search`](#search)、[`read`](#read) | 按当前任务授权纳入个人备注。 |

各选项受[本机资料范围](security-and-privacy.md#本机资料范围)约束。

### submit

`submit FILE` 从文件读取 JSON 数组，`submit -` 从标准输入读取。返回[逐项回执](../skills/manage-github-stars/references/submission.md)。存在被拒绝的条目或导出失败时，退出状态为 1，已接受的条目仍保存在本机。修复导出目录后可运行 [`rebuild`](#rebuild)。

### rebuild

`rebuild` 从 SQLite 重建搜索索引及[派生 Markdown](security-and-privacy.md#个人数据管理)。导出失败时检查输出和目录权限。

### help

`help` 输出命令用法。可以直接运行 `pnpm --silent cli help`。

## 同步和后台服务

### sync

`pnpm --silent sync` 或 `pnpm --silent cli sync` 启动或复用该数据目录的本机后端，读取 GitHub 状态并返回[同步快照](user-guide.md#同步快照与资料补充)结果。README 资料补充有独立进度，可通过 [`status`](#status) 查看状态。

### backend-stop

`pnpm --silent cli backend-stop` 请求对应数据目录的后端停止。如果该目录没有运行中的后端，命令也会先启动后端再发出停止请求。前台启动的工作台也可在原终端按 Ctrl+C 停止。

## 分类整理方案命令

`pnpm --silent cli plan` 命令自动启动或复用本机后端。下表中的 `ID` 为已保存的方案 ID。`FILE` 为 JSON 文件，可用 `-` 从标准输入提供。可选的 `SCOPE` 是包含 `includePrivate` 或 `includeNotes` 布尔值的 JSON 文件。先遵循[预览和确认规则](user-guide.md#整理建议和分类整理方案)，再按对应流程提供载荷。

| 命令 | 用途 | 流程 |
| --- | --- | --- |
| `plan list [SCOPE] [--details]` | 列出可访问的已保存方案。 | [查找方案](../skills/manage-github-stars/references/resume.md) |
| `plan read ID [SCOPE] [--details [--incomplete]]` | 读取方案。用 `--details` 查看精确操作和回执，加 `--incomplete` 聚焦未完成记录。 | [查看进度和逐项结果](../skills/manage-github-stars/references/resume.md) |
| `plan create FILE` | 保存新方案或预览。 | [按管理目标创建方案](../skills/manage-github-stars/references/management.md) |
| `plan edit ID FILE` | 编辑方案或调整清理范围。 | [调整方案](../skills/manage-github-stars/references/management.md) |
| `plan cleanup-candidates [SCOPE]` | 从最近完整快照读取空分类候选和成员数。 | [批量清理空分类](../skills/manage-github-stars/references/management.md#batch-cleanup-of-empty-categories) |
| `plan structure-confirm ID FILE` | 为批量方案确认分类结构，供后续分配项目。 | [批量规划](../skills/manage-github-stars/references/batch-planning.md) |
| `plan items ID FILE` | 为批量方案提交一批项目的分类决策。 | [批量规划](../skills/manage-github-stars/references/batch-planning.md) |
| `plan refresh ID FILE` | 定向核对退役方案所涉来源分类的成员。 | [批量规划](../skills/manage-github-stars/references/batch-planning.md) |
| `plan confirm ID FILE` | 记录用户对当前预览版本及选定操作的确认。 | [确认分类操作](../skills/manage-github-stars/references/management.md) |
| `plan apply ID FILE` | 应用已确认的操作并返回回执。 | [查看应用结果](../skills/manage-github-stars/references/management.md) |
| `plan resume ID FILE` | 核验并继续未完成的已授权操作。 | [恢复方案](../skills/manage-github-stars/references/resume.md) |
| `plan native-guide ID [SCOPE]` | 获取适用于已授权批量操作的原生执行说明。 | [原生执行与核验](../skills/manage-github-stars/references/native-execution.md) |
| `plan native-receipt ID FILE` | 保存待核验的原生执行回执。 | [原生执行与核验](../skills/manage-github-stars/references/native-execution.md) |
| `plan native-reconcile ID all` | 回读远端以核验该方案中同一资料范围的已保存回执。也可用回执文件替代 `all`，单独核验一条。 | [原生执行与核验](../skills/manage-github-stars/references/native-execution.md) |

分类命令默认返回简要结果和私有报告路径。退出状态非零时检查逐项回执。有部分成功时，先按[恢复流程](../skills/manage-github-stars/references/resume.md)确定剩余操作。

## 环境变量

### GH_STARS_DATA_DIR

指定工作台、CLI 或同步命令使用的[数据目录](security-and-privacy.md#个人数据管理)。对同一份数据使用一致的目录设置。

```sh
GH_STARS_DATA_DIR=../gh-stars-data pnpm start
```

### GH_STARS_PORT

设置本机后端端口，取值为 1024 到 65535。前台服务默认使用 4318。CLI 自动启动后端时，未设置该变量就使用系统分配的端口。已有后端时命令会复用其地址。要改变端口，先停止对应服务。

```sh
GH_STARS_PORT=5000 pnpm start
```

GitHub 身份相关环境变量见[凭据与远端操作](security-and-privacy.md#凭据与远端操作)。
