import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import SecretSettingsPanel from "@/features/secrets/SecretSettingsPanel";
import { appErrorMessage } from "@/lib/app-errors";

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

const statusLabels: Record<ProviderStatus, string> = {
  not_tested: "Not tested",
  connected: "Connected",
  invalid_key: "Invalid API key",
  forbidden: "Provider access denied",
  rate_limited: "Rate limited",
  unavailable: "Provider unavailable",
  timeout: "Timed out",
  invalid_response: "Invalid provider response",
};

const statusDescriptions: Record<ProviderStatus, string> = {
  not_tested: "Save the selected model, then test the connection when you are ready.",
  connected: "The connection test succeeded. Only token counts and latency were saved.",
  invalid_key: "OpenAI rejected the saved key. Check it in Keychain and try again.",
  forbidden: "The key does not have access to this provider or model.",
  rate_limited: "OpenAI rate limited this request. No automatic retry was sent.",
  unavailable: "The provider could not be reached. No automatic retry was sent.",
  timeout: "The request timed out and may still have been processed. No automatic retry was sent.",
  invalid_response: "The provider response was incomplete or outside the expected bounds.",
};

function safeError(error: unknown, fallback: string) {
  return appErrorMessage(error, fallback);
}

export default function IntegrationsPage() {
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
        setError(safeError(loadError, "The selected workspace could not be loaded."));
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
        if (active) setError(safeError(loadError, "AI provider settings could not be loaded."));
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
      setError(safeError(
        refreshError,
        "The action finished, but the current workspace state could not be refreshed.",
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
      setError(safeError(saveError, "The AI provider selection could not be saved."));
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
      setError(safeError(testError, "The provider connection test could not be completed."));
    } finally {
      setTesting(false);
    }
  }

  const connectionStatus = testResult?.status ?? configuration?.lastTestState ?? "not_tested";
  const displayedUsage = testResult?.usage
    ? [{ ...testResult.usage, id: "latest-test" }, ...usage.filter((item) => item.createdAt !== testResult.usage?.createdAt)]
    : usage;

  return (
    <section className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 lg:p-6">
      <header className="space-y-1.5">
        <Badge variant="outline" className="w-fit text-[11px] uppercase tracking-[0.12em]">AI provider</Badge>
        <h1 className="text-2xl font-semibold tracking-tight">Integrations</h1>
        <p className="max-w-2xl text-sm leading-5 text-muted-foreground">
          Configure one local model provider. The API key stays in macOS Keychain and is used only by Rust when you test or run an approved AI task.
        </p>
      </header>

      {error && <Alert variant="destructive"><AlertTitle>Integration error</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}

      {loading ? (
        <p role="status">Loading AI provider settings…</p>
      ) : !workspaceId ? (
        <Alert><AlertTitle>No workspace selected</AlertTitle><AlertDescription>Select a workspace before configuring an AI provider.</AlertDescription></Alert>
      ) : (
        <>
          <section aria-labelledby="provider-config-heading" className="space-y-3 rounded-xl border border-border bg-card p-4 sm:p-5">
            <div className="space-y-1">
              <h2 id="provider-config-heading" className="text-lg font-semibold">Provider and model</h2>
              <p className="text-sm text-muted-foreground">Provider: OpenAI. Choose one model for this workspace.</p>
            </div>
            <label className="grid max-w-lg gap-2 text-sm font-medium" htmlFor="ai-model">
              Model
              <select
                id="ai-model"
                aria-label="Model"
                className="h-9 rounded-lg border border-input bg-background px-3 font-normal"
                value={modelId}
                disabled={saving || models.length === 0}
                onChange={(event) => setModelId(event.target.value)}
              >
                {models.map((model) => <option key={model.modelId} value={model.modelId}>{model.displayName} ({model.modelId})</option>)}
              </select>
            </label>
            <Button type="button" disabled={!modelId || saving} onClick={() => void saveConfiguration()}>
              {saving ? "Saving…" : configuration ? "Save model" : "Save provider and model"}
            </Button>
            {configuration && <p className="text-sm text-muted-foreground">Saved as {configuration.displayName}. Connection: {statusLabels[connectionStatus]}.</p>}
          </section>

          <section aria-labelledby="provider-credentials-heading" className="space-y-3 rounded-xl border border-border bg-card p-4 sm:p-5">
            <div className="space-y-1">
              <h2 id="provider-credentials-heading" className="text-lg font-semibold">OpenAI API key</h2>
              <p className="text-sm text-muted-foreground">Key status: {keyState === "saved" ? "Saved in macOS Keychain" : keyState === "missing" ? "Missing" : "Keychain unavailable"}</p>
            </div>
            <SecretSettingsPanel workspaceId={workspaceId} onStatusChange={setKeyState} />
          </section>

          <section aria-labelledby="connection-test-heading" className="space-y-3 rounded-xl border border-border bg-card p-4 sm:p-5">
            <div className="space-y-1">
              <h2 id="connection-test-heading" className="text-lg font-semibold">Connection test</h2>
              <p className="text-sm leading-6 text-muted-foreground">
                The test sends a fixed probe with no workspace content to OpenAI. It runs only when you select Test connection and may incur a small token charge. No automatic retry is sent.
              </p>
            </div>
            <Button type="button" disabled={!configuration || keyState !== "saved" || testing} onClick={() => void testConnection()}>
              {testing ? "Testing connection…" : "Test connection (may incur token charges)"}
            </Button>
            {configuration && <div role="status" aria-live="polite" className="space-y-1 text-sm">
              <p className="font-medium">{statusLabels[connectionStatus]}</p>
              <p className="text-muted-foreground">{statusDescriptions[connectionStatus]}</p>
            </div>}
          </section>

          <section aria-labelledby="provider-usage-heading" className="space-y-3 rounded-xl border border-border bg-card p-4 sm:p-5">
            <div>
              <h2 id="provider-usage-heading" className="text-lg font-semibold">Recent token usage</h2>
              <p className="text-sm text-muted-foreground">Only token counts, model IDs and request latency are retained; prompts and model responses are not.</p>
            </div>
            {displayedUsage.length === 0 ? (
              <p className="text-sm text-muted-foreground">No successful provider requests have usage records yet.</p>
            ) : (
              <ol className="divide-y divide-border" aria-label="Recent provider usage">
                {displayedUsage.slice(0, 10).map((item) => (
                  <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                    <span>{item.modelId} · {item.totalTokens} tokens ({item.inputTokens} input, {item.outputTokens} output)</span>
                    <span className="text-muted-foreground">{item.latencyMs} ms · {item.createdAt}</span>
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
