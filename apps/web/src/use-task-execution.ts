import { useState } from 'react';
import { getErrorMessage } from './api.js';

interface TaskResult {
  receipts: readonly { status: string }[];
  exportError?: string | null;
}
interface Options<T extends TaskResult> {
  execute: (confirm: boolean) => Promise<T>;
  onResult: (result: T) => void;
  onChanged: () => void;
  confirmActivity: string;
  resumeActivity: string;
}
export function useTaskExecution<T extends TaskResult>(options: Options<T>) {
  const [message, setMessage] = useState('');
  const [activity, setActivity] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const execute = async (confirm: boolean) => {
    if (busy) return;
    setBusy(true);
    setActivity(confirm ? options.confirmActivity : options.resumeActivity);
    setMessage('');
    try {
      const result = await options.execute(confirm);
      options.onResult(result);
      setConfirming(false);
      const succeeded = result.receipts.filter((receipt) => receipt.status === 'applied').length;
      setMessage(`本次完成 ${succeeded} 项；未完成 ${result.receipts.length - succeeded} 项。${result.exportError ?? ''}`);
      options.onChanged();
    } catch (cause) {
      setMessage(getErrorMessage(cause));
    } finally {
      setBusy(false);
      setActivity('');
    }
  };
  return { busy, setBusy, activity, setActivity, message, setMessage, confirming, setConfirming, execute };
}
