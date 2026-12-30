import { useState, useEffect } from 'react';
import { Download, FolderOpen, ShieldCheck } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { JournalStorage, native } from './offline-storage';
import { exclusive } from './offline';
import { exportBrowserBackup, prepareBrowserBackup, validateBackup } from './backup';
import { ErrorText, Modal } from './components';
import { localDate, brand } from '@journal/shared';
export function OfflineSettings() {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [pending, setPending] = useState<{
      summary: { collections: number; entries: number; media: number; drafts: number };
      restore: () => Promise<void>;
      cancel: () => Promise<void>;
    } | null>(null);
  const location = useLocation();
  useEffect(() => () => { void pending?.cancel().catch(() => {}); }, [pending]);
  const editing = location.pathname.startsWith('/write/') || location.pathname.endsWith('/edit');
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await exclusive(fn);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const exportBackup = () =>
    run(async () => {
      if (native) await JournalStorage.exportBackup();
      else {
        const blob = await exportBrowserBackup(),
          url = URL.createObjectURL(blob),
          a = document.createElement('a');
        a.href = url;
        a.download = brand.name + '备份-' + localDate() + '.zip';
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      setMessage('备份已导出，请在手机之外另存一份副本。');
    });
  const prepareNative = () =>
    run(async () => {
      const data = await JournalStorage.prepareImport();
      try {
        const { summary } = validateBackup(data.manifest);
        setPending({
          summary,
          restore: () => JournalStorage.commitImport({ token: data.token }),
          cancel: () => JournalStorage.discardImport({ token: data.token }),
        });
      } catch (e) {
        await JournalStorage.discardImport({ token: data.token });
        throw e;
      }
    });
  return (
    <div className="offline-settings">
      <div className="offline-note">
        <ShieldCheck size={23} />
        <div>
          <b>只保存在这部手机</b>
          <p>不用注册，也不用联网。清除应用数据或卸载会删除本机日记，请定期导出备份。</p>
        </div>
      </div>
      {editing ? (
        <p className="muted">请先保存这一页并离开编辑页，再备份或恢复。</p>
      ) : (
        <>
          <button className="button wide" disabled={busy} onClick={exportBackup}>
            <Download size={16} />
            {busy ? '正在处理…' : '导出完整备份'}
          </button>
          <p className="caption">包含日记、阅读主题、图片、录音和本机草稿。</p>
          {native ? (
            <button className="button secondary wide" disabled={busy} onClick={prepareNative}>
              <FolderOpen size={16} />
              从备份恢复
            </button>
          ) : (
            <label className="button secondary wide file-button">
              <FolderOpen size={16} />
              从备份恢复
              <input
                disabled={busy}
                type="file"
                accept=".zip,application/zip"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f)
                    void run(async () => {
                      const result = await prepareBrowserBackup(f);
                      setPending({
                        summary: result.summary,
                        restore: result.restore,
                        cancel: async () => {},
                      });
                    });
                }}
              />
            </label>
          )}
        </>
      )}
      <ErrorText error={error} />
      {message && (
        <p role="status" className="success">
          {message}
        </p>
      )}
      <p className="caption">
        离线版 V2.1.0 · 内置手机离线语音转文字（Sherpa-ONNX）与翻译
        <br />
        备份文件未加密，不包含已下载的语音模型，请妥善保管。
      </p>
      <Modal
        open={!!pending}
        onOpenChange={(v) => {
          if (!v && !busy) {
            void pending?.cancel();
            setPending(null);
          }
        }}
        title="恢复这份日记备份"
        description="恢复会替换当前手机内的全部日记和草稿。建议先导出当前内容。"
      >
        {pending && (
          <>
            <p>
              {pending.summary.collections} 个阅读主题 · {pending.summary.entries} 页日记
              <br />
              {pending.summary.media} 个附件 · {pending.summary.drafts} 份草稿
            </p>
            <button
              className="button wide"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await pending.restore();
                  window.location.replace('/');
                })
              }
            >
              确认替换并恢复
            </button>
          </>
        )}
      </Modal>
    </div>
  );
}
