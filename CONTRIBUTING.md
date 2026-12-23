# 贡献指南

本指南面向修改工作台、CLI、服务端、共享逻辑或项目文档的贡献者。

## 开发环境

- Node.js 22.19 或更高版本。
- pnpm 10.11。
- 需要真实 GitHub 访问时使用已登录的 GitHub CLI `gh`。常规开发和自动化测试使用本地数据与测试替身。

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm typecheck
```

## 运行应用

```sh
# 开发预览，运行 Vite 和热重载 API
pnpm dev

# 构建浏览器资源并运行本机工作台
pnpm start
```

开发预览默认使用 `http://127.0.0.1:5173`，API 默认使用 `http://127.0.0.1:4318`。两种模式默认共用 `.data/`。切换模式前停止旧服务。需要隔离数据时，通过 `GH_STARS_DATA_DIR` 指定独立目录。

## 项目结构与文档

- `apps/web/` 提供浏览器界面。
- `apps/server/` 提供本机 HTTP API、同步与管理操作入口。
- `apps/cli/` 提供离线资料操作和 headless 管理方案命令。
- `packages/core/` 保存共享领域规则、SQLite 持久化、搜索、资料范围与导出逻辑。
- `skills/` 保存项目级 Agent Skill 的唯一源码；`.agents/skills` 是兼容 Codex 等 Agent 默认发现路径的软链，修改 Skill 时只编辑 `skills/`。
- `docs/` 保存用户指南、操作参考和贡献者说明。
- `GLOSSARY.md` 维护领域术语；[文档中心](docs/README.md)提供面向用户和贡献者的公开文档入口。
- 文档按 [Learn](docs/learn.md)、任务指南和 [Reference](docs/reference.md) 组织。`packages/core` 是私有实现包，导出符号不属于外部公共 API。

子项目的 `PATTERNS.md` 记录实现约定，`CHANGELOG.md` 记录行为变更。修改可执行代码、实现逻辑或代码结构时，更新受影响子项目的这两份文件。纯规划或文档变更无需修改它们。

## 行为变更与验证

- 使用严格 TypeScript 和 ES modules，复用现有模块边界和公开接口。
- Vitest 测试文件使用 `*.test.ts`。新增或修改行为测试时，先运行并确认测试按预期失败，再实现变更并确认通过。
- 修复缺陷时，先添加能复现缺陷的回归测试。
- core 逻辑的覆盖率目标为 80% 或更高。修改共享逻辑时运行完整测试、类型检查和覆盖率检查：

  ```sh
  pnpm test
  pnpm typecheck
  pnpm test:coverage
  ```

- 修改浏览器构建或交付资源时运行 `pnpm build`。
- 只修改文档时，核对命令、文件链接、示例与当前实现。根据变更范围运行所需检查。

GitHub Stars 和 Lists 的真实账号变更须先生成精确预览，并取得用户对预览版本和选定操作的明确确认。自动化测试使用隔离数据和测试替身。

## 提交前检查

1. 核对变更与当前产品行为和架构约束一致。
2. 运行本次变更对应的测试、类型检查或构建。
3. 更新受影响的项目文档。
4. 运行 `git diff --check`，检查修改范围及密钥、账号资料、私有仓库内容和生成数据。
5. 使用 `<type>(<scope>): <description>` 编写提交信息。

缺陷报告应包含复现步骤、实际结果、预期结果和运行环境。公开 issue 使用合成数据，并移除令牌、私有仓库地址、个人备注和本机路径。
