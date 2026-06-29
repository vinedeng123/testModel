/**
 * Demo 02 — Tools
 *
 * 演示：
 *   1. 用 tool() + zod 定义函数式工具（v1 新写法，替代 DynamicTool）
 *   2. 复杂 schema：嵌套对象 / 枚举 / 默认值
 *   3. 直接调用 tool.invoke() 看传给模型的 schema 长什么样
 *   4. 把多个 tool 给 model（function-calling 路径）让模型自主选择
 *
 * 文档：https://docs.langchain.com/oss/javascript/langchain/tools
 */

import { tool } from "@langchain/core/tools";
import { z } from "zod";
import * as fs from "node:fs/promises";
import * as readline from "node:readline";
import { ChatOpenAI } from "@langchain/openai";
import { makeLLM } from "./provider.js";
import "dotenv/config";

// ---------- 0) 城市代码映射 ----------
const CITY_CODES: Record<string, string> = {
  "北京": "101010100", "上海": "101020100", "广州": "101280101",
  "深圳": "101280601", "杭州": "101210101", "南京": "101190101",
  "武汉": "101200101", "成都": "101270101", "重庆": "101040100",
  "西安": "101110101", "长沙": "101250101", "郑州": "101180101",
  "济南": "101120101", "青岛": "101120201", "天津": "101030100",
  "苏州": "101190401", "厦门": "101230201", "福州": "101230101",
  "合肥": "101220101", "南昌": "101240101", "昆明": "101290101",
  "贵阳": "101260101", "南宁": "101300101", "哈尔滨": "101050101",
  "长春": "101060101", "沈阳": "101070101", "大连": "101070201",
  "石家庄": "101090101", "太原": "101100101", "兰州": "101160101",
  "乌鲁木齐": "101130101", "拉萨": "101140101", "呼和浩特": "101080101",
  "海口": "101310101", "三亚": "101310201", "东莞": "101281601",
};

// 动态获取城市代码
async function getCityCode(cityName: string): Promise<string | null> {
  // 1. 先查本地映射
  if (CITY_CODES[cityName]) {
    return CITY_CODES[cityName];
  }
  // 2. 尝试通过网络接口获取
  try {
    const apiKey = process.env.QWEATHER_KEY;
    if (apiKey && apiKey !== "your_qweather_api_key") {
      const url = `https://geoapi.qweather.com/v2/city/lookup?location=${encodeURIComponent(cityName)}&key=${apiKey}`;
      const res = await fetch(url);
      const data = await res.json() as any;
      if (data.code === "200" && data.location?.length > 0) {
        return data.location[0].id;
      }
    }
    return null;
  } catch {
    return null;
  }
}

// ---------- 1) 简单工具 ----------
const getWeather = tool(
  async ({ city }: { city: string }) => {
    try {
      const cityCode = await getCityCode(city);

      if (!cityCode) {
        return `未找到城市「${city}」的城市代码，请检查城市名称是否正确。支持的常用城市：北京、上海、广州、深圳、杭州、南京、武汉、成都、重庆、西安、长沙、郑州等。`;
      }

      // 使用中国天气网接口查询天气
      const weatherUrl = `http://t.weather.itboy.net/api/weather/city/${cityCode}`;
      const weatherRes = await fetch(weatherUrl);
      const weatherData = await weatherRes.json() as any;

      if (weatherData.status !== 200) {
        return `查询天气失败，请稍后重试。`;
      }

      const w = weatherData.data;
      const forecast = w.forecast?.[0];
      const cityDisplay = w.city || city;

      return `${cityDisplay}今天天气：
🌡️ 温度：${w.wendu}°C
💧 湿度：${w.shidu}
🌬️ 风向：${forecast?.fx || ""} ${forecast?.fl || ""}
☁️ 天气：${w.type}
⏰ 更新：${weatherData.date} ${weatherData.time}
${forecast ? `📅 预报：${forecast.date} ${forecast.type} ${forecast.high} ${forecast.low}，${forecast.notice}` : ""}`;
    } catch (err) {
      return `查询天气出错：${err instanceof Error ? err.message : String(err)}`;
    }
  },
  {
    name: "get_weather",
    description: "查询某城市当前天气。输入中文城市名，例如「北京」。",
    schema: z.object({
      city: z.string().describe("城市中文名"),
    }),
  },
);

// ---------- 2) 复杂 schema 工具 ----------
const searchFiles = tool(
  async ({ dir, ext, max }: { dir: string; ext: string; max?: number }) => {
    const limit = max ?? 20;
    const entries = await fs.readdir(dir).catch(() => []);
    const matched = entries.filter((e) => e.endsWith(ext)).slice(0, limit);
    return matched.join("\n");
  },
  {
    name: "search_files",
    description:
      "在指定目录下递归（不递归，浅一层）查找指定后缀的文件，返回最多 max 个文件名。",
    schema: z.object({
      dir: z.string().describe("绝对路径"),
      ext: z.string().describe("例如 '.ts'"),
      max: z.number().int().positive().optional().describe("最多返回多少个"),
    }),
  },
);

// ---------- 3) 直接调用工具（绕过 agent） ----------
export async function callToolsDirectly() {
  const weatherOut = await getWeather.invoke({ city: "上海" });
  console.log("[get_weather]", weatherOut);

  const filesOut = await searchFiles.invoke({
    dir: __dirname,
    ext: ".ts",
    max: 5,
  });
  console.log("[search_files]", filesOut);
}

// ---------- 4) 把工具给模型，让它自主选 ----------
//
// 注意：这里只是演示「模型能用 tool」，不是真正的 agent loop。
// 真正的 agent 在 demo 06 / 07 里。

export async function llmPicksTool() {
  const { llm } = makeLLM();
  // 类型擦除：provider 可能是 ChatOllama，但都实现了 stream/invoke/bindTools
  const llmAny = (llm as unknown as ChatOpenAI).bindTools([getWeather, searchFiles]);

  const res = await llmAny.invoke("深圳今天会下雨吗？");

  const aiMsg = res as any;
  if (aiMsg.tool_calls && aiMsg.tool_calls.length) {
    console.log("[model-decided-to-call]", aiMsg.tool_calls);
    // 真实执行：把 tool_call 喂回对应 tool
    for (const tc of aiMsg.tool_calls) {
      const t = tc.name === "get_weather" ? getWeather : searchFiles;
      const out = await (t as any).invoke(tc.args);
      console.log(`[${tc.name}]`, out);
    }
  } else {
    console.log("[model-final-answer]", aiMsg.content);
  }
}

// ---------- 5) 交互式工具调用 ----------
//
// 支持键盘输入问题，模型自动决定是否调用工具

export async function interactiveTools() {
  const { llm } = makeLLM();
  const llmAny = (llm as unknown as ChatOpenAI).bindTools([getWeather, searchFiles]);

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  const question = (prompt: string): Promise<string> =>
    new Promise((resolve) => rl.question(prompt, resolve));

  console.log("\n===== 工具交互模式 =====");
  console.log("可用工具: get_weather, search_files");
  console.log("示例问题: '北京天气怎么样？' 或 '查找 .ts 文件'");
  console.log("输入 q 退出\n");

  while (true) {
    try {
      const input = await question("你: ");

      if (input.trim().toLowerCase() === "q") {
        console.log("退出交互模式");
        break;
      }

      if (!input.trim()) continue;

      // 模型决定是否调用工具
      const res = await llmAny.invoke(input);
      const aiMsg = res as any;

      if (aiMsg.tool_calls && aiMsg.tool_calls.length) {
        console.log("[调用工具]", aiMsg.tool_calls.map((tc: any) => tc.name).join(", "));

        // 执行工具并获取结果
        for (const tc of aiMsg.tool_calls) {
          const toolName = tc.name;
          let tool;
          if (toolName === "get_weather") tool = getWeather;
          else if (toolName === "search_files") tool = searchFiles;
          else {
            console.log(`[未知工具] ${toolName}`);
            continue;
          }

          const out = await (tool as any).invoke(tc.args);
          console.log(`[${toolName}]`, out);

          // 用工具结果继续对话，获取最终回复
          const followUp = await llmAny.invoke([
            ...(aiMsg.additional_kwargs?.history || []),
            { role: "user", content: input },
            aiMsg,
            {
              role: "tool",
              tool_call_id: tc.id || `call_${Date.now()}`,
              name: toolName,
              content: String(out),
            },
          ]);

          process.stdout.write("AI: ");
          const history = (followUp as any).additional_kwargs?.history || [];
          const stream = await (llm as any).stream(
            history.length > 0
              ? [
                  ...(history as any[]),
                  { role: "user", content: input },
                  followUp,
                ]
              : [input, followUp],
          );

          let full = "";
          for await (const chunk of stream) {
            const text =
              typeof chunk.content === "string"
                ? chunk.content
                : (chunk.content as any[])
                    .map((p: any) => p.text ?? "")
                    .join("");
            full += text;
            process.stdout.write(text);
          }
          console.log("\n");
        }
      } else {
        // 直接回复，流式输出
        process.stdout.write("AI: ");
        const stream = await (llm as any).stream(input);
        let full = "";
        for await (const chunk of stream) {
          const text =
            typeof chunk.content === "string"
              ? chunk.content
              : (chunk.content as any[])
                  .map((p: any) => p.text ?? "")
                  .join("");
          full += text;
          process.stdout.write(text);
        }
        console.log("\n");
      }
    } catch (err: any) {
      console.error(`\n错误: ${err.message ?? err}\n`);
    }
  }

  rl.close();
}

// ---------- run ----------
if (process.argv[2] === "run") {
  // 默认进入交互模式
  const arg = process.argv[3];

  if (arg === "chat" || !arg) {
    // 交互模式
    await interactiveTools();
  } else if (arg === "run") {
    // 预设测试
    await callToolsDirectly();
    await llmPicksTool();
  }
}
