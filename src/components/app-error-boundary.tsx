import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button, buttonVariants } from "@/components/ui/button";

type Props = {
  children: ReactNode;
  resetKey: string;
};

type State = {
  failed: boolean;
};

export class AppErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidUpdate(previousProps: Props) {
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
            <h1 className="text-2xl font-semibold">This page ran into a problem.</h1>
            <p className="text-sm text-muted-foreground">
              Open local diagnostics or reload the app. Error details stay on this device.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <a href="#/diagnostics" className={buttonVariants()}>
              Open Diagnostics
            </a>
            <Button variant="outline" onClick={() => window.location.reload()}>
              Reload app
            </Button>
          </div>
        </main>
      );
    }
    return this.props.children;
  }
}
