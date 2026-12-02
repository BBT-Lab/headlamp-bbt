/*
 * 文件描述：提供Volcano排队中作业的筛选、负载归属、时长格式化与调度状态解析逻辑。
 * 项目名称：Headlamp BBT
 * 文件名称：queuedLogic.ts
 * 作者：Qintsg
 * 日期：2026-12-02
 */

import type { KubeObjectInterface } from '@kinvolk/headlamp-plugin/lib/k8s/cluster';
import { type BbtLocale, getBbtLocale, text } from './locale';
import { localizeQueueReason, type QueueReason } from './schedulingReasons';

export interface PodGroupCondition {
  type?: string;
  status?: string;
  reason?: string;
  message?: string;
  lastTransitionTime?: string;
}

export interface PodGroupData extends KubeObjectInterface {
  spec?: {
    queue?: string;
    minMember?: number;
    minResources?: Record<string, string | number>;
    minTaskMember?: Record<string, number>;
    priorityClassName?: string;
  };
  status?: {
    phase?: string;
    running?: number;
    succeeded?: number;
    failed?: number;
    conditions?: PodGroupCondition[];
  };
}

export interface WorkloadIdentity {
  name: string;
  namespace: string;
  kindLabel?: string;
  routeName: string;
  routeParams: Record<string, string>;
  podGroupName: string;
}

const AUTO_PODGROUP_NAME = /^podgroup-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const BUILTIN_WORKLOAD_ROUTES: Record<string, string> = {
  Pod: 'Pod',
  Job: 'Job',
  CronJob: 'CronJob',
  Deployment: 'Deployment',
  StatefulSet: 'StatefulSet',
  DaemonSet: 'DaemonSet',
  ReplicaSet: 'ReplicaSet',
};

/**
 * 选择当前仍生效且最新的不可调度原因。
 *
 * :param data: PodGroup原始对象。
 * :returns: 最新的调度条件（如果有）。
 */
function latestUnschedulable(data: PodGroupData): PodGroupCondition | undefined {
  let latest: PodGroupCondition | undefined;
  let latestTime = -Infinity;
  for (const condition of data.status?.conditions ?? []) {
    if (condition.type !== 'Unschedulable' || condition.status !== 'True') continue;
    const time = Date.parse(condition.lastTransitionTime ?? '') || 0;
    if (time > latestTime) {
      latest = condition;
      latestTime = time;
    }
  }
  return latest;
}

/**
 * 判断PodGroup是否属于当前正在排队的有效负载。
 *
 * 仅保留 ``Pending`` 与 ``Inqueue`` 状态，并排除原始Pod已删除、
 * 无ownerReferences且 ``valid: 0`` 的残留自动PodGroup。
 *
 * :param data: PodGroup原始对象。
 * :returns: 是否应在排队中作业页面展示。
 */
export function isQueuedPodGroup(data: PodGroupData): boolean {
  const phase = data.status?.phase || 'Pending';
  if (phase !== 'Pending' && phase !== 'Inqueue') return false;

  const owners = data.metadata?.ownerReferences ?? [];
  const name = data.metadata?.name ?? '';
  if (!owners.length && AUTO_PODGROUP_NAME.test(name)) {
    const unschedulable = latestUnschedulable(data);
    if (
      unschedulable?.reason === 'NotEnoughTasks' &&
      /\bvalid:\s*0\b/i.test(unschedulable.message ?? '')
    ) {
      return false;
    }
  }
  return true;
}

/**
 * 解析PodGroup对应的工作负载名称、类型与Headlamp详情路由。
 *
 * :param data: PodGroup原始对象。
 * :returns: 负载标识与链接目标。
 */
export function resolveWorkload(data: PodGroupData): WorkloadIdentity {
  const namespace = data.metadata?.namespace ?? '';
  const podGroupName = data.metadata?.name ?? '';
  const owners = data.metadata?.ownerReferences ?? [];
  const owner = owners.find(item => item.controller) ?? owners[0];

  if (owner?.name) {
    if (owner.apiVersion?.startsWith('batch.volcano.sh/') && owner.kind === 'Job') {
      return {
        name: owner.name,
        namespace,
        kindLabel: 'Volcano Job',
        routeName: 'volcano-job-detail',
        routeParams: { namespace, name: owner.name },
        podGroupName,
      };
    }
    const builtinRoute = owner.kind ? BUILTIN_WORKLOAD_ROUTES[owner.kind] : undefined;
    if (builtinRoute) {
      return {
        name: owner.name,
        namespace,
        kindLabel: owner.kind,
        routeName: builtinRoute,
        routeParams: { namespace, name: owner.name },
        podGroupName,
      };
    }
    return {
      name: owner.name,
      namespace,
      kindLabel: owner.kind,
      routeName: 'volcano-podgroup-detail',
      routeParams: { namespace, name: podGroupName },
      podGroupName,
    };
  }

  return {
    name: podGroupName,
    namespace,
    kindLabel: 'PodGroup',
    routeName: 'volcano-podgroup-detail',
    routeParams: { namespace, name: podGroupName },
    podGroupName,
  };
}

/**
 * 计算PodGroup自创建以来已排队的毫秒数。
 *
 * :param data: PodGroup原始对象。
 * :param now: 当前时间戳（毫秒）。
 * :returns: 排队时长毫秒数；创建时间无效时返回 ``undefined``。
 */
export function getQueuedDurationMs(
  data: PodGroupData,
  now: number = Date.now()
): number | undefined {
  const createdAt = Date.parse(data.metadata?.creationTimestamp ?? '');
  if (!Number.isFinite(createdAt)) return undefined;
  return Math.max(0, now - createdAt);
}

/**
 * 将排队时长毫秒数格式化为紧凑易读的文本。
 *
 * :param ms: 毫秒数。
 * :param locale: 目标语言。
 * :returns: 如 ``45秒``、``8分12秒``、``3小时25分``、``3天21小时``。
 */
export function formatQueueDuration(
  ms: number | undefined,
  locale: BbtLocale = getBbtLocale()
): string {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return '—';
  const totalSeconds = Math.floor(ms / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const isZh = locale !== 'en';

  if (days > 0) {
    if (isZh) return hours > 0 ? `${days}天${hours}小时` : `${days}天`;
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  }
  if (hours > 0) {
    if (isZh) return minutes > 0 ? `${hours}小时${minutes}分` : `${hours}小时`;
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  if (minutes > 0) {
    if (isZh) return seconds > 0 ? `${minutes}分${seconds}秒` : `${minutes}分`;
    return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
  }
  return isZh ? `${seconds}秒` : `${seconds}s`;
}

/**
 * 从PodGroup当前的调度条件读取排队原因。
 *
 * :param data: PodGroup原始对象。
 * :param locale: 目标语言。
 * :returns: 排队原因摘要与可选原始消息。
 */
export function getQueueReason(
  data: PodGroupData,
  locale: BbtLocale = getBbtLocale()
): QueueReason {
  const active = latestUnschedulable(data);
  const code = active?.reason?.trim() ?? '';
  const message = active?.message?.trim() ?? '';
  if (code || message) return localizeQueueReason(code, message, locale);
  return {
    label: text(
      data.status?.phase === 'Inqueue' ? 'waitingForAllocation' : 'noSchedulingReason',
      locale
    ),
  };
}
