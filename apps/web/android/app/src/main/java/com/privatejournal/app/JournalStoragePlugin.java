package com.privatejournal.app;

import android.app.Activity;
import android.content.Intent;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.net.Uri;
import android.util.Base64;
import android.util.AtomicFile;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.JSArray;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.ActivityCallback;
import org.json.JSONObject;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.text.SimpleDateFormat;
import java.util.*;
import java.util.zip.*;

/** Private SQLite metadata + private media files. No server or storage-wide permission. */
@CapacitorPlugin(name = "JournalStorage")
public class JournalStoragePlugin extends Plugin {
    private static String utcNow() { SimpleDateFormat f=new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",Locale.US);f.setTimeZone(TimeZone.getTimeZone("UTC"));return f.format(new Date()); }
    private SQLiteDatabase database;
    private static final long MAX_MEDIA = 50L * 1024 * 1024;
    private static final long MAX_MANIFEST = 64L * 1024 * 1024;
    private static final long MAX_BACKUP = 8L * 1024 * 1024 * 1024;
    private synchronized SQLiteDatabase db() {
        if (database == null) {
            database = getContext().openOrCreateDatabase("reading-journal.db", 0, null);
            database.execSQL("CREATE TABLE IF NOT EXISTS kv_parts (k TEXT NOT NULL, part INTEGER NOT NULL, v TEXT NOT NULL, PRIMARY KEY(k,part))");
            database.execSQL("CREATE TABLE IF NOT EXISTS config (k TEXT PRIMARY KEY, v TEXT NOT NULL)");
            database.execSQL("INSERT OR IGNORE INTO config(k,v) VALUES('generation','default')");
        }
        return database;
    }
    private String generation() { try(Cursor c=db().rawQuery("SELECT v FROM config WHERE k='generation'",null)){ c.moveToFirst();return c.getString(0); } }
    private File generationRoot(String id) throws IOException {
        if (!id.equals("default") && !id.matches("[a-f0-9-]{36}")) throw new IOException("无效的存储编号");
        File f=new File(getContext().getFilesDir(),"journal-generations/"+id);f.mkdirs();return f;
    }
    private File mediaDir() throws IOException {File f=new File(generationRoot(generation()),"media");f.mkdirs();return f;}
    private void checkId(String id) throws IOException {if(id==null||!id.matches("[a-f0-9-]{36}"))throw new IOException("无效的附件编号");}
    private void checkKey(String key) throws IOException {if(key==null||(!key.equals("state")&&!key.startsWith("draft:"))||key.length()>200)throw new IOException("无效的数据键");}
    // Keep each SQLite row below CursorWindow limits even after years of writing.
    private String value(String key) {
        StringBuilder result=new StringBuilder();boolean found=false;
        try(Cursor c=db().rawQuery("SELECT v FROM kv_parts WHERE k=? ORDER BY part",new String[]{key})) {
            while(c.moveToNext()){found=true;result.append(c.getString(0));}
        }
        return found?result.toString():null;
    }
    private void writeValue(String key,String value) {
        db().delete("kv_parts","k=?",new String[]{key});
        for(int offset=0,part=0;offset<value.length();part++) {
            int end=Math.min(value.length(),offset+131072);
            if(end<value.length()&&Character.isHighSurrogate(value.charAt(end-1)))end--;
            ContentValues row=new ContentValues();row.put("k",key);row.put("part",part);
            row.put("v",value.substring(offset,end));offset=end;
            db().insertOrThrow("kv_parts",null,row);
        }
    }
    @PluginMethod public void read(PluginCall call){try{String key=call.getString("key");checkKey(key);JSObject r=new JSObject();r.put("value",value(key));r.put("baseUri",Uri.fromFile(mediaDir()).toString()+"/");call.resolve(r);}catch(Exception e){call.reject("无法读取手机日记："+e.getMessage());}}
    @PluginMethod public void write(PluginCall call){try{String key=call.getString("key"),v=call.getString("value");checkKey(key);if(v==null||v.length()>MAX_MANIFEST)throw new IOException("记录过大");new JSONObject(v);SQLiteDatabase d=db();d.beginTransaction();try{writeValue(key,v);d.setTransactionSuccessful();}finally{d.endTransaction();}call.resolve();}catch(Exception e){call.reject("未能保存，请检查手机剩余空间："+e.getMessage());}}
    @PluginMethod public void remove(PluginCall call){try{String key=call.getString("key");checkKey(key);db().delete("kv_parts","k=?",new String[]{key});call.resolve();}catch(Exception e){call.reject(e.getMessage());}}
    @PluginMethod public void keys(PluginCall call){try{String prefix=call.getString("prefix","");JSArray keys=new JSArray();try(Cursor c=db().rawQuery("SELECT DISTINCT k FROM kv_parts",null)){while(c.moveToNext())if(c.getString(0).startsWith(prefix))keys.put(c.getString(0));}JSObject r=new JSObject();r.put("keys",keys);call.resolve(r);}catch(Exception e){call.reject(e.getMessage());}}
    @PluginMethod public void writeMedia(PluginCall call){AtomicFile file=null;FileOutputStream out=null;try{String id=call.getString("id"),data=call.getString("data");checkId(id);if(data==null||data.length()>MAX_MEDIA*1.4)throw new IOException("附件过大");byte[] bytes=Base64.decode(data,Base64.DEFAULT);if(bytes.length==0||bytes.length>MAX_MEDIA)throw new IOException("附件大小无效");file=new AtomicFile(new File(mediaDir(),id));out=file.startWrite();out.write(bytes);file.finishWrite(out);call.resolve();}catch(Exception e){if(file!=null&&out!=null)file.failWrite(out);call.reject("未能保存附件："+e.getMessage());}}
    @PluginMethod public void readMedia(PluginCall call){try{String id=call.getString("id");checkId(id);byte[] bytes=readLimited(new FileInputStream(new File(mediaDir(),id)),MAX_MEDIA);JSObject r=new JSObject();r.put("data",Base64.encodeToString(bytes,Base64.NO_WRAP));call.resolve(r);}catch(Exception e){call.reject("附件不存在或无法读取");}}
    @PluginMethod public void removeMedia(PluginCall call){try{String id=call.getString("id");checkId(id);File f=new File(mediaDir(),id);if(f.exists()&&!f.delete())throw new IOException("无法删除附件");call.resolve();}catch(Exception e){call.reject(e.getMessage());}}
    private JSONObject values() throws Exception { JSONObject o=new JSONObject();try(Cursor c=db().rawQuery("SELECT DISTINCT k FROM kv_parts",null)){while(c.moveToNext()){String key=c.getString(0);o.put(key,value(key));}}return o; }
    private static String sha(File file) throws Exception {MessageDigest digest=MessageDigest.getInstance("SHA-256");try(InputStream in=new FileInputStream(file)){byte[] buf=new byte[65536];int n;while((n=in.read(buf))!=-1)digest.update(buf,0,n);}StringBuilder s=new StringBuilder();for(byte b:digest.digest())s.append(String.format("%02x",b&255));return s.toString();}
    private static byte[] readLimited(InputStream stream,long max) throws Exception {try(InputStream in=stream;ByteArrayOutputStream out=new ByteArrayOutputStream()){byte[] b=new byte[65536];int n;long size=0;while((n=in.read(b))!=-1){size+=n;if(size>max)throw new IOException("文件超过限制");out.write(b,0,n);}return out.toByteArray();}}
    private static void copy(InputStream in,OutputStream out) throws IOException {byte[] b=new byte[65536];int n;while((n=in.read(b))!=-1)out.write(b,0,n);}
    @PluginMethod public void exportBackup(PluginCall call){Intent i=new Intent(Intent.ACTION_CREATE_DOCUMENT);i.addCategory(Intent.CATEGORY_OPENABLE);i.setType("application/zip");i.putExtra(Intent.EXTRA_TITLE,"留声备份-"+utcNow().replace(':','-')+".zip");startActivityForResult(call,i,"exportChosen");}
    @ActivityCallback private void exportChosen(PluginCall call,ActivityResult result){if(call==null)return;if(result.getResultCode()!=Activity.RESULT_OK||result.getData()==null){call.reject("已取消导出");return;}getBridge().execute(()->{try{
        File dir=mediaDir();JSONObject manifest=new JSONObject();manifest.put("format","private-reading-journal");manifest.put("version",1);manifest.put("createdAt",utcNow());manifest.put("values",values());JSONObject files=new JSONObject();
        File[] list=dir.listFiles();if(list!=null)for(File f:list)if(f.isFile()&&f.getName().matches("[a-f0-9-]{36}")){JSONObject m=new JSONObject();m.put("size",f.length());m.put("sha256",sha(f));files.put(f.getName(),m);}manifest.put("files",files);
        try(OutputStream raw=getContext().getContentResolver().openOutputStream(result.getData().getData(),"wt");ZipOutputStream zip=new ZipOutputStream(new BufferedOutputStream(raw))){zip.setLevel(0);zip.putNextEntry(new ZipEntry("snapshot.json"));zip.write(manifest.toString().getBytes(StandardCharsets.UTF_8));zip.closeEntry();Iterator<String> keys=files.keys();while(keys.hasNext()){String id=keys.next();zip.putNextEntry(new ZipEntry("media/"+id));try(InputStream in=new FileInputStream(new File(dir,id))){copy(in,zip);}zip.closeEntry();}}
        call.resolve();
    }catch(Exception e){call.reject("备份未完成，当前日记未修改："+e.getMessage());}});}
    @PluginMethod public void prepareImport(PluginCall call){Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT);i.addCategory(Intent.CATEGORY_OPENABLE);i.setType("*/*");i.putExtra(Intent.EXTRA_MIME_TYPES,new String[]{"application/zip","application/octet-stream","application/x-zip-compressed"});startActivityForResult(call,i,"importChosen");}
    @ActivityCallback private void importChosen(PluginCall call,ActivityResult result){if(call==null)return;if(result.getResultCode()!=Activity.RESULT_OK||result.getData()==null){call.reject("已取消恢复");return;}getBridge().execute(()->{String token=UUID.randomUUID().toString();File root=null;try{
        root=generationRoot(token);File media=new File(root,"media");media.mkdirs();long total=0;Set<String> names=new HashSet<>();
        try(InputStream raw=getContext().getContentResolver().openInputStream(result.getData().getData());ZipInputStream zip=new ZipInputStream(new BufferedInputStream(raw))){ZipEntry entry;byte[] buffer=new byte[65536];while((entry=zip.getNextEntry())!=null){String name=entry.getName();if(!name.equals("snapshot.json")&&!name.matches("media/[a-f0-9-]{36}"))throw new IOException("备份包含非法文件路径");if(!names.add(name)||names.size()>100001)throw new IOException("重复文件或附件过多");File outFile=new File(root,name);long size=0;try(FileOutputStream out=new FileOutputStream(outFile)){int n;while((n=zip.read(buffer))!=-1){size+=n;total+=n;if(total>MAX_BACKUP||size>(name.equals("snapshot.json")?MAX_MANIFEST:MAX_MEDIA))throw new IOException("备份过大");out.write(buffer,0,n);}}zip.closeEntry();}}
        JSONObject manifest=new JSONObject(new String(readLimited(new FileInputStream(new File(root,"snapshot.json")),MAX_MANIFEST),StandardCharsets.UTF_8));validateManifest(manifest,media);JSObject r=new JSObject();r.put("token",token);r.put("manifest",manifest);call.resolve(r);
    }catch(Exception e){if(root!=null)removeTree(root);call.reject("备份检查失败，当前日记未修改："+e.getMessage());}});}
    private void validateManifest(JSONObject manifest,File media)throws Exception{
        if(!manifest.getString("format").equals("private-reading-journal")||manifest.getInt("version")!=1)throw new IOException("不支持这个备份版本");JSONObject values=manifest.getJSONObject("values");Iterator<String> keys=values.keys();while(keys.hasNext()){String k=keys.next();checkKey(k);new JSONObject(values.getString(k));}
        JSONObject files=manifest.getJSONObject("files");keys=files.keys();while(keys.hasNext()){String id=keys.next();checkId(id);File f=new File(media,id);JSONObject expected=files.getJSONObject(id);if(!f.isFile()||f.length()!=expected.getLong("size")||!sha(f).equals(expected.getString("sha256")))throw new IOException("附件缺失或校验失败");}
    }
    @PluginMethod public void commitImport(PluginCall call){try{String token=call.getString("token");checkId(token);File root=generationRoot(token);JSONObject manifest=new JSONObject(new String(readLimited(new FileInputStream(new File(root,"snapshot.json")),MAX_MANIFEST),StandardCharsets.UTF_8));validateManifest(manifest,new File(root,"media"));String old=generation();SQLiteDatabase d=db();d.beginTransaction();try{d.delete("kv_parts",null,null);JSONObject v=manifest.getJSONObject("values");Iterator<String> keys=v.keys();while(keys.hasNext()){String k=keys.next();writeValue(k,v.getString(k));}ContentValues active=new ContentValues();active.put("v",token);d.update("config",active,"k='generation'",null);d.setTransactionSuccessful();}finally{d.endTransaction();}call.resolve();if(!old.equals(token))removeTree(generationRoot(old));}catch(Exception e){call.reject("恢复未完成："+e.getMessage());}}
    @PluginMethod public void discardImport(PluginCall call){try{String token=call.getString("token");checkId(token);if(!token.equals(generation()))removeTree(generationRoot(token));call.resolve();}catch(Exception e){call.reject(e.getMessage());}}
    private void removeTree(File file){try{File base=new File(getContext().getFilesDir(),"journal-generations");if(!file.getCanonicalPath().startsWith(base.getCanonicalPath()+File.separator))return;if(file.isDirectory()){File[] children=file.listFiles();if(children!=null)for(File child:children)removeTree(child);}file.delete();}catch(IOException ignored){}}
}
