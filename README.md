<p align="center">
  <img src="apps/web/public/brand/logo.png" alt="StarDock 本地可视化工作台" width="128" />
</p>

# StarDock

<a name="项目能力"></a>

## 项目简介

GitHub Stars 很容易积累，却很难在需要时找回来。当收藏达到数百或数千个项目，官方页面很难按照自己的记忆和使用场景检索、回顾与维护。StarDock 是 GitHub Stars 本地可视化工作台，结合 Agent 与 Skill，把这些收藏带回本机，提供可搜索的同步快照、个人标签和备注，并支持在确认后整理 GitHub Lists，让“收藏过”变成“以后找得到、用得上”。

在本机找回收藏过的 GitHub 仓库，记录个人标签和备注，并预览 GitHub Lists 的调整。可以用浏览器操作，也可以让宿主 Agent 整理资料。

## 界面预览

工作台提供收藏浏览、关键词检索和分类整理界面。

<p align="center">
  <img src="docs/assets/screenshots/workbench-overview.png" alt="StarDock 工作台总览" width="960" />
</p>

<p align="center">
  <img src="docs/assets/screenshots/workbench-search-and-management.png" alt="StarDock 中的收藏检索和分类管理" width="960" />
</p>

## 你可以用它做什么

StarDock 围绕同一份本地收藏资料提供浏览器工作台和 Agent Skill 两种入口。它们适合不同的任务，可以单独使用，也可以组合使用。

| 入口 | 适合做什么 | 主要能力 |
| --- | --- | --- |
| 浏览器工作台 | 直观浏览和人工审核 | 搜索收藏，按分类、语言、标签和归档状态筛选，查看项目资料，编辑个人标签和备注，管理 GitHub Lists，审核整理建议和批量变更 |
| `manage-github-stars` Skill | 让宿主 Agent 帮你查资料、规划分类和整理收藏 | 按关键词检索收藏，读取项目资料，提交附有来源的摘要和建议，根据分类目标把项目归入对应的 GitHub Lists，创建或调整分类整理方案，批量处理已确认的方案，并继续未完成任务 |

### 什么时候使用哪个入口

- 想快速找回一个项目、检查命中内容或手动维护备注和标签时，使用浏览器工作台。
- 想让 Agent 根据项目资料生成摘要、规划分类或处理大量收藏时，使用 `manage-github-stars` Skill。你可以给出分类目标和范围，让 Agent 分析项目并生成把项目加入、移出或重新归入 GitHub Lists 的整理方案。Agent 生成的远端变更仍需经过预览和明确确认。

两种入口使用同一份本地数据。先完成一次同步，再用任意入口搜索和整理。涉及 GitHub Lists 或取消 Star 的操作，始终先检查预览，再确认要执行的具体操作。

## 检索方式

工作台当前使用本地关键词检索。关键词可以命中仓库名称、项目介绍、Topics、README、本地标签、个人备注和 AI 摘要。多个关键词可以用空格或逗号分隔，系统支持中英文子串匹配，并在结果中标出命中的字段和片段。

结果使用 BM25 排序，并按字段设置权重，仓库名称的权重最高。这样既能通过记得的项目名称快速找回收藏，也能用技术名词、用途描述或自己的备注缩小范围。

向量语义检索是后续扩展方向。引入后可以补充“意思相近但没有使用相同关键词”的检索方式，同时保留当前关键词检索作为精确查找入口。

## 快速开始

### 环境要求

准备本仓库的源码、Node.js 22.19 或更高版本、pnpm 10.11.0 和 GitHub CLI `gh`。在项目根目录安装依赖。

```sh
pnpm install --frozen-lockfile
```

首次同步或执行 GitHub 操作前，选择 GitHub.com 并登录要管理 Stars 的账号。已有完整本地缓存时，可以离线查询。

```sh
gh auth login
```

### 启动浏览器工作台

在项目根目录运行：

```sh
pnpm start
```

打开终端显示的本机地址，首次使用时等待同步快照完成。详细步骤见[工作台使用指南](docs/workbench-guide.md#开始使用)。

### 安装 Agent Skill

如果你使用支持项目 Skill 的宿主 Agent，请在 `stardock` 项目根目录（包含 `package.json` 的目录）执行 `npx skills`，将 `manage-github-stars` 安装到项目范围：

```sh
npx skills add yokingma/stardock --skill manage-github-stars
```

项目级安装让 Skill 使用当前项目的 CLI、配置和本地数据。不要添加 `-g` 或 `--global`，否则 Skill 会脱离这个项目的运行上下文。需要指定目标 Agent 时，追加 `--agent`，例如：

```sh
npx skills add yokingma/stardock --skill manage-github-stars --agent claude-code
```

安装完成后，让宿主 Agent 使用 `manage-github-stars` 搜索收藏、生成项目摘要，或按分类目标规划和整理 GitHub Lists。例如，可以要求它“找出我收藏的前端项目，规划归入 Frontend 分类的方案”。Agent 会先返回项目依据和变更预览，确认后才执行远端分类调整。首次使用前需要先完成一次同步。参见 [Agent Skill 使用指南](docs/agent-skill-guide.md#使用前准备)。

### 下一步

- [用户指南](docs/user-guide.md)介绍同步快照、关键词搜索和分类整理。
- [文档中心](docs/README.md)按任务提供入口。

## 数据和操作边界

工作台在本机保存资料。同步和搜索只读取 GitHub 状态或本地缓存。涉及 GitHub 分类写入时，请先核对[预览和确认规则](docs/user-guide.md#整理建议和分类整理方案)。本机服务、凭据和 Agent 的资料访问范围见[安全与隐私](docs/security-and-privacy.md)。

## 开发

[贡献指南](CONTRIBUTING.md)提供开发启动方式、测试命令和提交约定。

## 项目结构

应用入口在 `apps/`，共享逻辑在 `packages/core/`。各目录的职责见[项目结构与文档](CONTRIBUTING.md#项目结构与文档)。

## 许可证

本项目采用 [MIT License](LICENSE)。
