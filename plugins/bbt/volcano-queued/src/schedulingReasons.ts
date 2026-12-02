/*
 * 文件描述：将Volcano调度原因转换为简短的中文、双语和英文摘要。
 * 项目名称：Headlamp BBT
 * 文件名称：schedulingReasons.ts
 * 作者：Codex
 * 日期：2026-12-02
 */

import type { BbtLocale } from './locale';

const labels = {
  NotEnoughResources: ['资源不足', 'Insufficient Resources'],
  NotEnoughTasks: ['可调度任务数不足', 'Not Enough Schedulable Tasks'],
  QueueNotReady: ['队列尚未就绪', 'Queue Not Ready'],
  QueueNotFound: ['队列不存在', 'Queue Not Found'],
  QueueClosed: ['队列已关闭', 'Queue Closed'],
  QueueQuota: ['队列配额不足', 'Insufficient Queue Quota'],
  NodeConstraints: ['节点不符合调度约束', 'Node Constraints Not Met'],
  NodeTaints: ['节点污点未被容忍', 'Untolerated Node Taints'],
  NodeUnavailable: ['节点不可用于调度', 'Nodes Unavailable for Scheduling'],
  VolumeBinding: ['存储卷尚未绑定', 'Volume Binding Pending'],
  VolumeTopology: ['存储卷拓扑不匹配', 'Volume Topology Mismatch'],
  NodePorts: ['节点端口已被占用', 'Node Ports Unavailable'],
  Unschedulable: ['暂时无法调度', 'Unschedulable'],
} as const;

type Reason = keyof typeof labels;

const codes: ReadonlyMap<string, Reason> = new Map<string, Reason>([
  ...Object.keys(labels).map((reason): [string, Reason] => [reason, reason as Reason]),
  ['QueueOverused', 'QueueQuota'],
  ['FailedScheduling', 'Unschedulable'],
  ['UnschedulableAndUnresolvable', 'Unschedulable'],
]);

const messageReasons: readonly [RegExp, Reason][] = [
  [/queue\s+(?:<[^>]+>\s+)?(?:is\s+)?(?:not found|does not exist)/i, 'QueueNotFound'],
  [/queue\s+(?:<[^>]+>\s+)?(?:is\s+)?(?:closed|closing)\b/i, 'QueueClosed'],
  [
    /(?:exceeded (?:queue )?quota|queue\s*(?:<[^>]+>\s*)?(?:is\s+)?(?:overused|has insufficient (?:capacity|quota|resources)|resources? (?:insufficient|not enough)))/i,
    'QueueQuota',
  ],
  [
    /unbound(?: immediate)? PersistentVolumeClaims?|(?:PVC|volume claim)\b[^.;]*?\b(?:unbound|not bound)/i,
    'VolumeBinding',
  ],
  [/volume node affinity conflict|volume zone conflict/i, 'VolumeTopology'],
  [/untolerated taint|taints? that the pod didn't tolerate|did not tolerate.*taint/i, 'NodeTaints'],
  [
    /didn.t match[^.;]*(?:affinity|selector)|failed[^.;]*(?:affinity|selector)|didn.t have the requested node name/i,
    'NodeConstraints',
  ],
  [/didn.t have free ports|requested pod ports/i, 'NodePorts'],
  [
    /nodes? (?:were|are|is) (?:unschedulable|not ready)|node\(s\) (?:were|are|is) unschedulable/i,
    'NodeUnavailable',
  ],
  [/not enough valid (?:pods|tasks)|(?:only )?\d+\/\d+ tasks are schedulable/i, 'NotEnoughTasks'],
];

const resourceNames: Readonly<Record<string, readonly [string, string]>> = {
  cpu: ['CPU', 'CPU'],
  memory: ['内存', 'memory'],
  'ephemeral-storage': ['临时存储', 'ephemeral storage'],
  pods: ['容器组名额', 'pod slots'],
  resources: ['资源', 'resources'],
  'nvidia.com/gpu': ['GPU', 'GPU'],
  'amd.com/gpu': ['GPU', 'GPU'],
  'mirage.com/gpu': ['Mirage GPU', 'Mirage GPU'],
  'volcano.sh/vgpu-number': ['vGPU名额', 'vGPU slots'],
  'volcano.sh/vgpu-memory': ['vGPU显存', 'vGPU memory'],
  'volcano.sh/vgpu-cores': ['vGPU算力', 'vGPU compute'],
  'nvidia.com/gpumem': ['vGPU显存', 'vGPU memory'],
  'nvidia.com/gpucores': ['vGPU算力', 'vGPU compute'],
};

export interface QueueReason {
  label: string;
  detail?: string;
  original?: string;
}

/**
 * 提取节点资源缺口及调度器报告的节点数。
 *
 * :param message: 调度器消息原文。
 * :returns: 每种资源的缺口及可选节点数。
 */
function resourceShortages(message: string): Map<string, string | undefined> {
  const shortages = new Map<string, string | undefined>();
  for (const [, nodes, resource] of message.matchAll(
    /\b(?:(\d+)\s+)?insufficient\s+([\w/.-]+)/gi
  )) {
    const key = resource.toLowerCase().replace(/\.$/, '');
    if (!shortages.has(key) || (nodes && !shortages.get(key))) shortages.set(key, nodes);
  }
  return shortages;
}

/**
 * 根据调度器原因代码和消息生成简明展示文案，同时保留原文。
 *
 * :param code: 调度器报告的原因代码。
 * :param message: 调度器消息原文。
 * :param locale: 当前界面语言。
 * :returns: 简短原因、可选的资源细节和原文。
 */
export function localizeQueueReason(code: string, message: string, locale: BbtLocale): QueueReason {
  const original = [code, message].filter(Boolean).join('\n');
  const reported = codes.get(code);
  const matched = messageReasons.flatMap(([pattern, reason]) =>
    pattern.test(message) ? [reason] : []
  );
  const shortages = resourceShortages(message);
  const reason =
    reported && reported !== 'NotEnoughResources' && reported !== 'Unschedulable'
      ? reported
      : matched.find(item => item.startsWith('Queue')) ??
        (shortages.size ? 'NotEnoughResources' : matched[0] ?? reported);
  if (!reason)
    return { label: code || message, detail: code && message ? message : undefined, original };

  const [zh, en] = labels[reason];
  const resourceDetails = Array.from(shortages, ([resource, nodes]) => {
    const name = resourceNames[resource]?.[locale === 'en' ? 1 : 0] ?? resource;
    if (locale === 'en')
      return `Insufficient ${name}${
        nodes ? ` (${nodes} ${nodes === '1' ? 'node' : 'nodes'})` : ''
      }`;
    return `${name}不足${nodes ? `（${nodes}个节点）` : ''}`;
  });
  const detail = [
    ...resourceDetails,
    ...matched.filter(item => item !== reason).map(item => labels[item][locale === 'en' ? 1 : 0]),
  ].join(locale === 'en' ? ', ' : '、');
  return {
    label: locale === 'en' ? en : locale === 'zh-x-bbt' ? `${zh} (${en})` : zh,
    detail: detail || undefined,
    original,
  };
}
