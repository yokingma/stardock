# GitHub Star 工作台

供个人在本机通过浏览器浏览、搜索和管理 GitHub 星标项目及分类的工作台。

## Language

**星标项目（Starred Repository）**：
用户在 GitHub 上标记了 Star 的仓库。项目是否被收藏与其是否属于某个分类是两种不同的状态。
_Avoid_: 把 Star 与分类归属混为一谈

**GitHub 分类（List）**：
GitHub Stars 页面中的原生分类，具有名称、描述，并可收纳多个项目。一个项目可以属于多个分类。
_Avoid_: 文件夹、唯一分类

**分类归属（List Membership）**：
某个项目属于某个 GitHub 分类的关系。移出分类表示解除这项关系，取消 Star 表示取消收藏。
_Avoid_: 用“删除项目”同时指代移出分类和取消 Star

**无分类归属（Uncategorized Star）**：
仍被 Star、但当前不属于任何 GitHub 分类的项目状态。该状态本身不说明用户是否已审核或为何没有分类归属。
_Avoid_: 待判定项目、未审核项目

**待判定项目（Pending Classification）**：
分类任务中尚未作出归属决定的项目，通常因为资料不足或用户还未选择处理结果。待判定表示决策未完成，不表示用户已明确选择无分类归属。
_Avoid_: 无分类归属

**工作台（Workbench）**：
用户在自己电脑的浏览器中使用、配合宿主 Agent 整理资料的个人项目管理界面。
_Avoid_: 把工作台与 GitHub Stars 网页视作同一个界面

**宿主 Agent（Host Agent）**：
用户运行整理任务的 Agent 环境，提供模型与工具执行能力，可通过 Skill 等方式理解本项目的整理流程。
_Avoid_: 工作台自身、仅指某个模型

**本地标签（Local Tag）**：
只在工作台中保存的个人项目标记，不属于 GitHub Lists，也不会同步到 GitHub。
_Avoid_: GitHub 分类

**个人备注（Personal Note）**：
用户为项目记录的收藏原因、使用体验或其他个人说明，仅保存在本机。
_Avoid_: 仓库官方介绍

**整理建议（Organization Suggestion）**：
AI 提供的分类调整或清理候选，尚未代表用户做出修改决定。涉及 GitHub 的修改需要用户预览并应用。
_Avoid_: 已执行的整理操作

**分类整理方案（Classification Plan）**：
围绕一次分类整理目标组织的分类结构和逐项目归属调整集合，供用户审核与选择执行范围。方案的存在不代表用户已经授权其中的调整。
_Avoid_: 已执行的分类结果、单条整理建议

**清理候选（Cleanup Candidate）**：
值得用户审核是否继续收藏的项目。成为清理候选不代表项目已过时，也不代表应该取消 Star。
_Avoid_: 待自动删除项目

**本地关键词搜索（Local Keyword Search）**：
在本机已保存的项目材料中查找与关键词匹配的内容，是首版找回收藏项目的搜索方式。
_Avoid_: 语义搜索

**AI 整理结果（AI Enrichment）**：
宿主 Agent 根据项目资料生成并注明来源的摘要、用途说明等内容，与原始资料和个人备注分别保留。它不代表用户已批准 GitHub 修改。
_Avoid_: 仓库官方介绍、个人备注

**本地分类规则（Local Classification Rule）**：
用户为 GitHub 分类补充的收录范围、排除条件和示例项目，用来明确分类边界。它与 GitHub 上的分类名称和描述分别保留。
_Avoid_: GitHub 分类描述

**同步快照（Synchronization Snapshot）**：
某次从 GitHub 获取并保存的 Star、分类、分类归属和项目元数据状态，用来描述远端状态在一个时间点的本地记录。
_Avoid_: 把同步快照称为全部资料都已更新

**资料补充（Material Enrichment）**：
针对项目获取 README 等原始资料，并根据资料版本判断是否需要后续 AI 整理的过程。
_Avoid_: 把资料补充与同步快照混为同一个完成状态
