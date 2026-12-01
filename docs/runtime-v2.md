# 版本二启动配置

## 启用条件

版本二默认关闭。正常执行 `npm start` 只启动版本一模拟工作台，不读取模型密钥，也不发送模型请求。

版本二需要：

- 兼容 Chat Completions 和 JSON Schema 响应格式的模型接口；
- 本机 Chrome 或 Edge；
- 对项目文件夹的写入权限；
- 足够完成规划、开发、测试规划和可能修复的 Token 预算。

## Windows PowerShell 启动

可以先执行环境自检：

```powershell
npm run check
```

不配置真实模型时，可直接运行完整的本地任务清单演示：

```powershell
npm run start:demo
```

演示模式仅用于仓库自带的 `fixtures/prd.md`。它使用确定性本地响应，但仍会实际生成源码版本、启动预览并使用 Chrome 验收。上传其他需求会明确停止并提示改用真实模型模式；界面和调用记录会标为“演示”，不会冒充真实模型结果。

正式打开工作台前，可执行自动烟雾测试：

```powershell
npm run smoke:demo
```

该命令自动检查首页和 HTTP 接口、创建临时项目、上传示例需求、等待源码生成及 Chrome 验收完成，然后关闭服务并删除仓库内的临时测试目录。

真实模式先设置当前终端的环境变量：

以下地址和名称都是占位符：

```powershell
$env:WORKFLOW_V2_ENABLED = '1'
$env:MODEL_MODE = 'live'
$env:MODEL_API_URL = 'https://your-model-service.example/v1/chat/completions'
$env:MODEL_API_KEY = '在当前终端中填写密钥'
$env:MODEL_NAME = 'your-model-name'
$env:MODEL_TIMEOUT_MS = '60000'
$env:BROWSER_EXECUTABLE_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
npm start
```

环境变量只对当前 PowerShell 会话生效。不要把真实密钥写入 `.env.example`、项目文档或提交记录。

## 工作台流程

启用成功后，“运行项目”对话框出现“版本二开发工作流”选项。运行会立即进入排队状态，页面自动轮询进度。

如果需求存在关键歧义，运行显示“需求待确认”并列出问题。回答全部问题后，系统创建一条关联原运行的新规划记录，旧运行保持只读。

每个源码版本都可从运行结果中打开。HTML、CSS 和 JavaScript 按同一版本提供，并应用内容安全策略；浏览器验收进一步阻止访问预览源之外的网络地址。

排队或运行中的版本二任务可以在结果卡片中取消。取消在当前工作流节点边界生效，已经完成的模型调用、源码版本和测试证据会保留；如果模型请求已经发出，该次实际用量仍会计入运行记录。

## 安全边界

- 第一阶段只允许静态 HTML、CSS 和 JavaScript；
- 不执行模型生成的命令，不安装模型指定的依赖；
- 模型生成的验收测试只能使用平台允许的浏览器动作；
- 源码路径必须是安全相对路径；
- 版本不可覆盖，读取时校验内容哈希；
- 密钥只进入模型请求头，不写入运行快照；
- 真实模式配置不完整时，版本二拒绝启动，不会退回模拟模型。

## 数据位置

版本二运行状态、模型结果、源码版本和验收截图存放在用户选择项目的 `.agent-workspace/runs-v2/` 中。它们不会默认写入当前代码仓库，也不需要额外下载 Playwright 浏览器。
