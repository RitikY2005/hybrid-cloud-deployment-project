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
      <h1>Hybrid Cloud Deployment Manager</h1>
      <p className="subtitle">
        Deploy React applications using Azure DevOps CI/CD to Private Cloud (VirtualBox VM) or Public Cloud (Azure VM).
      </p>

      <form className="box" onSubmit={handleDeploy}>
        <h2>Deployment Configuration</h2>

        {error && <div className="error-msg">{error}</div>}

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
          <label htmlFor="startCommand">Start Command (Optional)</label>
          <input
            id="startCommand"
            type="text"
            placeholder="Leave empty for Nginx static React build"
            value={startCommand}
            onChange={(e) => setStartCommand(e.target.value)}
          />
        </div>

        <div className="field">
          <label>CI/CD Pipeline (Fixed)</label>
          <div className="radio-group">
            <label>
              <input type="radio" name="cicd" value="azure" checked readOnly disabled />
              Azure DevOps Pipelines ({health?.cicd?.organization || 'rsagamer092'}/{health?.cicd?.project || 'hybrid-cloud-project'}) - Locked
            </label>
          </div>
        </div>

        <div className="field">
          <label>Deployment Destination</label>
          <div className="radio-group">
            <label>
              <input
                type="radio"
                name="destination"
                value="private"
                checked={destination === 'private'}
                onChange={() => setDestination('private')}
              />
              Private Cloud - VirtualBox Ubuntu VM ({privateHost})
            </label>
            <label>
              <input
                type="radio"
                name="destination"
                value="public"
                checked={destination === 'public'}
                onChange={() => setDestination('public')}
              />
              Public Cloud - Azure Ubuntu VM ({publicHost})
            </label>
          </div>
        </div>

        <div className="field">
          <label>Basic Security Rules (UFW Firewall Ports)</label>
          <div className="checkbox-group">
            <label>
              <input
                type="checkbox"
                checked={allowHttp}
                onChange={(e) => setAllowHttp(e.target.checked)}
              />
              Allow HTTP (Port 80)
            </label>
            <label>
              <input
                type="checkbox"
                checked={allowHttps}
                onChange={(e) => setAllowHttps(e.target.checked)}
              />
              Allow HTTPS (Port 443)
            </label>
          </div>
          <div className="note">
            {fwStatus?.configured
              ? `Current VM UFW Status -> HTTP (80): ${fwStatus.httpAllowed ? 'Allowed' : 'Blocked'} | HTTPS (443): ${fwStatus.httpsAllowed ? 'Allowed' : 'Blocked'}`
              : 'SSH (Port 22) remains enabled for deployment.'}
          </div>
          <div style={{ marginTop: '8px' }}>
            <button type="button" onClick={handleApplyFirewall} disabled={fwBusy}>
              {fwBusy ? 'Applying Rules...' : 'Apply Port Rules to VM'}
            </button>
          </div>
        </div>

        <button
          type="submit"
          className="btn-primary"
          disabled={submitting || activeDeployment?.status === 'deployment_in_progress'}
        >
          {activeDeployment?.status === 'deployment_in_progress'
            ? 'Deploying...'
            : 'Deploy Application'}
        </button>
      </form>

      {activeDeployment && (
        <div className="box">
          <h2>Deployment Status &amp; Result</h2>
          <p>
            <strong>Status:</strong> {activeDeployment.status} — {activeDeployment.message}
          </p>

          {activeDeployment.appUrl && (
            <div className="success-box">
              <strong>Deployed Application URL: </strong>
              <a href={activeDeployment.appUrl} target="_blank" rel="noreferrer">
                {activeDeployment.appUrl}
              </a>
            </div>
          )}

          <div>
            <strong>Selected Settings:</strong>
            <ul>
              <li>CI/CD Pipeline: {activeDeployment.cicdProvider}</li>
              <li>Destination: {activeDeployment.destination === 'private' ? 'Private Cloud (VirtualBox VM)' : 'Public Cloud (Azure VM)'}</li>
              <li>Repository: {activeDeployment.repoUrl} ({activeDeployment.branch})</li>
              <li>Build Command: {activeDeployment.buildCommand}</li>
              <li>
                Security Rules: HTTP (80) = {activeDeployment.securityRules.allowHttp ? 'Allow' : 'Deny'}, HTTPS (443) = {activeDeployment.securityRules.allowHttps ? 'Allow' : 'Deny'}
              </li>
              {activeDeployment.pipelineRunUrl && (
                <li>
                  Azure Pipeline:{' '}
                  <a href={activeDeployment.pipelineRunUrl} target="_blank" rel="noreferrer">
                    View Pipeline Run
                  </a>
                </li>
              )}
            </ul>
          </div>

          <div className="logs-box">
            {activeDeployment.logs.map((line, idx) => (
              <div key={idx}>{line}</div>
            ))}
          </div>
        </div>
      )}

      <div className="box">
        <h2>Recent Deployments</h2>
        {history.length === 0 ? (
          <p className="note">No deployments yet in this session.</p>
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
                  <td>{item.status}</td>
                  <td>
                    {item.appUrl ? (
                      <a href={item.appUrl} target="_blank" rel="noreferrer">
                        {item.appUrl}
                      </a>
                    ) : (
                      '-'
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
