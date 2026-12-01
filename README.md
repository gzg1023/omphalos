# Omphalos

[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vue 3](https://img.shields.io/badge/Vue-3.5-4FC08D?logo=vuedotjs&logoColor=white)](https://vuejs.org/)
[![License](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)

面向企业内部的轻量级 AI 能力中枢平台。基于单机零外部数据库依赖架构（Node.js + SQLite WAL），以统一账号、阶梯分级与个人 Token 中间层为底座，集中承载企业内部 AI 资产治理与标准协议分发。

**SkillHub** 是 Omphalos 的首个核心模块，提供企业 AI Skill（`SKILL.md` 及配套脚本/资源文件）的目录管理、版本审批与标准 **Streamable HTTP MCP** 分发，开箱支持 **Claude Code**、**Codex**、**腾讯 WorkBuddy** 等主流 AI Agent。

---

## 目录

- [功能特性](#功能特性)
- [界面预览](#界面预览)
- [平台模块](#平台模块)
- [架构与流程](#架构与流程)
- [快速开始](#快速开始)
- [MCP 接入指南](#mcp-接入指南)
- [项目结构](#项目结构)
- [部署与安全](#部署与安全)
- [许可证](#许可证)

---

## 功能特性

- **统一身份与 Token 中间层**：内置 `IdentityBroker`，为每位成员签发可重置的个人 `skh_` Token（SHA-256 哈希索引 + AES-256-GCM 加密存储），同时用于 `/mcp` 与 `/api/download` 鉴权，并预留多系统服务凭证绑定表。
- **阶梯分级权限**：支持 `公开 / L1 / L2 / L3` 成员分级与动态提交规则配置，权限变更对网页端与 MCP 客户端即时生效。
- **Skill 目录与大包按需浏览**：支持内部 / 外部来源切换、合集与多标签筛选、排序与分页；详情页支持 Markdown 渲染、文件树按需懒加载与单文件毫秒级读取，以及全部历史版本下载。
- **版本审批与 Diff 定版**：支持上传文件夹、`.zip` / `.skill` 压缩包或在线编辑提交迭代；管理员在全屏 Diff 视图中核对改动，并于批准时选择语义化定版（`内容微调` / `功能更新` / `重大改版`），发布后包内容不可篡改并附 SHA-256 校验。
- **创作者工作台**：具备提交权限的成员可在「我的 Skill」中统一查看维护中的 Skill、审批状态、历史审批记录与驳回原因，并随时发起新版本迭代。
- **多 Agent 开箱接入**：提供 Claude Code、Codex、WorkBuddy 及通用 Prompt 一键复制配置，MCP `get_skill` 调用自动计入使用次数。
- **中英文双语界面**：前端内置 `zh-CN` / `en` 实时切换，偏好自动持久化。

---

## 界面预览

### Skill 目录首页

![SkillHub 目录首页](docs/assets/catalog-preview.jpg)

### Skill 详情与在线文档

![SkillHub 详情页](docs/assets/skill-detail-preview.png)

---

## 平台模块

| 模块 | 说明 | 状态 |
| --- | --- | --- |
| **Identity & Token Broker** | 统一账号、阶梯分级权限、个人 `skh_` Token 与多系统凭证中转底座 | 已发布 |
| **SkillHub** | Skill 目录、不可变版本包仓库、全屏 Diff 审批流、创作者工作台与只读 MCP 分发 | 已发布 |
| **MCP Hub / New API / 扩展模块** | 企业内部 MCP 网关、模型 API 统一转发与通知集成 | 规划中 |

---

## 架构与流程

### 整体架构

![Omphalos Architecture](docs/assets/architecture.svg)

### SkillHub 生命周期

![SkillHub Workflow](docs/assets/workflow.svg)

---

## 快速开始

### 环境要求

- **Node.js** `>= 22`
- **pnpm** `>= 10`

### 安装与启动

```bash
# 1. 安装依赖
pnpm install

# 2. 构建契约、控制面与前端静态资源
pnpm build

# 3. 启动服务（默认监听 http://127.0.0.1:4310）
pnpm start
```

首次访问 `http://127.0.0.1:4310` 时，点击右上角 **登录** 完成管理员账号（`admin`）密码初始化。

### 环境变量

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `4310` | HTTP 服务监听端口（默认绑定 `127.0.0.1`） |
| `OMPHALOS_DATA_DIR` | `<repo>/.omphalos` | SQLite 数据库与不可变包仓库存储目录 |
| `PUBLIC_BASE_URL` | 当前请求 Origin | 反向代理场景下用于生成 MCP `packageUrl` 下载地址 |
| `OMPHALOS_BROKER_KEY` | 自动生成 `.broker-key` | 个人 Token 与外部服务凭据的 AES-256-GCM 加密主密钥 |

### 开发与测试

```bash
# 类型检查
pnpm typecheck

# 运行单元测试与安全边界集成测试
pnpm test
```

---

## MCP 接入指南

SkillHub 在 `/mcp` 提供无状态 **Streamable HTTP MCP** 接口，通过 `Authorization: Bearer <token>` 鉴权。登录用户可在右上角 **账号与 Token**（`/settings`）或首页 **一句话接入 Agent** 中直接获取个人 Token 与配置模板。

### 可用 MCP Tools

| Tool | 参数 | 说明 |
| --- | --- | --- |
| `get_skill` | `{ key, version? }` | 读取 `SKILL.md`、完整文件清单与 `packageUrl`（成功调用计入使用次数） |
| `read_skill_file` | `{ key, file_path, version? }` | 按相对路径读取包内文本资源（路径穿越防护，单文件上限 256 KB） |
| `search_skills` | `{ query?, limit? }` | 检索当前账号有权限访问的已审批 Skill（默认上限 20 条） |

### Claude Code

```bash
claude mcp add --transport http --scope user skillhub http://127.0.0.1:4310/mcp \
  --header "Authorization: Bearer <YOUR_TOKEN>"
```

### Codex（`~/.codex/config.toml`）

```toml
[mcp_servers.skillhub]
url = "http://127.0.0.1:4310/mcp"
http_headers = { Authorization = "Bearer <YOUR_TOKEN>" }
```

### 腾讯 WorkBuddy（`~/.workbuddy/mcp.json`）

```json
{
  "mcpServers": {
    "skillhub": {
      "type": "http",
      "url": "http://127.0.0.1:4310/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_TOKEN>"
      }
    }
  }
}
```

---

## 项目结构

```text
omphalos/
├── packages/
│   └── contracts/                  # 共享 TypeScript 契约（Skill、版本、分级、身份与 Token）
├── apps/
│   ├── control-plane/              # Node 22 + Hono 控制面服务、MCP Server 与静态资源托管
│   │   └── src/
│   │       ├── server.ts           # HTTP API、鉴权中间件与 Streamable HTTP /mcp
│   │       ├── migrations/         # SQLite Schema Migrations
│   │       └── modules/
│   │           ├── auth/           # 账号、scrypt 密码、Session 与分级规则
│   │           ├── identity/       # IdentityBroker：统一 Token 与多系统凭证绑定
│   │           ├── skill/          # SkillHub：目录、包校验、Diff、按需解压与存储
│   │           └── mcp/            # 外部 MCP Hub 适配接口定义
│   └── web/                        # Vue 3 + Vite + TypeScript + shadcn-vue 前端（含 zh-CN / en）
└── docs/
    └── assets/                     # 架构图与流程图 SVG
```

---

## 部署与安全

- **网络边界**：服务默认仅监听 `127.0.0.1:4310`。向局域网开放时，建议前置 Nginx / Caddy 反向代理暴露只读页面、`/mcp` 与 `/api/download`，并按需限制 `/api/admin/*` 访问来源。
- **权限隔离**：个人 `skh_` Token 仅具备只读访问权限（`/mcp` 与受权包下载），无法调用管理写接口。
- **包安全校验**：上传包强制校验路径穿越、绝对路径与越界链接；单包上限 `50 MB`，解压后总大小上限 `200 MB`。

---

## 许可证

本项目基于 [Apache License 2.0](LICENSE) 开源。第三方依赖与许可声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
