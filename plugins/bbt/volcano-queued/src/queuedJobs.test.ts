/*
 * 文件描述：测试Volcano排队中作业的筛选、负载归属、时长格式化与自适应资源格式化。
 * 项目名称：Headlamp BBT
 * 文件名称：queuedJobs.test.ts
 * 作者：Qintsg
 * 日期：2026-12-02
 */

import { describe, expect, it } from 'vitest';
import {
  extractPodTemplates,
  formatGpuModelName,
  formatSchedulingConstraints,
  ownerApiPath,
} from './constraints';
import {
  formatQueueDuration,
  getQueueReason,
  getQueuedDurationMs,
  isQueuedPodGroup,
  resolveWorkload,
  type PodGroupData,
} from './queuedLogic';
import { formatRequestedResources, normalizeResourceMap, parseQuantity } from './resources';
import { localizeQueueReason } from './schedulingReasons';

describe('parseQuantity & normalizeResourceMap', () => {
  it('解析常见Kubernetes资源数量格式', () => {
    expect(parseQuantity('4')).toBe(4);
    expect(parseQuantity('500m')).toBe(0.5);
    expect(parseQuantity('30k')).toBe(30000);
    expect(parseQuantity('32Gi')).toBe(32 * 1024 ** 3);
    expect(parseQuantity('1.5e3')).toBe(1500);
    expect(parseQuantity('')).toBeUndefined();
  });

  it('去重requests与无前缀键并过滤零值', () => {
    const map = normalizeResourceMap({
      'count/pods': '1',
      pods: '1',
      cpu: '4',
      'requests.cpu': '4',
      'limits.cpu': '8',
      'nvidia.com/gpu': '0',
    });
    expect(map.get('pods')).toEqual({ request: '1' });
    expect(map.get('cpu')).toEqual({ request: '4', limit: '8' });
    expect(map.has('nvidia.com/gpu')).toBe(false);
  });
});

describe('formatRequestedResources', () => {
  it('格式化Volcano vGPU并应用显存换算因子', () => {
    const badges = formatRequestedResources(
      {
        'count/pods': '1',
        cpu: '8',
        'limits.cpu': '8',
        'limits.memory': '32Gi',
        memory: '32Gi',
        pods: '1',
        'requests.cpu': '8',
        'requests.memory': '32Gi',
        'requests.volcano.sh/vgpu-cores': '100',
        'requests.volcano.sh/vgpu-memory': '6521',
        'requests.volcano.sh/vgpu-number': '1',
        'volcano.sh/vgpu-cores': '100',
        'volcano.sh/vgpu-memory': '6521',
        'volcano.sh/vgpu-number': '1',
      },
      { locale: 'zh', vgpuMemoryFactorMiB: 5 }
    );

    expect(badges.map(item => item.label)).toEqual([
      'vGPU 1个（显存 31.84 GiB，算力 100%）',
      'CPU 8核',
      '内存 32 GiB',
    ]);
  });

  it('在缺少vGPU显存因子时自适应显示原始单位', () => {
    const badges = formatRequestedResources(
      {
        'volcano.sh/vgpu-number': '2',
        'volcano.sh/vgpu-memory': '6521',
        'volcano.sh/vgpu-cores': '50',
      },
      { locale: 'zh' }
    );

    expect(badges[0].label).toBe('vGPU 2个（显存 6521单位，算力 50%）');
  });

  it('格式化NVIDIA物理GPU与HAMi显存算力及不同请求上限', () => {
    const badges = formatRequestedResources(
      {
        cpu: '4',
        'limits.cpu': '8',
        memory: '32Gi',
        'limits.memory': '64Gi',
        'nvidia.com/gpu': '1',
        'nvidia.com/gpucores': '100',
        'nvidia.com/gpumem': '30k',
      },
      { locale: 'zh' }
    );

    expect(badges.map(item => item.label)).toEqual([
      'GPU 1卡（显存 29.3 GiB，算力 100%）',
      'CPU 4/8核',
      '内存 32/64 GiB',
    ]);
  });

  it('自适应格式化MIG、RDMA、大页内存、多副本与未知扩展资源', () => {
    const badges = formatRequestedResources(
      {
        'nvidia.com/mig-3g.40gb': '2',
        cpu: '500m',
        memory: '512Mi',
        'limits.memory': '2Gi',
        'nvidia.com/mlnxnics': '4',
        'ephemeral-storage': '100Gi',
        'hugepages-2Mi': '4Gi',
        pods: '4',
        'devices.kubevirt.io/kvm': '1',
        'example.com/custom-vram': '8Gi',
      },
      { locale: 'en' }
    );

    expect(badges.map(item => item.label)).toEqual([
      'MIG 3g.40gb × 2',
      'CPU 500m',
      'Memory 512 MiB / 2 GiB',
      'RDMA NIC 4',
      'Ephemeral storage 100 GiB',
      'HugePages(2Mi) 4 GiB',
      'Pods 4',
      'kvm (devices) 1',
      'custom-vram (example) 8 GiB',
    ]);
  });
});

describe('isQueuedPodGroup & resolveWorkload & formatQueueDuration', () => {
  it('仅保留Pending与Inqueue并过滤无owner的残留空PodGroup', () => {
    const queuedJobPg: PodGroupData = {
      apiVersion: 'scheduling.volcano.sh/v1beta1',
      kind: 'PodGroup',
      metadata: {
        name: 'asc26-hpcg-profile-g5-20261202-fd15dd38-167c-485b-a0a2-d4b4b444aa10',
        namespace: 'advisor-jerry-gpu-workspace',
        uid: '1',
        creationTimestamp: '2026-12-02T03:24:53Z',
        ownerReferences: [
          {
            apiVersion: 'batch.volcano.sh/v1alpha1',
            kind: 'Job',
            name: 'asc26-hpcg-profile-g5-20261202',
            uid: 'job-1',
            controller: true,
            blockOwnerDeletion: true,
          },
        ],
      },
      status: { phase: 'Inqueue' },
    };

    const orphanAutoPg: PodGroupData = {
      apiVersion: 'scheduling.volcano.sh/v1beta1',
      kind: 'PodGroup',
      metadata: {
        name: 'podgroup-7802737e-81ca-4184-ba68-ff439800a5c7',
        namespace: 'poc',
        uid: '2',
        creationTimestamp: '2026-07-30T14:10:29Z',
      },
      status: {
        phase: 'Inqueue',
        conditions: [
          {
            type: 'Unschedulable',
            status: 'True',
            reason: 'NotEnoughTasks',
            message: 'no enough valid pods for gang scheduling, valid: 0, min: 1',
          },
        ],
      },
    };

    const runningPg: PodGroupData = {
      apiVersion: 'scheduling.volcano.sh/v1beta1',
      kind: 'PodGroup',
      metadata: { name: 'running-pg', namespace: 'default', uid: '3', creationTimestamp: '' },
      status: { phase: 'Running' },
    };

    expect(isQueuedPodGroup(queuedJobPg)).toBe(true);
    expect(isQueuedPodGroup(orphanAutoPg)).toBe(false);
    expect(isQueuedPodGroup(runningPg)).toBe(false);

    expect(resolveWorkload(queuedJobPg)).toMatchObject({
      name: 'asc26-hpcg-profile-g5-20261202',
      namespace: 'advisor-jerry-gpu-workspace',
      kindLabel: 'Volcano Job',
      routeName: 'volcano-job-detail',
    });
  });

  it('正确格式化各时间跨度的排队时长', () => {
    const base: PodGroupData = {
      apiVersion: 'scheduling.volcano.sh/v1beta1',
      kind: 'PodGroup',
      metadata: {
        name: 'demo',
        namespace: 'default',
        uid: '4',
        creationTimestamp: '2026-12-02T00:00:00Z',
      },
    };
    const ms = getQueuedDurationMs(base, Date.parse('2026-12-02T03:25:10Z'));
    expect(ms).toBe((3 * 3600 + 25 * 60 + 10) * 1000);
    expect(formatQueueDuration(45_000, 'zh')).toBe('45秒');
    expect(formatQueueDuration(8 * 60_000 + 12_000, 'zh')).toBe('8分12秒');
    expect(formatQueueDuration(ms, 'zh')).toBe('3小时25分');
    expect(formatQueueDuration(93 * 3600 * 1000, 'zh')).toBe('3天21小时');
    expect(formatQueueDuration(93 * 3600 * 1000, 'en')).toBe('3d 21h');
  });
});

describe('排队原因', () => {
  it('保留调度器原文并汉化prd中实际出现的CPU与GPU不足', () => {
    const message =
      '1/1 tasks in gang unschedulable: pod group is not ready, 1 Pending, 1 minAvailable; Pending: 1 Unschedulable. Origin reason is worker-0: 0/12 nodes are unavailable: 4 Insufficient cpu, 8 Insufficient nvidia.com/gpu.';

    expect(localizeQueueReason('NotEnoughResources', message, 'zh')).toEqual({
      label: '资源不足',
      detail: 'CPU不足（4个节点）、GPU不足（8个节点）',
      original: `NotEnoughResources\n${message}`,
    });
    expect(localizeQueueReason('NotEnoughResources', message, 'zh-x-bbt').label).toBe(
      '资源不足 (Insufficient Resources)'
    );
    expect(localizeQueueReason('NotEnoughResources', message, 'en').detail).toBe(
      'Insufficient CPU (4 nodes), Insufficient GPU (8 nodes)'
    );
  });

  it('将Volcano文档中的亲和性失败归为节点约束', () => {
    const message = "2 node(s) didn't match pod affinity/anti-affinity.";
    expect(localizeQueueReason('NotEnoughResources', message, 'zh').label).toBe(
      '节点不符合调度约束'
    );
  });

  it('区分已入队等待调度与尚无原因的等待状态', () => {
    const podGroup = {
      apiVersion: 'scheduling.volcano.sh/v1beta1',
      kind: 'PodGroup',
      metadata: { name: 'queued', uid: '5', namespace: 'default', creationTimestamp: '' },
    };
    expect(getQueueReason({ ...podGroup, status: { phase: 'Pending' } }, 'zh').label).toBe(
      '调度器尚未报告原因'
    );
    expect(
      getQueueReason(
        {
          ...podGroup,
          status: {
            phase: 'Inqueue',
            conditions: [
              {
                type: 'Scheduled',
                status: 'True',
                reason: 'tasks in gang are ready to be scheduled',
              },
            ],
          },
        },
        'zh'
      ).label
    ).toBe('已入队，等待调度');
  });
});

describe('constraints (node & GPU model selectors)', () => {
  it('提取Volcano Job的nodeSelector节点与GPU型号', () => {
    const templates = extractPodTemplates({
      kind: 'Job',
      spec: {
        tasks: [
          {
            name: 'bench',
            template: {
              spec: {
                nodeSelector: {
                  'kubernetes.io/hostname': 'g5',
                  'nvidia.com/gpu.product': 'NVIDIA-GeForce-RTX-5090',
                },
              },
            },
          },
        ],
      },
    });
    const badges = formatSchedulingConstraints(templates, 'zh');
    expect(badges.map(item => item.label)).toEqual(['节点 g5', 'GPU型号 RTX 5090']);
    expect(formatGpuModelName('NVIDIA-A800-SXM4-80GB')).toBe('A800 SXM4 80GB');
  });

  it('提取nodeAffinity与HAMi GPU类型注解并去重', () => {
    const templates = extractPodTemplates({
      kind: 'Job',
      spec: {
        tasks: [
          {
            name: 'worker',
            template: {
              metadata: {
                annotations: {
                  'nvidia.com/use-gputype': 'NVIDIA-H100-80GB-HBM3,NVIDIA-A800-SXM4-80GB',
                },
              },
              spec: {
                affinity: {
                  nodeAffinity: {
                    requiredDuringSchedulingIgnoredDuringExecution: {
                      nodeSelectorTerms: [
                        {
                          matchExpressions: [
                            {
                              key: 'kubernetes.io/hostname',
                              operator: 'In',
                              values: ['g4', 'g6'],
                            },
                            {
                              key: 'bbt.sspu.edu.cn/pool',
                              operator: 'In',
                              values: ['gpu-shared'],
                            },
                          ],
                        },
                      ],
                    },
                  },
                },
              },
            },
          },
        ],
      },
    });
    const badges = formatSchedulingConstraints(templates, 'zh');
    expect(badges.map(item => item.label)).toEqual([
      '节点 g4, g6',
      'GPU型号 H100 80GB HBM3 / A800 SXM4 80GB',
      'pool=gpu-shared',
    ]);
  });

  it('生成属主工作负载API路径', () => {
    const pg: PodGroupData = {
      apiVersion: 'scheduling.volcano.sh/v1beta1',
      kind: 'PodGroup',
      metadata: {
        name: 'job-pg',
        namespace: 'advisor-bbt',
        uid: '10',
        creationTimestamp: '',
        ownerReferences: [
          {
            apiVersion: 'batch.volcano.sh/v1alpha1',
            kind: 'Job',
            name: 'asc26-job',
            uid: 'job-10',
            controller: true,
            blockOwnerDeletion: true,
          },
        ],
      },
    };
    expect(ownerApiPath(pg)).toBe('/apis/batch.volcano.sh/v1alpha1/namespaces/advisor-bbt/jobs/asc26-job');
  });
});
