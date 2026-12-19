/**
 * Settings -> AI Assistant (100% opt-in, BYOK or local Ollama/LM Studio).
 * SECURITY: Never fetches or displays stored API keys (only `hasKey` + `keyLast4`, Change/Delete only!).
 * Supports free-form Model ID entry alongside presets + Ollama `/api/tags` auto-discovery.
 */
import { useCallback, useEffect, useState } from 'react';
import { Check, PlugZap, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import {
  ASSISTANT_PROVIDERS,
  providerPreset,
  type AssistantProviderId,
  type AssistantPublicConfig,
} from '../../core/assistant/types.ts';
import { api } from '../api.ts';
import { Field } from '../components/ui.tsx';
import { L } from '../i18n.ts';
import { reportError, useApp } from '../store.ts';
import { useAssistantStore } from './store.ts';
import './assistant.css';

export function AssistantSettings() {
  const toast = useApp((s) => s.toast);
  const [cfg, setCfg] = useState<AssistantPublicConfig | null>(null);
  const [provider, setProvider] = useState<AssistantProviderId>('gemini');
  const [model, setModel] = useState('gemini-3.5-flash-lite');
  const [baseUrl, setBaseUrl] = useState('https://generativelanguage.googleapis.com');
  const [enabled, setEnabled] = useState(false);

  // Write-only API key input (NEVER prefilled with stored secret, NEVER has a "Show" button!)
  const [newKey, setNewKey] = useState('');
  const [editingKey, setEditingKey] = useState(false);

  const [ollamaModels, setOllamaModels] = useState<string[]>([]);
  const [geminiModels, setGeminiModels] = useState<string[]>([]);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [loadingModels, setLoadingModels] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; latencyMs?: number; error?: string } | null>(null);

  const loadConfig = useCallback(async () => {
    try {
      const r = await api.get<{ config: AssistantPublicConfig; ready: boolean }>('/api/assistant/config');
      setCfg(r.config);
      setProvider(r.config.provider);
      setModel(r.config.model);
      setBaseUrl(r.config.baseUrl);
      setEnabled(r.config.enabled);
    } catch {
      // Ignore transient load error
    }
  }, []);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const fetchOllamaModels = useCallback(async (url: string) => {
    setLoadingModels(true);
    setModelsError(null);
    try {
      const r = await api.get<{ ok: boolean; models: string[]; error?: string }>(`/api/assistant/ollama-models?baseUrl=${encodeURIComponent(url)}`);
      setOllamaModels(r.models ?? []);
      if (!r.ok && r.error) setModelsError(r.error);
    } catch {
      setOllamaModels([]);
    } finally {
      setLoadingModels(false);
    }
  }, []);

  const fetchGeminiModels = useCallback(async (draftKey?: string, silent = false) => {
    setLoadingModels(true);
    if (!silent) setModelsError(null);
    try {
      const r = await api.post<{ ok: boolean; models: string[]; error?: string }>('/api/assistant/gemini-models', {
        ...(draftKey?.trim() ? { apiKey: draftKey.trim() } : {}),
      });
      setGeminiModels(r.models ?? []);
      if (!r.ok && r.error && !silent) setModelsError(r.error);
    } catch (err) {
      setGeminiModels([]);
      if (!silent) setModelsError((err as Error).message);
    } finally {
      setLoadingModels(false);
    }
  }, []);

  useEffect(() => {
    if (provider === 'ollama') {
      void fetchOllamaModels(baseUrl || 'http://127.0.0.1:11434');
    }
  }, [provider, baseUrl, fetchOllamaModels]);

  const hasStoredKeyForActive = Boolean(cfg && cfg.provider === provider && cfg.hasKey);

  useEffect(() => {
    if (provider === 'gemini' && hasStoredKeyForActive) {
      void fetchGeminiModels(undefined, true);
    }
  }, [provider, hasStoredKeyForActive, fetchGeminiModels]);

  const preset = providerPreset(provider);
  const modelOptions =
    provider === 'ollama' && ollamaModels.length > 0
      ? ollamaModels
      : provider === 'gemini' && geminiModels.length > 0
        ? geminiModels
        : [...preset.models];

  const handleProviderChange = (next: AssistantProviderId) => {
    const p = providerPreset(next);
    setProvider(next);
    setModel(p.defaultModel);
    setBaseUrl(p.defaultBaseUrl);
    setNewKey('');
    setEditingKey(false);
    setTestResult(null);
    setModelsError(null);
  };

  const handleSave = async (extra?: { clearKey?: boolean }) => {
    if (saving) return;
    setSaving(true);
    setTestResult(null);
    try {
      // Auto-enable when saving a freshly pasted API key so chat unlocks immediately
      const effectiveEnabled = !extra?.clearKey && newKey.trim().length > 0 ? true : enabled;
      const payload: Record<string, unknown> = {
        enabled: effectiveEnabled,
        provider,
        model: model.trim() || preset.defaultModel,
        ...(preset.needsBaseUrl ? { baseUrl: baseUrl.trim() || preset.defaultBaseUrl } : {}),
      };
      if (extra?.clearKey) {
        payload.clearKey = true;
      } else if (newKey.trim()) {
        payload.apiKey = newKey.trim();
      }
      const r = await api.post<{ config: AssistantPublicConfig; ready: boolean }>('/api/assistant/config', payload);
      setCfg(r.config);
      setEnabled(r.config.enabled);
      setModel(r.config.model);
      setBaseUrl(r.config.baseUrl);
      setNewKey('');
      setEditingKey(false);
      useAssistantStore.getState().bumpConfig();
      toast(L('Αποθηκεύτηκαν οι ρυθμίσεις του Βοηθού AI.', 'AI Assistant settings saved.'), 'ok');
    } catch (err) {
      reportError(err);
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    if (testing) return;
    setTesting(true);
    setTestResult(null);
    try {
      const r = await api.post<{ ok: boolean; latencyMs: number; error?: string }>('/api/assistant/test', {
        provider,
        model: model.trim() || preset.defaultModel,
        ...(preset.needsBaseUrl ? { baseUrl: baseUrl.trim() || preset.defaultBaseUrl } : {}),
        ...(newKey.trim() ? { apiKey: newKey.trim() } : {}),
      });
      setTestResult(r);
    } catch (err) {
      setTestResult({ ok: false, error: (err as Error).message });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="ras-box">
      <p className="muted small" style={{ margin: 0 }}>
        {L(
          '100% προαιρετικό (opt-in). Το Ruru Chess λειτουργεί πλήρως offline χωρίς AI. Αν συνδέσεις δικό σου API key (π.χ. δωρεάν Gemini tier) ή τοπικό Ollama, το κλειδί μένει μόνο στον τοπικό server και δεν επιστρέφεται ποτέ στον browser.',
          '100% optional (opt-in). Ruru Chess works fully offline without AI. If you connect your own API key (such as free Gemini tier) or local Ollama, the key stays only on the local server and is never returned to the browser.',
        )}
      </p>

      <label className="rw-chk">
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        <span>{L('Ενεργοποίηση Βοηθού AI (Ruru Assistant)', 'Enable AI Assistant (Ruru Assistant)')}</span>
      </label>

      <Field label={L('Πάροχος AI', 'AI Provider')}>
        <select
          className="ras-input"
          value={provider}
          onChange={(e) => handleProviderChange(e.target.value as AssistantProviderId)}
        >
          {ASSISTANT_PROVIDERS.map((p) => (
            <option key={p.id} value={p.id}>
              {L(p.labelEl, p.labelEn)}
            </option>
          ))}
        </select>
      </Field>

      {preset.needsBaseUrl && (
        <Field label={L('Διεύθυνση διακομιστή (URL)', 'Server URL')}>
          <div className="ras-row">
            <input
              type="text"
              className="ras-input"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder={preset.defaultBaseUrl}
            />
            {provider === 'ollama' && (
              <button type="button" disabled={loadingModels} onClick={() => void fetchOllamaModels(baseUrl)}>
                <RefreshCw size={14} aria-hidden />
                {L('Εντοπισμός μοντέλων', 'Detect models')}
              </button>
            )}
          </div>
          <span className="muted small">
            {preset.localOnly
              ? L('Επιτρέπονται μόνο τοπικές διευθύνσεις 127.0.0.1 ή localhost.', 'Only local 127.0.0.1 or localhost URLs are allowed.')
              : L('Επιτρέπεται μόνο https:// ή τοπικό localhost.', 'Only https:// or local localhost URLs are allowed.')}
          </span>
        </Field>
      )}

      <Field label={L('Μοντέλο (προεπιλογή ή ελεύθερο Model ID)', 'Model (preset or custom Model ID)')}>
        <div className="ras-row">
          <input
            type="text"
            className="ras-input"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder={preset.defaultModel}
          />
          {provider === 'gemini' && (
            <button type="button" disabled={loadingModels} onClick={() => void fetchGeminiModels(newKey)}>
              <RefreshCw size={14} aria-hidden />
              {L('Εντοπισμός μοντέλων', 'Detect models')}
            </button>
          )}
        </div>
        {modelsError && <span className="ras-status-err">{modelsError}</span>}
        {modelOptions.length > 0 && (
          <div className="ras-presets">
            {modelOptions.slice(0, 12).map((m) => (
              <button
                key={m}
                type="button"
                className={`ras-preset-pill${model === m ? ' active' : ''}`}
                onClick={() => setModel(m)}
              >
                {m}
              </button>
            ))}
          </div>
        )}
      </Field>

      {preset.needsKey && (
        <Field label={L('API Key (αποθηκεύεται μόνο τοπικά)', 'API Key (stored locally only)')}>
          {hasStoredKeyForActive && !editingKey ? (
            <div className="ras-row">
              <span className="ras-key-badge">
                <ShieldCheck size={14} aria-hidden />
                {L('Αποθηκευμένο', 'Saved')} ••••{cfg?.keyLast4}
              </span>
              <button type="button" onClick={() => setEditingKey(true)}>
                {L('Αλλαγή κλειδιού', 'Change key')}
              </button>
              <button type="button" disabled={saving} onClick={() => void handleSave({ clearKey: true })}>
                <Trash2 size={14} aria-hidden />
                {L('Διαγραφή', 'Delete')}
              </button>
            </div>
          ) : (
            <div className="ras-row">
              <input
                type="password"
                autoComplete="off"
                className="ras-input"
                value={newKey}
                onChange={(e) => setNewKey(e.target.value)}
                placeholder={L('Επικόλληση API key…', 'Paste API key…')}
              />
              {editingKey && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingKey(false);
                    setNewKey('');
                  }}
                >
                  {L('Άκυρο', 'Cancel')}
                </button>
              )}
            </div>
          )}
        </Field>
      )}

      <div className="ras-row">
        <button type="button" className="primary" disabled={saving} onClick={() => void handleSave()}>
          <Check size={14} aria-hidden />
          {L('Αποθήκευση ρυθμίσεων AI', 'Save AI settings')}
        </button>
        <button type="button" disabled={testing} onClick={() => void handleTest()}>
          <PlugZap size={14} aria-hidden />
          {testing ? L('Δοκιμή…', 'Testing…') : L('Δοκιμή σύνδεσης', 'Test connection')}
        </button>
        {testResult && (
          <span className={testResult.ok ? 'ras-status-ok' : 'ras-status-err'}>
            {testResult.ok
              ? `${L('Συνδεδεμένο', 'Connected')} (${testResult.latencyMs ?? 0} ms)`
              : testResult.error}
          </span>
        )}
      </div>
    </div>
  );
}
