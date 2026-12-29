import type { NodePersistence, DirectorModelInput } from "@toonflow/nodes-scaffold/nodePersistence";
import type { NodeInputValue } from "@toonflow/nodes-scaffold/values";
import type { NodeAiTool } from "@toonflow/nodes-scaffold/runtime";
import { directorPrompt } from "./agentPrompt";

async function snapshotReferences(values: NodeInputValue[]): Promise<DirectorModelInput["references"]> {
  return Promise.all(values.map(async item => {
    if (item.value === undefined) throw new Error("引用节点暂无内容，请先补充引用内容");
    if (item.dataType === "STRING") {
      const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(item.value));
      const identity = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
      return { nodeId: item.source, outputKey: "text", identity };
    }
    if ((item.dataType === "IMAGE" || item.dataType === "VIDEO") && item.value.assetId) {
      return { nodeId: item.source, outputKey: item.dataType === "IMAGE" ? "image" : "video", identity: item.value.assetId };
    }
    throw new Error("导演台只能引用已保存的文本、图片或视频输出");
  }));
}

export async function generateDirectorPlan(
  persistence: NodePersistence, nodeId: string, configRevision: number, prompt: string,
  sources: NodeInputValue[], tools: NodeAiTool[], signal: AbortSignal,
) {
  const input: DirectorModelInput = {
    configRevision, prompt, systemPrompt: directorPrompt,
    references: await snapshotReferences(sources),
    tools: tools.map(({ name, description, parameters }) => ({ name, description, parameters })),
    exchanges: [],
  };
  let toolCount = 0;
  for (let turn = 0; turn < 12; turn++) {
    signal.throwIfAborted();
    const { calls } = await persistence.completeDirectorTurn(nodeId, input, signal);
    signal.throwIfAborted();
    if (!calls.length) return;
    toolCount += calls.length;
    if (toolCount > 40) throw new Error("已达到场景工具调用上限，请缩小本次改动范围");
    const exchange: DirectorModelInput["exchanges"][number] = [];
    for (const call of calls) {
      const tool = tools.find(tool => tool.name === call.name);
      if (!tool) throw new Error("模型返回了未知的场景工具");
      let result: string;
      try {
        result = JSON.stringify(await tool.execute(call.args, signal));
        if (new TextEncoder().encode(result).byteLength > 12000) throw new Error("读取结果过长，请通过 path 分段读取所需字段");
      } catch (error) {
        result = JSON.stringify({ error: error instanceof Error ? error.message.slice(0, 2000) : "场景工具执行失败" });
      }
      exchange.push({ call, result });
    }
    input.exchanges.push(exchange);
  }
  throw new Error("已达到 12 轮模型调用上限，请缩小本次改动范围");
}
