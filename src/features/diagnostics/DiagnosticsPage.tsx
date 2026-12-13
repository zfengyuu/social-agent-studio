import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useTranslation } from "react-i18next";
import { appErrorKey } from "@/lib/app-errors";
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
  const { t } = useTranslation("system");
  const { t: errorsT } = useTranslation("errors");
  const [report, setReport] = useState<DiagnosticReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [retrying, setRetrying] = useState(false);
  const [errorKey, setErrorKey] = useState<{ namespace: "system" | "errors"; key: string } | null>(null);
  const [copyNotice, setCopyNotice] = useState(false);
  const [manualCopyReport, setManualCopyReport] = useState<string | null>(null);
  const error = errorKey ? (errorKey.namespace === "system" ? t(errorKey.key) : errorsT(errorKey.key)) : null;

  const loadReport = useCallback(async () => {
    setLoading(true);
    setErrorKey(null);
    setCopyNotice(false);
    setManualCopyReport(null);
    try {
      const parsed = parseReport(await invoke<unknown>("get_diagnostics"));
      if (!parsed) throw new Error("invalid diagnostics response");
      setReport(parsed);
    } catch {
      setReport(null);
      setErrorKey({ namespace: "system", key: "diagnostics.loadFailed" });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  async function retryDatabase() {
    setRetrying(true);
    setErrorKey(null);
    setCopyNotice(false);
    setManualCopyReport(null);
    try {
      const parsed = parseReport(await invoke<unknown>("retry_database"));
      if (!parsed) throw new Error("invalid diagnostics response");
      setReport(parsed);
    } catch (retryError) {
      setErrorKey({ namespace: "errors", key: appErrorKey(retryError, "diagnosticsDatabaseReopenFailed") });
    } finally {
      setRetrying(false);
    }
  }

  async function copyDiagnostics() {
    if (!report) return;
    const text = formatReport(report);
    setCopyNotice(false);
    setManualCopyReport(null);
    try {
      if (!navigator.clipboard?.writeText) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(text);
      setCopyNotice(true);
    } catch {
      setManualCopyReport(text);
      setErrorKey({ namespace: "system", key: "diagnostics.clipboardUnavailable" });
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 lg:p-6">
      <header className="space-y-2">
        <Badge variant="outline" className="w-fit">{t("diagnostics.badge")}</Badge>
        <div className="space-y-1.5">
          <h1 className="text-2xl font-semibold tracking-tight">{t("diagnostics.title")}</h1>
          <p className="max-w-2xl text-sm leading-5 text-muted-foreground">
            {t("diagnostics.description")}
          </p>
        </div>
      </header>

      {loading ? (
        <p role="status" className="text-sm text-muted-foreground">{t("diagnostics.loading")}</p>
      ) : error && !report ? (
        <section className="rounded-xl border border-destructive/40 bg-destructive/5 p-4" aria-labelledby="diagnostics-error-heading">
          <h2 id="diagnostics-error-heading" className="font-semibold">{t("diagnostics.unavailable")}</h2>
          <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>
          <Button className="mt-4" variant="outline" onClick={() => void loadReport()}>{t("diagnostics.retry")}</Button>
        </section>
      ) : report ? (
        <section className="rounded-xl border border-border bg-card p-4 sm:p-5" aria-labelledby="database-health-heading">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="database-health-heading" className="text-lg font-semibold">{t("diagnostics.databaseHealth")}</h2>
            <Badge variant={report.database.status === "available" ? "secondary" : "destructive"}>
              {t(report.database.status === "available" ? "diagnostics.databaseAvailable" : "diagnostics.databaseUnavailable")}
            </Badge>
          </div>
          {report.database.status === "available" ? (
            <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
              <div><dt className="text-muted-foreground">{t("diagnostics.schema")}</dt><dd>{t("diagnostics.schemaVersion", { version: report.database.schemaVersion })}</dd></div>
              <div><dt className="text-muted-foreground">{t("diagnostics.journalMode")}</dt><dd>{report.database.journalMode.toUpperCase()}</dd></div>
            </dl>
          ) : (
            <div className="mt-4 space-y-3">
              <p className="max-w-2xl text-sm text-muted-foreground">
                {t("diagnostics.unavailableDescription")}
              </p>
              <Button variant="outline" disabled={retrying} onClick={() => void retryDatabase()}>
                {retrying ? t("diagnostics.retrying") : t("diagnostics.retryDatabase")}
              </Button>
            </div>
          )}
          {error && <p role="alert" className="mt-4 text-sm text-destructive">{error}</p>}
          {copyNotice && <p role="status" className="mt-4 text-sm text-muted-foreground">{t("diagnostics.copied")}</p>}
          <div className="mt-5 space-y-3">
            <Button onClick={() => void copyDiagnostics()}>{t("diagnostics.copy")}</Button>
            {manualCopyReport && (
              <div className="grid gap-2">
                <label htmlFor="redacted-diagnostics-report" className="text-sm font-medium">{t("diagnostics.redactedReport")}</label>
                <textarea
                  id="redacted-diagnostics-report"
                  aria-label={t("diagnostics.redactedReport")}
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

      <section className="rounded-xl border border-border bg-muted/30 p-4" aria-labelledby="report-content-heading">
        <h2 id="report-content-heading" className="font-medium">{t("diagnostics.includedFields")}</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {t("diagnostics.includedDescription")}
        </p>
      </section>
    </main>
  );
}
