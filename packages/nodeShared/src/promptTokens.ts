import type { AnyTagProps, MentionItem } from "x-sender";
import type { PromptToken } from "@toonflow/nodes-scaffold/nodePersistence";

export function tokensToEditor(tokens: PromptToken[][], references: (MentionItem & { value: string })[]): AnyTagProps[][] {
  return tokens.map(line => line.map(token => {
    if (token.type === "text") return { type: "Write" as const, text: token.text };
    const key = encodeURIComponent(JSON.stringify([token.sourceNodeId, token.sourceHandle]));
    const reference = references.find(item => item.id === key);
    const element = document.createElement("span");
    element.className = "imageReference";
    element.dataset.referenceId = key;
    element.dataset.value = reference?.value ?? "";
    element.textContent = reference?.name ?? "";
    return { type: "Custom" as const, html: element.outerHTML };
  }));
}

export function editorToTokens(model: AnyTagProps[][], validReferences: string[]): PromptToken[][] {
  return model.map(line => line.map(tag => {
    if (tag.type === "Write") return { type: "text" as const, text: tag.text };
    if (tag.type !== "Custom") throw new Error("数据库提示词只接受文本和稳定引用");
    const template = document.createElement("template");
    template.innerHTML = tag.html;
    const elements = [...template.content.querySelectorAll("*")];
    if (elements.some(element => element.tagName !== "SPAN" || [...element.attributes].some(attribute =>
      !["class", "style", "data-reference-id", "data-value"].includes(attribute.name)))) throw new Error("提示词包含不支持的编辑内容");
    const references = template.content.querySelectorAll<HTMLElement>(".imageReference[data-reference-id]");
    const key = references[0]?.dataset.referenceId;
    if (references.length !== 1 || !key || !validReferences.includes(key)) throw new Error("提示词引用已失效");
    const [sourceNodeId, sourceHandle] = JSON.parse(decodeURIComponent(key)) as [string, string];
    if (sourceHandle !== "text" && sourceHandle !== "image" && sourceHandle !== "video" && sourceHandle !== "audio") throw new Error("当前引用类型不受支持");
    return { type: "reference" as const, sourceNodeId, sourceHandle };
  }));
}
