import { useEffect, useState } from 'react';
import type { presentBatchPlan, PlanActionStatus } from '@gh-stars/core';
import { request, writeRequest, getErrorMessage } from './api.js';
import { Button } from './components/ui/button.js';
import { CheckboxField } from './CheckboxField.js';
import { ConfirmationDialog } from './ConfirmationDialog.js';
import { ErrorAlert } from './ErrorAlert.js';
import { RefreshCw } from 'lucide-react';
import { useTaskExecution } from './use-task-execution.js';

export type BatchPreview = ReturnType<typeof presentBatchPlan>;
interface Props { session: string; onChanged: () => void }
const ACTION_STATUS_LABELS: Record<PlanActionStatus, string> = {
  pending: '待执行', running: '执行中', applied: '已完成', conflict: '需核对', failed: '失败', unknown: '结果待核实',
};
const NATIVE_RECEIPT_LABELS = { recorded: '待远端核实', reconciled: '已核实并补记' } as const;

export function BatchPlanPanel({ session, onChanged }: Props) {
  const [selectedId, setSelectedId] = useState('');
  const [scope, setScope] = useState({ includePrivate: false, includeNotes: false });
  const [collectionMessage, setCollectionMessage] = useState('');
  const { plans, setPlans, refresh } = useBatchPlanCollection(scope, setCollectionMessage);
  const selected = plans.find((plan) => plan.id === selectedId);
  const task = useTaskExecution({
    execute: (confirm) => selected ? executeBatchPlan(selected, session, scope, confirm) : Promise.reject(new Error('未选择分类整理任务。')),
    onResult: (result) => setPlans((current) => current.map((plan) => plan.id === result.plan.id ? result.plan : plan)),
    onChanged, confirmActivity: '正在执行已确认的分类整理…', resumeActivity: '正在继续已授权的分类整理…',
  });
  const { busy, setBusy, activity, setActivity, message, setMessage, confirming, setConfirming, execute } = task;
  const refreshSourceMembers = async () => {
    if (!selected || busy) return;
    setBusy(true);
    setActivity('正在重新核对来源分类成员…');
    setMessage('');
    try {
      const plan = await writeRequest<BatchPreview>(
        `/api/batch-plans/${encodeURIComponent(selected.id)}/refresh`,
        session,
        { ...scope, version: selected.version },
      );
      setPlans((current) => current.map((item) => item.id === plan.id ? plan : item));
      setMessage('来源分类成员已重新核对。请审核新增成员和待确认操作。');
      onChanged();
    } catch (cause) {
      setMessage(getErrorMessage(cause));
    } finally {
      setBusy(false);
      setActivity('');
    }
  };
  return <section aria-label="已保存的分类整理任务">
    <div className="management-task-toolbar">
      <div className="management-scope-options">
        <CheckboxField className="management-scope-option" disabled={busy} checked={scope.includePrivate} onCheckedChange={(value) => { setScope({ ...scope, includePrivate: value }); setSelectedId(''); }}>本次允许私有资料</CheckboxField>
        <CheckboxField className="management-scope-option" disabled={busy} checked={scope.includeNotes} onCheckedChange={(value) => { setScope({ ...scope, includeNotes: value }); setSelectedId(''); }}>本次允许个人备注</CheckboxField>
      </div>
      <Button variant="outline" size="sm" onClick={refresh} disabled={busy}><RefreshCw aria-hidden="true" />刷新任务</Button>
    </div>
    <section className="management-subsection" aria-label="已保存的分类整理任务列表">
      <div className="management-subsection-heading"><h3>任务列表</h3><span>{plans.length} 个</span></div>
      {plans.length > 0 ? <div className="management-plan-options">{plans.map((plan) => <Button key={plan.id} variant="outline" className="management-plan-option h-auto whitespace-normal" aria-pressed={selectedId === plan.id} onClick={() => setSelectedId(plan.id)} disabled={busy}>
        <span className="min-w-0 flex-1"><span className="management-plan-name">{plan.reason}</span><span className="management-plan-meta">已处理 {plan.progress.processed}/{plan.progress.total} · 未完成 {plan.authorization.pendingActionIds.length} · 待确认 {plan.authorization.unconfirmedActionIds.length}</span></span>
        <span aria-hidden="true">›</span>
      </Button>)}</div> : <p className="management-empty-hint">暂无任务。宿主 Agent 提交方案后，可在这里查看并继续处理。</p>}
    </section>
    {selected && <section className="management-task-detail" aria-label="分类整理任务详情">
      <div className="management-subsection-heading"><h3>任务详情</h3><span className="management-detail-status">{selected.generationComplete ? '方案已就绪' : '资料整理中'}</span></div>
      <BatchPlanPreview plan={selected} />
      {selected.nativeReceipts.length > 0 && <section className="management-receipt-panel" aria-label="原生执行回执">
        <h3>原生 gh api 执行回执</h3>
        {selected.nativeReceipts.map((receipt) => <p key={receipt.receiptId}>
          {receipt.kind} · {NATIVE_RECEIPT_LABELS[receipt.status]} · {receipt.message ?? '等待再次核对远端结果。'}
        </p>)}
      </section>}
      <div className="flex flex-wrap gap-2">
        {selected.merges.some((merge) => merge.deleteOld) && <Button variant="outline" onClick={() => void refreshSourceMembers()} disabled={busy || selected.status === 'confirmed' || selected.status === 'running'}>重新核对来源成员</Button>}
        <Button onClick={() => setConfirming(true)} disabled={busy || !selected.generationComplete || !selected.authorization.unconfirmedActionIds.length}>预览并确认变化</Button>
        <Button variant="outline" onClick={() => void execute(false)} disabled={busy || !selected.authorization.canResume || !selected.authorization.pendingActionIds.length}>继续已授权部分</Button>
      </div>
      <ConfirmationDialog open={confirming} onOpenChange={open => { if (!busy) setConfirming(open); }} title="确认分类整理任务" description="一次确认覆盖以下变化；分批、重试和重启续跑沿用授权。" onConfirm={() => void execute(true)} disabled={busy} loading={busy} loadingMessage={activity} confirmLabel="确认并执行" destructive={selected.merges.some((merge) => merge.deleteOld && selected.authorization.unconfirmedActionIds.includes(merge.actionId))}>
        <BatchPlanPreview plan={selected} actionIds={selected.authorization.unconfirmedActionIds} />
        {message && <ErrorAlert>{message}</ErrorAlert>}
      </ConfirmationDialog>
    </section>}
    {activity && !confirming && <p className="management-task-message" role="status" aria-busy="true">{activity}</p>}
    {(message || collectionMessage) && <p className="management-task-message" role="status">{message || collectionMessage}</p>}
  </section>;
}

function useBatchPlanCollection(scope: PropsScope, onError: (message: string) => void) {
  const [plans, setPlans] = useState<BatchPreview[]>([]);
  const [refreshVersion, setRefreshVersion] = useState(0);
  useEffect(() => {
    let active = true;
    setPlans([]);
    const query = new URLSearchParams({ includePrivate: String(scope.includePrivate), includeNotes: String(scope.includeNotes) });
    void request<{ items: BatchPreview[] }>(`/api/batch-plans?${query}`).then((result) => {
      if (active) setPlans(result.items);
    }).catch((cause: unknown) => {
      if (active) onError(getErrorMessage(cause));
    });
    return () => { active = false; };
  }, [scope.includePrivate, scope.includeNotes, refreshVersion, onError]);
  return { plans, setPlans, refresh: () => setRefreshVersion((version) => version + 1) };
}

interface BatchResult { plan: BatchPreview; receipts: Array<{ status: string }>; exportError?: string }
async function executeBatchPlan(plan: BatchPreview, session: string, scope: PropsScope, confirm: boolean): Promise<BatchResult> {
  const path = `/api/batch-plans/${encodeURIComponent(plan.id)}`;
  const input = { ...scope, version: plan.version };
  if (!confirm) return writeRequest<BatchResult>(`${path}/resume`, session, input);
  const confirmed = await writeRequest<{ confirmationToken: string }>(`${path}/confirm`, session, {
    ...input, actionIds: plan.authorization.unconfirmedActionIds,
    deleteConfirmed: plan.merges.some((merge) => merge.deleteOld && plan.authorization.unconfirmedActionIds.includes(merge.actionId)),
  });
  return writeRequest<BatchResult>(`${path}/apply`, session, { ...input, confirmationToken: confirmed.confirmationToken });
}
type PropsScope = { includePrivate: boolean; includeNotes: boolean };

export function BatchPlanPreview({ plan, actionIds }: { plan: BatchPreview; actionIds?: string[] }) {
  const includes = (id: string) => !actionIds || actionIds.includes(id);
  const categories = plan.categories.filter((category) => !category.listId && includes(category.actionId));
  const items = plan.items.filter((item) => includes(item.id));
  const deletions = plan.merges.filter((merge) => merge.deleteOld && includes(merge.actionId));
  return <div className="grid gap-2 text-sm">
    <p>{categories.length} 个新分类 · {items.length} 个项目 · {deletions.length} 个旧分类删除</p>
    {categories.map((category) => <p key={category.actionId}>新建“{category.name}”：{category.description} · {category.boundary} · {category.count} 个项目 · {ACTION_STATUS_LABELS[category.status]}</p>)}
    {deletions.map((merge) => <p key={merge.actionId}>删除旧分类“{merge.name}”，{merge.targetCategoryKey ? `迁移至 ${plan.categories.find((category) => category.key === merge.targetCategoryKey)?.name}` : '按每个项目的决定移出'}；{merge.coverageComplete ? `已读取 ${merge.memberCount ?? 0} 个成员` : `覆盖不足，已知 ${merge.knownMemberCount ?? 0} 个成员`} · {merge.memberSnapshotAt ? `读取于 ${merge.memberSnapshotAt} · ` : ''}{merge.blockReason ?? merge.message ?? ACTION_STATUS_LABELS[merge.status]}</p>)}
    <details><summary className="cursor-pointer">查看全部项目归属变化（{items.length}）</summary>
      {items.map((item) => <p key={item.id} className="mt-2">{item.nameWithOwner}：原归属 {item.beforeLists.map((list) => list.name).join(' / ') || '无'}；加入 {item.afterCategoryKeys.map((key) => plan.categories.find((category) => category.key === key)?.name ?? key).join(' / ') || '无'}；移出 {item.beforeLists.filter((list) => !item.afterListIds.includes(list.id)).map((list) => list.name).join(' / ') || '无'} · {item.membershipOutcome === 'undecided' ? '待判定' : item.membershipOutcome === 'unclassified' ? '无分类归属' : '有分类归属'} · {item.reason} · {ACTION_STATUS_LABELS[item.status]}{item.uncertain ? ' · 暂缓' : ''}{item.excluded ? ' · 已排除' : ''} {item.message}</p>)}
    </details>
    <p className="break-all text-xs text-muted-foreground">完整报告：{plan.reportPath}</p>
  </div>;
}
