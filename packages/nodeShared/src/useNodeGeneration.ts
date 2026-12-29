import { computed, onScopeDispose, ref, shallowRef, type Ref } from "vue";
import { nodeTools, z } from "@toonflow/nodes-scaffold/nodeTools";
import type { NodeOutputs } from "@toonflow/nodes-scaffold/values";
import type { GenerationState, NodePersistence } from "@toonflow/nodes-scaffold/nodePersistence";

export function useDatabaseGeneration(nodeId: string, persistence: NodePersistence) {
  const state = shallowRef<GenerationState>({ requestState: "idle", error: "" });
  onScopeDispose(persistence.subscribeGeneration(nodeId, next => { state.value = next; }));
  const job = computed(() => state.value.job);
  const generating = computed(() => !!job.value && !["succeeded", "failed", "cancelled"].includes(job.value.status));
  const sending = computed(() => state.value.requestState === "sending");
  const unknown = computed(() => state.value.requestState === "unknown");
  const message = computed(() => {
    if (unknown.value) return "请求结果待核实，请核实原请求，避免重复生成";
    if (sending.value) return "正在保存输入并提交请求";
    const current = job.value;
    if (!current) return "";
    if (current.phase === "verification") return "任务结果待核实，请根据供应商记录处理";
    if (current.phase === "recoveryRequired") return "媒体保存需要恢复，原任务和结果已保留";
    if (current.phase === "retryBackoff") return "暂时无法完成当前步骤，等待自动重试";
    if (current.phase === "preparingReferences") return "正在准备参考素材，尚未提交生成";
    const labels: Record<string, string> = { queued: "任务已排队", running: "正在生成", waiting: "任务等待中", cancelling: "正在请求取消",
      succeeded: "生成完成", failed: "生成失败", cancelled: "已取消" };
    if (current.phase === "persisting") return "生成已完成，正在保存媒体";
    return labels[current.status] + (current.status === "running" && current.progress ? ` ${current.progress}%` : "");
  });
  return { state, job, generating, sending, unknown, message,
    submit: (version: number) => persistence.submitGeneration(nodeId, version),
    retry: () => persistence.retryGeneration(nodeId),
    cancel() {
      const current = job.value;
      if (!current) return Promise.reject(new Error("没有可以取消的任务"));
      return persistence.cancelGeneration(current.id, current.stateVersion);
    },
    refresh() { return job.value ? persistence.getGeneration(job.value.id) : Promise.resolve(); },
  };
}

export function useNodeGeneration(outputs: Readonly<Ref<NodeOutputs>>, cancel: () => void) {
  const status = ref<"idle" | "running" | "succeeded" | "failed">("idle");
  const error = ref("");
  const generating = computed(() => status.value === "running");
  const getStatus = () => ({ status: status.value, outputs: outputs.value, ...(error.value ? { error: error.value } : {}) });

  nodeTools.register({
    name: "getGenerationStatus",
    description: "查询本次打开节点后的生成状态（idle/running/succeeded/failed）、当前输出和最近一次生成错误。当前输出可能来自之前的生成；idle 不表示没有历史输出，只有 succeeded 表示本次生成成功",
    parameters: z.strictObject({}),
    execute: getStatus,
  });
  nodeTools.register({
    name: "cancelGeneration",
    description: "请求停止当前后台生成；cancellationRequested 表示已发出停止请求，随后用 getGenerationStatus 查询终止状态。不会删除已有输出，不能保证供应商撤销任务或费用",
    parameters: z.strictObject({}),
    execute() {
      const cancellationRequested = generating.value;
      if (cancellationRequested) cancel();
      return { ...getStatus(), cancellationRequested };
    },
  });

  async function run<T>(task: () => Promise<T>): Promise<T> {
    if (generating.value) throw new Error("节点正在生成，请等待完成");
    status.value = "running";
    error.value = "";
    try {
      const result = await task();
      status.value = "succeeded";
      return result;
    } catch (failure) {
      status.value = "failed";
      const message = (failure as { response?: { data?: { message?: string } } })?.response?.data?.message;
      error.value = failure instanceof Error && failure.name === "AbortError" ? "生成已取消"
        : message || (failure instanceof Error ? failure.message : "生成失败");
      throw failure;
    }
  }

  return { generating, run };
}
