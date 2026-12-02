/*
 * 文件描述：提取并格式化Volcano排队作业的节点、GPU型号等调度目标约束。
 * 项目名称：Headlamp BBT
 * 文件名称：constraints.ts
 * 作者：Qintsg
 * 日期：2026-12-02
 */

import { type BbtLocale, getBbtLocale, text } from './locale';
import type { PodGroupData } from './queuedLogic';
import type { ResourceBadge } from './resources';

export interface NodeSelectorRequirementLike {
  key: string;
  operator: string;
  values?: string[];
}

export interface NodeSelectorTermLike {
  matchExpressions?: NodeSelectorRequirementLike[];
  matchFields?: NodeSelectorRequirementLike[];
}

export interface PodTemplateLike {
  metadata?: {
    annotations?: Record<string, string>;
  };
  spec?: {
    nodeName?: string;
    nodeSelector?: Record<string, string>;
    affinity?: {
      nodeAffinity?: {
        requiredDuringSchedulingIgnoredDuringExecution?: {
          nodeSelectorTerms?: NodeSelectorTermLike[];
        };
        preferredDuringSchedulingIgnoredDuringExecution?: Array<{
          weight?: number;
          preference?: NodeSelectorTermLike;
        }>;
      };
    };
  };
}

export interface OwnerObjectLike {
  kind?: string;
  metadata?: {
    annotations?: Record<string, string>;
  };
  spec?: PodTemplateLike['spec'] & {
    template?: PodTemplateLike;
    tasks?: Array<{
      name?: string;
      template?: PodTemplateLike;
    }>;
  };
}

const GPU_MODEL_LABEL_PATTERN =
  /(?:^|[./-])(?:gpu[._-]?(?:product|type|model|class|family)|accelerator)$/i;

const INCLUDE_GPU_ANNOTATIONS = [
  'nvidia.com/use-gputype',
  'hami.io/use-gputype',
  'volcano.sh/gpu-type',
];

const EXCLUDE_GPU_ANNOTATIONS = ['nvidia.com/nouse-gputype', 'hami.io/nouse-gputype'];

/**
 * 计算PodGroup对应属主工作负载的Kubernetes API查询路径。
 *
 * :param data: PodGroup原始对象。
 * :returns: 可直接请求的相对API路径；无法映射时返回 ``undefined``。
 */
export function ownerApiPath(data: PodGroupData): string | undefined {
  const namespace = data.metadata?.namespace;
  const owners = data.metadata?.ownerReferences ?? [];
  const owner = owners.find(item => item.controller) ?? owners[0];
  if (!namespace || !owner?.name) return undefined;

  const ns = encodeURIComponent(namespace);
  const name = encodeURIComponent(owner.name);
  if (owner.apiVersion?.startsWith('batch.volcano.sh/') && owner.kind === 'Job') {
    return `/apis/batch.volcano.sh/v1alpha1/namespaces/${ns}/jobs/${name}`;
  }
  if (owner.kind === 'Pod') {
    return `/api/v1/namespaces/${ns}/pods/${name}`;
  }
  if (owner.kind === 'Job') {
    return `/apis/batch/v1/namespaces/${ns}/jobs/${name}`;
  }
  if (owner.kind === 'Deployment') {
    return `/apis/apps/v1/namespaces/${ns}/deployments/${name}`;
  }
  if (owner.kind === 'StatefulSet') {
    return `/apis/apps/v1/namespaces/${ns}/statefulsets/${name}`;
  }
  if (owner.kind === 'DaemonSet') {
    return `/apis/apps/v1/namespaces/${ns}/daemonsets/${name}`;
  }
  if (owner.kind === 'ReplicaSet') {
    return `/apis/apps/v1/namespaces/${ns}/replicasets/${name}`;
  }
  return undefined;
}

/**
 * 从属主工作负载对象中提取全部Pod模板规格。
 *
 * :param ownerObject: 从Kubernetes API返回的属主对象（Volcano Job、Pod、Deployment等）。
 * :returns: Pod模板数组。
 */
export function extractPodTemplates(ownerObject: OwnerObjectLike | undefined): PodTemplateLike[] {
  if (!ownerObject?.spec) return [];
  if (Array.isArray(ownerObject.spec.tasks) && ownerObject.spec.tasks.length > 0) {
    return ownerObject.spec.tasks
      .map(task => task.template)
      .filter((tpl): tpl is PodTemplateLike => Boolean(tpl));
  }
  if (ownerObject.spec.template) {
    return [ownerObject.spec.template];
  }
  return [{ metadata: ownerObject.metadata, spec: ownerObject.spec }];
}

/**
 * 将GPU型号标签值转换为简洁易读的名称，保留关键型号标识。
 *
 * :param raw: 原始GPU型号标签值，例如 ``NVIDIA-GeForce-RTX-5090``。
 * :returns: 格式化后的GPU型号文本，例如 ``RTX 5090``。
 */
export function formatGpuModelName(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const shortened = trimmed.replace(/^NVIDIA-GeForce-/i, '').replace(/^NVIDIA-/i, '');
  return shortened.replace(/-/g, ' ').replace(/\s+/g, ' ').trim() || trimmed;
}

/**
 * 将节点标签键名简化为易读标签。
 *
 * :param key: 原始标签键名。
 * :returns: 简化后的标签键名。
 */
function shortenSelectorKey(key: string): string {
  const slashIndex = key.indexOf('/');
  if (slashIndex < 0) return key;
  return key.slice(slashIndex + 1);
}

/**
 * 将单个节点选择表达式格式化为资源条目。
 *
 * :param key: 标签或字段键名。
 * :param operator: 匹配运算符（In/NotIn/Exists/DoesNotExist/Gt/Lt）。
 * :param values: 匹配值列表。
 * :param source: 约束来源说明（如 ``nodeSelector``）。
 * :param preferred: 是否为软亲和偏好条件。
 * :param locale: 目标语言。
 * :returns: 格式化后的条目与排序优先级。
 */
function formatRequirement(
  key: string,
  operator: string,
  values: string[] | undefined,
  source: string,
  preferred: boolean,
  locale: BbtLocale
): { priority: number; badge: ResourceBadge } | undefined {
  const prefSuffix = preferred ? text('preferredSuffix', locale) : '';
  const valueList = (values ?? []).map(v => v.trim()).filter(Boolean);
  const rawExpr = valueList.length ? `${key} ${operator} ${valueList.join(', ')}` : `${key} ${operator}`;
  const detail = `${source}: ${rawExpr}`;

  if (key === 'kubernetes.io/hostname' || key === 'metadata.name') {
    if ((operator === 'In' || operator === '=') && valueList.length) {
      return {
        priority: preferred ? 15 : 10,
        badge: {
          key: `node-in:${valueList.join(',')}:${preferred}`,
          category: 'target',
          label: `${text('targetNodeLabel', locale)} ${valueList.join(', ')}${prefSuffix}`,
          detail,
        },
      };
    }
    if (operator === 'NotIn' && valueList.length) {
      return {
        priority: preferred ? 16 : 11,
        badge: {
          key: `node-notin:${valueList.join(',')}:${preferred}`,
          category: 'target',
          label: `${text('excludeNodeLabel', locale)} ${valueList.join(', ')}${prefSuffix}`,
          detail,
        },
      };
    }
  }

  if (GPU_MODEL_LABEL_PATTERN.test(key)) {
    const models = valueList.map(formatGpuModelName).filter(Boolean);
    if ((operator === 'In' || operator === '=') && models.length) {
      return {
        priority: preferred ? 25 : 20,
        badge: {
          key: `gpu-model-in:${models.join(',')}:${preferred}`,
          category: 'target',
          label: `${text('gpuModelLabel', locale)} ${models.join(' / ')}${prefSuffix}`,
          detail,
        },
      };
    }
    if (operator === 'NotIn' && models.length) {
      return {
        priority: preferred ? 26 : 21,
        badge: {
          key: `gpu-model-notin:${models.join(',')}:${preferred}`,
          category: 'target',
          label: `${text('excludeGpuModelLabel', locale)} ${models.join(' / ')}${prefSuffix}`,
          detail,
        },
      };
    }
  }

  const shortKey = shortenSelectorKey(key);
  let label: string;
  if ((operator === 'In' || operator === '=') && valueList.length) {
    label = `${shortKey}=${valueList.join('|')}${prefSuffix}`;
  } else if (operator === 'NotIn' && valueList.length) {
    label = `${shortKey}≠${valueList.join('|')}${prefSuffix}`;
  } else if (operator === 'Exists') {
    label = `${shortKey}${prefSuffix}`;
  } else if (operator === 'DoesNotExist') {
    label = `!${shortKey}${prefSuffix}`;
  } else if (operator === 'Gt' && valueList.length) {
    label = `${shortKey}>${valueList[0]}${prefSuffix}`;
  } else if (operator === 'Lt' && valueList.length) {
    label = `${shortKey}<${valueList[0]}${prefSuffix}`;
  } else {
    return undefined;
  }

  return {
    priority: preferred ? 35 : 30,
    badge: {
      key: `selector:${key}:${operator}:${valueList.join(',')}:${preferred}`,
      category: 'target',
      label,
      detail,
    },
  };
}

/**
 * 从Pod模板中提取具体节点、GPU型号及其他节点调度约束，并格式化为去重后的可读条目。
 *
 * :param templates: 工作负载的Pod模板列表。
 * :param locale: 目标语言。
 * :returns: 排序并去重后的调度目标条目列表。
 */
export function formatSchedulingConstraints(
  templates: readonly PodTemplateLike[],
  locale: BbtLocale = getBbtLocale()
): ResourceBadge[] {
  const entries = new Map<string, { priority: number; badge: ResourceBadge }>();
  const add = (item: { priority: number; badge: ResourceBadge } | undefined) => {
    if (!item) return;
    if (!entries.has(item.badge.key)) {
      entries.set(item.badge.key, item);
    }
  };

  for (const template of templates) {
    const spec = template.spec;
    if (spec?.nodeName) {
      add({
        priority: 5,
        badge: {
          key: `node-in:${spec.nodeName}:false`,
          category: 'target',
          label: `${text('targetNodeLabel', locale)} ${spec.nodeName}`,
          detail: `spec.nodeName: ${spec.nodeName}`,
        },
      });
    }

    if (spec?.nodeSelector) {
      for (const [key, value] of Object.entries(spec.nodeSelector)) {
        add(formatRequirement(key, '=', [value], 'nodeSelector', false, locale));
      }
    }

    const nodeAffinity = spec?.affinity?.nodeAffinity;
    const requiredTerms =
      nodeAffinity?.requiredDuringSchedulingIgnoredDuringExecution?.nodeSelectorTerms ?? [];
    for (const term of requiredTerms) {
      for (const expr of term.matchExpressions ?? []) {
        add(
          formatRequirement(
            expr.key,
            expr.operator,
            expr.values,
            'nodeAffinity (required)',
            false,
            locale
          )
        );
      }
      for (const field of term.matchFields ?? []) {
        add(
          formatRequirement(
            field.key,
            field.operator,
            field.values,
            'nodeAffinity (required field)',
            false,
            locale
          )
        );
      }
    }

    const preferredTerms = nodeAffinity?.preferredDuringSchedulingIgnoredDuringExecution ?? [];
    for (const term of preferredTerms) {
      for (const expr of term.preference?.matchExpressions ?? []) {
        add(
          formatRequirement(
            expr.key,
            expr.operator,
            expr.values,
            'nodeAffinity (preferred)',
            true,
            locale
          )
        );
      }
      for (const field of term.preference?.matchFields ?? []) {
        add(
          formatRequirement(
            field.key,
            field.operator,
            field.values,
            'nodeAffinity (preferred field)',
            true,
            locale
          )
        );
      }
    }

    const annotations = template.metadata?.annotations ?? {};
    for (const key of INCLUDE_GPU_ANNOTATIONS) {
      const value = annotations[key];
      if (!value) continue;
      const models = value
        .split(',')
        .map(formatGpuModelName)
        .filter(Boolean);
      if (models.length) {
        add({
          priority: 20,
          badge: {
            key: `gpu-model-in:${models.join(',')}:false`,
            category: 'target',
            label: `${text('gpuModelLabel', locale)} ${models.join(' / ')}`,
            detail: `annotation ${key}: ${value}`,
          },
        });
      }
    }
    for (const key of EXCLUDE_GPU_ANNOTATIONS) {
      const value = annotations[key];
      if (!value) continue;
      const models = value
        .split(',')
        .map(formatGpuModelName)
        .filter(Boolean);
      if (models.length) {
        add({
          priority: 21,
          badge: {
            key: `gpu-model-notin:${models.join(',')}:false`,
            category: 'target',
            label: `${text('excludeGpuModelLabel', locale)} ${models.join(' / ')}`,
            detail: `annotation ${key}: ${value}`,
          },
        });
      }
    }
  }

  return [...entries.values()]
    .sort((a, b) => a.priority - b.priority)
    .map(item => item.badge);
}
