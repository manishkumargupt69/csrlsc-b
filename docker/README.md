# CSRLSC Docker Deployment Guide (From GitHub)

## 1. Clone Both Repositories on the New Server
Clone both repos side-by-side inside a single folder (for example `/opt/csrlsc`):

```bash
mkdir -p /opt/csrlsc && cd /opt/csrlsc
git clone https://github.com/manishkumargupt69/csrlsc-b.git
git clone https://github.com/manishkumargupt69/crslsc-f.git
```

> Note: Folder names `csrlsc-b` and `crslsc-f` must stay side-by-side because `docker-compose.yml` builds `../../crslsc-f`.

## 2. Configure Environment
```bash
cd /opt/csrlsc/csrlsc-b/docker
cp .env.example .env
nano .env
```
Fill in `POSTGRES_PASSWORD`, `JWT_SECRET`, `PASSWORD_KEY`, and your API keys (from your existing working `.env`, without pushing `.env` to Git).

## 3. Start Database & Redis First (Before Restoring Dump)
```bash
cd /opt/csrlsc/csrlsc-b/docker
docker compose up -d postgres redis
```

## 4. Dump Existing PostgreSQL DB & Restore into Docker
### On the old server / DB host (read-only dump, does not affect running app):
```bash
pg_dump -Fc -h <OLD_DB_HOST> -p 5432 -U <OLD_DB_USER> -d csrlsc_db -f csrlsc_backup.dump
```
Copy `csrlsc_backup.dump` to `/opt/csrlsc/csrlsc-b/docker/backups/csrlsc_backup.dump` on the new server (`scp`), then restore:

```bash
cd /opt/csrlsc/csrlsc-b/docker
docker compose exec -T postgres pg_restore \
  -U csrlsc_user \
  -d csrlsc_db \
  --no-owner \
  --no-privileges \
  --clean \
  --if-exists < backups/csrlsc_backup.dump
```
*(If restoring into a brand-new empty DB without `--clean`, you can omit `--clean --if-exists`. Also ensure both `public` and `GPSData` schemas exist/restored.)*

Verify tables & row counts:
```bash
docker compose exec postgres psql -U csrlsc_user -d csrlsc_db -c "\dn"
```

## 5. Build & Start Backend + Frontend
```bash
cd /opt/csrlsc/csrlsc-b/docker
docker compose up -d --build
```

Check status & logs:
```bash
docker compose ps
docker compose logs -f backend
```

Test endpoints:
- Frontend: `http://<NEW_SERVER_IP>/csrlsc/`
- Backend health via Nginx: `http://<NEW_SERVER_IP>/csrlsc-api/test-version`

## 6. Copy Existing Uploaded Files (Optional)
If you have existing files in `uploads/` or `files/` on the old server, copy them into the Docker volumes:
```bash
docker cp /path/to/old/uploads/. csrlsc-backend:/app/uploads/
docker cp /path/to/old/files/. csrlsc-backend:/app/files/
```

## 7. Updating Later from GitHub
```bash
cd /opt/csrlsc/csrlsc-b && git pull origin main
cd /opt/csrlsc/crslsc-f && git pull origin main
cd /opt/csrlsc/csrlsc-b/docker && docker compose up -d --build
```
