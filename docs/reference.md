# Reference

本页汇总面向用户的稳定入口。每个命令的参数和输出以[CLI 参考](cli-reference.md)为准，每个 Skill 分支的输入范围以对应的参考文件为准。

## 工作台

- 启动命令是 `pnpm start`。
- 开发预览命令是 `pnpm dev`。
- 默认地址是 `http://127.0.0.1:4318`。
- 数据目录由 `GH_STARS_DATA_DIR` 指定，端口由 `GH_STARS_PORT` 指定。

## CLI

| 入口 | Reference |
| --- | --- |
| `status`、`search`、`read` | [本地资料命令](cli-reference.md#本地资料命令) |
| `submit`、`rebuild` | [提交与重建](cli-reference.md#submit) |
| `sync`、`backend-stop` | [同步和后台服务](cli-reference.md#同步和后台服务) |
| `plan` | [分类整理方案命令](cli-reference.md#分类整理方案命令) |

## Agent Skill

`manage-github-stars` 的搜索、资料整理、分类管理、批量规划、恢复和原生执行分别有独立参考条目，入口在[Agent Skill 使用指南](agent-skill-guide.md)。

## 内部核心包

`packages/core` 是本项目的私有实现包，不提供独立的公共库 API。其 `src/index.ts` 导出供 `apps/cli` 和 `apps/server` 使用的内部模块。修改这些导出时，应同步更新调用方文档和测试，不把它们当作外部用户接口。
