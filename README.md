# 多智能体开发平台

一个本地优先的多 Agent 开发工作台：从需求文档生成结构化规划和静态网页源码，通过真实浏览器验收，并在失败时进行定向修复。项目数据、源码版本、模型调用记录和验收证据保存在用户选择的本地工作区。

当前第一阶段限定生成 HTML、CSS 和 JavaScript 单页应用。平台不会执行模型生成的命令，也不会安装模型建议的依赖。

## 已实现能力

- 项目、对话和需求文档管理，支持 DOC、DOCX、Markdown 和 TXT；
- 需求分析、关键问题澄清、任务规划和依赖校验；
- 按任务生成源码，不可覆盖的版本存储和内容哈希校验；
- 隔离预览、受限浏览器动作及 Chrome 或 Edge 验收；
- 缺陷定向修复、冻结测试套件和完整回归；
- Token 预算、调用去重、超时、取消和运行检查点；
- 本地确定性演示模式，以及 OpenAI Chat Completions 兼容接口；
- 项目级数据隔离、运行记录恢复和源码版本浏览。

## 环境要求

- Node.js 20 或更新版本；
- npm；
- Chrome 或 Edge；
- Windows 是目前主要验证平台。

## 安装

```powershell
npm ci
npm run check
```

如果 PowerShell 阻止 `npm.ps1`，可以改用 Node.js 安装目录中的 `npm.cmd`。

## 快速验证

```powershell
npm test
npm run smoke:demo
```

`smoke:demo` 会自动创建临时项目，经过 HTTP 接口运行示例需求、生成两版源码并执行三项浏览器验收，结束后自动清理临时文件。

## 启动本地演示

```powershell
npm run start:demo
```

打开 [http://127.0.0.1:4317](http://127.0.0.1:4317)，新建项目并点击“使用默认目录”，然后上传 `fixtures/prd.md`，在“运行项目”中选择“版本二本地演示工作流”。演示模式只接受该示例需求，调用记录会明确显示为演示 Token，不会冒充真实模型结果。

默认项目目录位于 `projects/workspaces/`，也可以填写其他已有空文件夹的绝对路径。每个项目的运行数据保存在所选目录的 `.agent-workspace/` 中。

## 启动真实模型模式

复制 `.env.example` 中的配置到当前终端环境变量，不要把真实密钥写入仓库。最少需要：

```powershell
$env:WORKFLOW_V2_ENABLED = '1'
$env:MODEL_MODE = 'live'
$env:MODEL_API_URL = 'https://your-model-service.example/v1/chat/completions'
$env:MODEL_API_KEY = 'your-api-key'
$env:MODEL_NAME = 'your-model-name'
npm start
```

详细配置和安全边界见 [版本二运行说明](docs/runtime-v2.md)。

后续开发优先级、完成标准和接手步骤见 [下一阶段工作计划与交接](docs/next-steps-handoff.md)。

## 工作流

```text
需求文档
  -> 需求分析与澄清
  -> 结构化规划
  -> 按任务生成源码版本
  -> 隔离预览
  -> 浏览器验收
  -> 交付或定向修复
```

工作流只在节点之间保存短状态和不可变引用。需求正文、源码、日志和截图按需读取，避免在每个 Agent 调用中重复传递，从而减少 Token 消耗。

## 仓库结构

| 目录 | 内容 |
| --- | --- |
| `adapters/` | 规划、开发、测试规划和浏览器验收 Agent |
| `core/` | 工作流、模型网关、存储、预览和运行管理 |
| `web/` | 本地工作台界面 |
| `test/` | 单元、集成和浏览器回归测试 |
| `fixtures/` | 示例需求和版本化交接数据 |
| `scripts/` | 环境检查、演示启动和烟雾测试 |
| `docs/` | 架构、运行配置及历史资料 |

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `npm start` | 启动默认版本一模拟工作台 |
| `npm run start:demo` | 启动版本二本地确定性演示 |
| `npm run check` | 检查 Node.js、浏览器和模型配置 |
| `npm run smoke:demo` | 自动验证完整演示链路 |
| `npm test` | 执行全部自动测试 |
| `npm run fixtures` | 重新生成版本一交接样例 |

## 安全说明

- `.env`、本地项目数据、依赖和 npm 缓存均被 Git 忽略；
- 带密钥的远程模型地址必须使用 HTTPS，本机模型地址可以使用 HTTP；
- 密钥只进入请求头，不写入运行记录；
- 生成源码只能包含安全相对路径；
- 浏览器验收阻止访问预览地址之外的网络资源。

发现安全问题时请查看 [安全报告说明](SECURITY.md)。

## 当前限制

- 真实模型首次端到端联调需要使用者提供兼容接口和模型名称；
- 服务重启会将未完成运行标记为中断，尚不支持从任意节点继续执行；
- 第一阶段不支持后端服务、构建命令或第三方依赖安装；
- 本仓库暂未声明开源许可证，公开仓库使用前应由维护者选择合适许可证。
