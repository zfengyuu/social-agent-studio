import { Component, type ErrorInfo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button, buttonVariants } from "@/components/ui/button";

type BoundaryProps = {
  children: ReactNode;
  resetKey: string;
  copy: {
    title: string;
    description: string;
    openDiagnostics: string;
    reloadApp: string;
  };
};

type State = {
  failed: boolean;
};

class ErrorBoundary extends Component<BoundaryProps, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidUpdate(previousProps: BoundaryProps) {
    if (previousProps.resetKey !== this.props.resetKey && this.state.failed) {
      this.setState({ failed: false });
    }
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Keep render failures in the local UI only; do not log or transmit exception details.
  }

  render() {
    if (this.state.failed) {
      return (
        <main
          role="alert"
          className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-5 lg:p-8"
        >
          <div className="space-y-2">
            <h1 className="text-2xl font-semibold">{this.props.copy.title}</h1>
            <p className="text-sm text-muted-foreground">
              {this.props.copy.description}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <a href="#/diagnostics" className={buttonVariants()}>
              {this.props.copy.openDiagnostics}
            </a>
            <Button variant="outline" onClick={() => window.location.reload()}>
              {this.props.copy.reloadApp}
            </Button>
          </div>
        </main>
      );
    }
    return this.props.children;
  }
}

export function AppErrorBoundary({ children, resetKey }: Omit<BoundaryProps, "copy">) {
  const { t } = useTranslation("errors");
  const copy = {
    title: t("boundary.title"),
    description: t("boundary.description"),
    openDiagnostics: t("boundary.openDiagnostics"),
    reloadApp: t("boundary.reloadApp"),
  };
  return <ErrorBoundary resetKey={resetKey} copy={copy}>{children}</ErrorBoundary>;
}
