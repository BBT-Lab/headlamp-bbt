/*
 * 文件描述：提供Volcano排队中作业页面的简体中文、双语与英文文案。
 * 项目名称：Headlamp BBT
 * 文件名称：locale.ts
 * 作者：Qintsg
 * 日期：2026-12-02
 */

export type BbtLocale = 'zh' | 'zh-x-bbt' | 'en';

interface LocaleEntry {
  zh: string;
  dual?: string;
  en: string;
}

const MESSAGES = {
  sidebarLabel: {
    zh: '排队中作业',
    dual: '排队中作业 (Queued Jobs)',
    en: 'Queued Jobs',
  },
  pageTitle: {
    zh: '排队中作业',
    dual: '排队中作业 (Queued Jobs)',
    en: 'Queued Jobs',
  },
  colWorkload: {
    zh: '负载名称',
    dual: '负载名称 (Workload)',
    en: 'Workload',
  },
  colQueue: {
    zh: '队列名称',
    dual: '队列 (Queue)',
    en: 'Queue',
  },
  colResources: {
    zh: '资源申请',
    dual: '资源申请 (Resources)',
    en: 'Requested Resources',
  },
  colQueueTime: {
    zh: '排队时长',
    dual: '排队时长 (Queue Time)',
    en: 'Queue Time',
  },
  colQueueReason: {
    zh: '排队原因',
    dual: '排队原因 (Queue Reason)',
    en: 'Queue Reason',
  },
  noQueuedJobs: {
    zh: '当前没有排队中的作业。',
    en: 'No queued jobs.',
  },
  volcanoNotDetected: {
    zh: '当前集群中未检测到 Volcano。请确认已安装 Volcano。',
    en: "Volcano was not detected on your cluster. If you haven't already, please install it.",
  },
  submittedAt: {
    zh: '提交时间',
    en: 'Submitted at',
  },
  originalSchedulingReason: {
    zh: '调度器原文',
    en: 'Scheduler message',
  },
  podGroupLabel: {
    zh: '容器组集合',
    dual: '容器组集合 (PodGroup)',
    en: 'PodGroup',
  },
  podsLabel: {
    zh: '容器组',
    dual: '容器组(Pod)',
    en: 'Pods',
  },
  cpuLabel: {
    zh: 'CPU',
    en: 'CPU',
  },
  cpuUnit: {
    zh: '核',
    en: ' cores',
  },
  memoryLabel: {
    zh: '内存',
    en: 'Memory',
  },
  ephemeralStorageLabel: {
    zh: '临时存储',
    en: 'Ephemeral storage',
  },
  hugepagesLabel: {
    zh: '大页内存',
    en: 'HugePages',
  },
  vgpuMemoryLabel: {
    zh: '显存',
    en: 'VRAM',
  },
  vgpuCoresLabel: {
    zh: '算力',
    en: 'cores',
  },
  vgpuUnitSuffix: {
    zh: '单位',
    en: ' units',
  },
  gpuCardUnit: {
    zh: '卡',
    en: '',
  },
  vgpuSlotUnit: {
    zh: '个',
    en: '',
  },
  rdmaNicLabel: {
    zh: 'RDMA网卡',
    en: 'RDMA NIC',
  },
  sriovNicLabel: {
    zh: 'SR-IOV网卡',
    en: 'SR-IOV NIC',
  },
  requestLabel: {
    zh: '请求',
    en: 'Request',
  },
  limitLabel: {
    zh: '上限',
    en: 'Limit',
  },
  noSchedulingReason: {
    zh: '调度器尚未报告原因',
    en: 'No reason reported by the scheduler',
  },
  waitingForAllocation: {
    zh: '已入队，等待调度',
    en: 'Queued, awaiting scheduling',
  },
  targetNodeLabel: {
    zh: '节点',
    en: 'Node',
  },
  excludeNodeLabel: {
    zh: '排除节点',
    en: 'Exclude node',
  },
  gpuModelLabel: {
    zh: 'GPU型号',
    en: 'GPU Model',
  },
  excludeGpuModelLabel: {
    zh: '排除GPU型号',
    en: 'Exclude GPU',
  },
  preferredSuffix: {
    zh: '（偏好）',
    en: ' (preferred)',
  },
} as const satisfies Record<string, LocaleEntry>;

export type MessageKey = keyof typeof MESSAGES;

/**
 * 读取当前Headlamp BBT插件语言模式。
 *
 * :returns: 当前语言标识（``zh``、``zh-x-bbt`` 或 ``en``）。
 */
export function getBbtLocale(): BbtLocale {
  const value = (window as unknown as { headlampBbtPluginLocale?: string })
    .headlampBbtPluginLocale;
  if (value === 'zh' || value === 'zh-x-bbt') return value;
  return 'en';
}

/**
 * 按指定语言返回页面文案。
 *
 * :param key: 文案键名。
 * :param locale: 目标语言，默认读取全局插件语言。
 * :returns: 对应语言的字符串。
 */
export function text(key: MessageKey, locale: BbtLocale = getBbtLocale()): string {
  const entry: LocaleEntry = MESSAGES[key];
  if (locale === 'zh-x-bbt') return entry.dual ?? entry.zh;
  if (locale === 'zh') return entry.zh;
  return entry.en;
}
