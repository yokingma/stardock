import { useEffect, useState } from 'react';
import type { presentEmptyListCleanupPlan } from '@gh-stars/core';
import { getErrorMessage, request, writeRequest } from './api.js';
import { Button } from './components/ui/button.js';
import { CheckboxField } from './CheckboxField.js';
import { ConfirmationDialog } from './ConfirmationDialog.js';
import { ErrorAlert } from './ErrorAlert.js';
import { RefreshCw } from 'lucide-react';
import { useTaskExecution } from './use-task-execution.js';

const MAX_SELECTED_LISTS = 100;
const ACTION_STATUS_LABELS: Record<string, string> = {
  pending: '待执行', running: '执行中', applied: '已完成', conflict: '需核对', failed: '失败', unknown: '结果待核实', skipped: '已跳过',
};
export type EmptyListCleanupPreviewPlan = ReturnType<typeof presentEmptyListCleanupPlan>;
interface Candidate {
  id: string;
  name: string;
  isPrivate: boolean;
  memberCount: number | null;
  canDelete: boolean;
  reason: string | null;
  snapshotAt: string | null;
}
interface CandidateResponse { items: Candidate[]; cachedAt: string | null; latestSyncState: string | null }
interface Props { session: string; onChanged: () => void }
type Scope = { includePrivate: boolean; includeNotes: boolean };
interface CleanupResult { plan: EmptyListCleanupPreviewPlan; receipts: Array<{ status: string }>; exportError?: string | null }

export function EmptyListCleanupPanel({ session, onChanged }: Props) {
  const [scope, setScope] = useState<Scope>({ includePrivate: false, includeNotes: false });
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [membershipSnapshotAt, setMembershipSnapshotAt] = useState<string | null>(null);
  const [latestSyncState, setLatestSyncState] = useState<string | null>(null);
  const [plans, setPlans] = useState<EmptyListCleanupPreviewPlan[]>([]);
  const [selectedCandidateIds, setSelectedCandidateIds] = useState<string[]>([]);
  const [selectedActionIds, setSelectedActionIds] = useState<string[]>([]);
  const [selectedPlanId, setSelectedPlanId] = useState('');
  const [refreshVersion, setRefreshVersion] = useState(0);
  const selectedPlan = plans.find((plan) => plan.id === selectedPlanId);
  const task = useTaskExecution({
    execute: (confirm) => selectedPlan ? executeCleanup(selectedPlan, session, scope, confirm) : Promise.reject(new Error('未选择清理任务。')),
    onResult: (result) => {
      setPlans((current) => current.map((plan) => plan.id === result.plan.id ? result.plan : plan));
      setSelectedActionIds(result.plan.actions.map((action) => action.id));
      setRefreshVersion((version) => version + 1);
    },
    onChanged, confirmActivity: '正在核对成员并清理空分类…', resumeActivity: '正在继续已授权的清理任务…',
  });
  const { busy, setBusy, activity, setActivity, message, setMessage, confirming, setConfirming, execute } = task;

  useEffect(() => {
    let active = true;
    const query = new URLSearchParams({ includePrivate: String(scope.includePrivate), includeNotes: String(scope.includeNotes) });
    void Promise.all([
      request<CandidateResponse>(`/api/empty-list-cleanup-candidates?${query}`),
      request<{ items: EmptyListCleanupPreviewPlan[] }>(`/api/empty-list-cleanups?${query}`),
    ]).then(([candidateResult, planResult]) => {
      if (!active) return;
      setCandidates(candidateResult.items);
      setMembershipSnapshotAt(candidateResult.cachedAt);
      setLatestSyncState(candidateResult.latestSyncState);
      setPlans(planResult.items);
      setSelectedPlanId((current) => planResult.items.some((plan) => plan.id === current) ? current : planResult.items[0]?.id ?? '');
      setSelectedCandidateIds([]);
    }).catch((cause: unknown) => {
      if (active) setMessage(getErrorMessage(cause));
    });
    return () => { active = false; };
  }, [scope.includePrivate, scope.includeNotes, refreshVersion]);

  useEffect(() => {
    setSelectedActionIds(selectedPlan?.actions.map((action) => action.id) ?? []);
  }, [selectedPlanId, selectedPlan?.version]);

  const toggleId = (ids: string[], id: string, checked: boolean) =>
    checked ? [...new Set([...ids, id])] : ids.filter((value) => value !== id);

  const createPlan = async () => {
    if (busy || selectedCandidateIds.length === 0) return;
    setBusy(true);
    setActivity('正在生成空分类清理预览…');
    setMessage('');
    try {
      const plan = await writeRequest<EmptyListCleanupPreviewPlan>('/api/empty-list-cleanups', session, {
        kind: 'empty-list-cleanup', listIds: selectedCandidateIds, reason: 'Clean up selected empty categories', ...scope,
      });
      setPlans((current) => [plan, ...current.filter((item) => item.id !== plan.id)]);
      setSelectedPlanId(plan.id);
      setSelectedActionIds(plan.actions.map((action) => action.id));
      setSelectedCandidateIds([]);
    } catch (cause) { setMessage(getErrorMessage(cause)); }
    finally { setBusy(false); setActivity(''); }
  };

  const saveSelection = async () => {
    if (!selectedPlan || busy || selectedActionIds.length === 0) return;
    setBusy(true);
    setActivity('正在保存所选分类范围…');
    setMessage('');
    try {
      const selected = new Set(selectedActionIds);
      const plan = await writeRequest<EmptyListCleanupPreviewPlan>(
        `/api/empty-list-cleanups/${encodeURIComponent(selectedPlan.id)}`,
        session,
        { version: selectedPlan.version, listIds: selectedPlan.actions.filter((action) => selected.has(action.id)).map((action) => action.listId), ...scope },
        'PUT',
      );
      setPlans((current) => current.map((item) => item.id === plan.id ? plan : item));
      setSelectedActionIds(plan.actions.map((action) => action.id));
    } catch (cause) { setMessage(getErrorMessage(cause)); }
    finally { setBusy(false); setActivity(''); }
  };


  const canEditSelection = Boolean(selectedPlan?.status === 'draft');
  const hasUnsavedSelection = Boolean(selectedPlan && !sameIds(selectedActionIds, selectedPlan.actions.map((action) => action.id)));
  return <section aria-label="批量清理空分类">
    <div className="management-task-toolbar">
      <div className="management-scope-options">
        <CheckboxField className="management-scope-option" disabled={busy} checked={scope.includePrivate} onCheckedChange={(includePrivate) => { setScope({ ...scope, includePrivate }); setSelectedPlanId(''); }}>本次允许私有分类</CheckboxField>
        <CheckboxField className="management-scope-option" disabled={busy} checked={scope.includeNotes} onCheckedChange={(includeNotes) => { setScope({ ...scope, includeNotes }); setSelectedPlanId(''); }}>本次允许个人备注范围</CheckboxField>
      </div>
      <Button variant="outline" size="sm" onClick={() => setRefreshVersion((version) => version + 1)} disabled={busy}><RefreshCw aria-hidden="true" />刷新候选与任务</Button>
    </div>
    <div className="management-cleanup-grid">
      <section className="management-subsection management-candidate-section" aria-label="选择待清理分类">
        <div className="management-subsection-heading"><h3>选择空分类</h3><span>{selectedCandidateIds.length} 已选 / {candidates.length} 个候选</span></div>
        <p className="management-source-note">成员数量依据最近完整快照：{membershipSnapshotAt ?? '暂无完整快照'} · 最近同步：{syncStateLabel(latestSyncState)}</p>
        <div className="management-candidate-list">{candidates.map((candidate) => <CheckboxField
          className="management-candidate-option"
          key={candidate.id}
          disabled={busy || (!candidate.canDelete && !selectedCandidateIds.includes(candidate.id)) || (!selectedCandidateIds.includes(candidate.id) && selectedCandidateIds.length >= MAX_SELECTED_LISTS)}
          checked={selectedCandidateIds.includes(candidate.id)}
          onCheckedChange={(checked) => setSelectedCandidateIds((current) => toggleId(current, candidate.id, checked))}
        >
          <span className="management-candidate-copy"><span className="management-candidate-name">{candidate.name}</span><span className="management-candidate-meta">{candidate.memberCount === null ? '成员数未知' : `${candidate.memberCount} 个成员`}{candidate.reason ? ` · ${candidate.reason}` : ''}</span></span>
        </CheckboxField>)}</div>
        {candidates.length === 0 && <p className="management-empty-hint">当前没有可清理的空分类。</p>}
        <Button className="w-fit" onClick={() => void createPlan()} disabled={busy || selectedCandidateIds.length === 0}>预览所选分类</Button>
        {selectedCandidateIds.length >= MAX_SELECTED_LISTS && <p className="management-source-note">每次最多选择 {MAX_SELECTED_LISTS} 个分类。</p>}
      </section>
      <div className="management-cleanup-aside">
        {plans.length > 0 && <section className="management-subsection" aria-label="已保存的清理任务">
          <div className="management-subsection-heading"><h3>已保存的清理任务</h3><span>{plans.length} 个</span></div>
          <div className="management-plan-options">{plans.map((plan) => <Button key={plan.id} variant="outline" className="management-plan-option h-auto whitespace-normal" aria-pressed={selectedPlanId === plan.id} disabled={busy} onClick={() => setSelectedPlanId(plan.id)}>
            <span className="min-w-0 flex-1"><span className="management-plan-name">{plan.reason}</span><span className="management-plan-meta">{plan.summary.selectedCount} 个分类 · 未完成 {plan.authorization.pendingActionIds.length}</span></span>
            <span aria-hidden="true">›</span>
          </Button>)}</div>
        </section>}
        {selectedPlan && <section className="management-task-detail" aria-label="清理任务预览">
          <div className="management-subsection-heading"><h3>任务预览</h3><span className="management-detail-status">{canEditSelection ? '可调整范围' : '已锁定'}</span></div>
          <div className="management-cleanup-summary">
            <p>{selectedPlan.summary.selectedCount} 个分类 · 总成员数：{selectedPlan.summary.totalMemberCount}</p>
            <p>成员快照：{selectedPlan.membershipSnapshotAt ?? '无完整快照'} · 执行前会重新读取成员。</p>
          </div>
          <div className="management-action-list" aria-label="清理分类任务项">{selectedPlan.actions.map((action) => canEditSelection ? <CheckboxField
            className="management-candidate-option"
            key={action.id}
            disabled={busy}
            checked={selectedActionIds.includes(action.id)}
            onCheckedChange={(checked) => setSelectedActionIds((current) => toggleId(current, action.id, checked))}
          >
            <span className="management-candidate-copy"><span className="management-candidate-name">{action.name}</span><span className="management-candidate-meta">{action.memberCount} 个成员 · {ACTION_STATUS_LABELS[action.status] ?? action.status}</span></span>
          </CheckboxField> : <div className="management-action-item" key={action.id}>
            <span className="management-candidate-name">{action.name}</span>
            <span className="management-candidate-meta">{action.memberCount} 个成员 · {ACTION_STATUS_LABELS[action.status] ?? action.status}{action.message ? ` · ${action.message}` : ''}</span>
          </div>)}</div>
          <div className="flex flex-wrap gap-2">
            {canEditSelection && <Button variant="outline" onClick={() => void saveSelection()} disabled={busy || !hasUnsavedSelection || selectedActionIds.length === 0}>保存所选范围</Button>}
            {canEditSelection && <Button onClick={() => setConfirming(true)} disabled={busy || selectedPlan.actions.length === 0 || hasUnsavedSelection}>一次确认并执行</Button>}
            {selectedPlan.authorization.canResume && selectedPlan.authorization.pendingActionIds.length > 0 && <Button variant="outline" onClick={() => void execute(false)} disabled={busy}>继续已授权未完成项</Button>}
          </div>
          <ConfirmationDialog open={confirming} onOpenChange={open => { if (!busy) setConfirming(open); }} title="确认批量清理空分类" description="一次确认以下分类；执行前逐个核对当前成员。仍有成员或无法完整读取成员时会保留该分类。" confirmLabel="确认并执行" destructive disabled={busy} loading={busy} loadingMessage={activity} onConfirm={() => void execute(true)}>
            <EmptyListCleanupPreview plan={selectedPlan} />
            <p className="rounded-md bg-muted px-3 py-2 text-sm leading-relaxed">删除 GitHub 分类不会取消 Star，也会保留本地标签和备注。</p>
            {message && <ErrorAlert>{message}</ErrorAlert>}
          </ConfirmationDialog>
        </section>}
      </div>
    </div>
    {activity && !confirming && <p className="management-task-message" role="status" aria-busy="true">{activity}</p>}
    {message && <p className="management-task-message" role="status">{message}</p>}
  </section>;
}

export function EmptyListCleanupPreview({ plan }: { plan: EmptyListCleanupPreviewPlan }) {
  return <div className="grid gap-2 text-sm">
    <p>{plan.summary.selectedCount} 个分类 · 总成员数：{plan.summary.totalMemberCount}</p>
    <p className="text-xs text-muted-foreground">成员快照：{plan.membershipSnapshotAt ?? '无完整快照'} · 执行前会重新读取成员。</p>
    {plan.actions.map((action) => <p key={action.id} className="break-words">{action.name} · {action.memberCount} 个成员 · {ACTION_STATUS_LABELS[action.status] ?? action.status}{action.message ? ` · ${action.message}` : ''}</p>)}
  </div>;
}

async function executeCleanup(plan: EmptyListCleanupPreviewPlan, session: string, scope: Scope, confirm: boolean): Promise<CleanupResult> {
  const path = `/api/empty-list-cleanups/${encodeURIComponent(plan.id)}`;
  const input = { ...scope, version: plan.version };
  if (!confirm) return writeRequest<CleanupResult>(`${path}/resume`, session, input);
  const confirmation = await writeRequest<{ confirmationToken: string }>(`${path}/confirm`, session, {
    ...input,
    actionIds: plan.actions.map((action) => action.id),
    deleteConfirmed: true,
  });
  return writeRequest<CleanupResult>(`${path}/apply`, session, { ...input, confirmationToken: confirmation.confirmationToken });
}

function sameIds(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((id) => right.includes(id));
}

function syncStateLabel(state: string | null): string {
  if (state === 'complete') return '已完成';
  if (state === 'running') return '进行中';
  if (state === 'failed') return '失败';
  if (state === 'interrupted') return '已中断';
  return '尚无记录';
}
