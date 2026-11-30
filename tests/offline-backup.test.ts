import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { validateBackup } from '../apps/web/src/backup';
import type { BackupManifest } from '../apps/web/src/offline-storage';

const make=()=>{
 const c=randomUUID(),e=randomUUID(),m=randomUUID(),now=new Date().toISOString();
 const state={version:1,collections:[{id:c,title:'随手读到',kind:'quotes',author:'',source:'',archived:false,createdAt:now,updatedAt:now}],entries:[{id:e,collectionId:c,date:'2026-09-11',progress:'',quotes:[],reflection:'',version:1,mutationId:randomUUID(),mediaIds:[m],createdAt:now,updatedAt:now}],media:[{id:m,kind:'audio',mime:'audio/webm',name:'声音',size:100,duration:2,entryId:e}]};
 const manifest:BackupManifest={format:'private-reading-journal',version:1,createdAt:now,values:{state:JSON.stringify(state)},files:{[m]:{size:100,sha256:'a'.repeat(64)}}};
 return {manifest,state,c,e,m};
};
describe('离线备份结构完整性',()=>{
 it('完整声音日记和空白新日记均可备份',()=>{
  expect(validateBackup(make().manifest).summary).toMatchObject({collections:1,entries:1,media:1});
  expect(validateBackup({...make().manifest,values:{},files:{}}).summary.entries).toBe(0);
 });
 it('拒绝缺失附件、重复记录及跨日记引用',()=>{
  const {manifest,state,m}=make();
  expect(()=>validateBackup({...manifest,files:{}})).toThrow();
  state.entries.push({...state.entries[0]});manifest.values.state=JSON.stringify(state);
  expect(()=>validateBackup(manifest)).toThrow();
  state.entries.pop();state.media[0].entryId=randomUUID();manifest.values.state=JSON.stringify(state);
  expect(()=>validateBackup(manifest)).toThrow();
  expect(manifest.files[m].size).toBe(100);
 });
  it('拒绝非法日期与日记中超额的声音',()=>{
  const {manifest,state}=make();state.entries[0].date='2026-02-30';manifest.values.state=JSON.stringify(state);
  expect(()=>validateBackup(manifest)).toThrow();
  state.entries[0].date='2026-09-11';
  for(let i=0;i<50;i++){const m={...state.media[0],id:randomUUID()};state.media.push(m);state.entries[0].mediaIds.push(m.id);manifest.files[m.id]={size:100,sha256:'a'.repeat(64)};}
  manifest.values.state=JSON.stringify(state);expect(()=>validateBackup(manifest)).toThrow('数量超过限制');
 });
 it('恢复前要求草稿有完整附件',()=>{
  const {manifest,state,c}=make();const id=randomUUID();
  manifest.values['draft:test']=JSON.stringify({...state.entries[0],collectionId:c,attachments:[{key:id,kind:'audio',name:'草稿录音',localBlobId:id,blobMime:'audio/webm'}]});
  expect(()=>validateBackup(manifest)).toThrow('草稿的附件缺失');
  manifest.files[id]={size:12,sha256:'b'.repeat(64)};
  expect(validateBackup(manifest).summary.drafts).toBe(1);
 });
 it('拒绝未知版本、额外数据键及不安全的文件名',()=>{
  const {manifest}=make();expect(()=>validateBackup({...manifest,version:2})).toThrow();
  expect(()=>validateBackup({...manifest,values:{...manifest.values,secrets:'{}'}})).toThrow();
  expect(()=>validateBackup({...manifest,files:{...manifest.files,'../bad':{size:1,sha256:'a'.repeat(64)}}})).toThrow();
 });
});
