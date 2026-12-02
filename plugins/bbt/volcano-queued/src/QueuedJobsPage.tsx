/*
 * 文件描述：渲染Volcano排队中作业列表页面。
 * 项目名称：Headlamp BBT
 * 文件名称：QueuedJobsPage.tsx
 * 作者：Qintsg
 * 日期：2026-12-02
 */

import { K8s } from '@kinvolk/headlamp-plugin/lib';
import { request } from '@kinvolk/headlamp-plugin/lib/ApiProxy';
import {
  Link,
  Loader,
  ResourceListView,
  SectionBox,
} from '@kinvolk/headlamp-plugin/lib/CommonComponents';
import { useFilterFunc } from '@kinvolk/headlamp-plugin/lib/Utils';
import { Box, Tooltip, Typography } from '@mui/material';
import { alpha, type Theme } from '@mui/material/styles';
import { load } from 'js-yaml';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  extractPodTemplates,
  formatSchedulingConstraints,
  ownerApiPath,
  type OwnerObjectLike,
} from './constraints';
import { getBbtLocale, text } from './locale';
import {
  formatQueueDuration,
  getQueueReason,
  getQueuedDurationMs,
  isQueuedPodGroup,
  resolveWorkload,
  VolcanoPodGroup,
} from './podGroup';
import {
  formatRequestedResources,
  type ResourceBadge,
  type ResourceCategory,
} from './resources';

/**
 * 为不同资源分类计算适配深浅色主题的标签样式。
 *
 * :param theme: MUI主题对象。
 * :param category: 资源分类。
 * :returns: 胶囊背景、边框与文字颜色样式。
 */
function badgeColors(theme: Theme, category: ResourceCategory) {
  const isDark = theme.palette.mode === 'dark';
  if (category === 'accelerator') {
    const main = theme.palette.primary.main;
    return {
      bgcolor: alpha(main, isDark ? 0.22 : 0.1),
      borderColor: alpha(main, isDark ? 0.5 : 0.35),
      color: isDark ? theme.palette.primary.light : theme.palette.primary.dark,
      fontWeight: 600,
    };
  }
  if (category === 'target') {
    const main = theme.palette.info.main;
    return {
      bgcolor: alpha(main, isDark ? 0.2 : 0.09),
      borderColor: alpha(main, isDark ? 0.48 : 0.34),
      color: isDark ? theme.palette.info.light : theme.palette.info.dark,
      fontWeight: 500,
    };
  }
  if (category === 'network') {
    const main = theme.palette.success.main;
    return {
      bgcolor: alpha(main, isDark ? 0.18 : 0.08),
      borderColor: alpha(main, isDark ? 0.42 : 0.28),
      color: isDark ? theme.palette.success.light : theme.palette.success.dark,
      fontWeight: 500,
    };
  }
  if (category === 'storage' || category === 'extended') {
    const main = theme.palette.secondary.main;
    return {
      bgcolor: alpha(main, isDark ? 0.16 : 0.07),
      borderColor: alpha(main, isDark ? 0.35 : 0.22),
      color: theme.palette.text.primary,
      fontWeight: 500,
    };
  }
  return {
    bgcolor: alpha(theme.palette.text.primary, isDark ? 0.08 : 0.045),
    borderColor: theme.palette.divider,
    color: theme.palette.text.primary,
    fontWeight: 500,
  };
}

/**
 * 渲染自适应换行的人类可读资源申请标签组。
 *
 * :param props: 包含已格式化资源条目列表与按需加载触发器的属性对象。
 * :returns: 资源标签组元素。
 */
function ResourceBadges({
  badges,
  ownerPath,
  onNeedOwner,
}: {
  badges: ResourceBadge[];
  ownerPath?: string;
  onNeedOwner: (path: string) => void;
}) {
  useEffect(() => {
    if (ownerPath) onNeedOwner(ownerPath);
  }, [ownerPath, onNeedOwner]);

  if (!badges.length) {
    return (
      <Typography variant="body2" color="text.secondary">
        —
      </Typography>
    );
  }
  return (
    <Box
      data-volcano-queued-resources
      sx={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 0.625,
        py: 0.25,
        userSelect: 'text',
      }}
    >
      {badges.map(badge => (
        <Tooltip key={badge.key} title={badge.detail} arrow placement="top">
          <Box
            component="span"
            sx={theme => ({
              display: 'inline-flex',
              alignItems: 'center',
              px: 0.875,
              py: 0.2,
              borderRadius: 1,
              border: '1px solid',
              fontSize: '0.78rem',
              lineHeight: 1.45,
              whiteSpace: 'nowrap',
              fontVariantNumeric: 'tabular-nums',
              userSelect: 'text',
              ...badgeColors(theme, badge.category),
            })}
          >
            {badge.label}
          </Box>
        </Tooltip>
      ))}
    </Box>
  );
}

/**
 * 检测当前集群是否安装Volcano并读取可选的vGPU显存换算因子。
 *
 * :param cluster: 当前选中的集群名称。
 * :returns: Volcano安装状态与vGPU显存因子（MiB/单位）。
 */
function useVolcanoClusterContext(cluster: string) {
  const [state, setState] = useState<{
    cluster: string;
    checked: boolean;
    installed: boolean;
    vgpuMemoryFactorMiB?: number;
  }>({ cluster: '', checked: false, installed: true });

  useEffect(() => {
    if (!cluster) return;
    const owner = new AbortController();
    const options = {
      cluster,
      signal: owner.signal,
      autoLogoutOnAuthError: false,
    };

    /** 检测Volcano API并读取可选的vGPU设备配置。 */
    async function loadContext() {
      let installed = true;
      try {
        await request('/apis/scheduling.volcano.sh/v1beta1', options);
      } catch (error) {
        const status = (error as { status?: number })?.status;
        if (status === 404) {
          installed = false;
        }
      }

      let vgpuMemoryFactorMiB: number | undefined;
      if (installed) {
        try {
          const configMap = (await request(
            '/api/v1/namespaces/kube-system/configmaps/volcano-vgpu-device-config',
            options
          )) as { data?: Record<string, string> };
          const yamlText = configMap?.data?.['device-config.yaml'];
          if (yamlText) {
            const parsed = load(yamlText) as { nvidia?: { gpuMemoryFactor?: number } };
            const factor = parsed?.nvidia?.gpuMemoryFactor;
            if (factor !== undefined && Number.isInteger(factor) && factor > 0) {
              vgpuMemoryFactorMiB = factor;
            }
          }
        } catch (error) {
          const status = (error as { status?: number })?.status;
          if (status !== 403 && status !== 404) {
            vgpuMemoryFactorMiB = undefined;
          }
        }
      }

      if (!owner.signal.aborted) {
        setState({ cluster, checked: true, installed, vgpuMemoryFactorMiB });
      }
    }

    void loadContext();
    return () => owner.abort();
  }, [cluster]);

  if (state.cluster !== cluster) {
    return { checked: false, installed: true, vgpuMemoryFactorMiB: undefined };
  }
  return state;
}

/**
 * 按需加载排队作业属主工作负载的节点、GPU型号等调度约束，并按路径缓存。
 *
 * :param cluster: 当前集群名称。
 * :returns: 已加载的调度约束映射与按需请求触发函数。
 */
function useQueuedOwnerConstraints(cluster: string) {
  const locale = getBbtLocale();
  const [constraintsByPath, setConstraintsByPath] = useState<Record<string, ResourceBadge[]>>({});
  const requestedRef = useRef<Set<string>>(new Set());
  const controllerRef = useRef<AbortController>();

  useEffect(() => {
    controllerRef.current?.abort();
    controllerRef.current = new AbortController();
    requestedRef.current = new Set();
    setConstraintsByPath({});
    return () => {
      controllerRef.current?.abort();
    };
  }, [cluster]);

  const requestOwner = useCallback(
    (path: string) => {
      if (!cluster || !path || requestedRef.current.has(path)) return;
      requestedRef.current.add(path);
      const signal = controllerRef.current?.signal;
      void request(path, {
        cluster,
        signal,
        autoLogoutOnAuthError: false,
      })
        .then(raw => {
          if (signal?.aborted) return;
          const templates = extractPodTemplates(raw as OwnerObjectLike);
          const badges = formatSchedulingConstraints(templates, locale);
          setConstraintsByPath(prev => ({ ...prev, [path]: badges }));
        })
        .catch(() => {
          if (!signal?.aborted) {
            setConstraintsByPath(prev => ({ ...prev, [path]: [] }));
          }
        });
    },
    [cluster, locale]
  );

  return { constraintsByPath, requestOwner };
}

/**
 * 渲染当前集群中所有处于排队状态的Volcano作业。
 *
 * :returns: 排队中作业列表视图。
 */
export function QueuedJobsPage() {
  const cluster = K8s.useCluster() ?? '';
  const locale = getBbtLocale();
  const [now, setNow] = useState(() => Date.now());
  const { checked, installed, vgpuMemoryFactorMiB } = useVolcanoClusterContext(cluster);
  const { constraintsByPath, requestOwner } = useQueuedOwnerConstraints(cluster);
  const defaultFilter = useFilterFunc();

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  if (!checked && cluster) {
    return <Loader title={text('pageTitle', locale)} />;
  }

  if (checked && !installed) {
    return (
      <SectionBox title={text('pageTitle', locale)}>
        <Typography color="text.secondary" sx={{ p: 2 }}>
          {text('volcanoNotDetected', locale)}
        </Typography>
      </SectionBox>
    );
  }

  const badgesFor = (item: VolcanoPodGroup) => {
    const resourceBadges = formatRequestedResources(item.minResources, {
      locale,
      vgpuMemoryFactorMiB,
      minMember: item.minMember,
    });
    const path = ownerApiPath(item.jsonData);
    const targetBadges = path ? (constraintsByPath[path] ?? []) : [];
    return { path, badges: [...resourceBadges, ...targetBadges] };
  };

  return (
    <ResourceListView
      id="volcano-queued-jobs"
      title={text('pageTitle', locale)}
      resourceClass={VolcanoPodGroup}
      headerProps={{ titleSideActions: [] }}
      enableRowActions={false}
      enableRowSelection={false}
      defaultSortingColumn={{ id: 'queue-time', desc: true }}
      filterFunction={item => defaultFilter(item) && isQueuedPodGroup(item.jsonData)}
      columns={[
        {
          id: 'workload',
          label: text('colWorkload', locale),
          gridTemplate: 'minmax(200px, 1.25fr)',
          getValue: item => {
            const workload = resolveWorkload(item.jsonData);
            return workload.namespace ? `${workload.namespace}/${workload.name}` : workload.name;
          },
          render: item => {
            const workload = resolveWorkload(item.jsonData);
            const subLabel = [
              workload.namespace,
              workload.kindLabel && workload.kindLabel !== 'PodGroup'
                ? workload.kindLabel
                : undefined,
            ]
              .filter(Boolean)
              .join(' · ');
            return (
              <Box sx={{ minWidth: 0, userSelect: 'text' }}>
                <Tooltip
                  title={`${text('podGroupLabel', locale)}: ${workload.podGroupName}`}
                  arrow
                  placement="top-start"
                >
                  <Box component="span" sx={{ display: 'inline-block', maxWidth: '100%' }}>
                    <Link
                      routeName={workload.routeName}
                      params={workload.routeParams}
                      sx={{ fontWeight: 500, wordBreak: 'break-all' }}
                    >
                      {workload.name}
                    </Link>
                  </Box>
                </Tooltip>
                {subLabel && (
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    component="div"
                    sx={{ userSelect: 'text', wordBreak: 'break-all' }}
                  >
                    {subLabel}
                  </Typography>
                )}
              </Box>
            );
          },
        },
        {
          id: 'queue',
          label: text('colQueue', locale),
          gridTemplate: 'minmax(120px, 0.65fr)',
          getValue: item => item.queue,
          render: item => (
            <Link routeName="volcano-queue-detail" params={{ name: item.queue }}>
              {item.queue}
            </Link>
          ),
        },
        {
          id: 'resources',
          label: text('colResources', locale),
          gridTemplate: 'minmax(300px, 2.1fr)',
          getValue: item =>
            badgesFor(item)
              .badges.map(badge => badge.label)
              .join(' '),
          render: item => {
            const { path, badges } = badgesFor(item);
            return (
              <ResourceBadges
                badges={badges}
                ownerPath={path}
                onNeedOwner={requestOwner}
              />
            );
          },
        },
        {
          id: 'queue-reason',
          label: text('colQueueReason', locale),
          gridTemplate: 'minmax(200px, 1.15fr)',
          getValue: item => {
            const { label, detail } = getQueueReason(item.jsonData, locale);
            return [label, detail].filter(Boolean).join(' ');
          },
          render: item => {
            const { label, detail, original } = getQueueReason(item.jsonData, locale);
            return (
              <Tooltip
                title={
                  <Box sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxWidth: 520 }}>
                    {label}
                    {detail && `\n${detail}`}
                    {original && `\n\n${text('originalSchedulingReason', locale)}\n${original}`}
                  </Box>
                }
                arrow
                placement="top-start"
              >
                <Box sx={{ minWidth: 0, userSelect: 'text' }} tabIndex={0}>
                  <Typography variant="body2" noWrap>
                    {label}
                  </Typography>
                  {detail && (
                    <Typography variant="caption" color="text.secondary" component="div" noWrap>
                      {detail}
                    </Typography>
                  )}
                </Box>
              </Tooltip>
            );
          },
        },
        {
          id: 'queue-time',
          label: text('colQueueTime', locale),
          gridTemplate: 'minmax(125px, 0.55fr)',
          getValue: item => getQueuedDurationMs(item.jsonData, now) ?? -1,
          render: item => {
            const durationMs = getQueuedDurationMs(item.jsonData, now);
            const durationText = formatQueueDuration(durationMs, locale);
            const createdRaw = item.jsonData.metadata?.creationTimestamp;
            const createdDate = createdRaw ? new Date(createdRaw) : undefined;
            const createdText =
              createdDate && Number.isFinite(createdDate.getTime())
                ? createdDate.toLocaleString()
                : undefined;
            return (
              <Tooltip
                title={createdText ? `${text('submittedAt', locale)}: ${createdText}` : ''}
                arrow
                placement="top"
              >
                <Typography
                  variant="body2"
                  component="span"
                  sx={{
                    whiteSpace: 'nowrap',
                    fontVariantNumeric: 'tabular-nums',
                    userSelect: 'text',
                  }}
                >
                  {durationText}
                </Typography>
              </Tooltip>
            );
          },
        },
      ]}
    />
  );
}
