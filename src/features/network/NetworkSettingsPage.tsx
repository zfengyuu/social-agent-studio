import { useEffect, useMemo, useState, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { appErrorMessage } from "@/lib/app-errors";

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

function safeError(error: unknown, fallback: string) {
  return appErrorMessage(error, fallback);
}

export default function NetworkSettingsPage() {
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [configs, setConfigs] = useState<NetworkConfig[]>([]);
  const [credentialCleanupPending, setCredentialCleanupPending] = useState(false);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<NetworkConfig | null>(null);

  async function loadWorkspace() {
    setLoading(true);
    setError(null);
    try {
      const selected = await invoke<Workspace | null>("get_selected_workspace");
      setWorkspaceId(selected?.id ?? null);
    } catch (loadError) {
      setError(safeError(loadError, "The selected workspace could not be loaded."));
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
        if (active) setError(safeError(loadError, "Network settings could not be loaded."));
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
      setError(safeError(
        loadError,
        "The change completed, but the current workspace state could not be refreshed. Reload before retrying.",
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
        setNotice("Network configuration updated.");
      } else {
        await invoke("create_network_config", { input: args });
        setNotice("Network configuration saved.");
      }
      setEditingId(null);
      setForm(emptyForm);
      await refresh();
    } catch (saveError) {
      setError(safeError(saveError, "Network configuration could not be saved."));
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
        ? `Connection succeeded${result.latencyMs === null ? "." : ` in ${result.latencyMs} ms.`}`
        : "Connection failed. Check the proxy settings and try again.");
      await refresh();
    } catch (testError) {
      setError(safeError(testError, "Connection status could not be confirmed."));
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
      setNotice("Network configuration deleted.");
      setPendingDelete(null);
      if (editingId === pendingDelete.id) startNew();
      await refresh();
    } catch (deleteError) {
      setError(safeError(deleteError, "Network configuration could not be deleted."));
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
      setNotice("Profile network assignment updated.");
      await refresh();
    } catch (assignmentError) {
      setError(safeError(assignmentError, "Close the browser profile before changing its proxy."));
    }
  }

  return (
    <section className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-5 lg:p-8">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2">
          <h1 className="text-3xl font-semibold tracking-tight">Network settings</h1>
          <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
            Configure an authorized proxy for selected browser profiles. A connection check opens a tunnel to example.com:443 only after you select Test connection.
          </p>
        </div>
        <Button type="button" variant="outline" onClick={startNew} disabled={!workspaceId || saving}>
          New proxy
        </Button>
      </header>

      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {credentialCleanupPending && (
        <p role="alert" className="text-sm text-destructive">
          The proxy change completed, but Keychain credential cleanup is still pending. The app will retry when network settings load again.
        </p>
      )}
      {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
      {loading ? (
        <p role="status" className="text-sm text-muted-foreground">Loading network settings…</p>
      ) : !workspaceId ? (
        <p className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">
          Select a workspace before managing network settings.
        </p>
      ) : (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1.2fr)_minmax(20rem,0.8fr)]">
          <section aria-labelledby="proxy-list-heading" className="rounded-xl border border-border bg-card p-5 shadow-sm sm:p-6">
            <div className="mb-4 flex items-center justify-between gap-3">
              <div>
                <h2 id="proxy-list-heading" className="text-lg font-semibold">Saved proxies</h2>
                <p className="mt-1 text-sm text-muted-foreground">Credentials stay in macOS Keychain.</p>
              </div>
              <Badge variant="outline">{configs.length}</Badge>
            </div>
            {configs.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border p-5 text-sm text-muted-foreground">
                No proxy configurations yet.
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
                          {config.credentialsSaved && <Badge variant="outline">Keychain credentials saved</Badge>}
                        </div>
                        <p className="break-all text-sm text-muted-foreground">{config.host}:{config.port}{config.location ? ` · ${config.location}` : ""}</p>
                        <p className="text-xs text-muted-foreground" aria-label={`${config.name} connection status`}>
                          {config.lastTestState === "connected"
                            ? `Last check connected${config.lastTestLatencyMs === null ? "" : ` · ${config.lastTestLatencyMs} ms`}`
                            : config.lastTestState === "failed" ? "Last check failed" : "Not checked"}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => void testConnection(config)}>
                          Test connection
                        </Button>
                        <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => startEdit(config)}>
                          Edit
                        </Button>
                        <Button type="button" variant="destructive" size="sm" disabled={saving} onClick={() => setPendingDelete(config)}>
                          Delete
                        </Button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="proxy-form-heading" className="rounded-xl border border-border bg-card p-5 shadow-sm sm:p-6">
            <div className="mb-4 space-y-1">
              <h2 id="proxy-form-heading" className="text-lg font-semibold">{editingId ? "Edit proxy" : "Add proxy"}</h2>
              <p className="text-sm text-muted-foreground">Credentials are supported only for HTTPS proxy connections.</p>
            </div>
            <form onSubmit={(event) => void save(event)} className="grid gap-3">
              <label className="grid gap-1 text-sm font-medium" htmlFor="network-name">Name
                <Input id="network-name" value={form.name} maxLength={80} required disabled={saving} onChange={(event) => setForm({ ...form, name: event.target.value })} />
              </label>
              <label className="grid gap-1 text-sm font-medium" htmlFor="network-protocol">Protocol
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
                  <option value="socks5">SOCKS5 (no authentication)</option>
                </select>
              </label>
              <label className="grid gap-1 text-sm font-medium" htmlFor="network-host">Proxy host
                <Input id="network-host" value={form.host} maxLength={255} placeholder="proxy.example.com" required disabled={saving} onChange={(event) => setForm({ ...form, host: event.target.value })} />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="grid gap-1 text-sm font-medium" htmlFor="network-port">Port
                  <Input id="network-port" type="number" min={1} max={65535} value={form.port} required disabled={saving} onChange={(event) => setForm({ ...form, port: event.target.value })} />
                </label>
                <label className="grid gap-1 text-sm font-medium" htmlFor="network-location">Location (optional)
                  <Input id="network-location" value={form.location} maxLength={120} disabled={saving} onChange={(event) => setForm({ ...form, location: event.target.value })} />
                </label>
              </div>
              <div className="grid gap-3 rounded-lg border border-border p-3">
                <p className="text-sm font-medium">Proxy credentials</p>
                <label className="grid gap-1 text-sm" htmlFor="network-username">Username
                  <Input id="network-username" type="password" autoComplete="new-password" value={form.username} disabled={saving || form.protocol !== "https"} onChange={(event) => setForm({ ...form, username: event.target.value })} />
                </label>
                <label className="grid gap-1 text-sm" htmlFor="network-password">Password
                  <Input id="network-password" type="password" autoComplete="new-password" value={form.password} disabled={saving || form.protocol !== "https"} onChange={(event) => setForm({ ...form, password: event.target.value })} />
                </label>
                {editingId && configs.find((config) => config.id === editingId)?.credentialsSaved && (
                  <label className="flex items-center gap-2 text-sm text-muted-foreground">
                    <input type="checkbox" checked={form.clearCredentials} disabled={saving} onChange={(event) => setForm({ ...form, clearCredentials: event.target.checked })} />
                    Remove saved credentials
                  </label>
                )}
              </div>
              <div className="flex flex-wrap gap-2 pt-2">
                <Button type="submit" disabled={saving}>{saving ? "Saving…" : editingId ? "Save changes" : "Save proxy"}</Button>
                {editingId && <Button type="button" variant="outline" disabled={saving} onClick={startNew}>Cancel</Button>}
              </div>
            </form>
          </section>

          <section aria-labelledby="profile-network-heading" className="rounded-xl border border-border bg-card p-5 shadow-sm sm:p-6 xl:col-span-2">
            <div className="mb-4 space-y-1">
              <h2 id="profile-network-heading" className="text-lg font-semibold">Profile assignments</h2>
              <p className="text-sm text-muted-foreground">Close a profile browser before changing its network assignment.</p>
            </div>
            {profiles.length === 0 ? (
              <p className="text-sm text-muted-foreground">No active profiles in this workspace.</p>
            ) : (
              <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {profiles.map((profile) => (
                  <li key={profile.id} className="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-[1fr_16rem] sm:items-center">
                    <span className="truncate text-sm font-medium">{profile.name}</span>
                    <select
                      aria-label={`Proxy for ${profile.name}`}
                      className="h-8 min-w-0 rounded-lg border border-input bg-background px-2 text-sm"
                      value={assignments.get(profile.id) ?? ""}
                      disabled={saving}
                      onChange={(event) => void assignProfile(profile.id, event.target.value)}
                    >
                      <option value="">No proxy</option>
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
            <h2 id="delete-proxy-title" className="text-lg font-semibold">Delete {pendingDelete.name}?</h2>
            <p id="delete-proxy-description" className="mt-2 text-sm text-muted-foreground">This removes the proxy and its profile assignments from this workspace.</p>
            <div className="mt-5 flex justify-end gap-2">
              <Button type="button" variant="outline" disabled={saving} onClick={() => setPendingDelete(null)}>Cancel</Button>
              <Button type="button" variant="destructive" disabled={saving} onClick={() => void deleteConfig()}>Delete proxy</Button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
