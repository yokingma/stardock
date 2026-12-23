import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openStore, readAgentMaterials, WorkbenchError, type ManagementRemote } from '@gh-stars/core';
import { createApp } from './app.js';
import { createGitHubManagement } from './management-github.js';

const ORIGIN = 'http://127.0.0.1:4318';

it('returns exact List membership counts and rejects malformed management input before remote calls', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'management-routes-'));
  const store = openStore(join(directory, 'stars.sqlite'));
  try {
    store.bindAccount({id:'U_1',login:'owner'});
    const run = store.beginSync();
    for (const id of ['R_1', 'R_2']) store.saveRepository({
      id, nameWithOwner: `owner/${id}`, url: `https://github.com/owner/${id}`,
      description: '', topics: [], language: '', isPrivate: false, isArchived: false,
      pushedAt: null, updatedAt: 'v1', starredAt: 'v1',
    }, run);
    store.saveLists([
      { id: 'L_1', name: 'One', description: '', isPrivate: false },
      { id: 'L_2', name: 'Two', description: '', isPrivate: false },
    ]);
    store.saveMemberships('L_1', ['R_1', 'R_2']);
    store.saveMemberships('L_2', ['R_2']);
    let remoteReads = 0;
    const management: ManagementRemote = {
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(await Promise.all(repositories.map(async (repository) => {
        const state = await management.getRepositoryState(repository);
        return [repository.id, listIds ? { ...state, listIds: state.listIds.filter((id) => listIds.includes(id)) } : state];
      }))),
      getAccount: async () => { remoteReads += 1; return { id: 'U_1', login: 'owner' }; },
      getLists: async () => [],
      getListRepositoryIds: async () => [],
      getRepositoryState: async () => ({ starred: true, listIds: ['L_1'] }),
      setRepositoryLists: async () => undefined,
      unstar: async () => undefined,
      createList: async (input) => ({ ...input, id: 'L_3', rule: '' }),
      updateList: async (id, input) => ({ ...input, id, rule: '' }),
      deleteList: async () => undefined,
      getList: async () => null,
    };
    const app = createApp({ store, origin: ORIGIN, materials: join(directory, 'public'), synchronize: async () => ({state:'complete'}), management });
    const session = (await (await app.request(`${ORIGIN}/api/bootstrap`)).json() as { session: string }).session;
    expect(await (await app.request(`${ORIGIN}/api/list-summaries`)).json()).toMatchObject({ items: [
      { id: 'L_1', count: 2, repositoryIds: ['R_1', 'R_2'] },
      { id: 'L_2', count: 1, repositoryIds: ['R_2'] },
    ] });
    const response = await app.request(`${ORIGIN}/api/management/apply`, {
      method: 'POST',
      headers: { Origin: ORIGIN, 'X-Workbench-Session': session, 'Content-Type': 'application/json' },
      body: JSON.stringify([{ type: 'membership', repositoryId: 'R_1', beforeListIds: ['L_1', 'L_1'], afterListIds: [] }]),
    });
    expect(response.status).toBe(400);
    expect(remoteReads).toBe(0);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('rejects management writes without the local session token', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'management-session-'));
  const store = openStore(join(directory, 'stars.sqlite'));
  try {
    let remoteReads = 0;
    const management: ManagementRemote = {
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(await Promise.all(repositories.map(async (repository) => {
        const state = await management.getRepositoryState(repository);
        return [repository.id, listIds ? { ...state, listIds: state.listIds.filter((id) => listIds.includes(id)) } : state];
      }))),
      getAccount: async () => { remoteReads += 1; return { id: 'U_1', login: 'owner' }; },
      getLists: async () => [],
      getListRepositoryIds: async () => [],
      getRepositoryState: async () => ({ starred: true, listIds: [] }),
      setRepositoryLists: async () => undefined,
      unstar: async () => undefined,
      createList: async (input) => ({ ...input, id: 'L_1', rule: '' }),
      updateList: async (id, input) => ({ ...input, id, rule: '' }),
      deleteList: async () => undefined,
      getList: async () => null,
    };
    const app = createApp({ store, origin: ORIGIN, materials: join(directory, 'public'), synchronize: async () => ({state:'complete'}), management });
    const response = await app.request(`${ORIGIN}/api/management/apply`, {
      method: 'POST',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify([{ type: 'create-list', list: { name: 'Temporary', description: '', isPrivate: false } }]),
    });
    expect(response.status).toBe(403);
    expect(remoteReads).toBe(0);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('removes a deleted category from bootstrap and keeps it deleted after reopening the store', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'management-delete-list-'));
  const database = join(directory, 'stars.sqlite');
  let store = openStore(database);
  try {
    store.bindAccount({ id: 'U_1', login: 'owner' });
    const list = { id: 'L_DELETE', name: 'Temporary', description: '', isPrivate: false, rule: '' };
    store.saveLists([list]);
    let remoteList: typeof list | null = list;
    const management: ManagementRemote = {
      getAccount: async () => ({ id: 'U_1', login: 'owner' }),
      getLists: async () => remoteList ? [remoteList] : [],
      getListRepositoryIds: async () => [],
      getRepositoryState: async () => ({ starred: true, listIds: [] }),
      getRepositoryStates: async () => ({}),
      setRepositoryLists: async () => undefined,
      unstar: async () => undefined,
      createList: async (input) => ({ ...input, id: 'L_NEW', rule: '' }),
      updateList: async (id, input) => ({ ...input, id, rule: '' }),
      deleteList: async () => { remoteList = null; },
      getList: async () => remoteList,
    };
    const app = createApp({ store, origin: ORIGIN, materials: join(directory, 'public'), synchronize: async () => undefined, management });
    const session = (await (await app.request(`${ORIGIN}/api/bootstrap`)).json() as { session: string }).session;
    const response = await app.request(`${ORIGIN}/api/management/apply`, {
      method: 'POST',
      headers: { Origin: ORIGIN, 'X-Workbench-Session': session, 'Content-Type': 'application/json' },
      body: JSON.stringify([{ type: 'delete-list', id: list.id, before: { name: list.name, description: list.description, isPrivate: list.isPrivate }, beforeRepositoryIds: [] }]),
    });
    expect(await response.json()).toMatchObject({ receipts: [{ status: 'applied' }] });
    expect(await (await app.request(`${ORIGIN}/api/bootstrap`)).json()).toMatchObject({ lists: [] });
    store.close();
    store = openStore(database);
    expect(store.getLists()).toEqual([]);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it.each(['absent', 'present', 'unavailable'] as const)('reconciles a lost delete response with remote category state %s', async (state) => {
  const directory = mkdtempSync(join(tmpdir(), 'management-delete-lost-response-'));
  const database = join(directory, 'stars.sqlite');
  let store = openStore(database);
  try {
    store.bindAccount({ id: 'U_1', login: 'owner' });
    const list = { id: 'L_DELETE_UNKNOWN', name: 'Temporary', description: '', isPrivate: false, rule: '' };
    store.saveLists([list]);
    let remoteList: typeof list | null = list;
    let listReads = 0;
    let deletes = 0;
    const management: ManagementRemote = {
      getAccount: async () => ({ id: 'U_1', login: 'owner' }),
      getLists: async () => remoteList ? [remoteList] : [],
      getListRepositoryIds: async () => [],
      getRepositoryState: async () => ({ starred: true, listIds: [] }),
      getRepositoryStates: async () => ({}),
      setRepositoryLists: async () => undefined,
      unstar: async () => undefined,
      createList: async (input) => ({ ...input, id: 'L_NEW', rule: '' }),
      updateList: async (id, input) => ({ ...input, id, rule: '' }),
      deleteList: async () => {
        deletes += 1;
        if (state !== 'present') remoteList = null;
        throw new WorkbenchError('GITHUB_NETWORK_ERROR', 'The response was lost after GitHub applied the deletion.');
      },
      getList: async () => {
        listReads += 1;
        if (listReads > 1 && state === 'unavailable') throw new WorkbenchError('GITHUB_NETWORK_ERROR', 'Verification is unavailable.');
        return remoteList;
      },
    };
    const app = createApp({ store, origin: ORIGIN, materials: join(directory, 'public'), synchronize: async () => undefined, management });
    const session = (await (await app.request(`${ORIGIN}/api/bootstrap`)).json() as { session: string }).session;
    const response = await app.request(`${ORIGIN}/api/management/apply`, {
      method: 'POST',
      headers: { Origin: ORIGIN, 'X-Workbench-Session': session, 'Content-Type': 'application/json' },
      body: JSON.stringify([{ type: 'delete-list', id: list.id, before: { name: list.name, description: list.description, isPrivate: list.isPrivate }, beforeRepositoryIds: [] }]),
    });

    const expectedLists = state === 'absent' ? [] : [list];
    const expectedStoredLists = state === 'absent' ? [] : [{ ...list, rule: '', rulePublic: false }];
    expect(await response.json()).toMatchObject({ receipts: [{ status: state === 'absent' ? 'applied' : 'unknown' }] });
    expect(listReads).toBe(2);
    expect(deletes).toBe(1);
    expect(await (await app.request(`${ORIGIN}/api/bootstrap`)).json()).toMatchObject({ lists: expectedLists });
    store.close();
    store = openStore(database);
    expect(store.getLists()).toEqual(expectedStoredLists);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('removes a locally cached category when GitHub confirms it is already absent', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'management-delete-already-absent-'));
  const database = join(directory, 'stars.sqlite');
  const store = openStore(database);
  try {
    store.bindAccount({ id: 'U_1', login: 'owner' });
    const list = { id: 'L_ALREADY_DELETED', name: 'Temporary', description: '', isPrivate: false, rule: '' };
    store.saveLists([list]);
    let deleteCalls = 0;
    const management = createGitHubManagement(async (args) => {
      const query = args.find((argument) => argument.startsWith('query='))?.slice('query='.length) ?? '';
      if (query.includes('viewer { id login }')) return { data: { viewer: { id: 'U_1', login: 'owner' } } };
      if (query.includes('node(id:$id)'))
        throw new WorkbenchError('GITHUB_REQUEST_FAILED', 'GitHub request failed; check authentication, network and rate limits.');
      if (query.includes('lists(first:100'))
        return { data: { viewer: { lists: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } } };
      if (query.startsWith('mutation')) deleteCalls += 1;
      throw new Error(`Unexpected GitHub query: ${query}`);
    });
    const app = createApp({ store, origin: ORIGIN, materials: join(directory, 'public'), synchronize: async () => undefined, management });
    const session = (await (await app.request(`${ORIGIN}/api/bootstrap`)).json() as { session: string }).session;
    const response = await app.request(`${ORIGIN}/api/management/apply`, {
      method: 'POST',
      headers: { Origin: ORIGIN, 'X-Workbench-Session': session, 'Content-Type': 'application/json' },
      body: JSON.stringify([{ type: 'delete-list', id: list.id, before: { name: list.name, description: list.description, isPrivate: list.isPrivate }, beforeRepositoryIds: [] }]),
    });

    expect(await response.json()).toMatchObject({ receipts: [{ status: 'applied' }] });
    expect(deleteCalls).toBe(0);
    expect(await (await app.request(`${ORIGIN}/api/bootstrap`)).json()).toMatchObject({ lists: [] });
    expect(store.getLists()).toEqual([]);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('persists a membership plan, requires an exact confirmation, and preserves existing memberships', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'membership-plan-'));
  const store = openStore(join(directory, 'stars.sqlite'));
  try {
    store.bindAccount({id:'U_1',login:'owner'});
    const run = store.beginSync();
    store.saveRepository({ id: 'R_1', nameWithOwner: 'owner/tool', url: 'https://github.com/owner/tool', description: '', topics: [], language: 'TypeScript', isPrivate: false, isArchived: false, pushedAt: null, updatedAt: 'v1', starredAt: 'v1' }, run);
    store.saveLists([
      { id: 'L_A', name: 'Existing', description: '', isPrivate: false },
      { id: 'L_B', name: 'New', description: '', isPrivate: false },
    ]);
    store.saveMemberships('L_A', ['R_1']);
    let remoteIds = ['L_A'];
    let writes = 0;
    const management: ManagementRemote = {
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(await Promise.all(repositories.map(async (repository) => {
        const state = await management.getRepositoryState(repository);
        return [repository.id, listIds ? { ...state, listIds: state.listIds.filter((id) => listIds.includes(id)) } : state];
      }))),
      getAccount: async () => ({ id: 'U_1', login: 'owner' }),
      getLists: async () => store.getLists(),
      getListRepositoryIds: async () => ['R_1'],
      getRepositoryState: async () => ({ starred: true, listIds: remoteIds }),
      setRepositoryLists: async (_repository, listIds) => { writes += 1; remoteIds = listIds; },
      unstar: async () => undefined,
      createList: async (input) => ({ ...input, id: 'L_C', rule: '' }),
      updateList: async (id, input) => ({ ...input, id, rule: '' }),
      deleteList: async () => undefined,
      getList: async () => null,
    };
    const app = createApp({ store, origin: ORIGIN, materials: join(directory, 'public'), synchronize: async () => { throw new Error('Full synchronization must not run during management'); }, management });
    const session = (await (await app.request(`${ORIGIN}/api/bootstrap`)).json() as { session: string }).session;
    const headers = { Origin: ORIGIN, 'X-Workbench-Session': session, 'Content-Type': 'application/json' };
    const created = await app.request(`${ORIGIN}/api/plans`, { method: 'POST', headers, body: JSON.stringify({ repositoryId: 'R_1', contextId: readAgentMaterials(store,{ids:['R_1']}).items[0].contextId, afterListIds: ['L_A','L_B'], reason: 'Keep existing and add tools.' }) });
    expect(created.status).toBe(201);
    const plan = await created.json() as { id: string; version: number; actions: Array<{ id: string; beforeListIds: string[]; afterListIds: string[] }> };
    expect(plan.actions[0]).toMatchObject({ beforeListIds: ['L_A'], afterListIds: ['L_A', 'L_B'] });
    expect(writes).toBe(0);

    const confirmed = await app.request(`${ORIGIN}/api/plans/${plan.id}/confirm`, { method: 'POST', headers, body: JSON.stringify({ version: 1, actionIds: [plan.actions[0].beforeListIds.join('-')] }) });
    expect(confirmed.status).toBe(400);
    const confirmation = await app.request(`${ORIGIN}/api/plans/${plan.id}/confirm`, { method: 'POST', headers, body: JSON.stringify({ version: 1, actionIds: [plan.actions[0].id] }) });
    expect(confirmation.status).toBe(200);
    const token = (await confirmation.json() as { version: 1, confirmationToken: string }).confirmationToken;
    expect(writes).toBe(0);

    store.saveRepository({ ...store.requireRepository('R_1'), updatedAt: 'metadata-only' }, run);
    const applied = await app.request(`${ORIGIN}/api/plans/${plan.id}/apply`, { method: 'POST', headers, body: JSON.stringify({ version: 1, confirmationToken: token }) });
    expect(applied.status).toBe(200);
    expect((await applied.json() as { plan: { status: string; actions: Array<{ status: string }> } }).plan).toMatchObject({ status: 'complete', actions: [{ status: 'applied' }] });
    expect(writes).toBe(1);
    expect(store.requireRepository('R_1').listIds).toEqual(['L_A', 'L_B']);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('invalidates a plan confirmation when the plan is edited', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'membership-plan-edit-'));
  const store = openStore(join(directory, 'stars.sqlite'));
  try {
    store.bindAccount({id:'U_1',login:'owner'});
    const run = store.beginSync();
    store.saveRepository({ id: 'R_1', nameWithOwner: 'owner/tool', url: 'https://github.com/owner/tool', description: '', topics: [], language: '', isPrivate: false, isArchived: false, pushedAt: null, updatedAt: 'v1', starredAt: 'v1' }, run);
    store.saveLists([{ id: 'L_A', name: 'A', description: '', isPrivate: false }, { id: 'L_B', name: 'B', description: '', isPrivate: false }]);
    store.saveMemberships('L_A', ['R_1']);
    const app = createApp({ store, origin: ORIGIN, materials: join(directory, 'public'), synchronize: async () => ({state:'complete'}) });
    const session = (await (await app.request(`${ORIGIN}/api/bootstrap`)).json() as { session: string }).session;
    const headers = { Origin: ORIGIN, 'X-Workbench-Session': session, 'Content-Type': 'application/json' };
    const created = await app.request(`${ORIGIN}/api/plans`, { method: 'POST', headers, body: JSON.stringify({ repositoryId: 'R_1', contextId: readAgentMaterials(store,{ids:['R_1']}).items[0].contextId, afterListIds: ['L_A','L_B'], reason: 'Add B.' }) });
    const plan = await created.json() as { id: string; actions: Array<{ id: string }> };
    const confirmed = await app.request(`${ORIGIN}/api/plans/${plan.id}/confirm`, { method: 'POST', headers, body: JSON.stringify({ version: 1, actionIds: [plan.actions[0].id] }) });
    expect(confirmed.status).toBe(200);
    const token = (await confirmed.json() as { version: 1, confirmationToken: string }).confirmationToken;
    const edited = await app.request(`${ORIGIN}/api/plans/${plan.id}`, { method: 'PUT', headers, body: JSON.stringify({ version: 1, contextId: readAgentMaterials(store,{ids:['R_1']}).items[0].contextId, afterListIds: ['L_A'], reason: 'Keep A only.' }) });
    expect(edited.status).toBe(200);
    const applied = await app.request(`${ORIGIN}/api/plans/${plan.id}/apply`, { method: 'POST', headers, body: JSON.stringify({ version: 1, confirmationToken: token }) });
    expect(applied.status).toBe(400);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('authenticates runtime identity and serializes duplicate plan applications', async () => {
 const directory=mkdtempSync(join(tmpdir(),'plan-concurrent-')); const store=openStore(join(directory,'db'));
 try {
  store.bindAccount({id:'U1',login:'owner'});
  store.saveRepository({id:'R1',nameWithOwner:'owner/tool',url:'https://github.com/owner/tool',description:'tool',topics:[],language:'TS',isPrivate:false,isArchived:false,pushedAt:null,updatedAt:'v1',starredAt:'v1'},store.beginSync());
  store.saveLists([{id:'A',name:'A',description:'',isPrivate:false}]);
  let ids:string[]=[]; let writes=0;
  const management:ManagementRemote={
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(await Promise.all(repositories.map(async (repository) => {
        const state = await management.getRepositoryState(repository);
        return [repository.id, listIds ? { ...state, listIds: state.listIds.filter((id) => listIds.includes(id)) } : state];
      }))),getAccount:async()=>({id:'U1',login:'owner'}),getLists:async()=>store.getLists(),getRepositoryState:async()=>({starred:true,listIds:ids}),setRepositoryLists:async(_r,next)=>{writes++;ids=next;},getListRepositoryIds:async()=>[],unstar:async()=>undefined,createList:async()=>{throw Error('unexpected');},updateList:async()=>{throw Error('unexpected');},deleteList:async()=>undefined,getList:async()=>null};
  const app=createApp({store,origin:ORIGIN,materials:join(directory,'public'),synchronize:async()=>({state:'complete'}),management,runtimeId:'local-runtime'});
  expect((await app.request(`${ORIGIN}/api/runtime`)).status).toBe(403);
  expect(await (await app.request(`${ORIGIN}/api/runtime`,{headers:{'X-Workbench-Runtime':'local-runtime'}})).json()).toEqual({instanceId:'local-runtime'});
  const session=(await (await app.request(`${ORIGIN}/api/bootstrap`)).json() as {session:string}).session;
  const headers={Origin:ORIGIN,'X-Workbench-Session':session,'Content-Type':'application/json'};
  const contextId=readAgentMaterials(store,{ids:['R1']}).items[0].contextId;
  const create=await app.request(`${ORIGIN}/api/plans`,{method:'POST',headers,body:JSON.stringify({repositoryId:'R1',contextId,afterListIds:['A'],reason:'Tools'})});
  const plan=await create.json() as {id:string;actions:{id:string}[]};
  const confirmation=await app.request(`${ORIGIN}/api/plans/${plan.id}/confirm`,{method:'POST',headers,body:JSON.stringify({version:1,actionIds:[plan.actions[0].id]})});
  const {confirmationToken}=await confirmation.json() as {confirmationToken:string};
  const request=()=>app.request(`${ORIGIN}/api/plans/${plan.id}/apply`,{method:'POST',headers,body:JSON.stringify({version:1,confirmationToken})});
  const results=await Promise.all([request(),request()]);
  expect(results.map(r=>r.status).sort()).toEqual([200,400]); expect(writes).toBe(1);
 } finally {store.close();rmSync(directory,{recursive:true,force:true});}
});

it('hides stale plans after a repository becomes private or access becomes unknown', async () => {
 const directory=mkdtempSync(join(tmpdir(),'plan-current-scope-')); const store=openStore(join(directory,'db'));
 try {
  store.bindAccount({id:'U1',login:'owner'});
  const run=store.beginSync(); store.saveRepository({id:'R1',nameWithOwner:'owner/tool',url:'https://github.com/owner/tool',description:'public details',topics:[],language:'TS',isPrivate:false,isArchived:false,pushedAt:null,updatedAt:'v1',starredAt:'v1'},run);
  store.saveLists([{id:'A',name:'A',description:'',isPrivate:false}]);
  const app=createApp({store,origin:ORIGIN,materials:join(directory,'public'),synchronize:async()=>({state:'complete'})});
  const session=(await (await app.request(`${ORIGIN}/api/bootstrap`)).json() as {session:string}).session;
  const headers={Origin:ORIGIN,'X-Workbench-Session':session,'Content-Type':'application/json'};
  const contextId=readAgentMaterials(store,{ids:['R1']}).items[0].contextId;
  const created=await app.request(`${ORIGIN}/api/plans`,{method:'POST',headers,body:JSON.stringify({repositoryId:'R1',contextId,afterListIds:['A'],reason:'public reason'})});
  const plan=await created.json() as {id:string};
  store.saveRepository({...store.requireRepository('R1'),isPrivate:true},run);
  expect((await (await app.request(`${ORIGIN}/api/plans`)).json() as {items:unknown[]}).items).toEqual([]);
  expect((await app.request(`${ORIGIN}/api/plans/${plan.id}`)).status).toBe(400);
  store.saveRepository({...store.requireRepository('R1'),isPrivate:false},run);
  store.saveLists([{id:'A',name:'A',description:'',isPrivate:true}]);
  expect((await (await app.request(`${ORIGIN}/api/plans`)).json() as {items:unknown[]}).items).toEqual([]);
  store.saveLists([{id:'A',name:'A',description:'',isPrivate:false}]);
  store.beginSync();
  expect((await (await app.request(`${ORIGIN}/api/plans`)).json() as {items:unknown[]}).items).toEqual([]);
 } finally {store.close();rmSync(directory,{recursive:true,force:true});}
});

it('checks scope after queued plan updates before issuing a confirmation', async () => {
 const directory=mkdtempSync(join(tmpdir(),'plan-scope-race-')); const store=openStore(join(directory,'db'));
 let releaseSync: () => void = () => undefined;
 try {
  store.bindAccount({id:'U1',login:'owner'});
  const run=store.beginSync(); store.saveRepository({id:'R1',nameWithOwner:'owner/tool',url:'https://github.com/owner/tool',description:'tool',topics:[],language:'TS',isPrivate:false,isArchived:false,pushedAt:null,updatedAt:'v1',starredAt:'v1'},run);
  store.saveLists([{id:'A',name:'A',description:'',isPrivate:false}]);store.savePersonal('R1',{note:'private note',tags:[]});
  const app=createApp({store,origin:ORIGIN,materials:join(directory,'public'),synchronize:()=>new Promise<void>(resolve=>{releaseSync=resolve;})});
  const session=(await (await app.request(`${ORIGIN}/api/bootstrap`)).json() as {session:string}).session;
  const headers={Origin:ORIGIN,'X-Workbench-Session':session,'Content-Type':'application/json'};
  const publicContext=readAgentMaterials(store,{ids:['R1']}).items[0];
  const created=await app.request(`${ORIGIN}/api/plans`,{method:'POST',headers,body:JSON.stringify({repositoryId:'R1',contextId:publicContext.contextId,afterListIds:['A'],reason:'public'})});
  const plan=await created.json() as {id:string;actions:{id:string}[]};
  const notesContext=readAgentMaterials(store,{ids:['R1'],includeNotes:true}).items[0];
  await app.request(`${ORIGIN}/api/sync`,{method:'POST',headers});
  const updated=app.request(`${ORIGIN}/api/plans/${plan.id}`,{method:'PUT',headers,body:JSON.stringify({version:1,contextId:notesContext.contextId,includeNotes:true,afterListIds:['A'],reason:'note-derived'})});
  await new Promise(resolve=>setTimeout(resolve,0));
  const confirmed=app.request(`${ORIGIN}/api/plans/${plan.id}/confirm`,{method:'POST',headers,body:JSON.stringify({version:2,actionIds:[plan.actions[0].id]})});
  await new Promise(resolve=>setTimeout(resolve,0));
  releaseSync();
  expect((await updated).status).toBe(200);
  expect((await confirmed).status).toBe(400);
 } finally {releaseSync();store.close();rmSync(directory,{recursive:true,force:true});}
});

it('checks changed material without starting full synchronization for a membership plan', async () => {
 for (const outcome of ['failed', 'changed']) {
  const directory=mkdtempSync(join(tmpdir(),'plan-refresh-')); const store=openStore(join(directory,'db'));
  try {
   store.bindAccount({id:'U1',login:'owner'});
   const run=store.beginSync();
   const source={id:'R1',nameWithOwner:'owner/tool',url:'https://github.com/owner/tool',description:'original tool',topics:[],language:'TS',isPrivate:false,isArchived:false,pushedAt:null,updatedAt:'v1',starredAt:'v1'};
   store.saveRepository(source,run);store.saveLists([{id:'A',name:'A',description:'',isPrivate:false}]);
   let writes=0;let ids:string[]=[];
   const management:ManagementRemote={
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(await Promise.all(repositories.map(async (repository) => {
        const state = await management.getRepositoryState(repository);
        return [repository.id, listIds ? { ...state, listIds: state.listIds.filter((id) => listIds.includes(id)) } : state];
      }))),getAccount:async()=>({id:'U1',login:'owner'}),getLists:async()=>store.getLists(),getRepositoryState:async()=>({starred:true,listIds:ids}),setRepositoryLists:async(_r,next)=>{writes++;ids=next;},getListRepositoryIds:async()=>[],unstar:async()=>undefined,createList:async()=>{throw Error('unexpected');},updateList:async()=>{throw Error('unexpected');},deleteList:async()=>undefined,getList:async()=>null};
   let syncs=0;
   const synchronize=async()=>{
    syncs++;
    if(outcome==='failed')return {state:'failed'};
    store.saveRepository({...source,description:'changed remotely',updatedAt:'v2'},run);
    return {state:'complete'};
   };
   const app=createApp({store,origin:ORIGIN,materials:join(directory,'public'),synchronize,management});
   const session=(await (await app.request(`${ORIGIN}/api/bootstrap`)).json() as {session:string}).session;
   const headers={Origin:ORIGIN,'X-Workbench-Session':session,'Content-Type':'application/json'};
   const contextId=readAgentMaterials(store,{ids:['R1']}).items[0].contextId;
   const created=await app.request(`${ORIGIN}/api/plans`,{method:'POST',headers,body:JSON.stringify({repositoryId:'R1',contextId,afterListIds:['A'],reason:'Tools'})});
   const plan=await created.json() as {id:string;actions:{id:string}[]};
   const confirmed=await app.request(`${ORIGIN}/api/plans/${plan.id}/confirm`,{method:'POST',headers,body:JSON.stringify({version:1,actionIds:[plan.actions[0].id]})});
   const {confirmationToken}=await confirmed.json() as {confirmationToken:string};
   if(outcome!=='failed')store.saveRepository({...source,description:'changed remotely',updatedAt:'v2'},run);
   const applied=await app.request(`${ORIGIN}/api/plans/${plan.id}/apply`,{method:'POST',headers,body:JSON.stringify({version:1,confirmationToken})});
   expect(applied.status).toBe(outcome==='failed'?200:400);expect(writes).toBe(outcome==='failed'?1:0);expect(syncs).toBe(0);
  } finally {store.close();rmSync(directory,{recursive:true,force:true});}
 }
});
