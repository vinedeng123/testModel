/**
 * Demo 07 — System Prompt 进阶
 *
 * 演示 system prompt 的几种组装方式：
 *   A. 直接写死字符串（最简单）
 *   B. 模块化拼接（PEOPLE-style：identity + tone + constraints 分文件）
 *   C. 动态注入：每次 invoke 前根据 user/runtime 拼一段
 *   D. messages modifier：在不重新拼 system 的前提下塞信息进 user message
 *
 * 文档：
 *   https://docs.langchain.com/oss/javascript/langchain/prompts
 */

import { ChatOpenAI } from "@langchain/openai";
import {
  ChatPromptTemplate,
  MessagesPlaceholder,
} from "@langchain/core/prompts";
import { SystemMessage, HumanMessage } from "@langchain/core/messages";
import * as readline from "node:readline";
import { makeLLM } from "./provider.js";

// ---------- A. 静态字符串 ----------
function asOpenAI() {
  return makeLLM().llm as unknown as ChatOpenAI;
}

export async function staticPrompt() {
  const llm = asOpenAI();
  const r = await llm.invoke([
    new SystemMessage("你只回答一个字。"),
    new HumanMessage("什么是 React？"),
  ]);
  console.log("[static]", r.content);
}

// ---------- B. 模块化拼接 ----------
//
// 实际项目里把 system prompt 分文件管理，运行时按 role/env 拼。
// 这种「module template」是 Anthropic / LangChain 都鼓励的写法。

const PROMPT_MODULES = {
  identity: (lang: string) => `你是 ${lang} 资深开发者。`,
  tone: () => "语气专业但直接，不要废话。",
  constraints: () => [
    "回答中不得出现 'I'、'It is' 这种英文插入，除非对方写的是英文。",
    "代码示例不超过 8 行。",
  ].join("\n"),
  format: () => "用中文回答。",
};

function buildSystemPrompt(opts: { lang: string }) {
  return [
    PROMPT_MODULES.identity(opts.lang),
    PROMPT_MODULES.tone(),
    PROMPT_MODULES.constraints(),
    PROMPT_MODULES.format(),
  ].join("\n\n");
}

export async function modularPrompt() {
  const llm = asOpenAI();
  const r = await llm.invoke([
    new SystemMessage(buildSystemPrompt({ lang: "Vue" })),
    new HumanMessage("解释 v-model。"),
  ]);
  console.log("[modular]", r.content);
}

// ---------- C. 动态注入（运行时上下文拼进 prompt） ----------
//
// 真实生产里经常用 ChatPromptTemplate.fromMessages + 模板变量。

const templatePrompt = ChatPromptTemplate.fromMessages([
  [
    "system",
    "你是 {role} 的助手。当前用户来自 {country}，使用 {language}。",
  ],
  ["human", "{question}"],
]);

export async function dynamicPrompt() {
  const llm = asOpenAI();
  const chain = templatePrompt.pipe(llm);
  const r = await chain.invoke({
    role: "OCR",
    country: "中国",
    language: "中文",
    question: "打印一下你刚读到的字段数量。",
  });
  console.log("[dynamic]", r.content);
}

// ---------- D. MessagesPlaceholder：把 user 输入保留原样，附加额外上下文 ----------
//
// 适合每轮都想塞一段「当前会话状态 / 工具结果」却不想改 system message 的场景。

const contextualPrompt = ChatPromptTemplate.fromMessages([
  ["system", "你是助手。回答简洁。"],
  new MessagesPlaceholder("history"),
  ["human", "{question}\n\n# 当前上下文\n{runtimeContext}"],
]);

export async function contextInjectedPrompt() {
  const llm = asOpenAI();
  const chain = contextualPrompt.pipe(llm);
  const r = await chain.invoke({
    history: [
      new HumanMessage("我要查天气"),
      new SystemMessage("用户已登录：user-a (Pro)"),
    ],
    question: "上海今天热吗？",
    runtimeContext: "用户当前位于：上海·张江；当前时间：2026-06-29 10:00",
  });
  console.log("[context-injected]", r.content);
}

// ---------- 5) 交互式 System Prompt 对话 ----------
//
// 支持选择不同的 prompt 模式

type PromptMode = "static" | "modular" | "dynamic" | "context";

const MODE_DESCRIPTIONS: Record<PromptMode, string> = {
  static: "静态字符串 - 简单直接",
  modular: "模块化拼接 - 分文件管理",
  dynamic: "动态注入 - 运行时上下文",
  context: "MessagesPlaceholder - 附加上下文",
};

export async function interactiveSystemPromptChat() {
  const llm = asOpenAI();

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  const question = (prompt: string): Promise<string> =>
    new Promise((resolve) => rl.question(prompt, resolve));

  // 选择模式
  console.log("\n===== System Prompt 对话模式 =====");
  console.log("请选择 prompt 模式：");
  const modes = Object.entries(MODE_DESCRIPTIONS) as [PromptMode, string][];
  modes.forEach(([key, desc], i) => {
    console.log(`  ${i + 1}. ${desc} (${key})`);
  });

  const modeInput = await question("\n请输入模式编号或名称: ");
  const modeKey = modeInput.trim().toLowerCase();

  // 尝试匹配：编号、key、或描述关键词
  let mode: PromptMode | undefined;
  const num = parseInt(modeKey);
  if (!isNaN(num) && num >= 1 && num <= modes.length) {
    mode = modes[num - 1][0];
  } else {
    mode = modes.find(
      ([k, d]) =>
        k.toLowerCase() === modeKey ||
        d.toLowerCase().includes(modeKey),
    )?.[0] as PromptMode | undefined;
  }

  // 如果选择动态注入，使用默认值作为系统提示
  const DEFAULT_PROMPT = "你是一个资深前端开发工程师，精通 React、Vue、TypeScript。";

  if (mode === "dynamic") {
    console.log(`\n===== 动态注入模式 =====`);
    console.log(`角色设定：${DEFAULT_PROMPT}\n`);
  }

  if (!mode) {
    console.log("无效选择，默认使用 modular 模式");
  }

  const selectedMode = mode || "modular";
  console.log(`已选择模式: ${selectedMode} - ${MODE_DESCRIPTIONS[selectedMode]}\n`);

  // 根据模式构建 chain
  let chain: any;
  let systemPrompt = "";

  switch (selectedMode) {
    case "static":
      systemPrompt = "你只回答一个字。";
      break;
    case "modular":
      systemPrompt = buildSystemPrompt({ lang: "JavaScript" });
      break;
    case "dynamic":
      systemPrompt = "你是 {role} 的助手。当前用户来自 {country}，使用 {language}。";
      const templatePrompt = ChatPromptTemplate.fromMessages([
        ["system", systemPrompt],
        ["human", "{question}"],
      ]);
      chain = templatePrompt.pipe(llm);
      break;
    case "context":
      const contextualPrompt = ChatPromptTemplate.fromMessages([
        ["system", "你是助手。回答简洁。"],
        new MessagesPlaceholder("history"),
        ["human", "{question}\n\n# 当前上下文\n{runtimeContext}"],
      ]);
      chain = contextualPrompt.pipe(llm);
      break;
  }

  console.log("输入 q 退出\n");

  // 对话历史（用于支持角色补充和记忆）
  const chatHistory: any[] = [];

  while (true) {
    try {
      const input = await question("你: ");

      if (input.trim().toLowerCase() === "q") {
        console.log("退出交互模式");
        break;
      }

      if (!input.trim()) continue;

      let out: any;

      if (selectedMode === "static") {
        out = await llm.invoke([
          new SystemMessage(systemPrompt),
          ...chatHistory,
          new HumanMessage(input),
        ]);
        chatHistory.push(new HumanMessage(input));
        chatHistory.push(out);
        console.log("AI:", out.content, "\n");
      } else if (selectedMode === "modular") {
        out = await llm.invoke([
          new SystemMessage(systemPrompt),
          ...chatHistory,
          new HumanMessage(input),
        ]);
        chatHistory.push(new HumanMessage(input));
        chatHistory.push(out);
        console.log("AI:", out.content, "\n");
      } else if (selectedMode === "dynamic") {
        out = await llm.invoke([
          new SystemMessage(DEFAULT_PROMPT),
          ...chatHistory,
          new HumanMessage(input),
        ]);
        chatHistory.push(new HumanMessage(input));
        chatHistory.push(out);
        console.log("AI:", out.content, "\n");
      } else if (selectedMode === "context") {
        out = await chain.invoke({
          history: [
            ...chatHistory,
            new HumanMessage("我要查天气"),
            new SystemMessage("用户已登录：user-a (Pro)"),
          ],
          question: input,
          runtimeContext: `用户当前位于：上海·张江；当前时间：${new Date().toLocaleString()}`,
        });
        chatHistory.push(new HumanMessage(input));
        chatHistory.push(out);
        console.log("AI:", out.content, "\n");
      }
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
    await interactiveSystemPromptChat();
  } else if (arg === "run") {
    // 预设测试
    await staticPrompt();
    await modularPrompt();
    await dynamicPrompt();
    await contextInjectedPrompt();
  }
}
