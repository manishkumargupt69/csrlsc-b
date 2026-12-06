# CSRLSC Zero-Code Docker Deployment (2 GB RAM Server: Ubuntu 24.04)

Source code is **never cloned** onto the production server.
GitHub Actions builds `csrlsc-backend` and `csrlsc-frontend` images and pushes them to GitHub Container Registry (`ghcr.io`), while the server only holds `docker-compose.yml`, `nginx.conf`, `.env`, and `backups/`.

## 1. One-Time Server Preparation (Ubuntu 24.04, 2 GB RAM)

### A) Add 2 GB Swap (important for 2 GB RAM server)
```bash
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

### B) Install Docker & Docker Compose v2
```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
newgrp docker
docker --version && docker compose version
```

### C) Open Firewall Ports (if UFW is enabled)
```bash
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw --force enable
```

## 2. Create Deployment Folder on Server (No Source Code)
```bash
sudo mkdir -p /opt/csrlsc/backups
sudo chown -R $USER:$USER /opt/csrlsc
cd /opt/csrlsc
```

Download only the 3 deployment files (not the full repo):
```bash
curl -fsSL https://raw.githubusercontent.com/manishkumargupt69/csrlsc-b/main/docker/docker-compose.yml -o docker-compose.yml
curl -fsSL https://raw.githubusercontent.com/manishkumargupt69/csrlsc-b/main/docker/nginx.conf -o nginx.conf
curl -fsSL https://raw.githubusercontent.com/manishkumargupt69/csrlsc-b/main/docker/.env.example -o .env
nano .env
```

*(If GHCR packages are private, log in once on the server with a GitHub PAT having `read:packages`: `echo <PAT> | docker login ghcr.io -u manishkumargupt69 --password-stdin`.)*

## 3. Start PostgreSQL & Redis First
```bash
cd /opt/csrlsc
docker compose up -d postgres redis
```

## 4. Dump Old DB & Restore into Docker PostgreSQL
On your old DB machine (read-only dump, does not affect live Azure deployment):
```bash
pg_dump -Fc -h <OLD_DB_HOST> -p 5432 -U <OLD_DB_USER> -d csrlsc_db -f csrlsc_backup.dump
scp csrlsc_backup.dump <SERVER_USER>@38.159.122.197:/opt/csrlsc/backups/
```

Restore on `38.159.122.197`:
```bash
cd /opt/csrlsc
docker compose exec -T postgres pg_restore \
  -U csrlsc_user \
  -d csrlsc_db \
  --no-owner \
  --no-privileges < backups/csrlsc_backup.dump
```
Verify schemas (`public` & `GPSData`):
```bash
docker compose exec postgres psql -U csrlsc_user -d csrlsc_db -c "\dn"
```

## 5. Pull Images & Start Backend + Frontend
```bash
cd /opt/csrlsc
docker compose pull
docker compose up -d
docker compose ps
docker compose logs -f backend
```

Test:
- Frontend: `http://38.159.122.197/csrlsc/`
- Backend health: `http://38.159.122.197/csrlsc-api/test-version`

## 6. Future Updates (Still Zero Code on Server)
1. Push updated code to GitHub (`csrlsc-b` or `crslsc-f`).
2. Wait for GitHub Actions workflow in `csrlsc-b` to finish (or trigger `Run workflow` manually after a `crslsc-f`-only push).
3. On `38.159.122.197`:
   ```bash
   cd /opt/csrlsc
   docker compose pull && docker compose up -d
   ```
