# LangChain JS — Agents 概念 Demo

基于 [`docs.langchain.com/oss/javascript`](https://docs.langchain.com/oss/javascript/langchain/agents) 拆出的 7 个最小可运行 demo。每个 demo 一个文件，独立可看。

## 跑起来

```bash
cp .env.example .env       # 填 DEEPSEEK_API_KEY / MINIMAX_API_KEY 等
npm i
npm run 01:model           # 默认交互模式
npm run 01:chat            # 交互模式（键盘输入对话）
npm run 01:model:all       # 一次性跑三个 provider 预设测试
npm run 02:chat            # 工具交互模式
npm run 03:chat            # 记忆聊天模式
npm run 04:chat            # 上下文配置模式
npm run 05:chat            # Subagent 对话模式
npm run 06:chat            # Skills 对话模式
npm run 07:chat            # System Prompt 对话模式
```

也可以用 `npx tsx 0X-*.ts run` 不装 scripts。

## Model provider

所有 demo 通过 `provider.ts` 的 `makeLLM()` 拿 LLM。切换靠 `DEMO_PROVIDER`：

| Provider | 基类 | baseURL | 谁家的兼容 |
|----------|------|---------|-----------|
| `deepseek` (默认) | `ChatOpenAI` | `https://api.deepseek.com` | OpenAI 兼容 |
| `minimax` | `ChatOpenAI` | `https://api.minimaxi.com/v1` | OpenAI 兼容 |
| `ollama` | `ChatOllama` | `http://localhost:11434` | Ollama 原生 |

跑 demo 01 时可以走 CLI 指定 provider，绕过环境变量：

```bash
npm run 01:deepseek        # 交互模式使用 deepseek
npm run 01:minimax        # 交互模式使用 minimax
npm run 01:ollama          # 交互模式使用 ollama
npm run 01:chat -- ollama  # 交互模式指定 provider
npm run 01:model:all       # 预设测试所有 provider
```

其他 demo（02-07）只走 `DEMO_PROVIDER` 环境变量切换。

## Demo 地图

| # | 文件 | 主题 | 关键概念 |
|---|------|------|----------|
| 01 | `01-model.ts` | **Model** | provider 切换 / `invoke` / `stream` / `withStructuredOutput` / 交互式对话 |
| 02 | `02-tools.ts` | **Tools** | `tool()` + `zod` schema / 真实天气 API / `bindTools` 让模型自主选 / 交互式工具调用 |
| 03 | `03-memory.ts` | **Memory** | `MemorySaver` checkpointer（thread 级）+ `InMemoryStore`（跨 thread）/ 交互式记忆聊天 |
| 04 | `04-context.ts` | **Context** | `configurable` 注入 prompt 变量 + state-scoped 上下文 / 交互式上下文对话 |
| 05 | `05-subagents.ts` | **Subagents** | supervisor 分派 subagent（subagent 作为 supervisor 的 tool）/ 交互式 Subagent 对话 |
| 06 | `06-skills.ts` | **Skills** | 文件系统发现 SKILL.md + 真实天气 API / 交互式 Skills 对话 |
| 07 | `07-system-prompt.ts` | **Systemprompt** | 静态 / 模块化 / 动态注入 / MessagesPlaceholder 4 种拼法 / 对话历史记忆 |

## 特性说明

### 天气 API
02-tools 和 06-skills 使用中国天气网 `t.weather.itboy.net` 接口：
- 内置 50+ 常用城市代码
- 支持 `QWEATHER_KEY` 配置和风天气获取其他城市
- 返回温度、湿度、风向、天气预报等信息

### 对话历史
所有交互模式支持对话历史：
- 保留当前会话的对话上下文
- 支持角色设定补充和记忆
- 输入 `q` 退出对话

## 关系图

```
                  ┌─────────────────────────────────┐
                  │   07 system prompt 组装         │
                  │   (静态 / 模块 / 模板 / 注入)   │
                  └─────────────────────────────────┘
                                 │
                                 ▼
        ┌────────────────────────────────────────────────┐
        │       01 model（provider 抽象层）              │
        └────────────────────────────────────────────────┘
                                 │
            ┌──────────────┬─────┴─────┬───────────────┐
            ▼              ▼           ▼               ▼
       02 tools       04 context   06 skills      (03 memory 独立)
            │              │           │           MemorySaver / Store
            │              │           │               │
            └──────────────┴─────┬─────┴───────────────┘
                                 ▼
                  ┌─────────────────────────────────┐
                  │  05 subagents — 把上面的东西     │
                  │     都封装成 subagent tool，      │
                  │     supervisor 来调用              │
                  └─────────────────────────────────┘
```

## 设计取舍

- **尽量依赖 v1 新 API**：`tool()`、`MessagesAnnotation`、`createReactAgent` 都是 LangGraph 0.3+ / LangChain 0.3+ 的写法。旧 `DynamicTool` / `initializeAgentExecutorWithOptions` 写法弃用。
- **demo 化优先**：每个文件不超过 ~150 行；复杂的工程模式（多层 supervisor、人在回路）不展开。
- **真要上生产**：看 subagent 的 tool-calling 循环里要加 max iteration 上限 + cost cap；memory 的 store 推荐 Postgres 替 InMemoryStore。
