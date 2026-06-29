/**
 * Demo 06 — Skills (Anthropic-Style Agent Skills)
 *
 * 「Skills」是 Anthropic 在 Claude 中提出的概念：
 *   - 一个 skill 是一个目录，里面有 SKILL.md（指令）和可选的 scripts/references
 *   - agent 在每次发消息前，按相关性把 skill 描述「按需」注入到 context
 *   - 跟 tools 区别：tools 是触发即执行的工具；
 *                    skills 是更轻的、可触发的、可被模型内化的知识包。
 *
 * LangChain 没有官方 built-in Skills API，但社区一般这样落地：
 *   1. 维护一个 skills 目录（每个子目录一个 SKILL.md + 可选脚本）
 *   2. 启动时把 SKILL.md 全文塞进 system prompt
 *   3. 或者用一个 search-like 工具让模型按需拉某个 skill 的明细
 *
 * 本 demo 演示「文件系统发现 + 描述注入」一种简单且通用的做法。
 *
 * 参考：
 *   https://www.anthropic.com/news/skills (原始概念)
 *   LangChain docs: tools & structured context 部分
 */

import { tool } from "@langchain/core/tools";
import { ChatOpenAI } from "@langchain/openai";
import { z } from "zod";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as readline from "node:readline";
import { makeLLM } from "./provider.js";
import "dotenv/config";

// ---------- 1) 约定 skill 目录结构 ----------
//
// ./skills/
//   weather/SKILL.md
//   git/SKILL.md
//   arithmetic/SKILL.md
//
// 每个 SKILL.md 第一行是 description, 后面是正文（指令、模板、参考）。

interface SkillMeta {
  name: string;
  description: string;
  dir: string;
}

async function discoverSkills(root: string): Promise<SkillMeta[]> {
  const out: SkillMeta[] = [];
  const entries = await fs.readdir(root, { withFileTypes: true });
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const dir = path.join(root, e.name);
    const mdPath = path.join(dir, "SKILL.md");
    const content = await fs.readFile(mdPath, "utf-8").catch(() => "");
    if (!content) continue;

    // 取首行作为 description
    const firstLine = content.split("\n", 1)[0].replace(/^#\s*/, "").trim();
    out.push({ name: e.name, description: firstLine, dir });
  }
  return out;
}

// ---------- 2) 把 skill 描述列表塞进 system prompt ----------
//
// 模型看到「我目前会这些 skill」+「需要时用 read_skill 读全文」
//
// 这就是「按相关性动态激活 skill」的简化实现。
// 真实版会先用一个小模型挑出相关的 skill，再注入。

async function buildSystemPrompt(skillsDir: string): Promise<string> {
  const skills = await discoverSkills(skillsDir);
  const listing = skills
    .map((s) => `- ${s.name}: ${s.description}`)
    .join("\n");
  return `你可用的 skill 列表（每个 skill 是一个可加载的知识包）：

${listing}

如需查看某个 skill 的详细指令，使用 read_skill 工具加载它的 SKILL.md 全文。
`;
}

const readSkill = tool(
  async ({ name }, config) => {
    // 真实实现：从 config 或环境变量读 skills 根目录
    const root = process.env.SKILLS_DIR ?? "./skills";
    const target = path.join(root, name, "SKILL.md");
    const content = await fs.readFile(target, "utf-8").catch(() => "(not found)");
    return content;
  },
  {
    name: "read_skill",
    description: "按名称加载一个 skill 的完整 SKILL.md 全文。",
    schema: z.object({ name: z.string() }),
  },
);

// 城市代码映射（常用城市）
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
  "佛山": "101280800", "宁波": "101210401", "温州": "101280701",
  "无锡": "101190201", "常州": "101191101", "徐州": "101180801",
  "南通": "101190701", "扬州": "101190601", "绍兴": "101210501",
  "金华": "101210901", "台州": "101281001", "嘉兴": "101210501",
  "湖州": "101210201", "珠海": "101280701", "中山": "101281701",
  "惠州": "101280901", "汕头": "101281501", "泉州": "101230501",
  "漳州": "101230601", "唐山": "101090301", "秦皇岛": "101091101",
};

// 动态获取城市代码
async function getCityCode(cityName: string): Promise<string | null> {
  // 1. 先查本地映射
  if (CITY_CODES[cityName]) {
    return CITY_CODES[cityName];
  }

  // 2. 尝试通过网络接口获取
  try {
    // 使用和风天气免费接口获取城市代码
    const apiKey = process.env.QWEATHER_KEY;
    if (apiKey && apiKey !== "your_qweather_api_key") {
      const url = `https://geoapi.qweather.com/v2/city/lookup?location=${encodeURIComponent(cityName)}&key=${apiKey}`;
      const res = await fetch(url);
      const data = await res.json() as any;
      if (data.code === "200" && data.location?.length > 0) {
        // 返回和风的城市代码（格式：CN101250101）
        return data.location[0].id;
      }
    }

    // 3. 尝试其他免费接口
    const searchUrl = `https://toyokeji.com/api/city/list?search=${encodeURIComponent(cityName)}`;
    const searchRes = await fetch(searchUrl).catch(() => null);
    if (searchRes?.ok) {
      const searchData = await searchRes.json() as any;
      if (searchData?.cityId) {
        return searchData.cityId;
      }
    }

    return null;
  } catch {
    return null;
  }
}

// 天气查询工具（用于 weather skill）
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
    description: "查询某城市当前天气。输入中文城市名。",
    schema: z.object({ city: z.string().describe("城市中文名") }),
  },
);

// ---------- 3) 接 agent ----------
//
// 这里我们简化：手工 prompt + tool call 路径，不上 react agent。
// 真实场景里用 createReactAgent。

export async function skillsDemo() {
  const skillsDir = process.env.SKILLS_DIR ?? "./skills";
  const sys = await buildSystemPrompt(skillsDir);

  const { llm: llmBase } = makeLLM();
  const llm = (llmBase as unknown as ChatOpenAI).bindTools([readSkill, getWeather]);

  // 第一轮：模型决定要不要看 skill
  const r1 = await llm.invoke([
    { role: "system", content: sys },
    { role: "user", content: "上海今天天气怎么样？" },
  ]);

  const tc = (r1 as any).tool_calls?.[0];
  if (tc?.name === "read_skill") {
    console.log("[model-decided-to-load-skill]", tc.args.name);
  } else {
    console.log("[no-skill-needed]", r1.content);
  }
}

// ---------- 4) 交互式 Skills 对话 ----------
//
// 支持动态加载 skill，自动发现可用 skills

export async function interactiveSkillsChat() {
  const { llm: llmBase } = makeLLM();
  const llm = (llmBase as unknown as ChatOpenAI).bindTools([readSkill, getWeather]);

  const skillsDir = process.env.SKILLS_DIR ?? "./skills";
  const sys = await buildSystemPrompt(skillsDir);

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  const question = (prompt: string): Promise<string> =>
    new Promise((resolve) => rl.question(prompt, resolve));

  console.log("\n===== Skills 对话模式 =====");
  console.log("可用 skills:", sys.split("\n").slice(1, -2).join(", ") || "无");
  console.log("输入 q 退出\n");

  // 记录对话历史
  const messages: any[] = [{ role: "system", content: sys }];

  while (true) {
    try {
      const input = await question("你: ");

      if (input.trim().toLowerCase() === "q") {
        console.log("退出交互模式");
        break;
      }

      if (!input.trim()) continue;

      messages.push({ role: "user", content: input });

      // 循环处理，直到模型不调用 tool 为止
      let maxIterations = 5;
      while (maxIterations-- > 0) {
        const r = await llm.invoke(messages);
        const aiMsg = r as any;

        if (aiMsg.tool_calls && aiMsg.tool_calls.length) {
          // 模型调用了 tool
          for (const tc of aiMsg.tool_calls) {
            if (tc.name === "read_skill") {
              console.log(`[加载 skill: ${tc.args.name}]`);
              const skillContent = await (readSkill as any).invoke(tc.args);

              messages.push(aiMsg);
              messages.push({
                role: "tool",
                tool_call_id: tc.id || `call_${Date.now()}`,
                name: "read_skill",
                content: skillContent,
              });
            } else if (tc.name === "get_weather") {
              console.log(`[调用工具: ${tc.name}]`);
              const result = await (getWeather as any).invoke(tc.args);

              messages.push(aiMsg);
              messages.push({
                role: "tool",
                tool_call_id: tc.id || `call_${Date.now()}`,
                name: "get_weather",
                content: result,
              });
            }
          }
        } else {
          // 模型不再调用 tool，输出回复
          messages.push(aiMsg);
          const content = aiMsg.content;
          console.log("AI:", content || "(无回复)", "\n");
          break;
        }
      }

      if (maxIterations <= 0) {
        console.log("AI: (达到最大迭代次数)\n");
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
    await interactiveSkillsChat();
  } else if (arg === "run") {
    // 预设测试
    await skillsDemo();
  }
}
