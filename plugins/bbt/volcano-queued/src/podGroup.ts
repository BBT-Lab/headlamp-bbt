/*
 * 文件描述：定义Volcano PodGroup的Headlamp KubeObject封装类。
 * 项目名称：Headlamp BBT
 * 文件名称：podGroup.ts
 * 作者：Qintsg
 * 日期：2026-12-02
 */

import { KubeObject } from '@kinvolk/headlamp-plugin/lib/k8s/cluster';
import type { PodGroupCondition, PodGroupData } from './queuedLogic';

export * from './queuedLogic';

/**
 * Volcano PodGroup Kubernetes对象封装类。
 */
export class VolcanoPodGroup extends KubeObject<PodGroupData> {
  static kind = 'PodGroup';
  static apiName = 'podgroups';
  static apiVersion = 'scheduling.volcano.sh/v1beta1';
  static isNamespaced = true;

  static get detailsRoute(): string {
    return '/volcano/podgroups/:namespace/:name';
  }

  get spec() {
    return this.jsonData.spec ?? {};
  }

  get status() {
    return this.jsonData.status ?? {};
  }

  get phase(): string {
    return this.status.phase || 'Pending';
  }

  get queue(): string {
    return this.spec.queue || 'default';
  }

  get minMember(): number {
    return this.spec.minMember ?? 0;
  }

  get minResources(): Record<string, string | number> | undefined {
    return this.spec.minResources;
  }

  get conditions(): PodGroupCondition[] {
    return this.status.conditions ?? [];
  }
}
