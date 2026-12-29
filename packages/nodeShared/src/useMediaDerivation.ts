import { onScopeDispose, ref } from "vue";
import { useNode, useVueFlow } from "@vue-flow/core";
import { useNodePersistence, type DerivationSource } from "@toonflow/nodes-scaffold/nodePersistence";
import { placeMediaNodes } from "./mediaNodeLayout";

export function useMediaDerivation() {
  const persistence = useNodePersistence();
  const { node } = useNode();
  const flow = useVueFlow();
  const busy = ref(false);
  const lifetime = new AbortController();
  onScopeDispose(() => lifetime.abort());

  async function save(
    source: DerivationSource, images: { label: string; width: number; height: number }[],
    render: (index: number) => Promise<File>, options: { columns?: number; linkSource?: boolean; signal?: AbortSignal; mediaType?: "image" | "video" } = {},
  ) {
    if (!persistence?.derivations) throw new Error("当前画布未提供图片派生保存能力");
    if (busy.value) throw new Error("请先完成当前派生操作");
    const host = persistence.derivations;
    const signal = options.signal ? AbortSignal.any([lifetime.signal, options.signal]) : lifetime.signal;
    signal.throwIfAborted();
    const rect = (item: typeof node) => ({ ...item.computedPosition, width: item.dimensions.width || 320, height: item.dimensions.height || 300 });
    const positions = placeMediaNodes(rect(node), flow.getNodes.value.map(rect), images, options.columns);
    const id = host.begin(source, images.map((image, index) => ({ label: image.label.slice(0, 200), position: positions[index]!, linkSource: options.linkSource })), options.mediaType);
    busy.value = true;
    // 只取消组件的等待；已发出的上传仍由宿主核实，不能随着节点卸载丢失身份。
    async function wait<T>(task: Promise<T>): Promise<T> {
      let cancel = () => {};
      try {
        return await Promise.race([task, new Promise<never>((_resolve, reject) => {
          cancel = () => reject(signal.reason);
          signal.addEventListener("abort", cancel, { once: true });
          if (signal.aborted) cancel();
        })]);
      } finally { signal.removeEventListener("abort", cancel); }
    }
    try {
      for (let index = 0; index < images.length; index++) {
        signal.throwIfAborted();
        const file = await render(index);
        signal.throwIfAborted();
        await wait(host.upload(id, index, file));
      }
      signal.throwIfAborted();
      await wait(host.commit(id));
    } catch (cause) {
      if (signal.aborted) { try { host.discard(id); } catch { /* 已发请求由工作区保留并核实。 */ } }
      throw cause;
    } finally { busy.value = false; }
  }
  return { enabled: !!persistence?.derivations, busy, save };
}
