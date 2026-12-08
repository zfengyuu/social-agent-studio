import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { appErrorMessage } from "@/lib/app-errors";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

type AvailableDatabase = {
  status: "available";
  schemaVersion: number;
  journalMode: "delete" | "truncate" | "persist" | "memory" | "wal" | "off" | "unknown";
};

type DatabaseHealth = AvailableDatabase | { status: "unavailable" };

type DiagnosticReport = {
  appVersion: string;
  operatingSystem: "macos" | "windows" | "linux" | "ios" | "android";
  architecture: "aarch64" | "x86_64" | "x86" | "arm" | "arm64";
  database: DatabaseHealth;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseReport(value: unknown): DiagnosticReport | null {
  if (!isRecord(value) || !isRecord(value.database)) return null;
  const platforms = ["macos", "windows", "linux", "ios", "android"];
  const architectures = ["aarch64", "x86_64", "x86", "arm", "arm64"];
  const appVersion = value.appVersion;
  const operatingSystem = value.operatingSystem;
  const architecture = value.architecture;
  const database = value.database;
  if (
    typeof appVersion !== "string" ||
    !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(appVersion) ||
    typeof operatingSystem !== "string" ||
    !platforms.includes(operatingSystem) ||
    typeof architecture !== "string" ||
    !architectures.includes(architecture)
  ) {
    return null;
  }
  if (database.status === "unavailable") {
    return { appVersion, operatingSystem: operatingSystem as DiagnosticReport["operatingSystem"], architecture: architecture as DiagnosticReport["architecture"], database: { status: "unavailable" } };
  }
  const journalModes = ["delete", "truncate", "persist", "memory", "wal", "off", "unknown"];
  if (
    database.status !== "available" ||
    !Number.isSafeInteger(database.schemaVersion) ||
    (database.schemaVersion as number) < 0 ||
    typeof database.journalMode !== "string" ||
    !journalModes.includes(database.journalMode)
  ) {
    return null;
  }
  return {
    appVersion,
    operatingSystem: operatingSystem as DiagnosticReport["operatingSystem"],
    architecture: architecture as DiagnosticReport["architecture"],
    database: {
      status: "available",
      schemaVersion: database.schemaVersion as number,
      journalMode: database.journalMode as AvailableDatabase["journalMode"],
    },
  };
}

function formatReport(report: DiagnosticReport): string {
  return JSON.stringify(
    {
      appVersion: report.appVersion,
      operatingSystem: report.operatingSystem,
      architecture: report.architecture,
      database: report.database,
    },
    null,
    2,
  );
}

export default function DiagnosticsPage() {
  const [report, setReport] = useState<DiagnosticReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copyNotice, setCopyNotice] = useState<string | null>(null);
  const [manualCopyReport, setManualCopyReport] = useState<string | null>(null);

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError(null);
    setCopyNotice(null);
    setManualCopyReport(null);
    try {
      const parsed = parseReport(await invoke<unknown>("get_diagnostics"));
      if (!parsed) throw new Error("invalid diagnostics response");
      setReport(parsed);
    } catch {
      setReport(null);
      setError("Diagnostics could not be loaded. Retry.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  async function retryDatabase() {
    setRetrying(true);
    setError(null);
    setCopyNotice(null);
    setManualCopyReport(null);
    try {
      const parsed = parseReport(await invoke<unknown>("retry_database"));
      if (!parsed) throw new Error("invalid diagnostics response");
      setReport(parsed);
    } catch (retryError) {
      setError(appErrorMessage(retryError, "The local database could not be reopened. Check app data access and retry."));
    } finally {
      setRetrying(false);
    }
  }

  async function copyDiagnostics() {
    if (!report) return;
    const text = formatReport(report);
    setCopyNotice(null);
    setManualCopyReport(null);
    try {
      if (!navigator.clipboard?.writeText) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(text);
      setCopyNotice("Diagnostics copied.");
    } catch {
      setManualCopyReport(text);
      setError("Clipboard access is unavailable. Select and copy this redacted report manually.");
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-5 lg:p-8">
      <header className="space-y-3">
        <Badge variant="outline" className="w-fit">Local health</Badge>
        <div className="space-y-2">
          <h1 className="text-3xl font-semibold tracking-tight">Diagnostics</h1>
          <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
            Check local database health and copy a report containing only app and database health fields.
          </p>
        </div>
      </header>

      {loading ? (
        <p role="status" className="text-sm text-muted-foreground">Loading local diagnostics…</p>
      ) : error && !report ? (
        <section className="rounded-xl border border-destructive/40 bg-destructive/5 p-5" aria-labelledby="diagnostics-error-heading">
          <h2 id="diagnostics-error-heading" className="font-semibold">Diagnostics unavailable</h2>
          <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>
          <Button className="mt-4" variant="outline" onClick={() => void loadReport()}>Retry diagnostics</Button>
        </section>
      ) : report ? (
        <section className="rounded-xl border border-border bg-card p-5 shadow-sm sm:p-6" aria-labelledby="database-health-heading">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="database-health-heading" className="text-lg font-semibold">Database health</h2>
            <Badge variant={report.database.status === "available" ? "secondary" : "destructive"}>
              {report.database.status === "available" ? "Database available" : "Database unavailable"}
            </Badge>
          </div>
          {report.database.status === "available" ? (
            <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
              <div><dt className="text-muted-foreground">Schema</dt><dd>Schema version {report.database.schemaVersion}</dd></div>
              <div><dt className="text-muted-foreground">Journal mode</dt><dd>{report.database.journalMode.toUpperCase()}</dd></div>
            </dl>
          ) : (
            <div className="mt-4 space-y-3">
              <p className="max-w-2xl text-sm text-muted-foreground">
                The app cannot access its local database. Restore access to the app data folder, then retry or restart the app.
              </p>
              <Button variant="outline" disabled={retrying} onClick={() => void retryDatabase()}>
                {retrying ? "Retrying…" : "Retry database"}
              </Button>
            </div>
          )}
          {error && <p role="alert" className="mt-4 text-sm text-destructive">{error}</p>}
          {copyNotice && <p role="status" className="mt-4 text-sm text-muted-foreground">{copyNotice}</p>}
          <div className="mt-5 space-y-3">
            <Button onClick={() => void copyDiagnostics()}>Copy diagnostics</Button>
            {manualCopyReport && (
              <div className="grid gap-2">
                <label htmlFor="redacted-diagnostics-report" className="text-sm font-medium">Redacted diagnostics report</label>
                <textarea
                  id="redacted-diagnostics-report"
                  aria-label="Redacted diagnostics report"
                  className="min-h-48 w-full rounded-md border border-input bg-background p-3 font-mono text-xs"
                  readOnly
                  value={manualCopyReport}
                  onFocus={(event) => event.currentTarget.select()}
                />
              </div>
            )}
          </div>
        </section>
      ) : null}

      <section className="rounded-xl border border-border bg-muted/30 p-5" aria-labelledby="report-content-heading">
        <h2 id="report-content-heading" className="font-medium">Included fields</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          App version, operating system, architecture and database health only. The report omits local paths, workspace content, credentials, tokens and raw error details.
        </p>
      </section>
    </main>
  );
}
