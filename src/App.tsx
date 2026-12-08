import "./App.css";

function App() {
  return (
    <main className="app-frame">
      <header className="app-header">
        <div aria-hidden="true" className="brand-symbol">
          S
        </div>
        <div className="brand-copy">
          <h1>Social Agent Studio</h1>
          <p>Desktop workspace</p>
        </div>
      </header>

      <section aria-labelledby="welcome-title" className="welcome-area">
        <div className="welcome-panel">
          <p className="eyebrow">FOUNDATION</p>
          <h2 id="welcome-title">Your workspace starts here</h2>
          <p className="welcome-copy">
            This is the local desktop shell. Social integrations are not
            connected, and no social actions are available yet.
          </p>

          <div className="status-panel" role="status">
            <span aria-hidden="true" className="status-indicator" />
            <div>
              <p className="status-title">Current status</p>
              <p className="status-description">
                No accounts or integrations connected
              </p>
            </div>
            <span className="status-tag">LOCAL APP</span>
          </div>
        </div>
      </section>

      <footer className="app-footer">
        Local-first workspace <span aria-hidden="true">·</span> Features are
        added after review and verification
      </footer>
    </main>
  );
}

export default App;
