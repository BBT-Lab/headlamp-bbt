/*
 * 文件描述：向Volcano侧边栏注册排队中作业入口与路由。
 * 项目名称：Headlamp BBT
 * 文件名称：index.tsx
 * 作者：Qintsg
 * 日期：2026-12-02
 */

import { registerRoute, registerSidebarEntry } from '@kinvolk/headlamp-plugin/lib';
import { getBbtLocale, text } from './locale';
import { QueuedJobsPage } from './QueuedJobsPage';

const locale = getBbtLocale();

registerSidebarEntry({
  parent: 'volcano',
  name: 'volcano-queued-jobs',
  label: text('sidebarLabel', locale),
  url: '/volcano/queued-jobs',
});

registerRoute({
  path: '/volcano/queued-jobs',
  sidebar: 'volcano-queued-jobs',
  name: 'volcano-queued-jobs',
  exact: true,
  component: () => <QueuedJobsPage />,
});
