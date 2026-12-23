import { BatchPlanPanel } from './BatchPlanPanel.js';
import { EmptyListCleanupPanel } from './EmptyListCleanupPanel.js';
import { ErrorAlert } from "./ErrorAlert.js";
import { Label } from "./components/ui/Label.js";
import { ConfirmationDialog } from "./ConfirmationDialog.js";
import { CheckboxField } from "./CheckboxField.js";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./components/ui/Collapsible.js";
import { useEffect, useId, useRef, useState } from 'react';
import type { GitHubList, ManagementOperation } from '@gh-stars/core';
import { getErrorMessage, request, writeRequest } from './api.js';
import { Button } from './components/ui/button.js';
import { Input } from './components/ui/input.js';
import { Textarea } from './components/ui/textarea.js';
import { ArrowLeft, ListChecks, Trash2 } from 'lucide-react';
import { NAVIGATION_ITEM_CLASS } from './lib/navigation-styles.js';
import { cn } from './lib/utils.js';

interface ListSummary extends GitHubList { count: number; repositoryIds: string[] }
interface Props { lists: GitHubList[]; session: string; onChanged: () => void; onClose: () => void; returnLabel?: string }
export function describeOperation(operation: ManagementOperation, lists: GitHubList[], summaries: ListSummary[]): string {
  if (operation.type === 'create-list') return `新建分类“${operation.list.name}”${operation.list.isPrivate ? '（私有）' : '（公开）'}${operation.list.description ? ` · 描述：“${operation.list.description}”` : ''}`;
  if (operation.type === 'update-list') {
    const changes: string[] = [];
    if (operation.before.name !== operation.after.name) changes.push(`名称“${operation.before.name}” → “${operation.after.name}”`);
    if (operation.before.description !== operation.after.description) changes.push(`描述“${operation.before.description || '无'}” → “${operation.after.description || '无'}”`);
    if (operation.before.isPrivate !== operation.after.isPrivate) changes.push(`可见性${operation.before.isPrivate ? '私有' : '公开'} → ${operation.after.isPrivate ? '私有' : '公开'}`);
    return `修改分类“${operation.before.name}”：${changes.join('；')}`;
  }
  if (operation.type === 'delete-list') return `删除分类“${operation.before.name}”并移出 ${summaries.find((list) => list.id === operation.id)?.count ?? '数量未知'} 个项目的归属`;
  if (operation.type === 'membership') return `调整项目分类：${operation.beforeListIds.map((id) => lists.find((list) => list.id === id)?.name ?? id).join(' / ') || '无'} → ${operation.afterListIds.map((id) => lists.find((list) => list.id === id)?.name ?? id).join(' / ') || '无'}`;
  return '取消 Star';
}
export function ManagementPanel({ lists, session, onChanged, onClose, returnLabel = '返回项目库' }: Props) {
  const [summaries, setSummaries] = useState<ListSummary[]>([]);
  const [pending, setPending] = useState<ManagementOperation[]>([]);
  const [message, setMessage] = useState('');
  const [outcomeMessage, setOutcomeMessage] = useState('');
  const [applying, setApplying] = useState(false);
  const refreshLists = async () => {
    try { setSummaries((await request<{ items: ListSummary[] }>('/api/list-summaries')).items); }
    catch (cause) { setMessage(getErrorMessage(cause)); }
  };
  useEffect(() => { void refreshLists(); }, []);
  const confirm = async () => {
    if (applying || pending.length === 0) return;
    setApplying(true);
    setMessage('');
    try {
      const result = await writeRequest<{ receipts: Array<{ status: string; message: string }> }>('/api/management/apply', session, pending);
      setOutcomeMessage(result.receipts.map((receipt) => receipt.message).join(' '));
      setPending([]);
      onChanged();
      await refreshLists();
    } catch (cause) { setMessage(getErrorMessage(cause)); setOutcomeMessage(''); }
    finally { setApplying(false); }
  };
  const enqueue = (operation: ManagementOperation) => { setMessage(''); setOutcomeMessage(''); setPending([operation]); };
  const [selectedId, setSelectedId] = useState<string | null>(lists[0]?.id ?? null);
  const [listExpanded, setListExpanded] = useState(false);
  const editorPane = useRef<HTMLDivElement>(null);
  const selectedList = lists.find(list => list.id === selectedId) ?? (selectedId ? lists[0] : undefined);
  const selectList = (id: string | null) => {
    setSelectedId(id);
    setListExpanded(false);
    editorPane.current?.focus();
    editorPane.current?.scrollTo(0, 0);
  };
  return <div className="management-panel @container/management">
    <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3 sm:px-6">
      <div className="flex shrink-0 items-center gap-2">
        <Button type="button" onClick={() => selectList(null)}>新建分类</Button>
        <Button type="button" variant="outline" onClick={onClose}><ArrowLeft aria-hidden="true" />{returnLabel}</Button>
      </div>
      <div className="ms-auto min-w-0 text-right"><h2 className="text-xl font-semibold">分类管理</h2><p className="mt-1 text-sm text-muted-foreground">{lists.length} 个 GitHub 分类</p></div>
      <div className="management-tools-jump">
        <Button asChild variant="outline" size="sm"><a href="#category-tools">分类整理工具</a></Button>
      </div>
    </header>
    {message && <p role="status" className="shrink-0 border-b border-border bg-muted/40 px-5 py-3 text-sm sm:px-6">{message}</p>}
    <Collapsible asChild open={listExpanded} onOpenChange={setListExpanded}><div className="management-body" data-list-expanded={listExpanded}>
      <div className="management-list-toggle shrink-0 items-center justify-between gap-3 border-b border-border px-5 py-2">
        <span className="min-w-0 break-words text-sm font-medium">{selectedList?.name ?? '新建分类'}</span>
        <CollapsibleTrigger asChild><Button type="button" variant="ghost">选择分类 {listExpanded ? '−' : '+'}</Button></CollapsibleTrigger>
      </div>
      <CategoryList lists={lists} summaries={summaries} selectedId={selectedList?.id ?? null} onSelect={selectList} onRefresh={() => void refreshLists()} />
      <div ref={editorPane} className="management-editor" tabIndex={-1} role="region" aria-label="分类编辑">
        <div hidden={Boolean(selectedList)} className="mx-auto max-w-2xl"><CreateListForm onPreview={enqueue} /></div>
        {lists.map(list => <div key={list.id} hidden={selectedList?.id !== list.id} className="mx-auto max-w-2xl">
          <h3 className="mb-5 break-words text-lg font-semibold">{list.name}</h3>
          <ListEditor list={list} summary={summaries.find(item => item.id === list.id)} session={session} onChanged={() => { onChanged(); void refreshLists(); }} onOperation={enqueue} />
        </div>)}
      </div>
      <CategoryTools session={session} onChanged={onChanged} />
    </div></Collapsible>
    <ManagementDialog pending={pending} lists={lists} summaries={summaries} message={message} applying={applying} onConfirm={confirm} onClose={() => setPending([])} />
    <ManagementOutcome message={outcomeMessage} />
  </div>;
}

export function ManagementOutcome({ message }: { message: string }) {
  return message ? <p className="management-task-message" role="status">{message}</p> : null;
}

const CATEGORY_TOOLS = [
  { id: 'plans', label: '已保存的分类整理任务', Icon: ListChecks, Panel: BatchPlanPanel },
  { id: 'cleanup', label: '批量清理空分类', Icon: Trash2, Panel: EmptyListCleanupPanel },
] as const;

function CategoryTools({ session, onChanged }: Pick<Props, 'session' | 'onChanged'>) {
  const id = useId();
  const [active, setActive] = useState<(typeof CATEGORY_TOOLS)[number]['id']>('plans');
  const content = useRef<HTMLDivElement>(null);
  return <aside id="category-tools" className="management-tools" tabIndex={-1} aria-label="分类整理工具">
    <header className="management-tools-header">
      <h3>分类整理工具</h3>
      <div className="management-tool-switch" role="group" aria-label="选择分类整理工具">
        {CATEGORY_TOOLS.map(({ id: tool, label, Icon }) => (
          <Button key={tool} type="button" variant="ghost" className="management-tool-button"
            aria-controls={`${id}-${tool}`} aria-pressed={active === tool}
            onClick={() => {
              if (active === tool) return;
              setActive(tool);
              content.current?.scrollTo(0, 0);
            }}>
            <Icon aria-hidden="true" />{label}
          </Button>
        ))}
      </div>
    </header>
    <div ref={content} className="management-tools-content">
      {CATEGORY_TOOLS.map(({ id: tool, Panel }) => (
        <div key={tool} id={`${id}-${tool}`} hidden={active !== tool}>
          <Panel session={session} onChanged={onChanged} />
        </div>
      ))}
    </div>
  </aside>;
}

function CategoryList({ lists, summaries, selectedId, onSelect, onRefresh }: { lists: GitHubList[]; summaries: ListSummary[]; selectedId: string | null; onSelect: (id: string) => void; onRefresh: () => void }) {
  return <CollapsibleContent forceMount asChild><nav className="management-list bg-sidebar text-sidebar-foreground" aria-label="选择要编辑的分类">
    <div className="mb-1 flex flex-wrap items-center justify-between gap-1 ps-3 pe-1"><h3 className="text-xs font-semibold text-muted-foreground">分类列表</h3><Button type="button" variant="ghost" size="sm" className="border-0 px-2 text-xs font-normal text-muted-foreground hover:text-sidebar-foreground" onClick={onRefresh}>查看影响数量</Button></div>
    <ul className="m-0 list-none space-y-0.5 p-0">{lists.map(list => {
      const summary = summaries.find(item => item.id === list.id);
      return <li key={list.id}><Button type="button" variant="ghost" className={cn(NAVIGATION_ITEM_CLASS, "min-h-13 flex-col items-start gap-0.5 py-1.5 pointer-coarse:min-h-13")} aria-pressed={selectedId === list.id} onClick={() => onSelect(list.id)}>
        <span className="w-full min-w-0 break-words font-normal">{list.name}</span>
        <span className="w-full min-w-0 break-words text-xs leading-4 text-muted-foreground">{summary ? `${summary.count} 个项目` : '影响数量待读取'} · {list.isPrivate ? '私有' : '公开'}</span>
      </Button></li>;
    })}</ul>
  </nav></CollapsibleContent>;
}

function CreateListForm({ onPreview }: { onPreview: (operation: ManagementOperation) => void }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  return <form className="grid gap-4" onSubmit={event => { event.preventDefault(); if (!name.trim()) return; onPreview({ type: 'create-list', list: { name: name.trim(), description, isPrivate: false } }); }}>
    <h3 className="text-lg font-semibold">新建分类</h3>
    <p className="text-sm leading-relaxed text-muted-foreground">先预览名称与描述，确认后创建 GitHub 分类。</p>
    <div className="grid gap-1.5"><Label htmlFor="new-list-name" className="text-sm font-medium">新分类名称</Label><Input id="new-list-name" value={name} required maxLength={100} onChange={event => setName(event.target.value)} /></div>
    <div className="grid gap-1.5"><Label htmlFor="new-list-description" className="text-sm font-medium">描述</Label><Input id="new-list-description" value={description} maxLength={2000} onChange={event => setDescription(event.target.value)} /></div>
    <Button type="submit" className="w-fit" disabled={!name.trim()}>预览新建分类</Button>
  </form>;
}

function ManagementDialog({ pending, lists, summaries, message, applying, onConfirm, onClose }: { pending: ManagementOperation[]; lists: GitHubList[]; summaries: ListSummary[]; message: string; applying: boolean; onConfirm: () => Promise<void>; onClose: () => void }) {
  const loadingMessage = pending[0]?.type === 'create-list'
    ? '正在创建 GitHub 分类…'
    : pending[0]?.type === 'delete-list'
      ? '正在删除 GitHub 分类并核对归属…'
      : '正在更新 GitHub 分类信息…';
  return <ConfirmationDialog open={pending.length > 0} onOpenChange={open => { if (!open && !applying) onClose(); }} title="确认分类操作" description="核对以下变化，确认后才会应用到 GitHub。" onConfirm={() => void onConfirm()} destructive={pending.some(operation => operation.type === 'delete-list')} loading={applying} loadingMessage={loadingMessage}>
    {pending.map((operation, index) => <p key={`${operation.type}-${index}`} className="text-sm leading-relaxed">{describeOperation(operation, lists, summaries)}</p>)}
    {pending.some(operation => operation.type === 'delete-list') && <p className="rounded-md bg-muted px-3 py-2 text-sm leading-relaxed">删除分类会移除其所有项目归属，Star、本地资料和备注会保留。</p>}
    {message && <ErrorAlert className="text-sm text-destructive">{message}</ErrorAlert>}
  </ConfirmationDialog>;
}

function ListEditor({ list, summary, session, onChanged, onOperation }: { list: GitHubList; summary?: ListSummary; session: string; onChanged: () => void; onOperation: (operation: ManagementOperation) => void }) {
  const [name, setName] = useState(list.name);
  const [description, setDescription] = useState(list.description);
  const [rule, setRule] = useState(list.rule);
  const [allowDefault, setAllowDefault] = useState(Boolean(list.rulePublic));
  const [message, setMessage] = useState('');
  const saveRule = async () => {
    try { await writeRequest(`/api/lists/${encodeURIComponent(list.id)}/rule`, session, { rule, allowDefault }, 'PUT'); setMessage('本地规则已保存'); onChanged(); }
    catch (cause) { setMessage(getErrorMessage(cause)); }
  };
  const snapshot = { name: list.name, description: list.description, isPrivate: list.isPrivate };
  return <div className="grid min-w-0 gap-5 pb-4">
    <fieldset className="grid min-w-0 gap-3">
      <legend className="mb-3 text-sm font-semibold">GitHub 信息</legend>
      <div className="grid min-w-0 gap-1.5">
        <Label htmlFor={`list-name-${list.id}`} className="text-xs font-medium text-foreground">分类名称</Label>
        <Input id={`list-name-${list.id}`} value={name} maxLength={100} onChange={(event) => setName(event.target.value)} />
      </div>
      <div className="grid min-w-0 gap-1.5">
        <Label htmlFor={`list-description-${list.id}`} className="text-xs font-medium text-foreground">GitHub 描述</Label>
        <Input id={`list-description-${list.id}`} value={description} maxLength={2000} onChange={(event) => setDescription(event.target.value)} />
      </div>
      <Button type="button" variant="outline" className="w-fit whitespace-normal" onClick={() => onOperation({ type: 'update-list', id: list.id, before: snapshot, after: { name, description, isPrivate: list.isPrivate } })} disabled={name.trim() === list.name && description === list.description}>预览修改分类</Button>
    </fieldset>
    <div className="grid min-w-0 gap-2 rounded-lg border border-border bg-muted/40 p-4">
      <div className="grid min-w-0 gap-1.5">
        <Label htmlFor={`list-rule-${list.id}`} className="text-sm font-semibold text-foreground">本地分类规则</Label>
        <p id={`list-rule-hint-${list.id}`} className="m-0 text-xs leading-relaxed text-muted-foreground">独立保存在本机，不会改写 GitHub 分类描述。</p>
        <Textarea id={`list-rule-${list.id}`} rows={3} maxLength={6000} value={rule} onChange={(event) => setRule(event.target.value)} placeholder="收什么、不收什么、示例项目" aria-describedby={`list-rule-hint-${list.id}`} />
      </div>
      <CheckboxField className="text-xs" checked={allowDefault} onCheckedChange={setAllowDefault}>允许 Agent 默认读取此规则</CheckboxField>
      <Button type="button" variant="secondary" className="w-fit whitespace-normal" onClick={() => void saveRule()}>保存本地规则</Button>
      <p role="status" className="m-0 text-xs leading-relaxed text-muted-foreground">{message}</p>
    </div>
    <div className="border-t border-border pt-4">
      <Button type="button" variant="destructive" className="max-w-full whitespace-normal" disabled={!summary} onClick={() => summary && onOperation({ type: 'delete-list', id: list.id, before: snapshot, beforeRepositoryIds: summary.repositoryIds })}>预览删除分类 · {summary?.count ?? '读取中'} 项</Button>
    </div>
  </div>;
}
