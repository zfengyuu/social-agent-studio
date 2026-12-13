import { useEffect, useMemo, useState, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { appErrorKey } from "@/lib/app-errors";
import { uiLocaleFromLanguage } from "@/i18n/locale";
import { formatNumber } from "@/lib/locale-format";

type Workspace = { id: string };
type Profile = {
  id: string;
  name: string;
  status: "active" | "archived";
};
type NetworkConfig = {
  id: string;
  name: string;
  protocol: "http" | "https" | "socks5";
  host: string;
  port: number;
  location: string | null;
  credentialsSaved: boolean;
  lastTestAt: string | null;
  lastTestState: "connected" | "failed" | null;
  lastTestLatencyMs: number | null;
  assignedProfileIds: string[];
};
type NetworkConfigList = {
  configs: NetworkConfig[];
  credentialCleanupPending: boolean;
};
type NetworkConfigUpdateResult = {
  config: NetworkConfig;
  credentialCleanupPending: boolean;
};
type NetworkConfigDeleteResult = { credentialCleanupPending: boolean };
type TestResult = { connected: boolean; latencyMs: number | null };
type NetworkNotice = { key: string; latencyMs?: number };
type FormState = {
  name: string;
  protocol: NetworkConfig["protocol"];
  host: string;
  port: string;
  location: string;
  username: string;
  password: string;
  clearCredentials: boolean;
};

const emptyForm: FormState = {
  name: "",
  protocol: "http",
  host: "",
  port: "8080",
  location: "",
  username: "",
  password: "",
  clearCredentials: false,
};

export default function NetworkSettingsPage() {
  const { t } = useTranslation("system");
  const { t: errorsT } = useTranslation("errors");
  const { i18n } = useTranslation("system");
  const locale = uiLocaleFromLanguage(i18n.resolvedLanguage ?? i18n.language);
  const safeErrorKey = (error: unknown, fallbackKey: string) => appErrorKey(error, fallbackKey);
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [configs, setConfigs] = useState<NetworkConfig[]>([]);
  const [credentialCleanupPending, setCredentialCleanupPending] = useState(false);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<NetworkNotice | null>(null);
  const [pendingDelete, setPendingDelete] = useState<NetworkConfig | null>(null);

  async function loadWorkspace() {
    setLoading(true);
    setError(null);
    try {
      const selected = await invoke<Workspace | null>("get_selected_workspace");
      setWorkspaceId(selected?.id ?? null);
    } catch (loadError) {
      setError(safeErrorKey(loadError, "selectedWorkspaceLoadFailed"));
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadWorkspace();
  }, []);

  useEffect(() => {
    if (!workspaceId) {
      setConfigs([]);
      setCredentialCleanupPending(false);
      setProfiles([]);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setError(null);
    Promise.all([
      invoke<NetworkConfigList>("list_network_configs", { workspaceId }),
      invoke<Profile[]>("list_profiles", { archived: false }),
    ])
      .then(([networkConfigList, profileItems]) => {
        if (!active) return;
        setConfigs(networkConfigList.configs);
        setCredentialCleanupPending(networkConfigList.credentialCleanupPending);
        setProfiles(profileItems.filter((profile) => profile.status === "active"));
      })
      .catch((loadError: unknown) => {
        if (active) setError(safeErrorKey(loadError, "networkSettingsUnavailable"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [workspaceId]);

  const assignments = useMemo(() => {
    const result = new Map<string, string>();
    for (const config of configs) {
      for (const profileId of config.assignedProfileIds) result.set(profileId, config.id);
    }
    return result;
  }, [configs]);

  function startNew() {
    setEditingId(null);
    setForm(emptyForm);
    setError(null);
    setNotice(null);
  }

  function startEdit(config: NetworkConfig) {
    setEditingId(config.id);
    setForm({
      ...emptyForm,
      name: config.name,
      protocol: config.protocol,
      host: config.host,
      port: String(config.port),
      location: config.location ?? "",
    });
    setError(null);
    setNotice(null);
  }

  async function refresh() {
    if (!workspaceId) return;
    try {
      const [networkConfigList, profileItems] = await Promise.all([
        invoke<NetworkConfigList>("list_network_configs", { workspaceId }),
        invoke<Profile[]>("list_profiles", { archived: false }),
      ]);
      setConfigs(networkConfigList.configs);
      setCredentialCleanupPending(networkConfigList.credentialCleanupPending);
      setProfiles(profileItems.filter((profile) => profile.status === "active"));
    } catch (loadError) {
      setError(safeErrorKey(
        loadError,
        "networkStateRefreshFailed",
      ));
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!workspaceId) return;
    const submittedUsername = form.username;
    const submittedPassword = form.password;
    setForm((current) => ({ ...current, username: "", password: "" }));
    setSaving(true);
    setError(null);
    setNotice(null);
    const args = {
      workspaceId,
      name: form.name,
      protocol: form.protocol,
      host: form.host,
      port: Number(form.port),
      location: form.location || null,
      username: submittedUsername || null,
      password: submittedPassword || null,
    };
    try {
      if (editingId) {
        const result = await invoke<NetworkConfigUpdateResult>("update_network_config", {
          input: {
            ...args,
            configId: editingId,
            clearCredentials: form.clearCredentials,
          },
        });
        setCredentialCleanupPending(result.credentialCleanupPending);
        setNotice({ key: "network.updated" });
      } else {
        await invoke("create_network_config", { input: args });
        setNotice({ key: "network.saved" });
      }
      setEditingId(null);
      setForm(emptyForm);
      await refresh();
    } catch (saveError) {
      setError(safeErrorKey(saveError, "networkConfigurationSaveFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function testConnection(config: NetworkConfig) {
    if (!workspaceId) return;
    setError(null);
    setNotice(null);
    setSaving(true);
    try {
      const result = await invoke<TestResult>("test_network_config", {
        workspaceId,
        configId: config.id,
      });
      setNotice(result.connected
        ? result.latencyMs === null
          ? { key: "network.succeeded" }
          : { key: "network.succeededWithLatency", latencyMs: result.latencyMs }
        : { key: "network.failed" });
      await refresh();
    } catch (testError) {
      setError(safeErrorKey(testError, "networkConnectionStatusUnknown"));
    } finally {
      setSaving(false);
    }
  }

  async function deleteConfig() {
    if (!workspaceId || !pendingDelete) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const result = await invoke<NetworkConfigDeleteResult>("delete_network_config", {
        workspaceId,
        configId: pendingDelete.id,
      });
      setCredentialCleanupPending(result.credentialCleanupPending);
      setNotice({ key: "network.deleted" });
      setPendingDelete(null);
      if (editingId === pendingDelete.id) startNew();
      await refresh();
    } catch (deleteError) {
      setError(safeErrorKey(deleteError, "networkConfigurationDeleteFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function assignProfile(profileId: string, networkConfigId: string) {
    if (!workspaceId) return;
    setError(null);
    setNotice(null);
    try {
      await invoke("set_profile_network_config", {
        workspaceId,
        profileId,
        networkConfigId: networkConfigId || null,
      });
      setNotice({ key: "network.assignmentUpdated" });
      await refresh();
    } catch (assignmentError) {
      setError(safeErrorKey(assignmentError, "profileProxyChangeBlocked"));
    }
  }

  return (
    <section className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 lg:p-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight">{t("network.title")}</h1>
          <p className="max-w-2xl text-sm leading-5 text-muted-foreground">
            {t("network.description")}
          </p>
        </div>
        <Button type="button" variant="outline" onClick={startNew} disabled={!workspaceId || saving}>
          {t("network.newProxy")}
        </Button>
      </header>

      {error && <p role="alert" className="text-sm text-destructive">{errorsT(error)}</p>}
      {credentialCleanupPending && (
        <p role="alert" className="text-sm text-destructive">
          {t("network.cleanupPending")}
        </p>
      )}
      {notice && <p role="status" className="text-sm text-muted-foreground">{t(notice.key, { latency: notice.latencyMs === undefined ? "" : formatNumber(notice.latencyMs, locale) })}</p>}
      {loading ? (
        <p role="status" className="text-sm text-muted-foreground">{t("network.loading")}</p>
      ) : !workspaceId ? (
        <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
          {t("network.selectWorkspace")}
        </p>
      ) : (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1.2fr)_minmax(20rem,0.8fr)]">
          <section aria-labelledby="proxy-list-heading" className="rounded-xl border border-border bg-card p-4 sm:p-5">
            <div className="mb-4 flex items-center justify-between gap-3">
              <div>
                <h2 id="proxy-list-heading" className="text-lg font-semibold">{t("network.savedProxies")}</h2>
                <p className="mt-1 text-sm text-muted-foreground">{t("network.credentialsStored")}</p>
              </div>
              <Badge variant="outline">{configs.length}</Badge>
            </div>
            {configs.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
                {t("network.noneSaved")}
              </p>
            ) : (
              <ul className="grid gap-3">
                {configs.map((config) => (
                  <li key={config.id} className="rounded-lg border border-border p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-medium">{config.name}</h3>
                          <Badge variant="secondary">{config.protocol.toUpperCase()}</Badge>
                          {config.credentialsSaved && <Badge variant="outline">{t("network.keychainSaved")}</Badge>}
                        </div>
                        <p className="break-all text-sm text-muted-foreground">{config.host}:{config.port}{config.location ? ` · ${config.location}` : ""}</p>
                        <p className="text-xs text-muted-foreground" aria-label={t("network.connectionStatusFor", { name: config.name })}>
                          {config.lastTestState === "connected"
                            ? t("network.lastCheckConnected", { latency: config.lastTestLatencyMs === null ? "" : ` · ${formatNumber(config.lastTestLatencyMs, locale)} ${t("network.milliseconds")}` })
                            : config.lastTestState === "failed" ? t("network.lastCheckFailed") : t("network.notChecked")}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => void testConnection(config)}>
                          {t("network.testConnection")}
                        </Button>
                        <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => startEdit(config)}>
                          {t("network.edit")}
                        </Button>
                        <Button type="button" variant="destructive" size="sm" disabled={saving} onClick={() => setPendingDelete(config)}>
                          {t("network.delete")}
                        </Button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="proxy-form-heading" className="rounded-xl border border-border bg-card p-4 sm:p-5">
            <div className="mb-4 space-y-1">
              <h2 id="proxy-form-heading" className="text-lg font-semibold">{editingId ? t("network.editProxy") : t("network.addProxy")}</h2>
              <p className="text-sm text-muted-foreground">{t("network.httpsOnly")}</p>
            </div>
            <form onSubmit={(event) => void save(event)} className="grid gap-3">
              <label className="grid gap-1 text-sm font-medium" htmlFor="network-name">{t("network.name")}
                <Input id="network-name" value={form.name} maxLength={80} required disabled={saving} onChange={(event) => setForm({ ...form, name: event.target.value })} />
              </label>
              <label className="grid gap-1 text-sm font-medium" htmlFor="network-protocol">{t("network.protocol")}
                <select id="network-protocol" className="h-8 rounded-lg border border-input bg-background px-2 text-sm" value={form.protocol} disabled={saving} onChange={(event) => {
                  const protocol = event.target.value as FormState["protocol"];
                  setForm({
                    ...form,
                    protocol,
                    ...(protocol === "https" ? {} : { username: "", password: "" }),
                  });
                }}>
                  <option value="http">HTTP</option>
                  <option value="https">HTTPS</option>
                  <option value="socks5">SOCKS5 {t("network.noAuthentication")}</option>
                </select>
              </label>
              <label className="grid gap-1 text-sm font-medium" htmlFor="network-host">{t("network.proxyHost")}
                <Input id="network-host" value={form.host} maxLength={255} placeholder="proxy.example.com" required disabled={saving} onChange={(event) => setForm({ ...form, host: event.target.value })} />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="grid gap-1 text-sm font-medium" htmlFor="network-port">{t("network.port")}
                  <Input id="network-port" type="number" min={1} max={65535} value={form.port} required disabled={saving} onChange={(event) => setForm({ ...form, port: event.target.value })} />
                </label>
                <label className="grid gap-1 text-sm font-medium" htmlFor="network-location">{t("network.location")}
                  <Input id="network-location" value={form.location} maxLength={120} disabled={saving} onChange={(event) => setForm({ ...form, location: event.target.value })} />
                </label>
              </div>
              <div className="grid gap-3 rounded-lg border border-border p-3">
                <p className="text-sm font-medium">{t("network.credentials")}</p>
                <label className="grid gap-1 text-sm" htmlFor="network-username">{t("network.username")}
                  <Input id="network-username" type="password" autoComplete="new-password" value={form.username} disabled={saving || form.protocol !== "https"} onChange={(event) => setForm({ ...form, username: event.target.value })} />
                </label>
                <label className="grid gap-1 text-sm" htmlFor="network-password">{t("network.password")}
                  <Input id="network-password" type="password" autoComplete="new-password" value={form.password} disabled={saving || form.protocol !== "https"} onChange={(event) => setForm({ ...form, password: event.target.value })} />
                </label>
                {editingId && configs.find((config) => config.id === editingId)?.credentialsSaved && (
                  <label className="flex items-center gap-2 text-sm text-muted-foreground">
                    <input type="checkbox" checked={form.clearCredentials} disabled={saving} onChange={(event) => setForm({ ...form, clearCredentials: event.target.checked })} />
                    {t("network.clearCredentials")}
                  </label>
                )}
              </div>
              <div className="flex flex-wrap gap-2 pt-2">
                <Button type="submit" disabled={saving}>{saving ? t("integrations.saving") : editingId ? t("network.saveChanges") : t("network.saveProxy")}</Button>
                {editingId && <Button type="button" variant="outline" disabled={saving} onClick={startNew}>{t("network.cancel")}</Button>}
              </div>
            </form>
          </section>

          <section aria-labelledby="profile-network-heading" className="rounded-xl border border-border bg-card p-4 sm:p-5 xl:col-span-2">
            <div className="mb-4 space-y-1">
              <h2 id="profile-network-heading" className="text-lg font-semibold">{t("network.profileAssignments")}</h2>
              <p className="text-sm text-muted-foreground">{t("network.closeBeforeChange")}</p>
            </div>
            {profiles.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("network.noProfiles")}</p>
            ) : (
              <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {profiles.map((profile) => (
                  <li key={profile.id} className="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-[1fr_16rem] sm:items-center">
                    <span className="truncate text-sm font-medium">{profile.name}</span>
                    <select
                      aria-label={t("network.proxyFor", { name: profile.name })}
                      className="h-8 min-w-0 rounded-lg border border-input bg-background px-2 text-sm"
                      value={assignments.get(profile.id) ?? ""}
                      disabled={saving}
                      onChange={(event) => void assignProfile(profile.id, event.target.value)}
                    >
                      <option value="">{t("network.noProxy")}</option>
                      {configs.map((config) => <option key={config.id} value={config.id}>{config.name}</option>)}
                    </select>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {pendingDelete && (
        <div role="alertdialog" aria-labelledby="delete-proxy-title" aria-describedby="delete-proxy-description" className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-xl border border-border bg-card p-5 shadow-xl">
            <h2 id="delete-proxy-title" className="text-lg font-semibold">{t("network.deleteNamed", { name: pendingDelete.name })}</h2>
            <p id="delete-proxy-description" className="mt-2 text-sm text-muted-foreground">{t("network.deleteDescription")}</p>
            <div className="mt-5 flex justify-end gap-2">
              <Button type="button" variant="outline" disabled={saving} onClick={() => setPendingDelete(null)}>{t("network.cancel")}</Button>
              <Button type="button" variant="destructive" disabled={saving} onClick={() => void deleteConfig()}>{t("network.delete")}</Button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
