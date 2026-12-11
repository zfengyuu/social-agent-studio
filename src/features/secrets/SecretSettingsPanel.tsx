import { useEffect, useRef, useState, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

type SecretState = "saved" | "missing" | "unavailable";

type SecretStatus = {
  state: SecretState;
};

type Props = {
  workspaceId: string | null;
  onStatusChange?: (status: SecretState) => void;
};

const STATUS_LABELS: Record<SecretState, string> = {
  saved: "Saved in macOS Keychain",
  missing: "Missing",
  unavailable: "Keychain unavailable",
};

function parseStatus(value: unknown): SecretStatus | null {
  if (
    typeof value === "object" &&
    value !== null &&
    "state" in value &&
    (value.state === "saved" ||
      value.state === "missing" ||
      value.state === "unavailable")
  ) {
    return { state: value.state };
  }
  return null;
}

export default function SecretSettingsPanel({ workspaceId, onStatusChange }: Props) {
  const [status, setStatus] = useState<SecretState | null>(null);
  const apiKeyInput = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(Boolean(workspaceId));
  const [saving, setSaving] = useState(false);
  const [confirmingRemoval, setConfirmingRemoval] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (apiKeyInput.current) apiKeyInput.current.value = "";
    setStatus(null);
    setError(null);
    setNotice(null);

    if (!workspaceId) {
      setLoading(false);
      onStatusChange?.("missing");
      return () => {
        active = false;
      };
    }

    setLoading(true);
    void invoke<SecretStatus | null>("get_ai_provider_key_status", { workspaceId })
      .then((response) => {
        if (!active) return;
        const parsed = parseStatus(response);
        const nextStatus = parsed?.state ?? "unavailable";
        setStatus(nextStatus);
        onStatusChange?.(nextStatus);
        if (!parsed) setError("Keychain status could not be confirmed.");
      })
      .catch(() => {
        if (active) {
          setStatus("unavailable");
          onStatusChange?.("unavailable");
          setError("Keychain status could not be confirmed.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [workspaceId, onStatusChange]);

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submittedKey = apiKeyInput.current?.value ?? "";
    if (!workspaceId || !submittedKey) return;

    if (apiKeyInput.current) apiKeyInput.current.value = "";
    setSaving(true);
    setError(null);
    setNotice(null);

    try {
      const response = await invoke<SecretStatus>("save_ai_provider_key", {
        apiKey: submittedKey,
        workspaceId,
      });
      const parsed = parseStatus(response);
      if (!parsed || parsed.state !== "saved") {
        setError("The key could not be saved. Check Keychain status and retry.");
        return;
      }
      setStatus(parsed.state);
      onStatusChange?.(parsed.state);
      setNotice("Provider key saved in macOS Keychain.");
    } catch {
      setError("The key could not be saved. Check Keychain status and retry.");
    } finally {
      setSaving(false);
    }
  }

  async function handleRemove() {
    if (!workspaceId) return;
    setSaving(true);
    setError(null);
    setNotice(null);

    try {
      const response = await invoke<SecretStatus>("remove_ai_provider_key", { workspaceId });
      const parsed = parseStatus(response);
      if (!parsed || parsed.state !== "missing") {
        setError("Keychain removal could not be confirmed. Check status and retry.");
        return;
      }
      setStatus(parsed.state);
      onStatusChange?.(parsed.state);
      setNotice("Provider key removed from macOS Keychain.");
    } catch {
      setError("Keychain removal could not be confirmed. Check status and retry.");
    } finally {
      setSaving(false);
      setConfirmingRemoval(false);
    }
  }

  return (
    <section
      aria-labelledby="provider-key-heading"
      className="rounded-xl border border-border bg-card p-5 shadow-sm sm:p-6"
    >
      <div className="mb-5 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="provider-key-heading" className="text-lg font-semibold">
            Provider credentials
          </h2>
          {workspaceId && status && (
            <Badge variant={status === "saved" ? "secondary" : "outline"}>
              {STATUS_LABELS[status]}
            </Badge>
          )}
        </div>
        <p className="text-sm text-muted-foreground">
          The AI provider API key is stored in macOS Keychain. Its value is never shown after saving.
        </p>
      </div>

      {!workspaceId ? (
        <p className="text-sm text-muted-foreground">
          Select a workspace before adding a provider key.
        </p>
      ) : loading ? (
        <p role="status" className="text-sm text-muted-foreground">
          Checking Keychain status…
        </p>
      ) : (
        <div className="grid max-w-3xl gap-4">
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {notice && (
            <p role="status" className="text-sm text-muted-foreground">
              {notice}
            </p>
          )}
          <form onSubmit={(event) => void handleSave(event)} className="grid gap-2">
            <label htmlFor="ai-provider-api-key" className="text-sm font-medium">
              AI provider API key
            </label>
            <Input
              ref={apiKeyInput}
              id="ai-provider-api-key"
              type="password"
              name="ai-provider-api-key"
              autoComplete="new-password"
              autoCapitalize="off"
              spellCheck={false}
              maxLength={4096}
              required
              disabled={saving}
              onChange={() => {
                setError(null);
                setNotice(null);
              }}
              placeholder={status === "saved" ? "Enter a replacement key" : "Paste provider key"}
              aria-describedby="ai-provider-key-help"
            />
            <p id="ai-provider-key-help" className="text-xs text-muted-foreground">
              Keys are workspace-scoped. Saved values cannot be read back by the interface.
            </p>
            <div className="flex flex-wrap gap-2 pt-1">
              <Button type="submit" disabled={saving}>
                {saving ? "Saving…" : status === "saved" ? "Update key" : "Save key"}
              </Button>
              {status === "saved" && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={saving}
                  onClick={() => setConfirmingRemoval(true)}
                >
                  Remove key
                </Button>
              )}
            </div>
          </form>
        </div>
      )}

      <Dialog open={confirmingRemoval} onOpenChange={setConfirmingRemoval}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove provider key?</DialogTitle>
            <DialogDescription>
              This removes the selected workspace&apos;s key from macOS Keychain.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => setConfirmingRemoval(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={saving}
              onClick={() => void handleRemove()}
            >
              {saving ? "Removing…" : "Confirm removal"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
