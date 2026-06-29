/**
 * Demo 03 — Memory
 *
 * 演示 LangGraph 的两层记忆：
 *   1. 短期：MemorySaver checkpointer — 保留每条 message 和中间状态
 *      用于 thread-scoped 会话（同一 thread_id 能接上上文）
 *   2. 长期：InMemoryStore — key/value 长期记忆，跨 thread 复用
 *      用于用户级偏好 / 学习到的 fact
 *
 * 这里我们手写一个 LangGraph 图当 backend（agent 也是 graph，见 demo 06）。
 *
 * 文档：
 *   https://docs.langchain.com/oss/javascript/langgraph/persistence
 *   https://docs.langchain.com/oss/javascript/langgraph/use-graph-api
 */

import {
  StateGraph,
  MemorySaver,
  InMemoryStore,
  MessagesAnnotation,
  type BaseCheckpointSaver,
} from "@langchain/langgraph";
import { ChatOpenAI } from "@langchain/openai";
import { HumanMessage, AIMessage, BaseMessage } from "@langchain/core/messages";
import { tool } from "@langchain/core/tools";
import { z } from "zod";
import * as readline from "node:readline";
import { makeLLM } from "./provider.js";

// ---------- graph ----------
// provider 由 DEMO_PROVIDER 环境变量决定（deepseek / MiniMax / ollama）
const { llm: llmAny } = makeLLM();
const llm = llmAny as unknown as ChatOpenAI;

// 一个最简聊天节点：把 state.messages 直接喂给模型
function chatNode(state: typeof MessagesAnnotation.State) {
  const res = llm.invoke(state.messages);
  // 真实用法 async + 返回，但 demo 同步方便看懂
  return Promise.resolve({ messages: [new AIMessage("") as BaseMessage] })
    .then(async () => ({ messages: [await res] }));
}

// 文法上 Node 应该是 async，这里包裹一下让 TS 通过
async function makeGraph(checkpointer: BaseCheckpointSaver | undefined) {
  const wf = new StateGraph(MessagesAnnotation)
    .addNode("chat", async (s) => {
      const r = await llm.invoke(s.messages);
      return { messages: [r] };
    })
    .addEdge("__start__", "chat" as any);
  return wf.compile({ checkpointer });
}

// ---------- 1) 短期记忆：thread-scoped 会话 ----------
//
// 同一个 thread_id 第二次 invoke 能接住第一次的内容。
// 不同 thread_id 互相看不见。

export async function shortTermMemoryDemo() {
  const checkpointer = new MemorySaver();
  const app = await makeGraph(checkpointer);

  const config = { configurable: { thread_id: "user-a-session-1" } };

  const r1 = await app.invoke(
    { messages: [new HumanMessage("我叫阿杰，在杭州做前端开发。")] },
    config,
  );
  console.log("[r1]", r1.messages.at(-1)?.content);

  const r2 = await app.invoke(
    { messages: [new HumanMessage("我在哪个城市？")] },
    config,
  );
  console.log("[r2-same-thread]", r2.messages.at(-1)?.content); // 应该记得"杭州"

  // 换一个 thread_id：上下文没了
  const r3 = await app.invoke(
    { messages: [new HumanMessage("我在哪个城市？")] },
    { configurable: { thread_id: "user-a-session-2" } },
  );
  console.log("[r3-different-thread]", r3.messages.at(-1)?.content);
}

// ---------- 2) 长期记忆：store-backed 偏好 ----------
//
// store 是跨 thread 共享的键值空间，相当于「用户档案」。
// Graph 节点里可以通过 config.store 读写。

const fetchProfile = tool(
  async ({ key }, config) => {
    const store = (config as any).store;
    const v = await store?.get(["users", "user-a"], key);
    return v ? String(v.value) : `not-set:${key}`;
  },
  {
    name: "fetch_profile",
    description: "读用户档案中某个 key 的值",
    schema: z.object({ key: z.string() }),
  },
);

const saveProfile = tool(
  async ({ key, value }, config) => {
    const store = (config as any).store;
    await store?.put(["users", "user-a"], key, { value });
    return "ok";
  },
  {
    name: "save_profile",
    description: "往用户档案写入一个 key=value",
    schema: z.object({ key: z.string(), value: z.string() }),
  },
);

export async function longTermMemoryDemo() {
  const { llm: llmBase } = makeLLM();
  const llmWithStore = (llmBase as unknown as ChatOpenAI).bindTools([
    fetchProfile,
    saveProfile,
  ]);

  // 模拟：每个 thread 都用同一个 store
  const store = new InMemoryStore();

  // 写
  await llmWithStore.invoke(
    "请记住我：preferredStyle=concise、timezone=Asia/Shanghai",
  );
  // 这里真实使用里你会用 agent loop。Demo 直接 put：
  await store.put(["users", "user-a"], "preferredStyle", { value: "concise" });
  await store.put(["users", "user-a"], "timezone", { value: "Asia/Shanghai" });

  // 读（任意 thread 都能拿到）
  const s = await store.get(["users", "user-a"], "preferredStyle");
  console.log("[store]", s?.value);
}

// ---------- 3) 交互式记忆聊天 ----------
//
// 支持短期记忆（同一 thread）和长期记忆（跨 thread）

export async function interactiveMemoryChat() {
  const checkpointer = new MemorySaver();
  const store = new InMemoryStore();

  const { llm: llmBase } = makeLLM();
  const llm = llmBase as unknown as ChatOpenAI;

  // 创建带记忆的 graph
  const wf = new StateGraph(MessagesAnnotation)
    .addNode("chat", async (s) => {
      const r = await llm.invoke(s.messages);
      return { messages: [r] };
    })
    .addEdge("__start__", "chat" as any);
  const app = await wf.compile({ checkpointer });

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  const question = (prompt: string): Promise<string> =>
    new Promise((resolve) => rl.question(prompt, resolve));

  const threadId = `session-${Date.now()}`;

  console.log("\n===== 记忆聊天模式 =====");
  console.log("支持短期记忆：同一 session 内的对话上下文");
  console.log("输入 q 退出\n");

  while (true) {
    try {
      const input = await question("你: ");

      if (input.trim().toLowerCase() === "q") {
        console.log("退出交互模式");
        break;
      }

      if (!input.trim()) continue;

      // 使用 checkpointer 保存对话历史
      const config = {
        configurable: { thread_id: threadId },
        store,
      };

      const res = await app.invoke(
        { messages: [new HumanMessage(input)] },
        config,
      );

      const lastMsg = res.messages.at(-1);
      const content =
        typeof lastMsg?.content === "string"
          ? lastMsg.content
          : (lastMsg?.content as any[])
              ?.map((p: any) => p.text ?? "")
              .join("") || "";

      console.log("AI:", content, "\n");
    } catch (err: any) {
      console.error(`\n错误: ${err.message ?? err}\n`);
    }
  }

  rl.close();
}

// ---------- run ----------
if (process.argv[2] === "run") {
  const arg = process.argv[3];

  if (arg === "chat" || !arg) {
    // 交互模式
    await interactiveMemoryChat();
  } else if (arg === "run") {
    // 预设测试
    await shortTermMemoryDemo();
    await longTermMemoryDemo();
  }
}
