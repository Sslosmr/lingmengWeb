import { inject, nextTick } from "vue";
import { useNode, useVueFlow } from "@vue-flow/core";
import { useNodePersistence, type ImageConfig, type PromptToken } from "@toonflow/nodes-scaffold/nodePersistence";
import type { ImageInpaint } from "./imageInpaint";

export function useImageVariationNode() {
  const { id, node } = useNode();
  const { addNodes, addEdges, removeNodes, findNode, getNodes, nodeTypes } = useVueFlow();
  const batchHistory = inject<(action: () => Promise<void>) => Promise<void>>("batchCanvasHistory", action => action());
  const persistence = useNodePersistence();

  return async function createVariation(input: { label: string; prompt: string; model: string; size: string; ratio: string; nodeId?: string; inpaint?: ImageInpaint;
    sourceAssetId?: string; databaseModel?: ImageConfig["model"]; inpaintFiles?: { original: File; guide: File; mask: File } }, signal?: AbortSignal) {
    const type = "remote-imageGenerationNode";
    signal?.throwIfAborted();
    if (!nodeTypes?.value?.[type]) throw new Error("请先启用图片生成节点插件");
    if (findNode(id) !== node) throw new Error("原节点已变化，请重新操作");
    const nodeId = input.nodeId ?? crypto.randomUUID();
    const edgeId = crypto.randomUUID();
    const { label, prompt, model, size, ratio } = input;
    const [ratioWidth = 0, ratioHeight = 0] = ratio.split(":").map(Number);
    const outputWidth = Number.isFinite(ratioWidth / ratioHeight) && ratioWidth > 0 && ratioHeight > 0 ? Math.max(320, 240 * ratioWidth / ratioHeight + 18) : 320;
    const x = node.computedPosition.x + (node.dimensions.width || 320) + 80;
    let y = node.computedPosition.y;
    for (const other of [...getNodes.value].sort((left, right) => left.computedPosition.y - right.computedPosition.y)) {
      const position = other.computedPosition;
      if (position.x < x + outputWidth && position.x + (other.dimensions.width || 320) > x && position.y < y + 300 && position.y + (other.dimensions.height || 300) > y) {
        y = position.y + (other.dimensions.height || 300) + 40;
      }
    }
    const nodeLabel = `${node.data.label || "图片"} · ${label}`;
    if (persistence) {
      if (!persistence.createImageVariation || !input.sourceAssetId) throw new Error("来源图片尚不可用");
      const reference: PromptToken = { type: "reference", sourceNodeId: id, sourceHandle: "image" };
      const promptModel = prompt.split("\n").map(line => line.split(/(\{\{ref 1\}\})/).filter(Boolean)
        .map((text): PromptToken => text === "{{ref 1}}" ? reference : { type: "text", text }));
      await persistence.createImageVariation({
        source: { nodeId: id, outputKey: "image", assetId: input.sourceAssetId }, edgeId,
        node: { id: nodeId, type, label: Array.from(nodeLabel).slice(0, 200).join(""), position: { x, y }, config: {
          model: input.databaseModel ?? null, size: size || null, ratio: ratio || null, promptModel, referenceOrder: { in: [] },
        } },
      }, input.inpaintFiles, signal);
      return { nodeId, edgeId };
    }
    await batchHistory(async () => {
      signal?.throwIfAborted();
      try {
        addNodes({ id: nodeId, type, position: { x, y }, data: { label: nodeLabel, model, size, ratio, prompt, promptModel: prompt.split("\n").map(text => [{ type: "Write", text }]), ...(input.inpaint ? { inpaint: input.inpaint } : {}) } });
        addEdges({ id: edgeId, source: id, sourceHandle: "image", target: nodeId, targetHandle: "in" });
      } catch (error) {
        removeNodes(nodeId, true, false);
        throw error;
      }
      await nextTick();
    });
    return { nodeId, edgeId };
  };
}
