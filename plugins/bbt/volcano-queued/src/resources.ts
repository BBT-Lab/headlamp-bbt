/*
 * 文件描述：解析并格式化Volcano PodGroup的资源申请为人类可读的自适应条目。
 * 项目名称：Headlamp BBT
 * 文件名称：resources.ts
 * 作者：Qintsg
 * 日期：2026-12-02
 */

import { type BbtLocale, getBbtLocale, text } from './locale';

export type ResourceCategory =
  | 'accelerator'
  | 'target'
  | 'compute'
  | 'memory'
  | 'pods'
  | 'network'
  | 'storage'
  | 'extended';

export interface ResourceBadge {
  key: string;
  category: ResourceCategory;
  label: string;
  detail: string;
}

export interface FormatResourceOptions {
  locale?: BbtLocale;
  vgpuMemoryFactorMiB?: number;
  minMember?: number;
}

interface NormalizedEntry {
  request?: string;
  limit?: string;
}

const DECIMAL_SUFFIXES: Record<string, number> = {
  n: 1e-9,
  u: 1e-6,
  m: 1e-3,
  '': 1,
  k: 1e3,
  K: 1e3,
  M: 1e6,
  G: 1e9,
  T: 1e12,
  P: 1e15,
  E: 1e18,
};

const BINARY_SUFFIXES: Record<string, number> = {
  Ki: 1024,
  Mi: 1024 ** 2,
  Gi: 1024 ** 3,
  Ti: 1024 ** 4,
  Pi: 1024 ** 5,
  Ei: 1024 ** 6,
};

const BYTE_UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB', 'EiB'] as const;

/**
 * 解析Kubernetes资源数量字符串为标量数值。
 *
 * :param raw: Kubernetes Quantity字符串，例如 ``4``、``500m``、``32Gi``、``30k``、``1e3``。
 * :returns: 解析后的数值；无法解析时返回 ``undefined``。
 */
export function parseQuantity(raw: string | number | undefined): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  const textValue = String(raw).trim();
  if (!textValue) return undefined;

  const sciMatch = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))[eE]([+-]?\d+)$/.exec(textValue);
  if (sciMatch) {
    const value = Number(sciMatch[1]) * 10 ** Number(sciMatch[2]);
    return Number.isFinite(value) ? value : undefined;
  }

  const unitMatch = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))([a-zA-Z]*)$/.exec(textValue);
  if (!unitMatch) return undefined;

  const numeric = Number(unitMatch[1]);
  const suffix = unitMatch[2];
  if (!Number.isFinite(numeric)) return undefined;

  if (Object.hasOwn(BINARY_SUFFIXES, suffix)) {
    return numeric * BINARY_SUFFIXES[suffix];
  }
  if (Object.hasOwn(DECIMAL_SUFFIXES, suffix)) {
    return numeric * DECIMAL_SUFFIXES[suffix];
  }
  return undefined;
}

/**
 * 格式化数值并去掉多余的小数位末尾零。
 *
 * :param value: 数值。
 * :param maxDecimals: 最大小数位数。
 * :returns: 格式化后的数字文本。
 */
export function formatTrimmedNumber(value: number, maxDecimals = 2): string {
  if (!Number.isFinite(value)) return '0';
  const rounded = Number(value.toFixed(maxDecimals));
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

/**
 * 将字节数转换为带自适应单位的人类可读文本。
 *
 * :param bytes: 字节数。
 * :returns: 包含数值与单位的对象。
 */
export function scaleBytes(bytes: number): { text: string; unit: string } {
  let value = bytes;
  let unitIndex = 0;
  while (Math.abs(value) >= 1024 && unitIndex < BYTE_UNITS.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const decimals = unitIndex === 0 ? 0 : Math.abs(value) >= 100 ? 1 : 2;
  return { text: formatTrimmedNumber(value, decimals), unit: BYTE_UNITS[unitIndex] };
}

/**
 * 将字节数格式化为完整的人类可读字符串。
 *
 * :param bytes: 字节数。
 * :returns: 如 ``32 GiB``、``512 MiB``。
 */
export function formatBytes(bytes: number): string {
  const { text: num, unit } = scaleBytes(bytes);
  return `${num} ${unit}`;
}

/**
 * 将CPU核数格式化为人类可读文本。
 *
 * :param cores: CPU核数。
 * :param locale: 目标语言。
 * :returns: 如 ``500m``、``4核``、``4 cores``。
 */
export function formatCpuValue(cores: number, locale: BbtLocale): string {
  if (cores > 0 && cores < 1) {
    return `${formatTrimmedNumber(cores * 1000, 0)}m`;
  }
  return `${formatTrimmedNumber(cores, 2)}${text('cpuUnit', locale)}`;
}

/**
 * 格式化带有可选上限的CPU申请文本。
 *
 * :param req: CPU请求核数。
 * :param lim: CPU上限核数。
 * :param locale: 目标语言。
 * :returns: 合并后的CPU展示文本。
 */
function formatCpuPair(req: number | undefined, lim: number | undefined, locale: BbtLocale): string {
  const primary = req ?? lim;
  if (primary === undefined) return '';
  if (req !== undefined && lim !== undefined && Math.abs(req - lim) > 1e-6) {
    if (req >= 1 && lim >= 1) {
      return `${formatTrimmedNumber(req, 2)}/${formatTrimmedNumber(lim, 2)}${text('cpuUnit', locale)}`;
    }
    return `${formatCpuValue(req, locale)} / ${formatCpuValue(lim, locale)}`;
  }
  return formatCpuValue(primary, locale);
}

/**
 * 格式化带有可选上限的字节容量文本。
 *
 * :param req: 请求字节数。
 * :param lim: 上限字节数。
 * :returns: 合并后的容量展示文本。
 */
function formatBytePair(req: number | undefined, lim: number | undefined): string {
  const primary = req ?? lim;
  if (primary === undefined) return '';
  if (req !== undefined && lim !== undefined && Math.abs(req - lim) > 1) {
    const reqScaled = scaleBytes(req);
    const limScaled = scaleBytes(lim);
    if (reqScaled.unit === limScaled.unit) {
      return `${reqScaled.text}/${limScaled.text} ${reqScaled.unit}`;
    }
    return `${reqScaled.text} ${reqScaled.unit} / ${limScaled.text} ${limScaled.unit}`;
  }
  return formatBytes(primary);
}

/**
 * 格式化带有可选上限的数量值文本。
 *
 * :param req: 请求数量。
 * :param lim: 上限数量。
 * :param unit: 数量后缀单位。
 * :returns: 合并后的数量文本。
 */
function formatCountPair(req: number | undefined, lim: number | undefined, unit = ''): string {
  const primary = req ?? lim;
  if (primary === undefined) return '';
  if (req !== undefined && lim !== undefined && Math.abs(req - lim) > 1e-6) {
    return `${formatTrimmedNumber(req, 2)}/${formatTrimmedNumber(lim, 2)}${unit}`;
  }
  return `${formatTrimmedNumber(primary, 2)}${unit}`;
}

/**
 * 生成悬停提示用的原始资源请求/上限明细。
 *
 * :param rawKey: 原始资源键名。
 * :param entry: 归一化后的请求与上限记录。
 * :param locale: 目标语言。
 * :returns: 明细文本。
 */
function buildEntryDetail(rawKey: string, entry: NormalizedEntry, locale: BbtLocale): string {
  const parts: string[] = [];
  if (entry.request !== undefined) parts.push(`${text('requestLabel', locale)}: ${entry.request}`);
  if (entry.limit !== undefined && entry.limit !== entry.request) {
    parts.push(`${text('limitLabel', locale)}: ${entry.limit}`);
  }
  return parts.length ? `${rawKey} (${parts.join(', ')})` : rawKey;
}

/**
 * 归一化Volcano minResources，合并重复的 ``requests.``、无前缀键与 ``count/pods``。
 *
 * :param minResources: PodGroup ``spec.minResources`` 映射。
 * :returns: 去重并过滤零值后的资源映射。
 */
export function normalizeResourceMap(
  minResources: Record<string, string | number> | undefined
): Map<string, NormalizedEntry> {
  const map = new Map<string, NormalizedEntry>();
  if (!minResources) return map;

  const canonicalKey = (key: string): string => (key === 'count/pods' ? 'pods' : key);

  for (const [rawKey, rawValue] of Object.entries(minResources)) {
    const valueText = String(rawValue ?? '').trim();
    const parsed = parseQuantity(valueText);
    if (parsed !== undefined && parsed <= 0) continue;

    if (rawKey.startsWith('requests.')) {
      const key = canonicalKey(rawKey.slice('requests.'.length));
      const existing = map.get(key) ?? {};
      existing.request = valueText;
      map.set(key, existing);
    } else if (rawKey.startsWith('limits.')) {
      const key = canonicalKey(rawKey.slice('limits.'.length));
      const existing = map.get(key) ?? {};
      existing.limit = valueText;
      map.set(key, existing);
    } else {
      const key = canonicalKey(rawKey);
      const existing = map.get(key) ?? {};
      if (existing.request === undefined) {
        existing.request = valueText;
      }
      map.set(key, existing);
    }
  }

  return map;
}

/**
 * 将未知扩展资源键名转换为简洁的人类可读标签。
 *
 * :param key: 原始资源键名。
 * :returns: 简化的可读名称。
 */
function humanizeResourceKey(key: string): string {
  const slashIndex = key.indexOf('/');
  if (slashIndex < 0) return key;
  const domain = key.slice(0, slashIndex);
  const name = key.slice(slashIndex + 1);
  const domainHint = domain.split('.')[0];
  if (!domainHint || name.toLowerCase().includes(domainHint.toLowerCase())) {
    return name;
  }
  return `${name} (${domainHint})`;
}

/**
 * 判断未知扩展资源是否适合按字节容量格式化。
 *
 * :param key: 资源键名。
 * :param rawValue: 原始数量字符串。
 * :returns: 是否按字节容量格式化。
 */
function looksLikeBytes(key: string, rawValue: string | undefined): boolean {
  if (rawValue && /[KMGTPE]i$/.test(rawValue.trim())) return true;
  return /(?:memory|mem|storage|disk|vram|bytes)$/i.test(key);
}

/**
 * 将Volcano PodGroup的资源申请映射格式化为人类可读、分类清晰、自适应的资源列表。
 *
 * :param minResources: PodGroup的 ``spec.minResources``。
 * :param options: 语言、vGPU显存换算因子与最少成员数等选项。
 * :returns: 按重要性排序的可展示资源条目列表。
 */
export function formatRequestedResources(
  minResources: Record<string, string | number> | undefined,
  options: FormatResourceOptions = {}
): ResourceBadge[] {
  const locale = options.locale ?? getBbtLocale();
  const isZh = locale !== 'en';
  const normalized = normalizeResourceMap(minResources);
  const consumed = new Set<string>();
  const badges: ResourceBadge[] = [];

  const getNumbers = (key: string) => {
    const entry = normalized.get(key);
    if (!entry) return undefined;
    return {
      entry,
      req: parseQuantity(entry.request),
      lim: parseQuantity(entry.limit),
    };
  };

  // 1. Volcano vGPU（合并名额、显存、算力）
  const vgpuNum = getNumbers('volcano.sh/vgpu-number');
  const vgpuMem = getNumbers('volcano.sh/vgpu-memory');
  const vgpuCores = getNumbers('volcano.sh/vgpu-cores');
  if (vgpuNum || vgpuMem || vgpuCores) {
    const subParts: string[] = [];
    const details: string[] = [];
    if (vgpuNum) {
      consumed.add('volcano.sh/vgpu-number');
      details.push(buildEntryDetail('volcano.sh/vgpu-number', vgpuNum.entry, locale));
    }
    if (vgpuMem) {
      consumed.add('volcano.sh/vgpu-memory');
      details.push(buildEntryDetail('volcano.sh/vgpu-memory', vgpuMem.entry, locale));
      const memUnits = vgpuMem.req ?? vgpuMem.lim;
      if (memUnits !== undefined) {
        if (options.vgpuMemoryFactorMiB && options.vgpuMemoryFactorMiB > 0) {
          const bytes = memUnits * options.vgpuMemoryFactorMiB * 1024 ** 2;
          subParts.push(`${text('vgpuMemoryLabel', locale)} ${formatBytes(bytes)}`);
        } else {
          subParts.push(
            `${text('vgpuMemoryLabel', locale)} ${formatTrimmedNumber(memUnits, 0)}${text('vgpuUnitSuffix', locale)}`
          );
        }
      }
    }
    if (vgpuCores) {
      consumed.add('volcano.sh/vgpu-cores');
      details.push(buildEntryDetail('volcano.sh/vgpu-cores', vgpuCores.entry, locale));
      const coresVal = vgpuCores.req ?? vgpuCores.lim;
      if (coresVal !== undefined) {
        subParts.push(
          isZh
            ? `${text('vgpuCoresLabel', locale)} ${formatTrimmedNumber(coresVal, 0)}%`
            : `${formatTrimmedNumber(coresVal, 0)}% ${text('vgpuCoresLabel', locale)}`
        );
      }
    }
    const countText = vgpuNum
      ? `vGPU ${formatCountPair(vgpuNum.req, vgpuNum.lim, text('vgpuSlotUnit', locale))}`
      : 'vGPU';
    const suffix = subParts.length
      ? isZh
        ? `（${subParts.join('，')}）`
        : ` (${subParts.join(', ')})`
      : '';
    badges.push({
      key: 'volcano-vgpu',
      category: 'accelerator',
      label: `${countText}${suffix}`,
      detail: details.join(' | '),
    });
  }

  // 2. NVIDIA 物理卡 + HAMi 显存/算力（nvidia.com/gpu, nvidia.com/gpumem, nvidia.com/gpucores）
  const nvGpu = getNumbers('nvidia.com/gpu');
  const nvMem = getNumbers('nvidia.com/gpumem');
  const nvCores = getNumbers('nvidia.com/gpucores');
  if (nvGpu || nvMem || nvCores) {
    const subParts: string[] = [];
    const details: string[] = [];
    if (nvGpu) {
      consumed.add('nvidia.com/gpu');
      details.push(buildEntryDetail('nvidia.com/gpu', nvGpu.entry, locale));
    }
    if (nvMem) {
      consumed.add('nvidia.com/gpumem');
      details.push(buildEntryDetail('nvidia.com/gpumem', nvMem.entry, locale));
      const memMiB = nvMem.req ?? nvMem.lim;
      if (memMiB !== undefined) {
        subParts.push(`${text('vgpuMemoryLabel', locale)} ${formatBytes(memMiB * 1024 ** 2)}`);
      }
    }
    if (nvCores) {
      consumed.add('nvidia.com/gpucores');
      details.push(buildEntryDetail('nvidia.com/gpucores', nvCores.entry, locale));
      const coresVal = nvCores.req ?? nvCores.lim;
      if (coresVal !== undefined) {
        subParts.push(
          isZh
            ? `${text('vgpuCoresLabel', locale)} ${formatTrimmedNumber(coresVal, 0)}%`
            : `${formatTrimmedNumber(coresVal, 0)}% ${text('vgpuCoresLabel', locale)}`
        );
      }
    }
    const countText = nvGpu
      ? `GPU ${formatCountPair(nvGpu.req, nvGpu.lim, text('gpuCardUnit', locale))}`
      : 'GPU';
    const suffix = subParts.length
      ? isZh
        ? `（${subParts.join('，')}）`
        : ` (${subParts.join(', ')})`
      : '';
    badges.push({
      key: 'nvidia-gpu',
      category: 'accelerator',
      label: `${countText}${suffix}`,
      detail: details.join(' | '),
    });
  }

  // 3. NVIDIA MIG 切片
  for (const key of [...normalized.keys()].sort()) {
    if (!key.startsWith('nvidia.com/mig-')) continue;
    const item = getNumbers(key);
    if (!item) continue;
    consumed.add(key);
    const profile = key.slice('nvidia.com/mig-'.length);
    badges.push({
      key,
      category: 'accelerator',
      label: `MIG ${profile} × ${formatCountPair(item.req, item.lim)}`,
      detail: buildEntryDetail(key, item.entry, locale),
    });
  }

  // 4. Mirage GPU + VRAM
  const mirageGpu = getNumbers('mirage.com/gpu');
  const mirageVram = getNumbers('mirage.com/vram');
  if (mirageGpu || mirageVram) {
    const details: string[] = [];
    if (mirageGpu) {
      consumed.add('mirage.com/gpu');
      details.push(buildEntryDetail('mirage.com/gpu', mirageGpu.entry, locale));
    }
    if (mirageVram) {
      consumed.add('mirage.com/vram');
      details.push(buildEntryDetail('mirage.com/vram', mirageVram.entry, locale));
    }
    const gpuText = mirageGpu
      ? `Mirage GPU ${formatCountPair(mirageGpu.req, mirageGpu.lim, text('gpuCardUnit', locale))}`
      : 'Mirage GPU';
    const vramText = mirageVram
      ? isZh
        ? `（${text('vgpuMemoryLabel', locale)} ${formatBytePair(mirageVram.req, mirageVram.lim)}）`
        : ` (${text('vgpuMemoryLabel', locale)} ${formatBytePair(mirageVram.req, mirageVram.lim)})`
      : '';
    badges.push({
      key: 'mirage-gpu',
      category: 'accelerator',
      label: `${gpuText}${vramText}`,
      detail: details.join(' | '),
    });
  }

  // 5. 其他厂商加速器（AMD / Intel / Ascend / 天数智芯 / 其他 */gpu, */npu, */tpu, */xpu）
  for (const key of [...normalized.keys()].sort()) {
    if (consumed.has(key)) continue;
    const item = getNumbers(key);
    if (!item) continue;
    let acceleratorLabel: string | undefined;
    if (key === 'amd.com/gpu') {
      acceleratorLabel = `AMD GPU ${formatCountPair(item.req, item.lim, text('gpuCardUnit', locale))}`;
    } else if (key === 'intel.com/gpu' || key.startsWith('gpu.intel.com/')) {
      acceleratorLabel = `Intel GPU ${formatCountPair(item.req, item.lim, text('gpuCardUnit', locale))}`;
    } else if (key.startsWith('huawei.com/Ascend')) {
      const model = key.slice('huawei.com/'.length);
      acceleratorLabel = `${isZh ? '昇腾 ' : ''}${model} ${formatCountPair(item.req, item.lim, text('gpuCardUnit', locale))}`;
    } else if (key.startsWith('iluvatar.ai/') || key.startsWith('iluvatar.com/')) {
      acceleratorLabel = `${isZh ? '天数GPU' : 'Iluvatar GPU'} ${formatCountPair(item.req, item.lim, text('gpuCardUnit', locale))}`;
    } else if (/\/(?:gpu|npu|tpu|xpu|vgpu[^/]*)$/i.test(key)) {
      acceleratorLabel = `${humanizeResourceKey(key)} ${formatCountPair(item.req, item.lim, text('gpuCardUnit', locale))}`;
    }
    if (acceleratorLabel) {
      consumed.add(key);
      badges.push({
        key,
        category: 'accelerator',
        label: acceleratorLabel,
        detail: buildEntryDetail(key, item.entry, locale),
      });
    }
  }

  // 6. CPU
  const cpu = getNumbers('cpu');
  if (cpu) {
    consumed.add('cpu');
    badges.push({
      key: 'cpu',
      category: 'compute',
      label: `${text('cpuLabel', locale)} ${formatCpuPair(cpu.req, cpu.lim, locale)}`,
      detail: buildEntryDetail('cpu', cpu.entry, locale),
    });
  }

  // 7. 内存
  const memory = getNumbers('memory');
  if (memory) {
    consumed.add('memory');
    badges.push({
      key: 'memory',
      category: 'memory',
      label: `${text('memoryLabel', locale)} ${formatBytePair(memory.req, memory.lim)}`,
      detail: buildEntryDetail('memory', memory.entry, locale),
    });
  }

  // 8. 网络 / RDMA 网卡
  for (const key of [...normalized.keys()].sort()) {
    if (consumed.has(key)) continue;
    const item = getNumbers(key);
    if (!item) continue;
    if (key === 'nvidia.com/mlnxnics') {
      consumed.add(key);
      badges.push({
        key,
        category: 'network',
        label: `${text('rdmaNicLabel', locale)} ${formatCountPair(item.req, item.lim)}`,
        detail: buildEntryDetail(key, item.entry, locale),
      });
    } else if (key === 'nvidia.com/sriov_resource') {
      consumed.add(key);
      badges.push({
        key,
        category: 'network',
        label: `${text('sriovNicLabel', locale)} ${formatCountPair(item.req, item.lim)}`,
        detail: buildEntryDetail(key, item.entry, locale),
      });
    } else if (key.startsWith('rdma/')) {
      consumed.add(key);
      const nicName = key.slice('rdma/'.length);
      badges.push({
        key,
        category: 'network',
        label: `RDMA(${nicName}) ${formatCountPair(item.req, item.lim)}`,
        detail: buildEntryDetail(key, item.entry, locale),
      });
    }
  }

  // 9. 存储与大页内存
  const ephemeral = getNumbers('ephemeral-storage');
  if (ephemeral) {
    consumed.add('ephemeral-storage');
    badges.push({
      key: 'ephemeral-storage',
      category: 'storage',
      label: `${text('ephemeralStorageLabel', locale)} ${formatBytePair(ephemeral.req, ephemeral.lim)}`,
      detail: buildEntryDetail('ephemeral-storage', ephemeral.entry, locale),
    });
  }
  for (const key of [...normalized.keys()].sort()) {
    if (consumed.has(key) || !key.startsWith('hugepages-')) continue;
    const item = getNumbers(key);
    if (!item) continue;
    consumed.add(key);
    const pageSize = key.slice('hugepages-'.length);
    badges.push({
      key,
      category: 'storage',
      label: `${text('hugepagesLabel', locale)}(${pageSize}) ${formatBytePair(item.req, item.lim)}`,
      detail: buildEntryDetail(key, item.entry, locale),
    });
  }

  // 10. 容器组 / 副本数（多副本或仅有容器组项时展示）
  const pods = getNumbers('pods');
  if (pods) {
    consumed.add('pods');
    const podCount = pods.req ?? pods.lim ?? options.minMember ?? 0;
    if (podCount > 1 || (badges.length === 0 && podCount > 0)) {
      badges.push({
        key: 'pods',
        category: 'pods',
        label: `${text('podsLabel', locale)} ${formatCountPair(pods.req, pods.lim)}`,
        detail: buildEntryDetail('pods', pods.entry, locale),
      });
    }
  } else if (options.minMember && options.minMember > 1) {
    badges.push({
      key: 'pods',
      category: 'pods',
      label: `${text('podsLabel', locale)} ${options.minMember}`,
      detail: `minMember: ${options.minMember}`,
    });
  }

  // 11. 其余扩展资源自适应格式化
  for (const key of [...normalized.keys()].sort()) {
    if (consumed.has(key)) continue;
    const item = getNumbers(key);
    if (!item) continue;
    consumed.add(key);
    const readableName = humanizeResourceKey(key);
    const asBytes = looksLikeBytes(key, item.entry.request ?? item.entry.limit);
    let valueText: string;
    if (asBytes && (item.req !== undefined || item.lim !== undefined)) {
      valueText = formatBytePair(item.req, item.lim);
    } else if (item.req !== undefined || item.lim !== undefined) {
      valueText = formatCountPair(item.req, item.lim);
    } else {
      const reqStr = item.entry.request;
      const limStr = item.entry.limit;
      valueText =
        reqStr && limStr && reqStr !== limStr ? `${reqStr}/${limStr}` : (reqStr ?? limStr ?? '');
    }
    badges.push({
      key,
      category: 'extended',
      label: `${readableName} ${valueText}`,
      detail: buildEntryDetail(key, item.entry, locale),
    });
  }

  return badges;
}
