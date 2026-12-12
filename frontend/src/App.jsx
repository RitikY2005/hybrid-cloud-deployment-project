import { useEffect, useState } from 'react';

export default function App() {
  const [health, setHealth] = useState(null);
  const [repoUrl, setRepoUrl] = useState('');
  const [branch, setBranch] = useState('main');
  const [buildCommand, setBuildCommand] = useState('npm install && npm run build');
  const [startCommand, setStartCommand] = useState('');
  const [destination, setDestination] = useState('private');
  const [allowHttp, setAllowHttp] = useState(true);
  const [allowHttps, setAllowHttps] = useState(false);

  const [fwStatus, setFwStatus] = useState(null);
  const [fwBusy, setFwBusy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [activeDeployment, setActiveDeployment] = useState(null);
  const [history, setHistory] = useState([]);

  const fetchHealthAndHistory = async () => {
    try {
      const [hRes, dRes] = await Promise.all([
        fetch('/api/health'),
        fetch('/api/deployments'),
      ]);
      if (hRes.ok) setHealth(await hRes.json());
      if (dRes.ok) setHistory(await dRes.json());
    } catch {
      // Backend may still be starting
    }
  };

  useEffect(() => {
    fetchHealthAndHistory();
  }, []);

  const fetchFirewallStatus = async (dest) => {
    try {
      const res = await fetch(`/api/firewall/status?destination=${dest}`);
      if (res.ok) {
        const data = await res.json();
        setFwStatus(data);
        if (typeof data.httpAllowed === 'boolean') setAllowHttp(data.httpAllowed);
        if (typeof data.httpsAllowed === 'boolean') setAllowHttps(data.httpsAllowed);
      }
    } catch {
      setFwStatus(null);
    }
  };

  useEffect(() => {
    fetchFirewallStatus(destination);
  }, [destination]);

  const handleApplyFirewall = async () => {
    setFwBusy(true);
    setError('');
    try {
      const res = await fetch('/api/firewall/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ destination, allowHttp, allowHttps }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to apply firewall rules');
      setFwStatus(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setFwBusy(false);
    }
  };

  // Poll active deployment status until deployed or failed
  useEffect(() => {
    if (!activeDeployment || activeDeployment.status !== 'deployment_in_progress') {
      return;
    }

    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/deployments/${activeDeployment.id}`);
        if (!res.ok) return;
        const updated = await res.json();
        setActiveDeployment(updated);
        if (updated.status !== 'deployment_in_progress') {
          clearInterval(timer);
          fetchHealthAndHistory();
        }
      } catch {
        // Ignore transient poll error
      }
    }, 2000);

    return () => clearInterval(timer);
  }, [activeDeployment]);

  const handleDeploy = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);

    try {
      const res = await fetch('/api/deployments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repoUrl,
          branch,
          buildCommand,
          startCommand,
          destination,
          securityRules: { allowHttp, allowHttps },
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to start deployment');
      }

      setActiveDeployment(data);
      fetchHealthAndHistory();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const privateHost = health?.targets?.private?.host || 'Not configured';
  const publicHost = health?.targets?.public?.host || 'Not configured';

  return (
    <div className="container">
      <header className="header">
        <div>
          <h1>Hybrid Cloud Deployment Manager</h1>
          <p>Deploy React applications to Private Cloud (VirtualBox VM) or Public Cloud (Azure VM)</p>
        </div>
        <div className="cicd-badge">
          <span>CI/CD: Azure DevOps Pipelines</span>
          <span>({health?.cicd?.organization || 'rsagamer092'}/{health?.cicd?.project || 'hybrid-cloud-project'})</span>
        </div>
      </header>

      <div className="grid">
        {/* Left: Deployment Configuration Form */}
        <form className="card" onSubmit={handleDeploy}>
          <h2>1. Application &amp; Cloud Configuration</h2>

          {error && <div className="error-banner">{error}</div>}

          <div className="field">
            <label htmlFor="repoUrl">GitHub Repository URL (React App)</label>
            <input
              id="repoUrl"
              type="url"
              required
              placeholder="https://github.com/username/my-react-app.git"
              value={repoUrl}
              onChange={(e) => setRepoUrl(e.target.value)}
            />
          </div>

          <div className="row-2">
            <div className="field">
              <label htmlFor="branch">Branch</label>
              <input
                id="branch"
                type="text"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="startCommand">Start Command (Optional)</label>
              <input
                id="startCommand"
                type="text"
                placeholder="Nginx serves build/ or dist/"
                value={startCommand}
                onChange={(e) => setStartCommand(e.target.value)}
              />
            </div>
          </div>

          <div className="field">
            <label htmlFor="buildCommand">Build Command</label>
            <input
              id="buildCommand"
              type="text"
              required
              value={buildCommand}
              onChange={(e) => setBuildCommand(e.target.value)}
            />
          </div>

          <div className="field">
            <label>CI/CD Pipeline Provider (Fixed)</label>
            <div className="cicd-locked-card" title="CI/CD provider is fixed to Azure DevOps Pipelines">
              <div className="cicd-locked-left">
                <input type="radio" name="cicd" value="azure" checked readOnly disabled />
                <div>
                  <div className="dest-title">Azure DevOps Pipelines</div>
                  <div className="dest-sub">
                    {health?.cicd?.organization || 'rsagamer092'} / {health?.cicd?.project || 'hybrid-cloud-project'}
                  </div>
                </div>
              </div>
              <span className="lock-tag">Selected (Locked)</span>
            </div>
          </div>

          <div className="field">
            <label>2. Deployment Destination</label>
            <div className="dest-grid">
              <button
                type="button"
                className={`dest-option ${destination === 'private' ? 'active' : ''}`}
                onClick={() => setDestination('private')}
              >
                <div className="dest-title">Private Cloud</div>
                <div className="dest-sub">VirtualBox Ubuntu VM ({privateHost})</div>
              </button>
              <button
                type="button"
                className={`dest-option ${destination === 'public' ? 'active' : ''}`}
                onClick={() => setDestination('public')}
              >
                <div className="dest-title">Public Cloud</div>
                <div className="dest-sub">Azure Ubuntu VM ({publicHost})</div>
              </button>
            </div>
          </div>

          <div className="field">
            <label>3. Basic Security Rules (UFW Port Selection)</label>
            <div className="security-box">
              <label className="toggle-row">
                <span>Allow HTTP Traffic (Port 80)</span>
                <input
                  type="checkbox"
                  checked={allowHttp}
                  onChange={(e) => setAllowHttp(e.target.checked)}
                />
              </label>
              <label className="toggle-row">
                <span>Allow HTTPS Traffic (Port 443)</span>
                <input
                  type="checkbox"
                  checked={allowHttps}
                  onChange={(e) => setAllowHttps(e.target.checked)}
                />
              </label>
              <div className="fw-footer">
                <span className="hint">
                  {fwStatus?.configured
                    ? `Live VM UFW → HTTP (80): ${fwStatus.httpAllowed ? 'Allowed' : 'Blocked'} | HTTPS (443): ${fwStatus.httpsAllowed ? 'Allowed' : 'Blocked'}`
                    : 'SSH (Port 22) remains enabled for automated deployment.'}
                </span>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={handleApplyFirewall}
                  disabled={fwBusy}
                >
                  {fwBusy ? 'Applying...' : 'Apply Rules to VM'}
                </button>
              </div>
            </div>
          </div>

          <button
            type="submit"
            className="btn-deploy"
            disabled={submitting || activeDeployment?.status === 'deployment_in_progress'}
          >
            {activeDeployment?.status === 'deployment_in_progress'
              ? 'Deploying...'
              : 'Deploy Application'}
          </button>
        </form>

        {/* Right: Live Status, Settings Summary & Deployed URL */}
        <div className="card">
          <h2>Deployment Status &amp; Result</h2>

          {!activeDeployment ? (
            <p className="hint">
              Fill in your React GitHub repository, choose Private or Public Cloud, and click{' '}
              <strong>Deploy Application</strong> to start.
            </p>
          ) : (
            <>
              <div>
                <span className={`status-pill ${activeDeployment.status}`}>
                  {activeDeployment.status.replaceAll('_', ' ').toUpperCase()}
                </span>
              </div>

              <p>{activeDeployment.message}</p>

              {activeDeployment.appUrl && (
                <div className="result-url-box">
                  <span>Deployed Application URL (accessible on network):</span>
                  <a href={activeDeployment.appUrl} target="_blank" rel="noreferrer">
                    {activeDeployment.appUrl}
                  </a>
                </div>
              )}

              <div className="summary-list">
                <div>
                  <span>CI/CD Pipeline</span>
                  <strong>{activeDeployment.cicdProvider}</strong>
                </div>
                <div>
                  <span>Destination</span>
                  <strong>
                    {activeDeployment.destination === 'private'
                      ? 'Private Cloud (VirtualBox VM)'
                      : 'Public Cloud (Azure VM)'}
                  </strong>
                </div>
                <div>
                  <span>Repository</span>
                  <strong>{activeDeployment.repoUrl}</strong>
                </div>
                <div>
                  <span>Branch</span>
                  <strong>{activeDeployment.branch}</strong>
                </div>
                <div>
                  <span>Build Command</span>
                  <strong>{activeDeployment.buildCommand}</strong>
                </div>
                <div>
                  <span>Firewall Rules</span>
                  <strong>
                    HTTP (80): {activeDeployment.securityRules.allowHttp ? 'Allow' : 'Deny'} | HTTPS (443):{' '}
                    {activeDeployment.securityRules.allowHttps ? 'Allow' : 'Deny'}
                  </strong>
                </div>
                {activeDeployment.pipelineRunUrl && (
                  <div>
                    <span>Azure DevOps</span>
                    <a href={activeDeployment.pipelineRunUrl} target="_blank" rel="noreferrer">
                      View Pipeline
                    </a>
                  </div>
                )}
              </div>

              <div className="logs-box">
                {activeDeployment.logs.map((line, idx) => (
                  <div key={idx}>{line}</div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Bottom: Deployment History */}
      <div className="card">
        <h2>Recent Deployments</h2>
        {history.length === 0 ? (
          <p className="hint">No deployments yet in this session.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>Destination</th>
                <th>Repository</th>
                <th>Status</th>
                <th>Deployed URL</th>
              </tr>
            </thead>
            <tbody>
              {history.map((item) => (
                <tr key={item.id}>
                  <td>{item.id}</td>
                  <td>{item.destination === 'private' ? 'Private (VirtualBox)' : 'Public (Azure VM)'}</td>
                  <td>{item.repoUrl}</td>
                  <td>
                    <span className={`status-pill ${item.status}`}>{item.status}</span>
                  </td>
                  <td>
                    {item.appUrl ? (
                      <a href={item.appUrl} target="_blank" rel="noreferrer">
                        {item.appUrl}
                      </a>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
