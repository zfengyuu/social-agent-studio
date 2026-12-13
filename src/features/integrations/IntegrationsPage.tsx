import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useTranslation } from "react-i18next";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import SecretSettingsPanel from "@/features/secrets/SecretSettingsPanel";
import { appErrorKey } from "@/lib/app-errors";
import { formatDateTime, formatNumber } from "@/lib/locale-format";
import { uiLocaleFromLanguage } from "@/i18n/locale";

type Workspace = { id: string };
type SecretState = "saved" | "missing" | "unavailable";
type ProviderStatus =
  | "not_tested"
  | "connected"
  | "invalid_key"
  | "forbidden"
  | "rate_limited"
  | "unavailable"
  | "timeout"
  | "invalid_response";
type ProviderModel = {
  providerKey: string;
  modelId: string;
  displayName: string;
  maxOutputTokens: number;
};
type ProviderConfiguration = {
  providerKey: string;
  modelId: string;
  displayName: string;
  lastTestState: ProviderStatus;
  lastTestAt: string | null;
};
type ProviderUsage = {
  id: string;
  modelId: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  latencyMs: number;
  createdAt: string;
};
type ProviderTestResult = {
  status: ProviderStatus;
  usage: Omit<ProviderUsage, "id"> | null;
};

export default function IntegrationsPage() {
  const { t } = useTranslation("system");
  const { t: errorsT } = useTranslation("errors");
  const { i18n } = useTranslation("system");
  const locale = uiLocaleFromLanguage(i18n.resolvedLanguage ?? i18n.language);
  const safeErrorKey = (error: unknown, fallbackKey: string) => appErrorKey(error, fallbackKey);
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [keyState, setKeyState] = useState<SecretState>("missing");
  const [models, setModels] = useState<ProviderModel[]>([]);
  const [configuration, setConfiguration] = useState<ProviderConfiguration | null>(null);
  const [usage, setUsage] = useState<ProviderUsage[]>([]);
  const [modelId, setModelId] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<ProviderTestResult | null>(null);

  useEffect(() => {
    let active = true;
    void invoke<Workspace | null>("get_selected_workspace")
      .then((workspace) => {
        if (!active) return;
        setWorkspaceId(workspace?.id ?? null);
        if (!workspace) setLoading(false);
      })
      .catch((loadError: unknown) => {
        if (!active) return;
        setError(safeErrorKey(loadError, "selectedWorkspaceLoadFailed"));
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!workspaceId) {
      setModels([]);
      setConfiguration(null);
      setUsage([]);
      setKeyState("missing");
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setError(null);
    setTestResult(null);
    void Promise.all([
      invoke<ProviderModel[]>("list_ai_models", { workspaceId }),
      invoke<ProviderConfiguration | null>("get_ai_provider_configuration", { workspaceId }),
      invoke<ProviderUsage[]>("list_ai_provider_usage", { workspaceId }),
      invoke<{ state: SecretState } | null>("get_ai_provider_key_status", { workspaceId }),
    ])
      .then(([availableModels, selectedConfiguration, history, keyStatus]) => {
        if (!active) return;
        setModels(availableModels);
        setConfiguration(selectedConfiguration);
        setModelId(selectedConfiguration?.modelId ?? availableModels[0]?.modelId ?? "");
        setUsage(history);
        setKeyState(keyStatus?.state ?? "missing");
      })
      .catch((loadError: unknown) => {
        if (active) setError(safeErrorKey(loadError, "aiProviderSettingsUnavailable"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [workspaceId]);

  async function refreshProviderData() {
    if (!workspaceId) return;
    try {
      const [selectedConfiguration, history] = await Promise.all([
        invoke<ProviderConfiguration | null>("get_ai_provider_configuration", { workspaceId }),
        invoke<ProviderUsage[]>("list_ai_provider_usage", { workspaceId }),
      ]);
      setConfiguration(selectedConfiguration);
      setUsage(history);
    } catch (refreshError: unknown) {
      setError(safeErrorKey(
        refreshError,
        "providerStateRefreshFailed",
      ));
    }
  }

  async function saveConfiguration() {
    if (!workspaceId || !modelId) return;
    setSaving(true);
    setError(null);
    setTestResult(null);
    try {
      const saved = await invoke<ProviderConfiguration>("configure_ai_provider", {
        workspaceId,
        providerKey: "openai",
        modelId,
      });
      setConfiguration(saved);
    } catch (saveError: unknown) {
      setError(safeErrorKey(saveError, "providerSelectionSaveFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function testConnection() {
    if (!workspaceId || !configuration || keyState !== "saved" || testing) return;
    setTesting(true);
    setError(null);
    setTestResult(null);
    try {
      const result = await invoke<ProviderTestResult>("test_ai_provider", { workspaceId });
      setTestResult(result);
      setConfiguration((current) => current
        ? { ...current, lastTestState: result.status }
        : current);
      await refreshProviderData();
    } catch (testError: unknown) {
      setError(safeErrorKey(testError, "providerTestFailed"));
    } finally {
      setTesting(false);
    }
  }

  const connectionStatus = testResult?.status ?? configuration?.lastTestState ?? "not_tested";
  const connectionStatusLabel = t(`integrations.status.${connectionStatus}`);
  const connectionStatusDescription = t(`integrations.statusHelp.${connectionStatus}`);
  const displayedUsage = testResult?.usage
    ? [{ ...testResult.usage, id: "latest-test" }, ...usage.filter((item) => item.createdAt !== testResult.usage?.createdAt)]
    : usage;

  return (
    <section className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 lg:p-6">
      <header className="space-y-1.5">
        <Badge variant="outline" className="w-fit text-[11px] uppercase tracking-[0.12em]">{t("integrations.badge")}</Badge>
        <h1 className="text-2xl font-semibold tracking-tight">{t("integrations.title")}</h1>
        <p className="max-w-2xl text-sm leading-5 text-muted-foreground">
          {t("integrations.description")}
        </p>
      </header>

      {error && <Alert variant="destructive"><AlertTitle>{t("integrations.errorTitle")}</AlertTitle><AlertDescription>{errorsT(error)}</AlertDescription></Alert>}

      {loading ? (
        <p role="status">{t("integrations.loading")}</p>
      ) : !workspaceId ? (
        <Alert><AlertTitle>{t("integrations.noWorkspace")}</AlertTitle><AlertDescription>{t("integrations.selectWorkspace")}</AlertDescription></Alert>
      ) : (
        <>
          <section aria-labelledby="provider-config-heading" className="space-y-3 rounded-xl border border-border bg-card p-4 sm:p-5">
            <div className="space-y-1">
              <h2 id="provider-config-heading" className="text-lg font-semibold">{t("integrations.providerModel")}</h2>
              <p className="text-sm text-muted-foreground">{t("integrations.providerChoice")}</p>
            </div>
            <label className="grid max-w-lg gap-2 text-sm font-medium" htmlFor="ai-model">
                {t("integrations.model")}
              <select
                id="ai-model"
                aria-label={t("integrations.model")}
                className="h-9 rounded-lg border border-input bg-background px-3 font-normal"
                value={modelId}
                disabled={saving || models.length === 0}
                onChange={(event) => setModelId(event.target.value)}
              >
                {models.map((model) => <option key={model.modelId} value={model.modelId}>{model.displayName} ({model.modelId})</option>)}
              </select>
            </label>
            <Button type="button" disabled={!modelId || saving} onClick={() => void saveConfiguration()}>
              {saving ? t("integrations.saving") : configuration ? t("integrations.saveModel") : t("integrations.saveProviderModel")}
            </Button>
            {configuration && <p className="text-sm text-muted-foreground">{t("integrations.savedAs", { name: configuration.displayName, status: connectionStatusLabel })}</p>}
          </section>

          <section aria-labelledby="provider-credentials-heading" className="space-y-3 rounded-xl border border-border bg-card p-4 sm:p-5">
            <div className="space-y-1">
              <h2 id="provider-credentials-heading" className="text-lg font-semibold">{t("integrations.openAiKey")}</h2>
              <p className="text-sm text-muted-foreground">{t("integrations.keyStatus", { status: t(`secrets.${keyState}`) })}</p>
            </div>
            <SecretSettingsPanel workspaceId={workspaceId} onStatusChange={setKeyState} />
          </section>

          <section aria-labelledby="connection-test-heading" className="space-y-3 rounded-xl border border-border bg-card p-4 sm:p-5">
            <div className="space-y-1">
              <h2 id="connection-test-heading" className="text-lg font-semibold">{t("integrations.connectionTest")}</h2>
              <p className="text-sm leading-6 text-muted-foreground">
                {t("integrations.testDisclosure")}
              </p>
            </div>
            <Button type="button" disabled={!configuration || keyState !== "saved" || testing} onClick={() => void testConnection()}>
              {testing ? t("integrations.testing") : t("integrations.testButton")}
            </Button>
            {configuration && <div role="status" aria-live="polite" className="space-y-1 text-sm">
              <p className="font-medium">{connectionStatusLabel}</p>
              <p className="text-muted-foreground">{connectionStatusDescription}</p>
            </div>}
          </section>

          <section aria-labelledby="provider-usage-heading" className="space-y-3 rounded-xl border border-border bg-card p-4 sm:p-5">
            <div>
              <h2 id="provider-usage-heading" className="text-lg font-semibold">{t("integrations.recentUsage")}</h2>
              <p className="text-sm text-muted-foreground">{t("integrations.usagePrivacy")}</p>
            </div>
            {displayedUsage.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("integrations.noUsage")}</p>
            ) : (
              <ol className="divide-y divide-border" aria-label={t("integrations.usageList")}>
                {displayedUsage.slice(0, 10).map((item) => (
                  <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                    <span>{item.modelId} · {t("integrations.tokenSummary", { total: formatNumber(item.totalTokens, locale), input: formatNumber(item.inputTokens, locale), output: formatNumber(item.outputTokens, locale) })}</span>
                    <span className="text-muted-foreground">{t("integrations.latency", { latency: formatNumber(item.latencyMs, locale) })} · {formatDateTime(item.createdAt, locale)}</span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </>
      )}
    </section>
  );
}
