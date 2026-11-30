import { vi, describe, it, expect, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
const storage=vi.hoisted(()=>({values:new Map<string,string>(),blobs:new Map<string,Blob>(),fail:false}));
vi.mock('../apps/web/src/offline-storage',()=>({
 getValue:async(k:string)=>storage.values.get(k)||null,
 putValue:async(k:string,v:string)=>{if(storage.fail&&k==='state')throw new Error('存储空间不足');storage.values.set(k,v);},
 deleteValue:async(k:string)=>{storage.values.delete(k);},
 listKeys:async(prefix:string)=>[...storage.values.keys()].filter(k=>k.startsWith(prefix)),
 putBlob:async(k:string,b:Blob)=>{storage.blobs.set(k,b);},
 getBlob:async(k:string)=>storage.blobs.get(k),
 deleteBlob:async(k:string)=>{storage.blobs.delete(k);},
 prepareMedia:async()=>{},
}));
import {localApi,loadState,saveLocalDraft,localUser} from '../apps/web/src/offline';
const request=(body:unknown)=>({method:'PUT',body:JSON.stringify(body)});
async function draft(){const c=await localApi('/collections/quick',{method:'POST'});return {id:randomUUID(),collectionId:c.id,date:'2026-09-11',progress:'',quotes:['此刻'],reflection:'',mediaIds:[],version:0,mutationId:randomUUID()};}
beforeEach(()=>{storage.values.clear();storage.blobs.clear();storage.fail=false;});
describe('离线持久化',()=>{
 it('重试同一保存请求只产生一条记录',async()=>{const d=await draft();const [a,b]=await Promise.all([localApi('/entries/'+d.id,request(d)),localApi('/entries/'+d.id,request(d))]);expect(a.version).toBe(1);expect(b.version).toBe(1);expect((await loadState()).entries).toHaveLength(1);});
 it('旧版本保存时保留已保存内容并返回冲突',async()=>{const d=await draft();await localApi('/entries/'+d.id,request(d));await expect(localApi('/entries/'+d.id,request({...d,quotes:['旧草稿修改'],mutationId:randomUUID()}))).rejects.toMatchObject({status:409,current:{quotes:['此刻']}});expect((await loadState()).entries[0].quotes).toEqual(['此刻']);});
 it('写入失败不假报保存，原数据和草稿仍然存在',async()=>{const d=await draft();await saveLocalDraft('test',{...d,attachments:[]});storage.fail=true;await expect(localApi('/entries/'+d.id,request(d))).rejects.toThrow('存储空间不足');expect((await loadState()).entries).toHaveLength(0);expect(storage.values.has('draft:test')).toBe(true);storage.fail=false;await localApi('/entries/'+d.id,request(d));expect((await loadState()).entries).toHaveLength(1);});
 it('删除日记同步清理附件和对应编辑草稿',async()=>{const d=await draft(),m=randomUUID(),blobId=randomUUID();const state=await loadState();state.media.push({id:m,kind:'audio',mime:'audio/webm',name:'声音',size:1,duration:1,entryId:null});storage.values.set('state',JSON.stringify(state));storage.blobs.set(m,new Blob(['x']));await localApi('/entries/'+d.id,request({...d,quotes:[],mediaIds:[m]}));await saveLocalDraft(localUser.id+':'+d.id,{...d,attachments:[{key:blobId,kind:'image',name:'草稿',blob:new Blob(['y'])}]});await localApi('/entries/'+d.id+'?version=1',{method:'DELETE'});expect((await loadState()).entries).toHaveLength(0);expect((await loadState()).media).toHaveLength(0);expect(storage.blobs.size).toBe(0);expect(storage.values.has('draft:'+localUser.id+':'+d.id)).toBe(false);});
});
