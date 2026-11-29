# product-management（产品管理）

面向产品经理的结构化工作流技能包：8 个技能覆盖从需求洞察、方案构思到迭代交付的常见场景，每个技能给出可复用的模板、框架与输出结构。

## 技能一览

| 技能 | 定位 | 典型输出 |
|---|---|---|
| `prd-generation` | PRD 生成 | 按产品类型（B2C / B2B / 内部工具 / 平台型）生成结构化 PRD、验收标准与埋点方案 |
| `product-brainstorm` | 产品脑暴 | 用 SCAMPER / 5 Why 等框架发散创意，快速收敛并筛选方案 |
| `product-metrics-review` | 产品指标复盘 | 指标健康度、趋势、归因分析与下一步行动建议 |
| `competitive-analysis` | 竞品分析 | 功能对比矩阵、SWOT、Porter 五力与差异化策略报告 |
| `roadmap-update` | 路线图更新 | 迭代状态汇总、里程碑评估与下一步规划 |
| `requirement-prioritization` | 需求优先级排序 | RICE / ICE / MoSCoW / Kano 排序与 Sprint 规划 |
| `user-feedback-analysis` | 用户反馈分析 | 反馈分类、情感分析、痛点排序与洞察报告 |
| `user-story-breakdown` | 用户故事拆解 | 将 Epic 拆解为 INVEST 合规的 User Story 与验收标准 |

技能之间可串联：用户反馈分析 → 竞品分析 → PRD 生成 → 需求优先级排序 → 用户故事拆解 → 路线图更新。

调用方式随宿主而定：支持插件命名空间的宿主写作 `/<插件名>:<技能名>`，其余按技能名直接调用。

## 可选连接器

本插件不捆绑 MCP 服务器，也没有 `.mcp.json`。技能中标注为 `~~Notion`、`~~项目管理（Linear）`、`~~设计工具（Figma）` 的段落，仅在用户自行配置了对应 MCP 服务时生效；未配置时技能以独立能力运行，不影响其余流程。

- **Notion**：将 PRD、竞品报告、复盘结论写入团队知识库。
- **Linear**：把需求优先级排序与用户故事直接落到项目管理工具。
- **Figma**：读取设计稿上下文，辅助 PRD 的交互说明与竞品功能对比。

以上连接器均属用户侧可选配置，按各宿主文档在本地 `mcp.json` 或设置页中自行接入。

## 目录结构

```
product-management/
  plugin.json                     # 标准清单（Agent Plugins 1.0.0，版本权威来源）
  skills/<name>/SKILL.md          # 8 个技能
  .zcode-plugin/  .codex-plugin/  .omp-plugin/   # 宿主兼容垫片，非标准
```

## 安装

安装方式见仓库根 README 的各宿主安装节。

## 配置

无私有配置：纯 skills 包，无脚本、无 MCP 声明，装上即用。Notion / Linear / Figma 为可选增强，需要时由用户在宿主侧自行配置。

## 版本变更

### 1.0.0（2026-11-26）

- 首次发布：从本地 Claude Code 插件移植为 Agent Plugins 标准包——根 `plugin.json` + 8 个 skills + 三宿主兼容垫片 + 三份市场条目。
- 只移植 skills 与元数据：不携带源插件的 `.claude-plugin/` 与该插件预置的 `.mcp.json`；Notion / Linear / Figma MCP 改为用户侧可选配置。
- skill frontmatter 规范化：移除客户端专有键 `argument-hint`、`name_en`、`description_en`，只保留 `name` 与 `description`。
