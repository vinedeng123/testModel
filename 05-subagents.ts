/**
 * Demo 05 — Subagents (Supervisor Pattern)
 *
 * LangChain JS + LangGraph 的「子 agent」做法：
 *
 *   1. 每个子 agent 是一个独立的 graph（自己的 state、tools、prompt）
 *   2. 「主管 agent」用一个 supervisor graph 串联
 *      - supervisor 看到用户请求，决定丢给哪个 subagent
 *      - subagent 跑完把结果回传 supervisor
 *      - supervisor 整合 / 决定下一步
 *
 * 实现手法：把 subagent 编译成「tool」，supervisor 把它们当工具调用。
 *
 * 这个 demo 把 subagent 的创建延迟到 supervisorDemo() 里再跑，
 * 这样可以拿到当前 DEMO_PROVIDER 的 llm。
 */

import { tool } from "@langchain/core/tools";
import { ChatOpenAI } from "@langchain/openai";
import { createReactAgent } from "@langchain/langgraph/prebuilt";
import { tool as legacyTool } from "@langchain/core/tools";
import { z } from "zod";
import * as fs from "node:fs/promises";
import * as readline from "node:readline";
import { makeLLM } from "./provider.js";

async function runSubagent(agent: any, input: { messages: any[] }) {
  const r = await agent.invoke(input);
  const last = r.messages.at(-1);
  return typeof last.content === "string" ? last.content : JSON.stringify(last.content);
}

export async function supervisorDemo() {
  // 每次 invoke 时再拿一次 llm，让 DEMO_PROVIDER 环境变量生效
  const { llm: llmAny } = makeLLM();
  const llm = llmAny as unknown as ChatOpenAI;

  // ---------- 三个子 agent ----------
  const fsTools = [
    legacyTool(async ({ path }: { path: string }) => {
      return await fs.readFile(path, "utf-8").catch(() => "(read error)");
    }, {
      name: "read_file",
      description: "读取文件全文",
      schema: z.object({ path: z.string() }),
    }),
    legacyTool(async ({ path, size }: { path: string; size?: number }) => {
      const content = await fs.readFile(path, "utf-8").catch(() => "");
      return content.slice(0, size ?? 200);
    }, {
      name: "head_file",
      description: "读文件前 N 字符",
      schema: z.object({
        path: z.string(),
        size: z.number().optional(),
      }),
    }),
  ];

  const fsAgent = createReactAgent({
    llm: llm as any,
    tools: fsTools,
    prompt: "你是一个文件操作子 agent。用 read_file / head_file 帮用户看代码。",
  });

  const calcAgent = createReactAgent({
    llm: llm as any,
    tools: [
      legacyTool(async ({ expr }: { expr: string }) => {
        return `eval(${expr}) — sup8 pressed for safety`;
      }, {
        name: "calc",
        description: "求值数学表达式",
        schema: z.object({ expr: z.string() }),
      }),
    ],
    prompt: "你是一个数学计算子 agent。用 calc 工具计算表达式。",
  });

  const chatAgent = createReactAgent({
    llm: llm as any,
    tools: [],
    prompt: "你是一个闲聊子 agent。直接用自然语言回答。",
  });

  // ---------- 把 subagent 封装成 supervisor 的 tool ----------

  const talkToFsAgent = tool(
    async ({ task }) => {
      const out = await runSubagent(fsAgent, {
        messages: [{ role: "user", content: task }],
      });
      return out;
    },
    {
      name: "call_fs_agent",
      description: "调文件 subagent，帮你读代码、查内容。任务描述中要带上文件路径。",
      schema: z.object({ task: z.string() }),
    },
  );

  const talkToCalcAgent = tool(
    async ({ task }) => {
      const out = await runSubagent(calcAgent, {
        messages: [{ role: "user", content: task }],
      });
      return out;
    },
    {
      name: "call_calc_agent",
      description: "调计算 subagent，做数学。",
      schema: z.object({ task: z.string() }),
    },
  );

  const talkToChatAgent = tool(
    async ({ task }) => {
      const out = await runSubagent(chatAgent, {
        messages: [{ role: "user", content: task }],
      });
      return out;
    },
    {
      name: "call_chat_agent",
      description: "调闲聊 subagent，做一般性问答。",
      schema: z.object({ task: z.string() }),
    },
  );

  // ---------- supervisor ----------
  const supervisor = createReactAgent({
    llm: llm as any,
    tools: [talkToFsAgent, talkToCalcAgent, talkToChatAgent],
    prompt:
      "你是 supervisor。把用户请求分派给最合适的子 agent。必要时多次调度。",
  });

  const r = await supervisor.invoke({
    messages: [
      {
        role: "user",
        content: "看 02-tools.ts 文件的前 200 字，再算 17 * 23，最后一句话总结下两件事",
      },
    ],
  });

  console.log(
    `[supervisor-final][${llm?.model ?? "?"}]`,
    r.messages.at(-1)?.content,
  );
}

// ---------- 2) 交互式 Subagent 对话 ----------
//
// 支持三个子 agent：文件操作、计算、闲聊

export async function interactiveSubagentChat() {
  const { llm: llmAny } = makeLLM();
  const llm = llmAny as unknown as ChatOpenAI;

  // 创建三个子 agent
  const fsTools = [
    legacyTool(async ({ path }: { path: string }) => {
      return await fs.readFile(path, "utf-8").catch(() => "(read error)");
    }, {
      name: "read_file",
      description: "读取文件全文",
      schema: z.object({ path: z.string() }),
    }),
    legacyTool(async ({ path, size }: { path: string; size?: number }) => {
      const content = await fs.readFile(path, "utf-8").catch(() => "");
      return content.slice(0, size ?? 200);
    }, {
      name: "head_file",
      description: "读文件前 N 字符",
      schema: z.object({
        path: z.string(),
        size: z.number().optional(),
      }),
    }),
  ];

  const fsAgent = createReactAgent({
    llm: llm as any,
    tools: fsTools,
    prompt: "你是一个文件操作子 agent。用 read_file / head_file 帮用户看代码。",
  });

  const calcAgent = createReactAgent({
    llm: llm as any,
    tools: [
      legacyTool(async ({ expr }: { expr: string }) => {
        return `结果: ${expr} = ${eval(expr)}`;
      }, {
        name: "calc",
        description: "求值数学表达式",
        schema: z.object({ expr: z.string() }),
      }),
    ],
    prompt: "你是一个数学计算子 agent。用 calc 工具计算表达式。",
  });

  const chatAgent = createReactAgent({
    llm: llm as any,
    tools: [],
    prompt: "你是一个闲聊子 agent。直接用自然语言回答。",
  });

  // 创建 supervisor
  const talkToFsAgent = tool(
    async ({ task }) => {
      const out = await runSubagent(fsAgent, {
        messages: [{ role: "user", content: task }],
      });
      return out;
    },
    {
      name: "call_fs_agent",
      description: "调文件 subagent，帮你读代码、查内容。任务描述中要带上文件路径。",
      schema: z.object({ task: z.string() }),
    },
  );

  const talkToCalcAgent = tool(
    async ({ task }) => {
      const out = await runSubagent(calcAgent, {
        messages: [{ role: "user", content: task }],
      });
      return out;
    },
    {
      name: "call_calc_agent",
      description: "调计算 subagent，做数学。",
      schema: z.object({ task: z.string() }),
    },
  );

  const talkToChatAgent = tool(
    async ({ task }) => {
      const out = await runSubagent(chatAgent, {
        messages: [{ role: "user", content: task }],
      });
      return out;
    },
    {
      name: "call_chat_agent",
      description: "调闲聊 subagent，做一般性问答。",
      schema: z.object({ task: z.string() }),
    },
  );

  const supervisor = createReactAgent({
    llm: llm as any,
    tools: [talkToFsAgent, talkToCalcAgent, talkToChatAgent],
    prompt: "你是 supervisor。把用户请求分派给最合适的子 agent。必要时多次调度。",
  });

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  const question = (prompt: string): Promise<string> =>
    new Promise((resolve) => rl.question(prompt, resolve));

  console.log("\n===== Subagent 对话模式 =====");
  console.log("可用子 agent: 文件操作、计算、闲聊");
  console.log("示例: '帮我看 01-model.ts 前 100 行' 或 '计算 25 * 4'");
  console.log("输入 q 退出\n");

  while (true) {
    try {
      const input = await question("你: ");

      if (input.trim().toLowerCase() === "q") {
        console.log("退出交互模式");
        break;
      }

      if (!input.trim()) continue;

      const r = await supervisor.invoke({
        messages: [{ role: "user", content: input }],
      });

      console.log("AI:", r.messages.at(-1)?.content, "\n");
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
    await interactiveSubagentChat();
  } else if (arg === "run") {
    // 预设测试
    await supervisorDemo();
  }
}
