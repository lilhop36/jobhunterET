#!/bin/sh

# Railway mounts the volume at /data as root, so this container runs as root.
export DATABASE_URL="${DATABASE_URL:-file:./prod.db}"
mkdir -p /data

if [ -z "$JWT_SECRET" ]; then
  export JWT_SECRET="$(node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))")"
  echo "[start.sh] JWT_SECRET auto-generated"
fi

echo "[start.sh] Applying schema (DB: $DATABASE_URL)..."
case "$DATABASE_URL" in
  postgres://*|postgresql://*)
    npx --yes prisma@5.22.0 db push --skip-generate || exit 1
    ;;
  *)
    npx --yes prisma@5.22.0 migrate deploy || exit 1
    ;;
esac

echo "[start.sh] Starting app (DB: $DATABASE_URL)..."
exec node dist/main.js
