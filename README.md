# Hybrid Cloud Deployment Manager

A centralized web dashboard running on Windows that deploys React applications from a GitHub repository to either:
- **Private Cloud**: A VirtualBox Ubuntu VM on the local network.
- **Public Cloud**: An Azure Ubuntu VM.

CI/CD is powered by **Azure DevOps Pipelines** (`rsagamer092/hybrid-cloud-project`).

## Quick Start (Windows)

1. Configure `backend/.env` (copy from `backend/.env.example`) with your Private VM and Public VM IP/user/SSH key path.
2. Start the backend:
   ```powershell
   cd backend
   npm start
   ```
3. Start the frontend:
   ```powershell
   cd frontend
   npm run dev
   ```
4. Open `http://localhost:5173`.
