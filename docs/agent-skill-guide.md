# Agent Skill 使用指南

通过 `manage-github-stars`，可以让宿主 Agent 找回收藏、提交附有来源的摘要和准备分类整理方案。Skill 使用项目目录和同一份[本地数据](security-and-privacy.md#个人数据管理)。

## 使用前准备

1. 完成[环境准备](../README.md#环境要求)。
2. 进入 `stardock` 项目根目录，在项目范围安装 Skill。项目级安装让 Skill 使用当前项目的 CLI、配置和本地数据。不要使用 `-g` 或 `--global`。

   ```sh
   npx skills add yokingma/stardock --skill manage-github-stars
   ```

   `npx skills` 会将 Skill 安装到当前项目中可用的 Agent 目录。需要指定目标 Agent 时，在命令末尾追加 `--agent <agent>`。Skill 的源码和参考资料见 [`skills/manage-github-stars`](../skills/manage-github-stars/SKILL.md)。
3. 让 Agent 查找收藏中的项目，例如“用 `manage-github-stars` 搜索我收藏的 SQLite 工具，列出匹配来源”。已有[完整同步快照](user-guide.md#同步快照与资料补充)时直接搜索。首次没有快照时，可按 [CLI 快速开始](cli-reference.md#快速开始)先导入收藏。
4. 检查 Agent 返回的项目和命中来源。若没有匹配，换成你确定收藏过的仓库名再试。

## 一次任务如何进行

| 目标 | 流程 |
| --- | --- |
| 查找已收藏的项目 | [按关键词搜索](../skills/manage-github-stars/references/search.md) |
| 为项目生成摘要 | [读取和整理资料](../skills/manage-github-stars/references/organize.md)，再[提交结果](#提交摘要和建议) |
| 创建、调整或清理分类 | [准备分类变更](../skills/manage-github-stars/references/management.md) |
| 批量调整项目分类 | [分批生成分类整理方案](../skills/manage-github-stars/references/batch-planning.md) |
| 继续保存或中断的任务 | [读取方案与逐项结果后恢复](../skills/manage-github-stars/references/resume.md) |

## 资料范围和隐私

先确定本次任务是否需要私有项目资料或个人备注。需要时，在任务中明确写出允许读取的范围，再由 Agent 使用对应[资料选项](cli-reference.md#资料选项)。详见[本机资料范围](security-and-privacy.md#本机资料范围)。

## 提交摘要和建议

1. 让 Agent 用 [`read`](cli-reference.md#read) 读取选定项目的资料，保留仓库 ID、资料版本、读取上下文和来源字段。
2. 按[提交格式](../skills/manage-github-stars/references/submission.md)写入结果文件。只引用此次读取实际提供的来源。
3. 用 [`submit`](cli-reference.md#submit) 提交文件，检查每条回执。接受的摘要会立即保存，整理建议进入[工作台审核](workbench-guide.md#审核整理建议)。如果回执显示资料版本过期，重新读取来源并核对内容后再提交。

## 分类变更的确认边界

1. 给 Agent 一个分类目标，说明哪些项目或分类在本次范围内。请它按[分类管理流程](../skills/manage-github-stars/references/management.md)生成预览。
2. 按[预览和确认规则](user-guide.md#整理建议和分类整理方案)核对变更。已保存的批量方案也可在[工作台](workbench-guide.md#审核和继续批量分类任务)打开。
3. 明确确认预览版本和所选操作后，由 Agent 执行确认及应用。检查逐项回执，确认哪些操作完成、哪些还需核验。
4. 跨会话继续时，先给 Agent 已保存的方案 ID，让它读取当前版本、授权和回执。按[恢复流程](../skills/manage-github-stars/references/resume.md)继续已授权部分。需要确认的变化会另行给出预览。

Skill 支持的远端操作详见[分类管理流程](../skills/manage-github-stars/references/management.md)。取消 Star 的审核入口在[浏览器工作台](workbench-guide.md#审核整理建议)。

## 常用 CLI 命令

查看 [CLI 参考](cli-reference.md)，或在终端运行 [`pnpm --silent cli help`](cli-reference.md#help)。
