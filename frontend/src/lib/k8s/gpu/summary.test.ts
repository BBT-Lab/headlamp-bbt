/*
 * 文件描述：回归验证集群GPU趋势与天数卡指标归一化。
 * 项目名称：Headlamp BBT
 * 文件名称：summary.test.ts
 * 作者：Codex
 * 日期：2026-12-05
 */

import { describe, expect, it } from 'vitest';
import { normalize, type Series } from './metrics';
import { gpuHistory, gpuUsage, physicalGpus } from './summary';

const time = 1796400090;
const labels = {
  node_name: 'ix3',
  name: 'Iluvatar MR-V100',
  gpu: '0',
  uuid: 'GPU-ix3-0',
  namespace: 'iluvatar-system',
  pod: 'ix-exporter',
  container: 'exporter',
};
const samples: Series[] = Object.entries({
  ix_gpu_utilization: '0',
  ix_mem_used: '66',
  ix_mem_free: '32702',
  ix_power_usage: '38',
}).map(([__name__, value]) => ({
  metric: { ...labels, __name__ },
  value: [time, value],
  values: [[time, value]],
}));

describe('GPU指标', () => {
  it('按天数采集器数据识别卡型和显存，并忽略采集器自身的Pod标签', () => {
    const { devices } = normalize(samples);
    expect(devices[0]).toMatchObject({
      node: 'ix3',
      model: 'Iluvatar MR-V100',
      workloads: [],
      metrics: { utilization: 0, memoryUsed: 66, memoryFree: 32702, power: 38 },
    });
    expect(gpuUsage(physicalGpus(devices))).toMatchObject({ total: 1, memoryTotal: 32768 });
  });

  it('集群概览不选择具体设备也能计算趋势，设备页仍可单独过滤', () => {
    const [point] = gpuHistory(samples, time, time, 360);
    expect(point).toMatchObject({ utilization: 0, memory: (100 * 66) / 32768 });
    expect(
      gpuHistory(samples, time, time, 360, { node: 'ix3', acceleratorId: 'GPU-ix3-0' })
    ).toEqual([point]);
    expect(
      gpuHistory(samples, time, time, 360, { node: 'other', acceleratorId: 'GPU-ix3-0' })[0]
        .utilization
    ).toBeNull();
  });
});
